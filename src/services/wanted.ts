import type { WantedItemRow } from '@/services/database/wantedItems';
import { TMDB_TV_APPEND } from '@/services/metadata';
import { getMetadataCache } from '@/services/metadataCache';
import type { WantedHints } from '@/services/wantedHints';
import { firstUnairedEpisode } from '@/utils/tvEpisodes';

/** One season of a wanted show as zurg reads it: the episodes aired so far. */
export interface WantedSeason {
	season: number;
	episodes: number[];
	/** Episodes of this season are still to air, so no pack covers it yet. */
	airing?: boolean;
	/**
	 * The day the last of `episodes` aired, as 2006-01-02, when it is the newest
	 * episode the show has aired: zurg searches for it every few minutes in the
	 * hours after, when it is posted.
	 */
	aired?: string;
	/**
	 * Beside `aired`: when that episode went out, as RFC 3339 in UTC, from
	 * TVmaze's airstamp, else the start of the next UTC day. A US evening
	 * episode airs early the next day in UTC, which `aired` read as midnight misses.
	 */
	airedAt?: string;
}

/** A wanted title as `/api/sponsor/wanted` answers it. See docs/sponsor-api.md. */
export interface WantedForZurg extends WantedHints {
	id: string;
	kind: 'movie' | 'show';
	title: string;
	imdb: string;
	/** The release or first-air year, which tells same-named titles apart. */
	year?: number;
	tmdb?: number;
	tvdb?: number;
	/**
	 * Films only: every title TMDB knows the film by, its original title,
	 * alternatives and translations, so zurg can refuse a release an indexer
	 * filed under this IMDb id that names another film. Absent when TMDB could
	 * not be asked.
	 */
	titles?: string[];
	/**
	 * Films only: the first day it could be had at home, as 2006-01-02 (see
	 * homeRelease), so zurg searches as it comes out rather than up to a week later.
	 */
	released?: string;
	/** Films only: TMDB's runtime in minutes, absent when TMDB has none. */
	runtime?: number;
	/** Shows only. Empty while TMDB knows nothing aired, which zurg reads as nothing to do yet. */
	seasons?: WantedSeason[];
	/**
	 * Films only: zurg fetched it and wants a better release, so it stays listed
	 * with what zurg holds and the resolution it wants. Echoed from zurg's last
	 * acknowledgement.
	 */
	upgrade?: { grab: string; resolution: string; to: string };
	/**
	 * Films only: when a post last named the film on DMM's Newznab upstreams, as
	 * ISO 8601, so zurg searches again after it; absent when none was seen.
	 * Read on every poll, never reused.
	 */
	posted?: string;
	/**
	 * Films only, when zurg asked for `?bands=`: what it holds at each of those
	 * resolutions it fetched already, with `to` while it wants a better copy there.
	 */
	bands?: Record<string, { grab: string; resolution: string; to?: string }>;
	/**
	 * Releases the sponsor picked for zurg to grab as they are, each with the URL
	 * of its NZB; absent when none. A film holds one, a show one per episode.
	 */
	pins?: {
		id: string;
		release: string;
		nzb: string;
		size: number;
		season?: number;
		episode?: number;
	}[];
}

/**
 * The aired episodes of each regular season of a TMDB show, numbered as TMDB
 * numbers them. Specials (season 0) are left out, as zurg's acquisition does.
 * `only` keeps just those season numbers; `except` leaves those out.
 */
export function airedSeasons(
	show: any,
	only: number[] | null,
	except: number[] = []
): WantedSeason[] {
	const out: WantedSeason[] = [];
	for (const s of Array.isArray(show?.seasons) ? show.seasons : []) {
		const season = s?.season_number;
		const count = s?.episode_count;
		if (!Number.isInteger(season) || season < 1 || !Number.isInteger(count) || count < 1)
			continue;
		if ((only && !only.includes(season)) || except.includes(season)) continue;
		const unaired = firstUnairedEpisode(
			season,
			show.next_episode_to_air,
			show.last_episode_to_air
		);
		const last = unaired === null ? count : Math.min(count, unaired - 1);
		if (last < 1) continue;
		const newest = show.last_episode_to_air;
		const aired =
			newest?.season_number === season && newest?.episode_number === last
				? day(newest.air_date)
				: undefined;
		out.push({
			season,
			episodes: Array.from({ length: last }, (_, i) => i + 1),
			...(last < count ? { airing: true } : {}),
			...(aired ? { aired } : {}),
		});
	}
	return out;
}

const DAY_MS = 24 * 60 * 60_000;
/** zurg's fast searches end 48 h after an airing; past a week the day alone does. */
const TVMAZE_AIRED_WITHIN_MS = 7 * DAY_MS;

/**
 * When the episode a show aired on `aired` went out: TVmaze's airstamp for that
 * day's episode (its previous one, or its next while the cached show predates
 * the airing), else the start of the next UTC day.
 */
function airedAt(aired: string, tvmaze: any): string {
	const { previousepisode, nextepisode } = tvmaze?._embedded ?? {};
	const episode = [previousepisode, nextepisode].find((e) => e?.airdate === aired);
	const at = Date.parse(episode?.airstamp ?? '');
	return new Date(Number.isFinite(at) ? at : Date.parse(aired) + DAY_MS).toISOString();
}

/** A TMDB episode reference: a season and an episode number, and its date when it has one. */
type TmdbEpisode = { season_number: number; episode_number: number; air_date?: string | null };

const isEpisode = (e: any): e is TmdbEpisode =>
	Number.isInteger(e?.season_number) && Number.isInteger(e?.episode_number);

/**
 * `show` with `next_episode_to_air` moved past the episodes that went out by `now`.
 *
 * TMDB keeps naming an episode next for hours after the day it is dated ends (The
 * Rings of Power's S03E07, dated 2026-11-25, was still next at 14:24 UTC that day),
 * and DMM's cache keeps that row for hours more. Read as it stands, South Park's
 * season 29 stayed 1-5 after S29E06 aired, and zurg never searched for it. An
 * episode is out by the rule `airedAt` dates it with: TVmaze's airstamp for that
 * day, else the start of the next UTC day. The episodes after it come from the
 * season's episode list, which dates each one: The Rings of Power puts out two at
 * once. Without that list, the one TMDB names is still counted.
 */
async function outBy(
	show: any,
	tmdb: number,
	imdbId: string,
	now: number
): Promise<{ show: any; tvmaze?: any }> {
	const next = show?.next_episode_to_air;
	const dated = isEpisode(next) ? day(next.air_date) : undefined;
	// TVmaze is not asked about an episode dated after today
	if (!dated || Date.parse(dated) > now) return { show };
	const cache = getMetadataCache();
	const tvmaze = await cache.getTvmazeShow(imdbId);
	const out = (e: any) => {
		const d = isEpisode(e) ? day(e.air_date) : undefined;
		return !!d && Date.parse(airedAt(d, tvmaze)) <= now;
	};
	if (!out(next)) return { show, tvmaze };
	let last: TmdbEpisode = next;
	let upcoming: TmdbEpisode | null = null;
	try {
		const list = await cache.getTmdbPassthrough(`tv/${tmdb}/season/${next.season_number}`, {});
		const later = (Array.isArray(list?.episodes) ? list.episodes : [])
			.filter((e: any) => isEpisode(e) && e.episode_number > next.episode_number)
			.sort((a: TmdbEpisode, b: TmdbEpisode) => a.episode_number - b.episode_number);
		for (const e of later) {
			if (!out(e)) {
				upcoming = e;
				break;
			}
			last = e;
		}
	} catch {
		// the one TMDB names is out; the ones after it wait for a fresh row
	}
	return {
		show: { ...show, last_episode_to_air: last, next_episode_to_air: upcoming },
		tvmaze,
	};
}

/** A TMDB date or timestamp as 2006-01-02, or undefined. */
function day(value: unknown): string | undefined {
	const d = typeof value === 'string' ? value.slice(0, 10) : '';
	return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
}

/**
 * TMDB's release types a film can be had at home from: digital, physical, TV.
 * Not the cinema's (3) or a premiere's (1): a WEB-DL is posted when the digital
 * release comes out, and Mallari (2023) came out in cinemas six months before it.
 */
const HOME_RELEASE_TYPES = new Set([4, 5, 6]);

/** A film's earliest digital, physical or TV release anywhere, as 2006-01-02. */
export function homeRelease(info: any): string | undefined {
	let first: string | undefined;
	for (const country of info?.release_dates?.results ?? []) {
		for (const r of country?.release_dates ?? []) {
			const d = HOME_RELEASE_TYPES.has(r?.type) ? day(r?.release_date) : undefined;
			if (d && (!first || d < first)) first = d;
		}
	}
	return first;
}

/**
 * What zurg needs to fetch a wanted title: its ids, and for a show the episodes
 * aired so far in the seasons wanted. Read from TMDB through DMM's metadata cache,
 * so zurg asks one endpoint and an airing show's new episodes appear within the
 * cache's few hours. A title TMDB does not know still goes out with its IMDb id,
 * which zurg's indexer searches take on their own.
 */
export async function resolveWanted(row: WantedItemRow, now = Date.now()): Promise<WantedForZurg> {
	return (await lookUp(row, now)).resolved;
}

/** `settled` is false when TMDB could not be asked, so the answer is not worth keeping. */
async function lookUp(
	row: WantedItemRow,
	now: number
): Promise<{ resolved: WantedForZurg; settled: boolean }> {
	const base: WantedForZurg = { id: row.id, kind: row.kind, title: row.title, imdb: row.imdbId };
	const cache = getMetadataCache();
	let found: any = null;
	try {
		found = await cache.searchTmdbByImdb(row.imdbId);
	} catch {
		// TMDB unreachable: the IMDb id alone, and seasons left out rather than empty
		return { resolved: base, settled: false };
	}
	const year = (date: unknown) => {
		const y = typeof date === 'string' ? Number.parseInt(date.slice(0, 4), 10) : NaN;
		return Number.isInteger(y) && y > 1800 ? { year: y } : {};
	};
	if (row.kind === 'movie') {
		const movie = found?.movie_results?.[0];
		if (typeof movie?.id !== 'number') return { resolved: base, settled: true };
		const resolved = { ...base, ...year(movie.release_date), tmdb: movie.id };
		try {
			const info = await cache.getTmdbMovieInfo(
				movie.id,
				'alternative_titles,translations,release_dates'
			);
			const released = homeRelease(info);
			const runtime =
				Number.isInteger(info?.runtime) && info.runtime > 0 ? info.runtime : undefined;
			return {
				resolved: {
					...resolved,
					titles: filmTitles(info),
					...(released ? { released } : {}),
					...(runtime ? { runtime } : {}),
				},
				settled: true,
			};
		} catch {
			return { resolved, settled: false };
		}
	}
	const tmdb = found?.tv_results?.[0]?.id;
	if (typeof tmdb !== 'number') return { resolved: base, settled: true };
	let show: any = null;
	try {
		show = await cache.getTmdbTvInfo(tmdb, TMDB_TV_APPEND);
	} catch {
		return { resolved: { ...base, tmdb }, settled: false };
	}
	const tvdb = show?.external_ids?.tvdb_id;
	const caught = await outBy(show, tmdb, row.imdbId, now);
	const seasons = airedSeasons(caught.show, row.seasons, row.except);
	const newest = seasons.find((s) => s.aired);
	if (newest?.aired) {
		const recent = now - Date.parse(newest.aired) < TVMAZE_AIRED_WITHIN_MS;
		newest.airedAt = airedAt(
			newest.aired,
			recent ? (caught.tvmaze ?? (await cache.getTvmazeShow(row.imdbId))) : null
		);
	}
	return {
		resolved: {
			...base,
			...year(show?.first_air_date ?? found.tv_results[0].first_air_date),
			tmdb,
			...(typeof tvdb === 'number' ? { tvdb } : {}),
			seasons,
		},
		settled: true,
	};
}

/** A film's titles as TMDB lists them, each once. */
export function filmTitles(info: any): string[] {
	const titles = [
		info?.title,
		info?.original_title,
		...(info?.alternative_titles?.titles ?? []).map((t: any) => t?.title),
		...(info?.translations?.translations ?? []).map((t: any) => t?.data?.title),
	];
	return [...new Set(titles.filter((t): t is string => typeof t === 'string' && !!t.trim()))];
}

/**
 * How long a title's resolution is reused. zurg reads the whole list every
 * minute, and a list imported from Radarr holds over a thousand titles, each a
 * metadata-cache read: 28 to 53 s a poll against zurg's 60 s timeout
 * (2026-10-25). Half an hour is well inside the hours an airing show's new
 * episodes take to reach the metadata cache anyway.
 */
const RESOLVED_FOR_MS = 30 * 60_000;
const resolvedTitles = new Map<string, { until: number; resolved: Omit<WantedForZurg, 'id'> }>();

/** `resolveWanted`, reused for RESOLVED_FOR_MS across polls and sponsors. */
export async function resolveWantedReused(
	row: WantedItemRow,
	now = Date.now()
): Promise<WantedForZurg> {
	const key = `${row.kind}:${row.imdbId}:${row.seasons?.join(',') ?? '*'}:${row.except?.join(',') ?? ''}:${row.title}`;
	const hit = resolvedTitles.get(key);
	if (hit && hit.until > now) return { id: row.id, ...hit.resolved };
	const { resolved, settled } = await lookUp(row, now);
	if (settled) {
		// ponytail: drops everything at the bound instead of evicting the oldest; fine while lists stay this size
		if (resolvedTitles.size >= 50_000) resolvedTitles.clear();
		const { id: _id, ...rest } = resolved;
		resolvedTitles.set(key, { until: now + RESOLVED_FOR_MS, resolved: rest });
	}
	return resolved;
}

/**
 * The seasons of wanted shows TMDB has no aired episodes in, which is how this
 * list numbers them. Sonarr numbers by TheTVDB, which splits long anime into
 * more seasons: of fun's Sonarr import on 2026-10-25, 52 of 155 seasons in 15
 * shows (Detective Conan 5-34, Bleach 3-16). Shows TMDB could not be asked about
 * are left out rather than counted.
 */
export async function seasonsTmdbLacks(
	shows: { imdbId: string; title: string; seasons: number[] | null }[]
): Promise<{ title: string; seasons: number[] }[]> {
	const out: { title: string; seasons: number[] }[] = [];
	for (let i = 0; i < shows.length; i += 10) {
		const batch = shows.slice(i, i + 10).filter((show) => show.seasons?.length);
		const resolved = await Promise.all(
			batch.map((show) =>
				resolveWantedReused({
					id: '',
					imdbId: show.imdbId,
					kind: 'show',
					title: show.title,
					seasons: show.seasons,
					createdAt: new Date(0),
					fulfilledAt: null,
					fulfilled: null,
					lastPolledAt: null,
				})
			)
		);
		batch.forEach((show, j) => {
			const aired = resolved[j].seasons;
			if (!aired) return;
			const lacking = show.seasons!.filter((s) => !aired.some((a) => a.season === s));
			if (lacking.length) out.push({ title: show.title, seasons: lacking });
		});
	}
	return out;
}
