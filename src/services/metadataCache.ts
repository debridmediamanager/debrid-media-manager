import {
	cinemetaReleaseSignals,
	episodeListReleaseSignals,
	isMetadataStillMoving,
	metadataMaxAge,
	omdbReleaseSignals,
	tmdbMovieReleaseSignals,
	tmdbTvReleaseSignals,
	traktSeasonsReleaseSignals,
	traktSummaryReleaseSignals,
	tvmazeReleaseSignals,
	type ReleaseSignals,
} from '@/utils/metadataFreshness';
import { redactUrl, scrubRequestError } from '@/utils/requestRedaction';
import { getTmdbAuth, tmdbRequestConfig, tmdbUrl, type TmdbAuth } from '@/utils/tmdbAuth';
import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import getConfig from 'next/config';
import { getMdblistCacheService } from './database/mdblistCache';
import {
	cooldownRemainingMs,
	describeProviderError,
	noteProviderGap,
	ProviderCooldownError,
	providerHost,
	startCooldown,
	trackProviderGaps,
} from './providerCooldown';

export { redactUrl };

/**
 * A fixed lifetime, or one derived from the row already in the cache — which is
 * how a title that is still being rated gets a shorter TTL than one that settled
 * decades ago. See `@/utils/metadataFreshness`.
 */
export type MaxAge = number | ((cached: unknown) => number);

const resolveMaxAge = (maxAge: MaxAge, cached: unknown): number =>
	typeof maxAge === 'function' ? maxAge(cached) : maxAge;

/**
 * Logs a failed provider call in one line. A cooldown refusal is not logged at
 * all: the 429 that started it was, once. Anything that is not a request
 * failure keeps its stack.
 */
function logProviderFailure(prefix: string, error: unknown): void {
	if (error instanceof ProviderCooldownError) return;
	const line = describeProviderError(error);
	if (line) console.error(`${prefix}: ${line}`);
	else console.error(prefix, error);
}

/**
 * TMDB keywords that mark a title as adult. Softcore films often carry the keyword
 * without the `softcore` flag. "erotic movie" is left out: Antichrist and Sliver have it.
 */
const ADULT_KEYWORDS = new Set(['softcore', 'hardcore', 'hentai']);
const ADULT_CHECK_SPACING_MS = 200;
/** Clean titles that make an answer worth sending without waiting on TMDB for more. */
const CLEAN_ENOUGH = 50;

/** The most answers TMDB appends to one request; it refuses 21. */
const TMDB_APPENDS = 20;

export class MetadataCacheService {
	private cache = getMdblistCacheService();

	private get runtimeConfig() {
		const config = getConfig();
		return config?.publicRuntimeConfig || {};
	}

	/**
	 * The v4 read token counts as configured just as the v3 key does; with
	 * neither, these calls still fail loudly rather than hitting TMDB
	 * unauthenticated.
	 */
	private requireTmdbAuth(): TmdbAuth {
		const auth = getTmdbAuth(this.runtimeConfig.tmdbKey);
		if (!auth) {
			throw new Error('TMDB_KEY environment variable is not set');
		}
		return auth;
	}

	// Cache durations in milliseconds
	private readonly CACHE_DURATIONS = {
		// Permanent cache for static content
		PERMANENT: 0,
		// Short cache for dynamic content
		SEARCH: 3600000, // 1 hour
		TRENDING: 3600000, // 1 hour
		POPULAR: 21600000, // 6 hours
		TOP_LISTS: 86400000, // 24 hours
		EPISODE_SCHEDULE: 43200000, // 12 hours
		// TheTVDB's list of a show whose last episode is years old: a revival joins it
		SETTLED_EPISODES: 259200000, // 3 days
		// TV series metadata can change as new seasons are added
		TV_SERIES: 604800000, // 7 days
		// Movie metadata looks static, but a row is written the first time anyone
		// opens the page — which for anticipated titles is months before release,
		// when the synopsis is a placeholder and the poster is a teaser. Without an
		// expiry that pre-release snapshot is served forever.
		MOVIE: 2592000000, // 30 days
		TMDB_FIND_MISS: 86400000, // 1 day
		// Whether TMDB calls a title adult. New titles are often tagged days after
		// they are added, so a clean answer is asked again sooner.
		TMDB_ADULT: 2592000000, // 30 days
		TMDB_NOT_ADULT: 172800000, // 2 days
		// Id-to-id mappings barely move, but a title TVmaze does not know yet may
		// be added, so a miss is remembered for a week rather than forever.
		ID_MAPPING: 2592000000, // 30 days
		ID_MAPPING_MISS: 604800000, // 7 days
		// Person slugs are looked up by name and do not change.
		PERSON: 2592000000, // 30 days
	};

	private static readonly TVMAZE_BASE = 'https://api.tvmaze.com';

	// A provider that stops answering must not hold a page, or an internal
	// caller, open with it. Past this the stale row is served, or nothing.
	private static readonly REQUEST_TIMEOUT_MS = 10000;

	/**
	 * Check if cached data is expired
	 */
	private isCacheExpired(
		updatedAt: Date,
		maxAge: number,
		currentTime: number = Date.now()
	): boolean {
		if (maxAge === 0) return false; // Permanent cache
		const age = currentTime - updatedAt.getTime();
		return age > maxAge;
	}

	/**
	 * A Cinemeta row's lifetime, read off the row itself: a title that is still
	 * being rated expires in hours, a settled one keeps the long lifetime it
	 * always had. Deciding from the cached payload costs no extra request.
	 */
	private cinemetaMaxAge(settledMaxAge: number): MaxAge {
		return (cached: unknown) =>
			metadataMaxAge(
				cinemetaReleaseSignals((cached as { meta?: unknown } | null)?.meta),
				settledMaxAge
			);
	}

	/** A lifetime read off the cached payload by one of `@/utils/metadataFreshness`'s extractors. */
	private freshnessMaxAge(
		signals: (cached: any) => ReleaseSignals,
		settledMaxAge: number
	): MaxAge {
		return (cached: unknown) => metadataMaxAge(signals(cached), settledMaxAge);
	}

	/**
	 * The lifetime of a list of episodes, by its newest one: a season that ended years ago is kept
	 * for `settledMaxAge`, one still airing or with no dates for 12 hours. Of the season pages
	 * placement fetched again in an hour, 89% were of seasons over two years old (2026-12-24).
	 */
	private episodesMaxAge(settledMaxAge: number): MaxAge {
		return (cached: unknown) => {
			const signals = episodeListReleaseSignals(cached);
			return signals.latestEpisode && !isMetadataStillMoving(signals)
				? settledMaxAge
				: this.CACHE_DURATIONS.EPISODE_SCHEDULE;
		};
	}

	/** Writes a row, logging rather than failing when the cache table is unavailable. */
	private async store(cacheKey: string, cacheType: string, data: unknown): Promise<void> {
		try {
			await this.cache.set(cacheKey, cacheType, data);
		} catch (error) {
			console.error(`[MetadataCache] Failed to cache ${cacheKey}`, error);
		}
	}

	private traktHeaders(clientId: string) {
		return {
			'Content-Type': 'application/json',
			'trakt-api-version': '2',
			'trakt-api-key': clientId,
		};
	}

	private get traktClientId(): string | undefined {
		return process.env.TRAKT_CLIENT_ID || this.runtimeConfig.traktClientId || undefined;
	}

	/**
	 * Every provider request goes through here. A host that answered 429 is not
	 * asked again until its Retry-After has passed (`./providerCooldown`); the
	 * refusal is logged once, as one line, and every call in between fails fast
	 * with a `ProviderCooldownError`. Credentials are scrubbed off any failure.
	 */
	private async upstreamGet(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse> {
		const host = providerHost(url);
		const waiting = cooldownRemainingMs(host);
		if (waiting > 0) throw new ProviderCooldownError(host, waiting);
		try {
			return await axios.get(url, {
				timeout: MetadataCacheService.REQUEST_TIMEOUT_MS,
				...config,
			});
		} catch (error) {
			scrubRequestError(error);
			const response = (error as { response?: { status?: unknown; headers?: any } })
				?.response;
			if (response?.status !== 429) throw error;
			const retryAfter =
				typeof response.headers?.get === 'function'
					? response.headers.get('retry-after')
					: response.headers?.['retry-after'];
			const { ms, started } = startCooldown(host, retryAfter);
			if (started) {
				console.warn(
					`[MetadataCache] ${host} answered 429; sending it nothing for ${Math.round(ms / 1000)}s`
				);
			}
			throw new ProviderCooldownError(host, cooldownRemainingMs(host) || ms);
		}
	}

	/**
	 * Fetch data from URL with caching and optional expiration
	 */
	async fetchWithCache<T = any>(
		url: string,
		cacheKey: string,
		cacheType: string,
		config?: AxiosRequestConfig,
		maxAge: MaxAge = 0 // Default to permanent cache
	): Promise<T> {
		// Check cache first
		const cached = await this.cache.getWithMetadata(cacheKey);
		if (cached && !this.isCacheExpired(cached.updatedAt, resolveMaxAge(maxAge, cached.data))) {
			// No log on a hit: hits ran to millions of lines a day, ~95% of dmm_web's log.
			return cached.data as T;
		}

		// Fetch from API
		let data: T | undefined;
		try {
			if (cooldownRemainingMs(providerHost(url)) === 0) {
				console.log(`[MetadataCache] Fetching ${cacheType} data from: ${redactUrl(url)}`);
			}
			const response = await this.upstreamGet(url, config);
			data = response?.data;
		} catch (error) {
			// Now that these entries expire, an upstream outage would otherwise turn a
			// merely stale row into no row at all — and callers render that as "Unknown".
			// Serving the expired copy is strictly better than serving nothing.
			if (cached) {
				logProviderFailure(
					`[MetadataCache] Refetch failed for ${cacheKey}, serving stale ${cacheType}`,
					error
				);
				return cached.data as T;
			}
			if (error instanceof ProviderCooldownError) noteProviderGap(error.retryAfterMs);
			throw error;
		}

		if (data === undefined) {
			if (cached) {
				console.error(
					`[MetadataCache] Empty response for ${cacheKey}, serving stale ${cacheType}`
				);
				return cached.data as T;
			}
			throw new Error(`Failed to fetch ${cacheType} data from: ${redactUrl(url)}`);
		}

		// Cache the response (non-blocking)
		try {
			await this.cache.set(cacheKey, cacheType, data);
			console.log(`[MetadataCache] Cached ${cacheType} data for: ${cacheKey}`);
		} catch (error) {
			console.error(
				`[MetadataCache] Failed to cache ${cacheType} data for: ${cacheKey}`,
				error
			);
			// Continue without caching - still return the data
		}

		return data;
	}

	/**
	 * Fetch Cinemeta movie info with caching
	 */
	async getCinemetaMovie(imdbId: string, config?: AxiosRequestConfig): Promise<any> {
		const url = `https://v3-cinemeta.strem.io/meta/movie/${imdbId}.json`;
		const cacheKey = `cinemeta_movie_${imdbId}`;
		return this.fetchWithCache(
			url,
			cacheKey,
			'cinemeta_movie',
			config,
			this.cinemetaMaxAge(this.CACHE_DURATIONS.MOVIE)
		);
	}

	/**
	 * Fetch Cinemeta series info with caching
	 */
	async getCinemetaSeries(imdbId: string, config?: AxiosRequestConfig): Promise<any> {
		const url = `https://v3-cinemeta.strem.io/meta/series/${imdbId}.json`;
		const cacheKey = `cinemeta_series_${imdbId}`;
		return this.fetchWithCache(
			url,
			cacheKey,
			'cinemeta_series',
			config,
			this.cinemetaMaxAge(this.CACHE_DURATIONS.TV_SERIES)
		);
	}

	/**
	 * Search Cinemeta movies with caching
	 */
	async searchCinemetaMovies(keyword: string, config?: AxiosRequestConfig): Promise<any> {
		const url = `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(keyword)}.json`;
		const cacheKey = `cinemeta_search_movie_${keyword}`;
		return this.fetchWithCache(
			url,
			cacheKey,
			'cinemeta_search',
			config,
			this.CACHE_DURATIONS.SEARCH
		);
	}

	/**
	 * Search Cinemeta series with caching
	 */
	async searchCinemetaSeries(keyword: string, config?: AxiosRequestConfig): Promise<any> {
		const url = `https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(keyword)}.json`;
		const cacheKey = `cinemeta_search_series_${keyword}`;
		return this.fetchWithCache(
			url,
			cacheKey,
			'cinemeta_search',
			config,
			this.CACHE_DURATIONS.SEARCH
		);
	}

	/**
	 * Search OMDB with caching
	 */
	async searchOmdb(keyword: string, year?: number, mediaType?: string): Promise<any> {
		const omdbKey = process.env.OMDB_KEY || this.runtimeConfig.omdbKey;
		if (!omdbKey) {
			throw new Error('OMDB_KEY environment variable is not set');
		}

		const url = `https://www.omdbapi.com/?s=${encodeURIComponent(keyword)}&y=${year ?? ''}&apikey=${omdbKey}&type=${mediaType ?? ''}`;
		const cacheKey = `omdb_search_${keyword}_${year || ''}_${mediaType || ''}`;
		return this.fetchWithCache(
			url,
			cacheKey,
			'omdb_search',
			undefined,
			this.CACHE_DURATIONS.SEARCH
		);
	}

	/**
	 * Get OMDB info by IMDB ID with caching
	 */
	async getOmdbInfo(imdbId: string): Promise<any> {
		const omdbKey = process.env.OMDB_KEY || this.runtimeConfig.omdbKey;
		if (!omdbKey) {
			throw new Error('OMDB_KEY environment variable is not set');
		}

		const url = `https://www.omdbapi.com/?i=${imdbId}&apikey=${omdbKey}`;
		const cacheKey = `omdb_info_${imdbId}`;
		// A series row carries its season total, which grows while the show airs;
		// a movie row keeps the lifetime it always had.
		const maxAge: MaxAge = (cached: any) =>
			cached?.Type === 'series'
				? metadataMaxAge(omdbReleaseSignals(cached), this.CACHE_DURATIONS.TV_SERIES)
				: this.CACHE_DURATIONS.MOVIE;
		return this.fetchWithCache(url, cacheKey, 'omdb_info', undefined, maxAge);
	}

	/**
	 * Search TMDB by IMDB ID with caching
	 */
	async searchTmdbByImdb(imdbId: string): Promise<any> {
		const auth = this.requireTmdbAuth();
		const url = tmdbUrl(`/find/${imdbId}`, { external_source: 'imdb_id' }, auth);
		const cacheKey = `tmdb_find_${imdbId}`;
		// Callers read vote_count off this to decide movie-vs-show, and a title that
		// has no votes yet gains them later, so this cannot be cached permanently.
		return this.fetchWithCache(
			url,
			cacheKey,
			'tmdb_find',
			tmdbRequestConfig(auth),
			// A lookup before a show's premiere can be empty for weeks after TMDB adds it.
			(cached) =>
				Object.values(cached ?? {}).some((rows) => Array.isArray(rows) && rows.length)
					? this.CACHE_DURATIONS.ID_MAPPING
					: this.CACHE_DURATIONS.TMDB_FIND_MISS
		);
	}

	/**
	 * The ids TMDB does not call adult: neither its `adult` nor its `softcore` flag,
	 * nor one of `ADULT_KEYWORDS`. Only the answer is cached, not the record, and all
	 * answers are read in one query. A title that could not be checked within
	 * `budgetMs` is left out, and is back once a later call has checked it. Without a
	 * TMDB credential there is nothing to ask, so every id is returned.
	 */
	async idsTmdbDoesNotCallAdult(imdbIds: string[], budgetMs = 3000): Promise<Set<string>> {
		const auth = getTmdbAuth(this.runtimeConfig.tmdbKey);
		if (!auth) return new Set(imdbIds);

		const keyOf = (imdbId: string) => `tmdb_adult_${imdbId}`;
		const cached = await this.cache.getManyWithMetadata(imdbIds.map(keyOf));
		const clean = new Set<string>();
		const due: string[] = [];
		for (const imdbId of imdbIds) {
			const row = cached.get(keyOf(imdbId));
			// An outdated answer stands until the new one is in.
			if (row?.data?.adult === false) clean.add(imdbId);
			const maxAge = row?.data?.adult
				? this.CACHE_DURATIONS.TMDB_ADULT
				: this.CACHE_DURATIONS.TMDB_NOT_ADULT;
			if (!row || this.isCacheExpired(row.updatedAt, maxAge)) due.push(imdbId);
		}

		const checks = Promise.all(
			due.map(async (imdbId) => {
				const adult = await this.checkTmdbAdult(imdbId, auth);
				if (adult === true) clean.delete(imdbId);
				if (adult === false) clean.add(imdbId);
			})
		);
		// Some of the newest titles are always unchecked, and every call waited its whole budget
		// for a few of them. With a page of clean ones, the rest are left for the next
		// call, and so are those whose answer is outdated: TMDB may call them adult by now.
		const overdue = new Set(due);
		const current = [...clean].filter((imdbId) => !overdue.has(imdbId));
		if (current.length >= CLEAN_ENOUGH) return new Set(current);

		let timer: ReturnType<typeof setTimeout> | undefined;
		await Promise.race([
			checks,
			new Promise((resolve) => (timer = setTimeout(resolve, budgetMs))),
		]);
		clearTimeout(timer);
		return new Set(clean);
	}

	private adultChecks = new Map<string, Promise<boolean | null>>();
	private nextAdultCheckAt = 0;

	/**
	 * Asks TMDB about one title and caches the answer; null when it could not say.
	 * Concurrent callers share a check, and checks start `ADULT_CHECK_SPACING_MS`
	 * apart: a 429 would stop every other TMDB call in the app too. A check goes on
	 * after its caller stopped waiting, so a cold page fills up.
	 */
	private checkTmdbAdult(imdbId: string, auth: TmdbAuth): Promise<boolean | null> {
		const running = this.adultChecks.get(imdbId);
		if (running) return running;

		const now = Date.now();
		const startAt = Math.max(now, this.nextAdultCheckAt);
		this.nextAdultCheckAt = startAt + ADULT_CHECK_SPACING_MS;
		const check = (async () => {
			try {
				await new Promise((resolve) => setTimeout(resolve, startAt - now));
				const adult = await this.fetchTmdbAdult(imdbId, auth);
				await this.store(`tmdb_adult_${imdbId}`, 'tmdb_adult', { adult });
				return adult;
			} catch (error) {
				logProviderFailure(`[MetadataCache] Adult check failed for ${imdbId}`, error);
				return null;
			} finally {
				this.adultChecks.delete(imdbId);
			}
		})();
		this.adultChecks.set(imdbId, check);
		return check;
	}

	/** TMDB's own word on whether a title is adult. False for a title it does not have. */
	private async fetchTmdbAdult(imdbId: string, auth: TmdbAuth): Promise<boolean> {
		const get = async (path: string, params: Record<string, string>) =>
			(await this.upstreamGet(tmdbUrl(path, params, auth), tmdbRequestConfig(auth))).data;

		const found = await get(`/find/${imdbId}`, { external_source: 'imdb_id' });
		// An id can have both a film and a show record; either one can be the adult one.
		const records: Array<{ path: string; adult?: boolean; softcore?: boolean }> = [
			...(found.movie_results ?? []).map((m: any) => ({ ...m, path: `/movie/${m.id}` })),
			...(found.tv_results ?? []).map((t: any) => ({ ...t, path: `/tv/${t.id}` })),
		];
		if (records.some((record) => record.adult || record.softcore)) return true;

		for (const { path } of records) {
			const details = await get(path, { append_to_response: 'keywords' });
			// A film's keywords come under `keywords`, a show's under `results`.
			const keywords = details.keywords?.keywords ?? details.keywords?.results;
			if (!Array.isArray(keywords)) throw new Error(`TMDB sent no keywords for ${path}`);
			if (details.adult || details.softcore) return true;
			if (keywords.some(({ name }) => ADULT_KEYWORDS.has(name))) return true;
		}
		return false;
	}

	/**
	 * Get TMDB movie info with caching. A film's page settles once it has been
	 * out a while; a recent or upcoming one keeps changing (release dates, art).
	 */
	async getTmdbMovieInfo(tmdbId: string | number, appendToResponse?: string): Promise<any> {
		const auth = this.requireTmdbAuth();
		const url = tmdbUrl(
			`/movie/${tmdbId}`,
			appendToResponse ? { append_to_response: appendToResponse } : {},
			auth
		);
		const cacheKey = appendToResponse
			? `tmdb_movie_${tmdbId}_${appendToResponse}`
			: `tmdb_movie_${tmdbId}`;
		return this.fetchWithCache(
			url,
			cacheKey,
			'tmdb_movie',
			tmdbRequestConfig(auth),
			this.freshnessMaxAge(tmdbMovieReleaseSignals, this.CACHE_DURATIONS.MOVIE)
		);
	}

	/**
	 * Get TMDB TV info with caching
	 */
	async getTmdbTvInfo(tmdbId: string | number, appendToResponse?: string): Promise<any> {
		const auth = this.requireTmdbAuth();
		const url = tmdbUrl(
			`/tv/${tmdbId}`,
			appendToResponse ? { append_to_response: appendToResponse } : {},
			auth
		);
		const cacheKey = appendToResponse
			? `tmdb_tv_${tmdbId}_${appendToResponse}`
			: `tmdb_tv_${tmdbId}`;
		// The payload names the next episode and the status, so an airing show's
		// row lives hours and an ended one's a week.
		return this.fetchWithCache(
			url,
			cacheKey,
			'tmdb_tv',
			tmdbRequestConfig(auth),
			this.freshnessMaxAge(tmdbTvReleaseSignals, this.CACHE_DURATIONS.TV_SERIES)
		);
	}

	async getTmdbExternalIds(tmdbId: string | number, mediaType: 'movie' | 'tv'): Promise<any> {
		const auth = this.requireTmdbAuth();
		const url = tmdbUrl(`/${mediaType}/${tmdbId}/external_ids`, {}, auth);
		const cacheKey = `tmdb_external_ids_${mediaType}_${tmdbId}`;
		// An id-to-id mapping does not go stale, so one with an IMDb id is permanent. One
		// without is asked again after a week: unreleased titles get their IMDb id later.
		return this.fetchWithCache(
			url,
			cacheKey,
			'tmdb_external_ids',
			tmdbRequestConfig(auth),
			(cached: any) => (cached?.imdb_id ? 0 : this.CACHE_DURATIONS.ID_MAPPING_MISS)
		);
	}

	/**
	 * A TMDB v3 read as TMDB answers it, for the sponsor metadata API's season
	 * lists, episodes and searches (`services/metadata`). `path` and `params` are
	 * DMM's own, never a caller's. A season's episode list gains episodes while it airs,
	 * so it lives as long as an airing show's row; a search an hour.
	 */
	private tvdbToken: Promise<string> | null = null;

	/**
	 * A TheTVDB v4 GET (`series/80552/episodes/default?page=0`), cached as TMDB's season lists
	 * are; null without `TVDB_API_KEY`. Placement reads a show's episodes in TVDB's order, which
	 * releases number by, where TMDB's list may differ.
	 */
	async getTvdb(path: string): Promise<any | null> {
		const apikey = process.env.TVDB_API_KEY;
		if (!apikey) return null;
		// a login's token lasts a month; a refused request logs in again next time
		this.tvdbToken ??= axios
			.post(
				'https://api4.thetvdb.com/v4/login',
				{ apikey },
				{ timeout: MetadataCacheService.REQUEST_TIMEOUT_MS }
			)
			.then((response) => String(response.data?.data?.token ?? ''));
		try {
			const token = await this.tvdbToken;
			return await this.fetchWithCache(
				`https://api4.thetvdb.com/v4/${path}`,
				`tvdb_${path}`,
				'tvdb',
				{ headers: { Authorization: `Bearer ${token}` } },
				path.startsWith('search/')
					? this.CACHE_DURATIONS.ID_MAPPING
					: this.episodesMaxAge(this.CACHE_DURATIONS.SETTLED_EPISODES)
			);
		} catch (error) {
			this.tvdbToken = null;
			scrubRequestError(error);
			// a failed login's body is the key itself
			const config = (error as { config?: { data?: unknown } } | null)?.config;
			if (config) config.data = undefined;
			throw error;
		}
	}

	private episodeIdsAsked = new Map<
		string,
		{ part: string; resolve: (ids: any) => void; reject: (error: unknown) => void }[]
	>();

	/**
	 * TMDB's external ids of an episode (`tv/{id}/season/{n}/episode/{e}/external_ids`), null where
	 * it has no such episode. Those asked for in one turn are read together, and the ones not cached
	 * asked of TMDB twenty to a request: placement asked for each apart, 611 of its 3,700 provider
	 * requests in an hour (2026-12-24), a long show's by the hundred at once.
	 */
	async getTmdbEpisodeIds(tmdbId: number, season: number, episode: number): Promise<any | null> {
		this.requireTmdbAuth();
		try {
			return await new Promise((resolve, reject) => {
				const show = String(tmdbId);
				const waiting = this.episodeIdsAsked.get(show);
				const ask = {
					part: `season/${season}/episode/${episode}/external_ids`,
					resolve,
					reject,
				};
				if (waiting) {
					waiting.push(ask);
					return;
				}
				this.episodeIdsAsked.set(show, [ask]);
				setImmediate(() => {
					const asked = this.episodeIdsAsked.get(show)!;
					this.episodeIdsAsked.delete(show);
					void this.readEpisodeIds(show, [...new Set(asked.map(({ part }) => part))]).then(
						(read) =>
							asked.forEach((one) => {
								const answer = read.get(one.part);
								if (answer && 'error' in answer) one.reject(answer.error);
								else one.resolve(answer?.ids ?? null);
							}),
						(error) => asked.forEach((one) => one.reject(error))
					);
				});
			});
		} catch (error) {
			if (error instanceof ProviderCooldownError) noteProviderGap(error.retryAfterMs);
			throw error;
		}
	}

	/** Each part's ids, or the error TMDB's request for them ended in where no older answer is held. */
	private async readEpisodeIds(
		show: string,
		parts: string[]
	): Promise<Map<string, { ids: any } | { error: unknown }>> {
		const auth = this.requireTmdbAuth();
		const keyOf = (part: string) => `tmdb_api_tv/${show}/${part}`;
		const held = await this.cache.getManyWithMetadata(parts.map(keyOf)).catch((error) => {
			console.error('[MetadataCache] Failed to read episode ids', error);
			return new Map<string, { data: any; updatedAt: Date }>();
		});
		const out = new Map<string, { ids: any } | { error: unknown }>();
		const due: string[] = [];
		for (const part of parts) {
			const row = held.get(keyOf(part));
			if (row) out.set(part, { ids: row.data });
			if (!row || this.isCacheExpired(row.updatedAt, this.CACHE_DURATIONS.ID_MAPPING))
				due.push(part);
		}
		for (let at = 0; at < due.length; at += TMDB_APPENDS) {
			const chunk = due.slice(at, at + TMDB_APPENDS);
			try {
				const { data } = await this.upstreamGet(
					tmdbUrl(`/tv/${show}`, { append_to_response: chunk.join(',') }, auth),
					tmdbRequestConfig(auth)
				);
				// an episode TMDB does not have is left out of its answer
				const found = chunk.filter((part) => data?.[part]);
				for (const part of found) out.set(part, { ids: data[part] });
				await Promise.all(
					found.map((part) => this.store(keyOf(part), 'tmdb_api', data[part]))
				);
			} catch (error) {
				logProviderFailure(
					`[MetadataCache] Fetch failed for ${chunk.length} episodes' ids of tv/${show}`,
					error
				);
				for (const part of chunk) if (!out.has(part)) out.set(part, { error });
			}
		}
		return out;
	}

	async getTmdbPassthrough(path: string, params: Record<string, string>): Promise<any> {
		const auth = this.requireTmdbAuth();
		const query = Object.keys(params)
			.sort()
			.map((key) => `${key}=${params[key]}`)
			.join('&');
		const cacheKey = `tmdb_api_${path}${query ? `?${query}` : ''}`;
		const maxAge: MaxAge = path.startsWith('search/')
			? this.CACHE_DURATIONS.SEARCH
			: path.startsWith('find/')
				? this.CACHE_DURATIONS.ID_MAPPING
				: /^tv\/\d+\/season\/|^tv\/(\d+\/episode_groups|episode_group\/)/.test(path)
					? /^tv\/\d+\/season\/\d+$/.test(path)
						? this.episodesMaxAge(this.CACHE_DURATIONS.TV_SERIES)
						: this.CACHE_DURATIONS.EPISODE_SCHEDULE
					: /^tv\/\d+$/.test(path)
						? this.freshnessMaxAge(tmdbTvReleaseSignals, this.CACHE_DURATIONS.TV_SERIES)
						: /^movie\/\d+$/.test(path)
							? this.freshnessMaxAge(
									tmdbMovieReleaseSignals,
									this.CACHE_DURATIONS.MOVIE
								)
							: this.CACHE_DURATIONS.ID_MAPPING;
		return this.fetchWithCache(
			tmdbUrl(`/${path}`, params, auth),
			cacheKey,
			'tmdb_api',
			tmdbRequestConfig(auth),
			maxAge
		);
	}

	/**
	 * Get Trakt trending with caching (short cache for trending data)
	 */
	async getTraktTrending(
		type: 'movies' | 'shows',
		genre?: string,
		limit: number = 20
	): Promise<any> {
		const clientId = process.env.TRAKT_CLIENT_ID || this.runtimeConfig.traktClientId;
		if (!clientId) {
			throw new Error('TRAKT_CLIENT_ID environment variable is not set');
		}

		const url = `https://api.trakt.tv/${type}/trending?genres=${genre || ''}&limit=${limit}`;
		const cacheKey = `trakt_trending_${type}_${genre || 'all'}_${limit}`;

		const config: AxiosRequestConfig = {
			headers: {
				'Content-Type': 'application/json',
				'trakt-api-version': '2',
				'trakt-api-key': clientId,
			},
		};

		return this.fetchWithCache(
			url,
			cacheKey,
			'trakt_trending',
			config,
			this.CACHE_DURATIONS.TRENDING
		);
	}

	/**
	 * Get Trakt popular with caching
	 */
	async getTraktPopular(
		type: 'movies' | 'shows',
		genre?: string,
		limit: number = 20
	): Promise<any> {
		const clientId = process.env.TRAKT_CLIENT_ID || this.runtimeConfig.traktClientId;
		if (!clientId) {
			throw new Error('TRAKT_CLIENT_ID environment variable is not set');
		}

		const url = `https://api.trakt.tv/${type}/popular?genres=${genre || ''}&limit=${limit}`;
		const cacheKey = `trakt_popular_${type}_${genre || 'all'}_${limit}`;

		const config: AxiosRequestConfig = {
			headers: {
				'Content-Type': 'application/json',
				'trakt-api-version': '2',
				'trakt-api-key': clientId,
			},
		};

		return this.fetchWithCache(
			url,
			cacheKey,
			'trakt_popular',
			config,
			this.CACHE_DURATIONS.POPULAR
		);
	}

	/**
	 * Get Trakt next/last episode for a show with caching
	 */
	async getTraktShowEpisode(
		showId: string,
		which: 'next_episode' | 'last_episode'
	): Promise<any | null> {
		const clientId = process.env.TRAKT_CLIENT_ID || this.runtimeConfig.traktClientId;
		if (!clientId) return null;

		const url = `https://api.trakt.tv/shows/${showId}/${which}?extended=full`;
		const cacheKey = `trakt_${which}_${showId}`;

		const config: AxiosRequestConfig = {
			headers: {
				'Content-Type': 'application/json',
				'trakt-api-version': '2',
				'trakt-api-key': clientId,
			},
			validateStatus: (status: number) => status === 200 || status === 204,
		};

		// The schedule says nothing about which title a show is, so a cooldown
		// here does not make a resolve incomplete (no `noteProviderGap`).
		let cached: { data: unknown; updatedAt: Date } | null = null;
		try {
			cached = await this.cache.getWithMetadata(cacheKey);
			if (
				cached &&
				!this.isCacheExpired(cached.updatedAt, this.CACHE_DURATIONS.EPISODE_SCHEDULE)
			) {
				return cached.data;
			}

			const response = await this.upstreamGet(url, config);
			if (response.status === 204 || !response.data) {
				await this.cache.set(cacheKey, `trakt_${which}`, null);
				return null;
			}

			await this.cache.set(cacheKey, `trakt_${which}`, response.data);
			return response.data;
		} catch (error) {
			logProviderFailure(
				`[MetadataCache] Failed to fetch Trakt ${which} for ${showId}`,
				error
			);
			return cached ? (cached.data ?? null) : null;
		}
	}

	/**
	 * Trakt's season list for a show, or null when Trakt is unconfigured, does not
	 * know the id, or is unreachable with nothing cached. Show pages fall back to
	 * the other providers rather than failing on Trakt.
	 */
	async getTraktShowSeasons(showId: string): Promise<any[] | null> {
		const clientId = this.traktClientId;
		if (!clientId) return null;

		const url = `https://api.trakt.tv/shows/${encodeURIComponent(showId)}/seasons?extended=full`;
		try {
			// Season counts do not say which title a show is: a cooldown gap here
			// is kept out of any resolve this runs under.
			const { result: data } = await trackProviderGaps(() =>
				this.fetchWithCache<any>(
					url,
					`trakt_seasons_${showId}`,
					'trakt_seasons',
					{
						headers: this.traktHeaders(clientId),
						// An unknown id is an answer, not an outage, and is cached as one.
						validateStatus: (status: number) => status === 200 || status === 404,
					},
					this.freshnessMaxAge(traktSeasonsReleaseSignals, this.CACHE_DURATIONS.TV_SERIES)
				)
			);
			return Array.isArray(data) ? data : null;
		} catch (error) {
			logProviderFailure(
				`[MetadataCache] Failed to fetch Trakt seasons for ${showId}`,
				error
			);
			return null;
		}
	}

	/**
	 * TVmaze's show for an IMDb id, with its seasons and its next and previous
	 * episodes embedded, or null.
	 *
	 * TVmaze answers a lookup with a redirect to `/shows/{id}` that drops any
	 * `embed` parameter, so the id is resolved and cached on its own first. A
	 * miss is cached too: TVmaze has no entry for most of the long tail, and
	 * without that every page view for one of them would spend a lookup against
	 * the per-IP limit every DMM user shares.
	 */
	async getTvmazeShow(imdbId: string): Promise<any | null> {
		try {
			const tvmazeId = await this.getTvmazeIdForImdb(imdbId);
			if (!tvmazeId) return null;

			const url = `${MetadataCacheService.TVMAZE_BASE}/shows/${tvmazeId}?embed[]=seasons&embed[]=nextepisode&embed[]=previousepisode`;
			const cacheKey = `tvmaze_show_${tvmazeId}`;
			const cached = await this.cache.getWithMetadata(cacheKey);
			const maxAge = metadataMaxAge(
				tvmazeReleaseSignals(cached?.data),
				this.CACHE_DURATIONS.TV_SERIES
			);
			if (cached && !this.isCacheExpired(cached.updatedAt, maxAge)) {
				return cached.data;
			}

			try {
				const response = await this.upstreamGet(url);
				const slim = slimTvmazeShow(response.data);
				await this.store(cacheKey, 'tvmaze_show', slim);
				return slim;
			} catch (error) {
				if (cached) {
					logProviderFailure(
						`[MetadataCache] Refetch failed for ${cacheKey}, serving stale`,
						error
					);
					return cached.data;
				}
				throw error;
			}
		} catch (error) {
			// TVmaze votes on a show's year and names, so going without it is a gap.
			if (error instanceof ProviderCooldownError) noteProviderGap(error.retryAfterMs);
			logProviderFailure(`[MetadataCache] Failed to fetch TVmaze show for ${imdbId}`, error);
			return null;
		}
	}

	private async getTvmazeIdForImdb(imdbId: string): Promise<number | null> {
		const cacheKey = `tvmaze_lookup_${imdbId}`;
		const cached = await this.cache.getWithMetadata(cacheKey);
		if (cached) {
			const id = (cached.data as { id?: number | null } | null)?.id ?? null;
			const maxAge = id
				? this.CACHE_DURATIONS.ID_MAPPING
				: this.CACHE_DURATIONS.ID_MAPPING_MISS;
			if (!this.isCacheExpired(cached.updatedAt, maxAge)) return id;
		}

		const response = await this.upstreamGet(
			`${MetadataCacheService.TVMAZE_BASE}/lookup/shows?imdb=${encodeURIComponent(imdbId)}`,
			{ validateStatus: (status: number) => status === 200 || status === 404 }
		);
		const id =
			response.status === 200 && typeof response.data?.id === 'number'
				? response.data.id
				: null;
		await this.store(cacheKey, 'tvmaze_lookup', { id });
		return id;
	}

	/**
	 * Trakt's best person match for a name, cached: a show-details page asks this
	 * for up to fifteen cast members at once.
	 */
	async searchTraktPerson(name: string): Promise<any | null> {
		const clientId = this.traktClientId;
		if (!clientId) return null;
		const url = `https://api.trakt.tv/search/person?query=${encodeURIComponent(name)}`;
		const data = await this.fetchWithCache<any[]>(
			url,
			`trakt_search_person_${name}`,
			'trakt_search_person',
			{ headers: this.traktHeaders(clientId) },
			this.CACHE_DURATIONS.PERSON
		);
		return Array.isArray(data) ? (data[0]?.person ?? null) : null;
	}

	/**
	 * Trakt's summary of a movie or show (`extended=full`), or null when Trakt
	 * is unconfigured, does not know the id, or is unreachable with nothing cached.
	 */
	async getTraktSummary(type: 'movies' | 'shows', id: string): Promise<any | null> {
		const clientId = this.traktClientId;
		if (!clientId) return null;
		try {
			const data = await this.fetchWithCache<any>(
				`https://api.trakt.tv/${type}/${encodeURIComponent(id)}?extended=full`,
				`trakt_summary_${type}_${id}`,
				'trakt_summary',
				{
					headers: this.traktHeaders(clientId),
					validateStatus: (status: number) => status === 200 || status === 404,
				},
				this.freshnessMaxAge(
					traktSummaryReleaseSignals,
					type === 'movies' ? this.CACHE_DURATIONS.MOVIE : this.CACHE_DURATIONS.TV_SERIES
				)
			);
			return data && typeof data === 'object' && data.ids ? data : null;
		} catch (error) {
			logProviderFailure(
				`[MetadataCache] Failed to fetch Trakt ${type} summary for ${id}`,
				error
			);
			return null;
		}
	}

	/**
	 * TMDB title search, for resolving a release name to an id. Cached a day:
	 * the same parsed titles arrive again and again from the uploaders.
	 */
	async searchTmdbTitles(kind: 'movie' | 'tv', query: string, year?: number): Promise<any> {
		const auth = this.requireTmdbAuth();
		const params: Record<string, string> = { query };
		if (year) params[kind === 'movie' ? 'year' : 'first_air_date_year'] = String(year);
		return this.fetchWithCache(
			tmdbUrl(`/search/${kind}`, params, auth),
			`tmdb_search_${kind}_${query.toLowerCase()}_${year ?? ''}`,
			'tmdb_search',
			tmdbRequestConfig(auth),
			this.CACHE_DURATIONS.TOP_LISTS
		);
	}

	/** Trakt title search with an optional year; see `searchTmdbTitles`. */
	async searchTraktTitles(
		kind: 'movie' | 'show',
		query: string,
		year?: number
	): Promise<any[] | null> {
		const clientId = this.traktClientId;
		if (!clientId) return null;
		const url = `https://api.trakt.tv/search/${kind}?query=${encodeURIComponent(query)}${year ? `&years=${year}` : ''}`;
		const data = await this.fetchWithCache<any[]>(
			url,
			`trakt_search_${kind}_${query.toLowerCase()}_${year ?? ''}`,
			'trakt_search',
			{ headers: this.traktHeaders(clientId) },
			this.CACHE_DURATIONS.TOP_LISTS
		);
		return Array.isArray(data) ? data : null;
	}

	/**
	 * OMDb's exact-title lookup. Its year filter is the US release year, so no
	 * year is sent; the resolver checks the year against the canonical record.
	 */
	async getOmdbByTitle(title: string, type: 'movie' | 'series'): Promise<any | null> {
		const omdbKey = process.env.OMDB_KEY || this.runtimeConfig.omdbKey;
		if (!omdbKey) return null;
		const data = await this.fetchWithCache<any>(
			`https://www.omdbapi.com/?t=${encodeURIComponent(title)}&type=${type}&apikey=${omdbKey}`,
			`omdb_title_${type}_${title.toLowerCase()}`,
			'omdb_title',
			undefined,
			this.CACHE_DURATIONS.TOP_LISTS
		);
		return data?.Response === 'True' ? data : null;
	}

	/**
	 * Search Trakt with caching
	 */
	async searchTrakt(query: string, type?: 'movie' | 'show'): Promise<any> {
		const clientId = process.env.TRAKT_CLIENT_ID || this.runtimeConfig.traktClientId;
		if (!clientId) {
			throw new Error('TRAKT_CLIENT_ID environment variable is not set');
		}

		const typeParam = type ? type : 'movie,show';
		const url = `https://api.trakt.tv/search/${typeParam}?query=${encodeURIComponent(query)}`;
		const cacheKey = `trakt_search_${query}_${typeParam}`;

		const config: AxiosRequestConfig = {
			headers: {
				'Content-Type': 'application/json',
				'trakt-api-version': '2',
				'trakt-api-key': clientId,
			},
		};

		return this.fetchWithCache(
			url,
			cacheKey,
			'trakt_search',
			config,
			this.CACHE_DURATIONS.SEARCH
		);
	}
}

/**
 * The fields of a TVmaze show DMM reads. The full payload repeats every season's
 * network, images and links, and the cache table is read whole.
 */
function slimTvmazeShow(data: any) {
	if (!data || typeof data !== 'object') return data;
	const embedded = data._embedded ?? {};
	const pickEpisode = (episode: any) =>
		episode
			? {
					season: episode.season,
					number: episode.number,
					name: episode.name,
					airdate: episode.airdate,
					airstamp: episode.airstamp,
				}
			: undefined;
	return {
		id: data.id,
		name: data.name,
		status: data.status,
		premiered: data.premiered,
		ended: data.ended,
		externals: data.externals,
		_embedded: {
			seasons: Array.isArray(embedded.seasons)
				? embedded.seasons.map((season: any) => ({
						number: season?.number,
						episodeOrder: season?.episodeOrder,
						premiereDate: season?.premiereDate,
						endDate: season?.endDate,
					}))
				: [],
			nextepisode: pickEpisode(embedded.nextepisode),
			previousepisode: pickEpisode(embedded.previousepisode),
		},
	};
}

// Create singleton instance
let metadataCacheInstance: MetadataCacheService | null = null;

export function getMetadataCache(): MetadataCacheService {
	if (!metadataCacheInstance) {
		metadataCacheInstance = new MetadataCacheService();
	}
	return metadataCacheInstance;
}
