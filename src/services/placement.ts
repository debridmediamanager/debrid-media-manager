/**
 * What each release of a sponsor's library is and where its files go on TMDB, for
 * `/api/sponsor/place`: the release's movie or show (an IMDb id the caller knows, else
 * content-identifier's answer for its name), then each file's TMDB season and episode by the
 * rules in `@/utils/episodePlacement`. Every provider answer comes from DMM's caches.
 */
import { getFranchiseIndex, type FranchiseIndex } from '@/services/anime/animeFranchise';
import { getAnimeSynonyms } from '@/services/anime/animeSynonyms';
import {
	identifyFilenamesRemembered,
	refused,
	type IdentifierMatch,
	type IdentifierResult,
} from '@/services/contentIdentifier';
import type { ImdbSeries, NamesakeSeries } from '@/services/database/hashImdb';
import { settle, TMDB_TV_APPEND } from '@/services/metadata';
import { getMetadataCache } from '@/services/metadataCache';
import { seasonUnlessMissing } from '@/services/missingSeasons';
import {
	isOnePace,
	onePaceCatalogue,
	placeOnePace,
	type OnePaceCatalogue,
} from '@/services/onePace';
import { repository } from '@/services/repository';
import {
	absoluteFolders,
	airDated,
	alignParts,
	alignTvdb,
	buildAnimeIndex,
	fansubShaped,
	GENERIC,
	keepImdbOrder,
	keepParsedNames,
	lookupAnime,
	fileNumbers as nameNumbers,
	namesApart,
	normalizeTitle,
	numberedByTvdb,
	packTitle,
	parseName,
	placeFile,
	seasonSpecialOf,
	specialOf,
	spelledAlike,
	stackedParts,
	TITLE_EPISODE,
	titleOf,
	titleText,
	unmarkedFirstParts,
	yieldToTitles,
	type AlignedEpisode,
	type AnimeIndex,
	type FileNumbers,
	type ImdbLookup,
	type ParsedName,
	type Placement,
	type PlacementRule,
	type PlacementShow,
	type TmdbSeason,
} from '@/utils/episodePlacement';
import { eventLoopSlicer } from '@/utils/eventLoopSlice';
import { getTmdbAuth } from '@/utils/tmdbAuth';
import { distance } from 'fastest-levenshtein';
import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';

/**
 * The rules an answer was placed by. Bump it with any change that places a release differently:
 * zurg asks again about every placement made under other rules, and otherwise keeps one a day
 * (a file left unplaced) or a week (a release placed whole), so a fix reached rex-fun's library
 * that much later (2026-10-22). Never bump it only because an answer gains a field: every
 * caller then asks about its whole library again, old builds included, which cannot read the
 * new field and gain nothing ('2026-10-25.1' for `tvdbId` sent fun's zurgs through 11,600
 * releases they discarded). A caller that starts reading a field decides for itself whether to
 * ask again (zurg's placementReader). Deploys that place nothing differently keep it.
 */
export const PLACEMENT_RULES = '2026-12-24.1';

export interface PlaceRequest {
	name: string;
	hash: string | null;
	imdbId: string | null;
	/** `folder`: where the provider lists the file inside the release, `""` at its top, null when unknown. */
	/**
	 * `duration`: the file's length in seconds, where the caller has probed it; it tells apart
	 * same-named shows whose episodes run differently.
	 */
	files: { path: string; folder: string | null; duration?: number }[];
	/** The caller reads `part`: a file may be placed as one part of TMDB's episode. */
	parts?: true;
	/** The caller reads a file's own show (`kind` `tv` on a file): a file may be placed on another show than its release's. */
	shows?: true;
}

export interface PlacedFile {
	path: string;
	season: number | null;
	episode: number | null;
	episodeEnd: number | null;
	how: PlacementRule | null;
	/**
	 * TMDB's own id for the episode, which Plex's episode rows carry as `tmdb://`: Plex numbers
	 * many shows otherwise than TMDB (Re:ZERO's TMDB S1E84 is Plex's S4E18). Null where the file
	 * is unplaced or placed on IMDb's numbering.
	 */
	tmdbEpisodeId: number | null;
	/**
	 * TVDB's id for that episode, and IMDb's where it is known: Plex's agent lists no TMDB id on many
	 * episodes (Animaniacs' S1E44-E47 carry only IMDb's and TVDB's), and its rows number as TVDB
	 * does, so rex finds Plex's row by whichever of the three it lists. Absent where not known.
	 */
	tvdbEpisodeId?: number;
	/**
	 * TVDB's season and episode of it, which Plex numbers its rows by: where Plex lists neither id, rex
	 * finds the row at these, not at TMDB's (`season`/`episode`), which can differ (Animaniacs' TMDB
	 * S1E66 "Jockey for Position" is TVDB's S1E65). Present with `tvdbEpisodeId`.
	 */
	tvdbSeason?: number;
	tvdbEpisode?: number;
	imdbEpisodeId?: string;
	/**
	 * The file's part of TMDB's episode (1, 2, …), where it holds only one: TVDB's S04E14 of Lost
	 * is the second part of TMDB's S4E13. Null where the file is the whole episode; only for a
	 * request that sends `parts`.
	 */
	part?: number | null;
	/**
	 * A film inside a show's release, named on its own (`[Movie 02] Heroes Rising` in a My Hero
	 * Academia pack), or, for a request that sends `shows`, one its file name gives the id of in a
	 * release not placed as one film (`Ant-Man (2015) {imdb-tt0478970}` in a Marvel box set): `kind`
	 * `movie` with the film's ids, present only on such files. Or, for a
	 * request that sends `shows`, an episode of another show than the release's (`The New Batman
	 * Adventures - S01 E01 - Holiday Knights` in a Batman: The Animated Series pack): `kind` `tv`
	 * with that show's ids, the file's numbers being on it.
	 */
	kind?: 'movie' | 'tv';
	imdbId?: string;
	tmdbId?: number;
	/** That film's or show's TMDB title and year, which a client names its folder by. */
	title?: string;
	year?: number;
	/** That show's TheTVDB id and whether it is anime, as a release's `tvdbId` and `anime`. */
	tvdbId?: number;
	anime?: boolean;
	/** The file's episode of its release's `series`, present only on a file the series numbers. */
	series?: SeriesEpisode;
}

/**
 * A show no TMDB, IMDb or Plex record numbers, which DMM numbers itself (One Pace): a release's
 * files it numbers are this show's, whichever release holds them, grouped by `key`.
 */
export interface PlacedSeries {
	key: string;
	title: string;
	summary: string;
	poster?: string;
	art?: string;
	/** The seasons the release's numbered files are on. */
	seasons: { season: number; title: string; summary: string; poster?: string }[];
}

export interface SeriesEpisode {
	season: number;
	episode: number;
	title: string;
	summary: string;
	thumb?: string;
}

export interface PlacedRelease {
	kind: 'movie' | 'tv' | null;
	imdbId: string | null;
	tmdbId: number | null;
	/**
	 * TMDB's title and first year of the movie or show the ids name, for a client that files the
	 * release under a folder of its own (`Title (Year)`); absent where TMDB has none.
	 */
	title?: string;
	year?: number;
	/** The show's TheTVDB id as TMDB records it, which Plex's show rows carry as `tvdb://`; absent for a movie or where TMDB has none. */
	tvdbId?: number;
	/**
	 * Whether the show is anime, which zurg files under `__anime__`: TMDB lists it as Japanese
	 * animation (the Animation genre, 16, `original_language` `ja` and `JP` among
	 * `origin_country`, all three), or tags it with the keyword `anime` (Cyberpunk: Edgerunners,
	 * `en`; One Piece Log: Fish-Man Island Saga, no Animation genre). Absent for a movie, or
	 * where the show's TMDB record could not be read.
	 */
	anime?: boolean;
	/**
	 * The show DMM numbers itself that the release's files are episodes of, with `kind` and the
	 * ids null; absent for every other release.
	 */
	series?: PlacedSeries;
	files: PlacedFile[];
	/** Not placed in this request's time budget, or a source could not be asked; ask again. */
	skipped?: true;
}

/** A release's title as content-identifier named it. */
export interface Identified {
	imdbId: string;
	kind: 'movie' | 'tv';
}

/** What placement reads, so tests and the oracle replay can hand in captured answers. */
export interface PlacementSources {
	/** TMDB's `/find` for an IMDb id. */
	find(imdbId: string): Promise<any | null>;
	/**
	 * TMDB's show details (seasons with episode counts and air dates, names, external ids), or
	 * TMDB's 404 body (`status_code` 34) for a show it has deleted; null when it could not be asked.
	 */
	show(tmdbId: number): Promise<any | null>;
	/** TMDB's list of one season (`tv/{id}/season/{n}`). */
	season(tmdbId: number, season: number): Promise<any | null>;
	/** TMDB's names of one season in other languages (`tv/{id}/season/{n}/translations`); absent or null where it cannot be asked. */
	seasonTranslations?(tmdbId: number, season: number): Promise<any | null>;
	/** The show an IMDb episode id belongs to. */
	episodeShow(imdbId: string): Promise<string | null>;
	/** TMDB's episode groups of a show (`tv/{id}/episode_groups`). */
	episodeGroups(tmdbId: number): Promise<any | null>;
	/** One TMDB episode group with its episodes (`tv/episode_group/{id}`). */
	episodeGroup(id: string): Promise<any | null>;
	/** IMDb's episode ids of one season of a show, by episode number. */
	seasonEpisodes(showImdbId: string, season: number): Promise<Map<number, string>>;
	anime(): Promise<AnimeIndex | null>;
	/** TMDB's TV search for a title (`search/tv`). */
	searchTv(query: string): Promise<any | null>;
	/** TMDB's movie search for a title in a year (`search/movie`); absent or null where it cannot be asked. */
	searchMovie?(query: string, year?: number): Promise<any | null>;
	/** TMDB's details of a movie (`movie/{id}`), read for its `runtime`; absent or null where it cannot be asked. */
	movie?(tmdbId: number): Promise<any | null>;
	/** TMDB's external ids of a movie (`movie/{id}/external_ids`); absent or null where it cannot be asked. */
	movieIds?(tmdbId: number): Promise<any | null>;
	/** TMDB's external ids of an episode (`tv/{id}/season/{n}/episode/{e}/external_ids`); absent or null where it cannot be asked. */
	episodeIds?(tmdbId: number, season: number, episode: number): Promise<any | null>;
	/** TMDB's other titles of a movie (`movie/{id}/alternative_titles`); absent or null where it cannot be asked. */
	movieTitles?(tmdbId: number): Promise<any | null>;
	/** A series and its episodes as IMDb lists them (dmmdb's imdb_title_*); null when IMDb has no such title. */
	imdbSeries(imdbId: string): Promise<ImdbSeries | null>;
	/** The series IMDb titles exactly as this film or TV film (dmmdb's imdb_title_basics); absent or null where it cannot be asked. */
	namesakeSeries?(imdbId: string): Promise<NamesakeSeries[] | null>;
	/** content-identifier's own answers for these names, unjudged; null when it could not be asked. */
	identifier(names: string[]): Promise<Map<string, IdentifierResult> | null>;
	/** TheTVDB's series for an IMDb id (`search/remoteid`); absent or null where TVDB cannot be asked. */
	tvdbSeriesOf?(imdbId: string): Promise<number[] | null>;
	/** TheTVDB's names of the series it lists for an IMDb id (`search/remoteid`); absent or null where TVDB cannot be asked. */
	tvdbNamesOf?(imdbId: string): Promise<string[] | null>;
	/** TheTVDB's series search for a title first aired in a year (`search`); absent or null where TVDB cannot be asked. */
	searchTvdb?(query: string, year: number): Promise<any[] | null>;
	/** A TheTVDB series' episodes in its default (aired) order, which Plex numbers by, or its DVD or alternate one. */
	tvdbEpisodes?(
		tvdbId: number,
		order?: 'dvd' | 'alternate',
		language?: 'eng'
	): Promise<any[] | null>;
	/** TMDB's `/find` for a TheTVDB episode or series id; absent or null where it cannot be asked. */
	findTvdb?(tvdbId: number): Promise<any | null>;
	/** One Pace's list; absent, the list DMM holds now. */
	onePace?(): OnePaceCatalogue;
}

/** The sources each `readOnce` reads: what outlives a batch is kept by them, and read from them. */
const origins = new WeakMap<PlacementSources, PlacementSources>();

/**
 * `sources`, each question asked once however many times placement needs its answer: every look
 * reads its show again, so twelve releases of Shameless asked for shows 218 times (2026-12-24),
 * each a row read from the database and parsed. For one batch, as what it holds is never read
 * again; an answer that could not be had (null) is asked for again. Callers never change an answer.
 */
export function readOnce(sources: PlacementSources): PlacementSources {
	if (origins.has(sources)) return sources;
	const answers = new Map<string, Promise<unknown>>();
	const once = new Proxy(sources, {
		get: (target, name, receiver) => {
			const read = Reflect.get(target, name, receiver);
			// One Pace's list is held by the process, and is no promise
			if (typeof read !== 'function' || name === 'onePace') return read;
			return (...args: unknown[]) => {
				const key = `${String(name)}|${JSON.stringify(args)}`;
				const known = answers.get(key);
				if (known) return known;
				const answer = Promise.resolve(read.apply(target, args));
				const forget = () => {
					if (answers.get(key) === answer) answers.delete(key);
				};
				answers.set(key, answer);
				answer.then((value) => value == null && forget(), forget);
				return answer;
			};
		},
	});
	origins.set(once, sources);
	return once;
}

/**
 * Releases placed at once; each one's files go one after another, sharing its lookups. Placing is
 * mostly waiting on the database: 600 of zurg's releases, a hundred a call, took 41 s four at once,
 * 29 s eight at once and no less twelve at once (2026-12-24), for the same CPU.
 */
const CONCURRENCY = 8;

const unplaced = (path: string): PlacedFile => ({
	path,
	season: null,
	episode: null,
	episodeEnd: null,
	how: null,
	tmdbEpisodeId: null,
});

/** Names releases by their names (content-identifier); `undefined` where it could not be asked. */
export type Identify = (
	releases: { name: string; hash: string | null }[]
) => Promise<(Identified | null | undefined)[]>;

/** What DMM knows of a release's title; `tmdbId` is null where TMDB cannot use the id. */
interface Title {
	kind: 'movie' | 'tv' | null;
	imdbId: string | null;
	tmdbId: number | null;
	/** IMDb's episodes of a series TMDB cannot use, which the files are numbered on instead. */
	listed?: ImdbSeries;
}

/**
 * Each release's answer, in order. A release with no IMDb id, or one TMDB cannot use, is
 * named by its name. A release still waiting when `deadline` passes, or that needed an
 * identifier or a TMDB answer that could not be had, is skipped: `kind`, `imdbId`, `tmdbId`
 * and every file's numbers null, which zurg reads as "ask again", and `complete` is false.
 * A release looked at and not identified answers what DMM does know, such as the id sent.
 * `onPlaced` hears each release's final answer as it is reached.
 */
export async function placeReleases(
	releases: PlaceRequest[],
	identify: Identify,
	sources: PlacementSources,
	deadline: number,
	onPlaced?: (at: number, placed: PlacedRelease) => void
): Promise<{ releases: PlacedRelease[]; complete: boolean }> {
	const batch: Batch = {
		reads: {
			names: new Map(),
			numbers: new Map(),
			counted: new WeakMap(),
			seasons: new Map(),
		},
	};
	try {
		return await batches.run(batch, () =>
			placeBatch(releases, identify, readOnce(sources), deadline, onPlaced)
		);
	} finally {
		// work the batch started and left running, such as a cache's refresh, keeps its store
		batch.reads = null;
	}
}

/**
 * A name a site left URL-encoded, as it reads: `Faithful%201996%201080p%20WEBRip…`. Only one with
 * no space of its own, so `100% Wolf` stays; what is no whole escape is kept, as names are cut short.
 */
const unescaped = (name: string): string => {
	if (/\s/.test(name) || !/%20/.test(name)) return name;
	return name.replace(/(?:%[0-9a-f]{2})+/gi, (escapes) => {
		try {
			// a slash would name a folder: `Firefly.S01E02…%20%5BENG%2FGER%5D.mkv`
			return decodeURIComponent(escapes).replace(/[\\/\0-\x1f]/g, ' ');
		} catch {
			return escapes;
		}
	});
};

async function placeBatch(
	asked: PlaceRequest[],
	identify: Identify,
	sources: PlacementSources,
	deadline: number,
	onPlaced?: (at: number, placed: PlacedRelease) => void
): Promise<{ releases: PlacedRelease[]; complete: boolean }> {
	const releases = asked.map((release) => ({
		...release,
		name: unescaped(release.name),
		files: release.files.map((file) => ({
			...file,
			path: unescaped(file.path),
			folder: file.folder && unescaped(file.folder),
		})),
	}));
	// each file is answered under the path it was asked by
	const done = (at: number, answer: PlacedRelease): PlacedRelease => ({
		...answer,
		files: answer.files.map((file, n) => ({ ...file, path: asked[at].files[n].path })),
	});
	const anime = await sources.anime();
	// One Pace is numbered by its own list alone: the id zurg holds for it (One Piece's) and its
	// name would place its files on One Piece's episodes
	const onePace = releases.map(isOnePace);
	// a film the release's videos all outrun is no id at all: the release is named by its name
	const titles: (Title | null | undefined)[] = await Promise.all(
		releases.map(async (release, at) => {
			if (!release.imdbId || onePace[at]) return null;
			const title = await resolve(release.imdbId, null, release, sources);
			return (await outruns(release, title, sources)) ? null : title;
		})
	);
	// a series IMDb numbers is the id sent, numbered there, never one its name reads as: the
	// identifier reads `Digimon.Adventure.02.E03` as TMDB's Digimon: Digital Monsters, whose
	// season 1 is the 1999 series
	const ask = releases.flatMap((_, at) =>
		!onePace[at] &&
		titles[at] !== undefined &&
		titles[at]?.tmdbId == null &&
		!titles[at]?.listed
			? [at]
			: []
	);
	if (ask.length) {
		const answers = await identify(ask.map((at) => releases[at]));
		await Promise.all(
			ask.map(async (at, n) => {
				const answer = answers[n];
				if (answer === undefined) titles[at] = undefined;
				else if (answer) {
					const named = await resolve(answer.imdbId, answer.kind, releases[at], sources);
					titles[at] = named && { ...named, kind: named.kind ?? answer.kind };
				}
			})
		);
	}
	const out: PlacedRelease[] = new Array(releases.length);
	let next = 0;
	const worker = async () => {
		while (next < releases.length) {
			const at = next++;
			const release = releases[at];
			if (onePace[at]) {
				out[at] = placeOnePace(release, sources.onePace?.() ?? onePaceCatalogue());
				out[at] = done(at, out[at]);
				onPlaced?.(at, out[at]);
				continue;
			}
			// without the anime index a fansub cour would be placed on its own numbers
			// (`Hibike Euphonium 3 - 01` as season 1), so it waits for the index instead
			const waits =
				Date.now() > deadline ||
				titles[at] === undefined ||
				(!anime && [release.name, ...release.files.map((f) => f.path)].some(fansubShaped));
			out[at] = waits
				? skipped(release)
				: await placeRelease(release, titles[at] ?? null, sources, anime);
			if (!waits) out[at] = await postedAsLook(release, out[at], sources, anime);
			if (!waits) out[at] = await seriesLook(release, out[at], sources, anime);
			if (!waits) out[at] = await secondLook(release, out[at], sources, anime);
			if (!waits) out[at] = await filmByTitle(release, out[at], sources);
			if (!waits) out[at] = await filmOfEpisodeId(release, out[at], sources);
			const before = out[at];
			if (!waits) out[at] = await siblingLook(release, out[at], sources, anime);
			// a show three in four of its files' titles name is not given up for one that holds more of
			// its numbers
			const byTitles =
				out[at] !== before &&
				(titledFiles.get(out[at]) ?? 0) >= Math.max(release.files.length * 0.75, 4);
			if (!waits && !byTitles) out[at] = await namesakeLook(release, out[at], sources, anime);
			if (!waits) out[at] = await tvdbNameLook(release, out[at], sources, anime);
			if (!waits) out[at] = await filmLook(release, out[at], sources);
			if (!waits) out[at] = await tvdbLook(out[at], sources);
			if (!waits) out[at] = await revivalLook(release, out[at], sources);
			if (!waits) out[at] = await ownSeriesLook(release, out[at], sources);
			if (!waits) out[at] = await spellingLook(release, out[at], sources);
			if (!waits) out[at] = await otherShowLook(release, out[at], sources, anime);
			if (!waits) out[at] = await taggedFilms(release, out[at], sources);
			if (!waits) out[at] = await filmsApart(release, out[at], sources);
			if (!waits) out[at] = await filmsNamed(release, out[at], sources, deadline);
			if (!waits) out[at] = await tvdbTitleLook(release, out[at], sources);
			// extra ids only within the time asked: a release past it is answered without them
			if (!waits && Date.now() <= deadline) out[at] = await episodeIdsLook(out[at], sources);
			out[at] = done(at, out[at]);
			onPlaced?.(at, out[at]);
		}
	};
	await Promise.all(Array.from({ length: CONCURRENCY }, worker));
	return { releases: out, complete: out.every((release) => !release.skipped) };
}

// The Academy's longest short film, in minutes
const SHORT_FILM = 40;

/**
 * Whether every video of a release runs more than twice as long as the short film its id names:
 * zurg sent tt39075285, the 10-minute The Lost Chapter: Yuki's Revenge, with the 242 minutes of
 * `Kill.Bill.The.Whole.Bloody.Affair.2011`, the 2-minute King John of 1899 with `King.John.(2015)`'s
 * 152, and the 3-minute A Silent Voice of 2017 with the 2016 film's 130; the six such in rex-fun's
 * 4,550 films were all another film (2026-12-05). A video not probed, or a film TMDB lists no
 * runtime of, rules out nothing; nor a feature, whose cuts may run long.
 */
async function outruns(
	release: PlaceRequest,
	title: Title | undefined,
	sources: PlacementSources
): Promise<boolean> {
	if (title?.kind !== 'movie' || title.tmdbId === null || !sources.movie) return false;
	const seconds = release.files.map((file) => file.duration ?? 0);
	if (!seconds.length || seconds.some((s) => !(s > 0))) return false;
	const minutes = Number((await sources.movie(title.tmdbId))?.runtime);
	return minutes > 0 && minutes <= SHORT_FILM && seconds.every((s) => s > 2 * 60 * minutes);
}

/**
 * TMDB's title and first year of a movie or show, and a show's TVDB id and whether it is anime,
 * from the record placement already read.
 */
async function tmdbTitle(
	kind: 'movie' | 'tv',
	imdbId: string | null | undefined,
	tmdbId: number | null | undefined,
	sources: PlacementSources
): Promise<{ title?: string; year?: number; tvdbId?: number; anime?: boolean }> {
	const record =
		kind === 'tv'
			? tmdbId == null
				? null
				: await sources.show(tmdbId)
			: imdbId
				? (await sources.find(imdbId))?.movie_results?.find((m: any) => m?.id === tmdbId)
				: null;
	const title = kind === 'tv' ? record?.name : record?.title;
	const year = Number(
		String((kind === 'tv' ? record?.first_air_date : record?.release_date) ?? '').slice(0, 4)
	);
	const tvdbId = kind === 'tv' ? Number(record?.external_ids?.tvdb_id) : 0;
	// all three fields, or the keyword: The Simpsons is Animation from the US, Alice in Borderland
	// Japanese live action, and neither is tagged anime; a record without `genres` (unread, or
	// TMDB's 404 for a deleted show) answers nothing
	const anime =
		kind === 'tv' && Array.isArray(record?.genres)
			? (record.genres.some((genre: any) => genre?.id === 16) &&
					record.original_language === 'ja' &&
					Array.isArray(record.origin_country) &&
					record.origin_country.includes('JP')) ||
				(Array.isArray(record.keywords?.results) &&
					record.keywords.results.some(
						(keyword: any) =>
							typeof keyword?.name === 'string' &&
							keyword.name.trim().toLowerCase() === 'anime'
					))
			: undefined;
	return {
		...(typeof title === 'string' && title.trim()
			? { title: title.trim(), ...(year > 0 ? { year } : {}) }
			: {}),
		...(Number.isInteger(tvdbId) && tvdbId > 0 ? { tvdbId } : {}),
		...(anime === undefined ? {} : { anime }),
	};
}

/**
 * The release's title and year (and a show's TVDB id and anime verdict), and those of each film placed inside it. Asked after placement,
 * from the records placement already read, so what a release is placed as never depends on it.
 */
export async function titled(
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	if (placed.skipped) return placed;
	// a release named nothing may still hold films its files name (`taggedFilms`)
	const own =
		!placed.kind || placed.tmdbId === null
			? {}
			: await tmdbTitle(placed.kind, placed.imdbId, placed.tmdbId, sources);
	const files = await Promise.all(
		placed.files.map(async (file) =>
			file.kind && file.tmdbId
				? { ...file, ...(await tmdbTitle(file.kind, file.imdbId, file.tmdbId, sources)) }
				: file
		)
	);
	return { ...placed, ...own, files };
}

const letters = (text = '') => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const unarticled = (text = '') => letters(text.replace(/^\s*(?:the|an?)\s+/i, ''));
const placesFiles = (answer: PlacedRelease) => answer.files.some((file) => file.season !== null);

// An id a file's own name gives: Radarr's `{imdb-tt0478970}`, Jellyfin's `[imdbid-tt0105574]` and
// `[tmdbid-24774]`, written so for a film; `{tmdb-42009}` and `[tmdb-94605]` name shows' folders
const IMDB_TAG = /\bimdb(?:id)?[-_ ]?(tt\d{7,})\b/i;
const TMDB_TAG = /\[tmdbid-(\d+)\]/i;

/**
 * The film a file's own name gives the id of, for a file no rule placed in a release not placed as
 * one film, where the caller reads a file's own answer (`shows`): Radarr names each of the 36 films
 * of `Marvel Cinematic Universe Collection 4K Remux` as `Ant-Man (2015) {imdb-tt0478970} […]`, and
 * the Eclipse Series from The Criterion Collection holds `Leningrad Cowboys - These Boots (1993)
 * [imdbid-tt0105574]` and `Mur Murs (1981) [tmdbid-230048]`, all left unplaced (2026-12-05). An IMDb
 * id names a film where TMDB's find knows it as one; a TMDB id may be a show's as well, so it names
 * its film only where that film is titled as the name and dated a year or less from it.
 */
async function taggedFilms(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	if (placed.skipped || placed.kind === 'movie' || !release.shows) return placed;
	const files = [...placed.files];
	for (const [at, file] of files.entries()) {
		if (file.season !== null || file.kind) continue;
		const name = release.files[at].path.split('/').pop() ?? '';
		const tmdbId = Number(TMDB_TAG.exec(name)?.[1] ?? 0);
		let imdbId = IMDB_TAG.exec(name)?.[1];
		if (!imdbId && tmdbId > 0 && sources.movieIds) {
			const external = (await sources.movieIds(tmdbId))?.imdb_id;
			if (typeof external === 'string' && /^tt\d{7,}$/.test(external)) imdbId = external;
		}
		if (!imdbId) continue;
		const rows: any[] = (await sources.find(imdbId))?.movie_results ?? [];
		const film = tmdbId > 0 ? rows.find((row) => row?.id === tmdbId) : rows[0];
		if (typeof film?.id !== 'number') continue;
		if (tmdbId > 0) {
			const { year } = parseName(name);
			const dated = Number(String(film.release_date ?? '').slice(0, 4));
			const titled = [film.title, film.original_title].some(
				(text) => letters(text).length > 0 && letters(name).includes(letters(text))
			);
			if (!year || !dated || Math.abs(dated - year) > 1 || !titled) continue;
		}
		files[at] = { ...file, kind: 'movie', imdbId, tmdbId: film.id };
	}
	return { ...placed, files };
}

// What comes with a film, not films: a folder's name, or the words after a file's title, Plex's
// `-deleted` and `-behindthescenes` among them
const BESIDE_FILMS =
	/\b(?:extras?|bonus|featurettes?|samples?|trailers?|teasers?|behind ?the ?scenes|introduction|(?:extended|alternate) scenes?|deleted(?: ?scenes?)?|making of|interviews?|commentary|breakdown|music videos?|soundtrack|lessons?)\b|-(?:scene|short|other)\s*$/i;
// An episode's number after a film's title and year: `E04-E05`, `2x05`, `- 04`, `(2019) 04`
const EPISODE_AFTER =
	/\b(?:s\d{1,3}[\s-]*)?e(?:p|pisode)?[\s-]*\d{1,4}(?=\b|e\d)|\bs\d{1,2}\b|\b\d{1,2}x\d{1,3}\b|\b\d{1,3} ?of ?\d{1,3}\b|(?:\s-|\b(?:19|20)\d{2}[)\]]?)\s+\d{1,3}(?=[\s-]|$)(?![\s-]?bit|\s\d\b)/i;
// Words of its own after the year, `(2019) - Animation Breakdown`, and not its edition or source
const WORDS_AFTER =
	/\b(?:19|20)\d{2}[)\]]?\s+-\s+(?!(?:blu-?ray|b[dr]-?rip|bd|web|hd|uhd|dvd|remux|extended(?: cut| edition| version|$)|theatrical|director\W?s (?:cut|edition)|final cut|unrated|uncut|remaster|imax|special edition|multi|dual|[hx] ?26|hevc|av1)\w*)[a-z]/i;

/**
 * The films of a pack that is no one title (`The James Bond Collection (1962-2021)`, 25 films, or
 * `Epic Films 3`, 69), each by the title and year its own file gives, under the rules of a film
 * released alone (`filmByTitle`): the title as TMDB has it, and one film alone of that year. A year
 * first is read as one after (`2008.Quantum.Of.Solace`), and a number most of the pack counts by is
 * left out (`[07] Moonrise Kingdom (2012)`). 54 of 3,000 releases asked about on 2026-12-24 were
 * such packs, and held 2,000 files placed nowhere.
 */
async function filmsNamed(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	deadline: number
): Promise<PlacedRelease> {
	if (placed.skipped || placed.kind || !release.shows || release.files.length < 2) return placed;
	if (placed.files.some((file) => file.season !== null)) return placed;
	const stems = release.files.map(({ path }) =>
		(path.split('/').pop() ?? path).replace(/\.[a-z0-9]{2,4}$/i, '')
	);
	const COUNT = /^\s*(?:\[(\d{1,3})\]|(\d{1,3})(?=[\s._-]))[\s._-]*/;
	const counts = stems.map((stem) => COUNT.exec(stem)).map((m) => m?.[1] ?? m?.[2]);
	const counted = counts.filter(Boolean).length > counts.length / 2;
	// a search or an id that could not be had is no answer: the pack is asked about again
	let unanswered = false;
	const heard = <T>(answer: T): T => {
		if (answer === null) unanswered = true;
		return answer;
	};
	const { searchMovie, movieIds } = sources;
	if (!searchMovie || !movieIds) return placed;
	const asking: PlacementSources = {
		...sources,
		searchMovie: async (query, year) => heard(await searchMovie(query, year)),
		movieIds: async (id) => heard(await movieIds(id)),
		find: async (id) => heard(await sources.find(id)),
	};
	const film = async (at: number): Promise<PlacedFile> => {
		const file = placed.files[at];
		const { folder, path } = release.files[at];
		const folders = [folder ?? '', ...path.split('/').slice(0, -1)];
		if (
			file.kind ||
			folders.some(
				(name) => name !== release.name && BESIDE_FILMS.test(name.replace(/[._]/g, ' '))
			)
		)
			return file;
		// as written first: `12 Angry Men (1957)` is no twelfth film
		for (const stem of new Set([
			stems[at],
			counted ? stems[at].replace(COUNT, '') : stems[at],
		])) {
			const first = /^[([]?((?:19|20)\d{2})[)\]]?[\s._-]+(?=\S)(.+)$/.exec(stem);
			const rest = first && parseName(first[2]);
			const name = (rest && !rest.year && rest.title ? `${rest.title} (${first[1]})` : stem)
				// `1080p H.265 [UKR_ENG]` reads as an episode 265
				.replace(/\b[hx][. ]?26[45]\b/gi, ' ');
			// what the name says after the title
			const spaced = (rest && !rest.year && first ? first[2] : name).replace(/[._]+/g, ' ');
			const title = parseName(name).title.replace(/[._]+/g, ' ');
			const from = spaced.toLowerCase().indexOf(title.toLowerCase());
			const tail = from < 0 ? spaced : spaced.slice(from + title.length);
			if (BESIDE_FILMS.test(tail) || EPISODE_AFTER.test(tail) || WORDS_AFTER.test(tail))
				continue;
			const own = await filmByTitle(
				{
					...release,
					name,
					hash: null,
					imdbId: null,
					files: [{ ...release.files[at], path: name }],
				},
				{ ...placed, imdbId: null, tmdbId: null, files: [file] },
				asking,
				true
			);
			if (own.kind === 'movie' && own.tmdbId !== null)
				return {
					...file,
					kind: 'movie',
					imdbId: own.imdbId ?? undefined,
					tmdbId: own.tmdbId,
				};
		}
		return file;
	};
	const files: PlacedFile[] = [];
	for (let at = 0; at < stems.length; at += CONCURRENCY) {
		await slice();
		// asked again, the films found so far are known; one an id already names is kept
		if (Date.now() > deadline || unanswered)
			return placed.files.some((file) => file.kind)
				? { ...placed, files: [...files, ...placed.files.slice(at)] }
				: skipped(release);
		files.push(
			...(await Promise.all(stems.slice(at, at + CONCURRENCY).map((_, n) => film(at + n))))
		);
	}
	if (unanswered && !placed.files.some((file) => file.kind)) return skipped(release);
	return { ...placed, files };
}

/**
 * A film's release whose files each name a work of their own after the franchise's name, fansub
 * fashion, answered file by file: GJ.Y's `Demon Slayer (Kimetsu no Yaiba) - Recap Specials`, sent with
 * the id of one, holds `… - Asakusa Arc`, `… - Mount Natagumo Arc`, `… - Sibling's Bond Arc`, `… -
 * Tanjiro Kamado Unwavering Resolve Arc` and `… - Tsuzumi Mansion Arc`, five recaps, and all five
 * stood in Plex as "Tsuzumi Mansion Arc" (rex-fun 2026-12-18). Each file whose words name one film
 * TMDB's search finds is that film; where two films at least are found so, the release names none.
 */
async function filmsApart(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	if (placed.skipped || placed.kind !== 'movie' || release.files.length < 2) return placed;
	if (!sources.searchMovie || !sources.movieIds) return placed;
	const parts = release.files.map((file) => {
		const stem = (file.path.split('/').pop() ?? file.path)
			.replace(/\.[a-z0-9]{2,4}$/i, '')
			.replace(/^\s*(?:\[[^\]]*\][\s._-]*)+/, '')
			.replace(/(?:\s*[[(][^\])]*[\])])+\s*$/, '');
		const dashed = fansubShaped(file.path) ? stem.split(' - ') : [];
		return dashed.length === 2 ? { franchise: dashed[0], own: dashed[1] } : null;
	});
	if (parts.some((part) => !part)) return placed;
	const franchises = new Set(parts.map((part) => letters(part!.franchise)));
	const owns = new Set(parts.map((part) => letters(part!.own)));
	if (franchises.size !== 1 || owns.size !== parts.length) return placed;
	const franchise = parts[0]!.franchise;
	const search = franchise.replace(/\([^()]*\)/g, ' ').trim();
	const files = [...placed.files];
	const films = new Set<string>();
	for (const [at, part] of parts.entries()) {
		const own = filmWords(part!.own, franchise);
		if (letters(own).length < 4) continue;
		let rows: any[] = (await sources.searchMovie(`${search} ${part!.own}`))?.results ?? [];
		// TMDB's search reads its words as written: asked again without the word "Arc", a mount by its
		// short form
		const shorter = part!.own
			.replace(/\s*\barc\b\s*/gi, ' ')
			.replace(/\bmount\b/gi, 'Mt.')
			.trim();
		if (!rows.length && shorter !== part!.own)
			rows = (await sources.searchMovie(`${search} ${shorter}`))?.results ?? [];
		// the word "arc" and a mount's short form aside: GJ.Y's `Mount Natagumo Arc` is TMDB's "Demon
		// Slayer: Kimetsu no Yaiba Mt. Natagumo Arc", its `Sibling's Bond Arc` "… - Sibling's Bond"
		const loose = (text: string) =>
			text
				.split(' ')
				.filter((word) => word !== 'arc')
				.map((word) => (word === 'mt' ? 'mount' : word))
				.join(' ');
		const titled = (row: any) =>
			typeof row?.title === 'string' && filmWords(row.title, franchise) === own;
		const exact = rows.filter(titled);
		const found = exact.length
			? exact
			: rows.filter(
					(row) =>
						typeof row?.title === 'string' &&
						loose(filmWords(row.title, franchise)) === loose(own)
				);
		if (found.length !== 1) continue;
		const imdbId = (await sources.movieIds(found[0].id))?.imdb_id;
		if (typeof imdbId !== 'string' || !/^tt\d{7,}$/.test(imdbId)) continue;
		files[at] = { ...files[at], kind: 'movie', imdbId, tmdbId: found[0].id };
		films.add(imdbId);
	}
	return films.size >= 2 ? { ...placed, kind: null, imdbId: null, tmdbId: null, files } : placed;
}

/**
 * Plex's numbers for a show TMDB lists apart from the series TVDB files it under: TMDB keeps the
 * 2023 Kitchen Nightmares revival as a show of its own (235884, no TVDB id) and numbers
 * `Kitchen.Nightmares.2023.S02E03.Voleos` its S2E3, while TVDB, and Plex with it, keeps the
 * revival as seasons 7-9 of the 2007 series (80552), where it is S8E3 (zurg#285). Asked only of a
 * show TMDB gives no TVDB id. The series is one TVDB lists for the release's IMDb id, or the TVDB
 * id of a TMDB show of the same name; each placed episode is found there by its TMDB air date, a
 * date two episodes share by title. The release moves only when every placed file is found, on one
 * series alone, at other numbers; `tmdbEpisodeId` stays TMDB's, which Plex lists on no such row.
 */
async function tvdbLook(placed: PlacedRelease, sources: PlacementSources): Promise<PlacedRelease> {
	if (placed.skipped || placed.kind !== 'tv' || placed.tmdbId === null || !sources.tvdbEpisodes)
		return placed;
	const files = placed.files.filter((file) => file.season !== null);
	// ponytail: multi-episode files and IMDb's numbering keep the release as it is; map them when one turns up
	if (!files.length || files.some((f) => f.tmdbEpisodeId === null || f.episodeEnd !== null))
		return placed;
	const show = await sources.show(placed.tmdbId);
	if (!show?.name || show.external_ids?.tvdb_id) return placed;
	const tmdbEpisodes = new Map<number, any>();
	for (const season of new Set(files.map((file) => file.season as number)))
		for (const episode of (await sources.season(placed.tmdbId, season))?.episodes ?? [])
			tmdbEpisodes.set(episode?.id, episode);
	const named = ((await sources.searchTv(show.name))?.results ?? [])
		.filter(
			(row: any) => row?.id !== placed.tmdbId && letters(row?.name) === letters(show.name)
		)
		.slice(0, 5);
	const series = new Set<number>(
		placed.imdbId ? ((await sources.tvdbSeriesOf?.(placed.imdbId)) ?? []) : []
	);
	for (const row of named) {
		const tvdbId = Number((await sources.show(row.id))?.external_ids?.tvdb_id);
		if (Number.isInteger(tvdbId) && tvdbId > 0) series.add(tvdbId);
	}
	let found: { tvdbId: number; at: any[] } | null = null;
	for (const tvdbId of series) {
		const listed = ((await sources.tvdbEpisodes(tvdbId)) ?? []).filter(
			(episode: any) => episode?.seasonNumber > 0
		);
		const at = files.map((file) => {
			const tmdb = tmdbEpisodes.get(file.tmdbEpisodeId as number);
			const aired = tmdb?.air_date
				? listed.filter((episode: any) => episode?.aired === tmdb.air_date)
				: [];
			const hit =
				aired.length > 1
					? aired.filter((episode: any) => letters(episode?.name) === letters(tmdb.name))
					: aired;
			return hit.length === 1 ? hit[0] : null;
		});
		if (at.some((episode) => !episode) || new Set(at).size < at.length) continue;
		if (found) return placed;
		found = { tvdbId, at };
	}
	if (
		!found ||
		found.at.every(
			(episode, n) =>
				episode.seasonNumber === files[n].season && episode.number === files[n].episode
		)
	)
		return placed;
	const { tvdbId, at } = found;
	return {
		...placed,
		tvdbId,
		files: placed.files.map((file) => {
			const n = files.indexOf(file);
			return n < 0
				? file
				: { ...file, season: at[n].seasonNumber, episode: at[n].number, how: 'tvdbSeries' };
		}),
	};
}

/**
 * A release of a season TVDB lists under the show and TMDB as a show of its own, `tvdbLook` the
 * other way round: TVDB, and Plex with it, keeps The Wonderfully Weird World of Gumball (2025) as
 * The Amazing World of Gumball's season 7, which TMDB lists as 291904 with no TVDB id, so
 * `The.Amazing.World.of.Gumball.S07E01.The.Burger` named a season TMDB's 37606 does not have.
 * Each such file is found by its TVDB episode through TMDB's find. The release moves only where
 * it places nothing, every numbered file is of a season the show lacks, and all are found on one
 * other show TMDB records no TVDB id for: answered as `tvdbSeries`, with TVDB's numbers and TMDB's
 * episode ids.
 */
async function revivalLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	if (
		placed.skipped ||
		placed.kind !== 'tv' ||
		placed.tmdbId === null ||
		placesFiles(placed) ||
		!sources.tvdbEpisodes ||
		!sources.findTvdb
	)
		return placed;
	const numbered = releaseNumbers(release).flatMap((numbers, at) =>
		numbers ? [{ numbers, at }] : []
	);
	if (!numbered.length) return placed;
	const show = await sources.show(placed.tmdbId);
	const tvdbId = Number(show?.external_ids?.tvdb_id);
	if (!(tvdbId > 0) || !Array.isArray(show?.seasons)) return placed;
	const listed = new Set((show.seasons as any[]).map((row) => row?.season_number));
	// ponytail: a multi-episode file keeps the release where it is; map both ends when one turns up
	if (
		numbered.some(
			({ numbers: n }) =>
				n.season === null || n.season < 1 || listed.has(n.season) || n.end !== null
		)
	)
		return placed;
	const episodes: any[] = (await sources.tvdbEpisodes(tvdbId)) ?? [];
	const found = await Promise.all(
		numbered.map(async ({ numbers: n }) => {
			const tvdb = episodes.find(
				(row) => row?.seasonNumber === n.season && row?.number === n.episode
			);
			const hit = Number.isInteger(tvdb?.id)
				? (await sources.findTvdb!(tvdb.id))?.tv_episode_results?.[0]
				: null;
			return Number.isInteger(hit?.show_id) && Number.isInteger(hit?.id) ? hit : null;
		})
	);
	const shows = new Set(found.map((hit) => hit?.show_id));
	const [other] = shows;
	if (found.some((hit) => !hit) || shows.size !== 1 || other === placed.tmdbId) return placed;
	const there = await sources.show(other);
	if (!there?.name || there.external_ids?.tvdb_id) return placed;
	const external = there.external_ids?.imdb_id;
	const files = [...placed.files];
	numbered.forEach(({ numbers: n, at }, k) => {
		files[at] = {
			...files[at],
			season: n.season,
			episode: n.episode,
			episodeEnd: null,
			how: 'tvdbSeries',
			tmdbEpisodeId: found[k].id,
		};
	});
	return {
		kind: 'tv',
		imdbId: typeof external === 'string' && /^tt\d{7,}$/.test(external) ? external : null,
		tmdbId: other,
		tvdbId,
		files,
	};
}

/**
 * A release numbered as TVDB numbers the series a show TMDB records no TVDB id for is a season of:
 * TVDB, and Plex with it, keeps Whose Line Is It Anyway?'s 2013 revival (TMDB 64978) as seasons 9 on
 * of the 1998 series (76808), so MUXED's `S14` pack named a season TMDB lacks, and its `S10` pack's
 * 24 episodes, TMDB's S2, ran past the ten of TMDB's S10. A release naming a season TMDB lacks, or
 * numbering one past TMDB's list, numbers as TVDB does: each of its files is the episode TMDB's find
 * names for TVDB's at those numbers, answered as `tvdbSeries` with TVDB's numbers and TMDB's episode
 * id where that is this show's, and unplaced where it is another show's. The series is the one TVDB
 * lists for the show's IMDb id, alone. A release with a file TMDB's find names nothing for, or a
 * placed file of no such numbers, stays as it was: the S01-S19 pack's 1998 seasons are no TMDB find's.
 */
async function ownSeriesLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	if (
		placed.skipped ||
		placed.kind !== 'tv' ||
		placed.tmdbId === null ||
		!placed.imdbId ||
		!sources.tvdbEpisodes ||
		!sources.findTvdb ||
		!sources.tvdbSeriesOf
	)
		return placed;
	const numbered = releaseNumbers(release).flatMap((numbers, at) =>
		numbers?.season && numbers.season > 0 && numbers.end === null ? [{ numbers, at }] : []
	);
	const last = new Map<number, number>();
	for (const { numbers: n } of numbered)
		last.set(n.season!, Math.max(last.get(n.season!) ?? 0, n.episode));
	const show = await sources.show(placed.tmdbId);
	if (!Array.isArray(show?.seasons) || show.external_ids?.tvdb_id) return placed;
	const listed = new Map<number, number>(
		(show.seasons as any[]).map((row) => [row?.season_number, row?.episode_count])
	);
	if (![...last].some(([season, episode]) => (listed.get(season) ?? 0) < episode)) return placed;
	const series = (await sources.tvdbSeriesOf(placed.imdbId)) ?? [];
	if (series.length !== 1) return placed;
	const episodes: any[] = (await sources.tvdbEpisodes(series[0])) ?? [];
	const hits = await Promise.all(
		numbered.map(async ({ numbers: n }) => {
			const tvdb = episodes.find(
				(row) => row?.seasonNumber === n.season && row?.number === n.episode
			);
			const hit = Number.isInteger(tvdb?.id)
				? (await sources.findTvdb!(tvdb.id))?.tv_episode_results?.[0]
				: null;
			return Number.isInteger(hit?.show_id) && Number.isInteger(hit?.id) ? hit : null;
		})
	);
	// every file TVDB numbers found, and no other placed: the release is answered in one numbering
	const ours = new Set(numbered.map(({ at }) => at));
	if (
		hits.some((hit) => !hit) ||
		placed.files.some((f, at) => f.season !== null && !ours.has(at))
	)
		return placed;
	const files = [...placed.files];
	numbered.forEach(({ numbers: n, at }, k) => {
		files[at] =
			hits[k].show_id === placed.tmdbId
				? {
						...files[at],
						season: n.season,
						episode: n.episode,
						episodeEnd: null,
						how: 'tvdbSeries',
						tmdbEpisodeId: hits[k].id,
					}
				: unplaced(files[at].path);
	});
	return files.some((file) => file.how === 'tvdbSeries')
		? { ...placed, tvdbId: series[0], files }
		: placed;
}

/**
 * The files of another show a show's release holds, each answered as that show's episode, for a
 * caller that reads them (`shows`): a release is placed whole on one show (`siblingLook`), and the
 * files left unplaced there may name another. A file is taken only where its own name, before its
 * numbers, names that show (its letters within the show's name), and on one other show alone:
 * - the show of a season TVDB lists under the release's series and TMDB as a show of its own, by
 *   TVDB's episode (`revivalLook`): Whose Line Is It Anyway (US)'s `S09E01 - Lauren Cohan` is the 2013
 *   revival (TMDB 64978), which TVDB numbers on as the 1998 series' season 9;
 * - a show the file's own title places it on (`titled`), one TMDB titles as the file's name where the
 *   release's show's name does not hold it (a Batman: The Animated Series pack's `The New Batman
 *   Adventures - S01 E01 - Holiday Knights`), or the one the id sent names, which the release was
 *   taken from (`Batman - 066 - Sideshow` in a pack of Batman TAS seasons 2-3 that most of its
 *   files place on The New Batman Adventures).
 * Each such file carries `kind` `tv` and that show's ids beside its numbers on it. Asked last, of
 * files no other rule placed, so the release and its other files stay as they are.
 */
async function otherShowLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	const own = placed.tmdbId;
	if (!release.shows || placed.skipped || placed.kind !== 'tv' || own === null) return placed;
	const shown = await sources.show(own);
	const names = (details: any) =>
		[details?.name, details?.original_name].map((name) => letters(name)).filter(Boolean);
	const single = release.files.length === 1;
	const left = release.files.flatMap((file, at) => {
		const numbers =
			placed.files[at].season === null && !placed.files[at].kind
				? fileNumbers(release.name, file.folder, file.path, single)
				: null;
		const stem = file.path.split('/').pop() ?? file.path;
		const parsed = numbers ? parseName(stem) : null;
		const show = parsed?.title ?? '';
		const title = numbers && titleOf(stem, numbers);
		// the name before the numbers, never the title after them (`s03e02 - Journey to the Red Centre`)
		const named =
			letters(show).length >= 4 && !(title && letters(show).includes(letters(title.first)));
		return named ? [{ at, numbers: numbers!, show, year: parsed?.year ?? null }] : [];
	});
	if (!left.length) return placed;
	const found = new Map<number, { answer: PlacedRelease; file: PlacedFile }[]>();
	const take = (rows: typeof left, answer: PlacedRelease, keep: (n: number) => boolean) =>
		rows.forEach(({ at }, n) => {
			if (answer.tmdbId === null || answer.tmdbId === own || !keep(n)) return;
			found.set(at, [...(found.get(at) ?? []), { answer, file: answer.files[n] }]);
		});
	const part = (rows: typeof left): PlaceRequest => ({
		...release,
		files: rows.map(({ at }) => release.files[at]),
	});
	const none = (asked: PlaceRequest): PlacedRelease => ({
		...placed,
		files: asked.files.map((file) => unplaced(file.path)),
	});
	const listed = new Set(((shown?.seasons as any[]) ?? []).map((row) => row?.season_number));
	const later = left.filter(
		({ numbers }) =>
			numbers.season !== null && numbers.season > 0 && !listed.has(numbers.season)
	);
	if (later.length) {
		const asked = part(later);
		const there = await revivalLook(asked, none(asked), sources);
		take(later, there, (n) => there.files[n].season !== null);
	}
	const shows = new Set<number>();
	const sent = release.imdbId ? await resolve(release.imdbId, 'tv', release, sources) : null;
	if (sent?.kind === 'tv' && sent.tmdbId !== null) shows.add(sent.tmdbId);
	// a year the file's name gives, years apart from the release's show's first, is another show's of
	// that name: the 1939 serial's `Buck Rogers 1939 E01 Tomorrow's World` in a pack of 1979's Buck
	// Rogers in the 25th Century is TMDB's Buck Rogers (342652, 1939)
	const yearOf = (date: unknown) =>
		typeof date === 'string' && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null;
	const began = yearOf(shown?.first_air_date);
	const apart = (year: number | null) =>
		year !== null && began !== null && Math.abs(year - began) > 1 ? year : null;
	for (const { show, year } of new Map(
		left.map((row) => [`${row.show}|${row.year}`, row])
	).values()) {
		const other = apart(year);
		if (!other && names(shown).some((name) => name.includes(letters(show)))) continue;
		for (const row of ((await sources.searchTv(show))?.results ?? []).slice(0, 8))
			if (
				names(row).includes(letters(show)) &&
				typeof row.id === 'number' &&
				(!other || yearOf(row.first_air_date) === other)
			)
				shows.add(row.id);
	}
	shows.delete(own);
	const asked = part(left);
	for (const tmdbId of [...shows].slice(0, 8)) {
		const external = (await sources.show(tmdbId))?.external_ids?.imdb_id;
		const imdbId =
			typeof external === 'string' && /^tt\d{7,}$/.test(external) ? external : null;
		const there = await placeOnShow(
			asked,
			{ kind: 'tv', imdbId, tmdbId },
			false,
			sources,
			anime
		);
		const byTitle = titledEach.get(there) ?? [];
		// or, on the show of the year the file's name gives, its own number's episode titled as the file
		// is but for a letter or two: `Buck Rogers 1939 E07 Primative Urge` is the serial's E7 "Primitive
		// Urge"
		const near = await Promise.all(
			left.map(async ({ numbers, year }, n) => {
				const at = there.files[n];
				if (byTitle[n] || at.season === null || !year) return false;
				if (yearOf((await sources.show(tmdbId))?.first_air_date) !== apart(year))
					return false;
				if (at.episode !== numbers.episode) return false;
				const stem = release.files[left[n].at].path.split('/').pop() ?? '';
				const own = titleOf(stem, numbers)?.whole ?? '';
				const name = (
					((await sources.season(tmdbId, at.season))?.episodes as any[]) ?? []
				).find((row) => row?.episode_number === at.episode)?.name;
				const theirs = titleText(typeof name === 'string' ? name : '')?.whole ?? '';
				return (
					own.replace(/ /g, '').length >= 8 &&
					own.split(' ').length === theirs.split(' ').length &&
					distance(own, theirs) <= 2
				);
			})
		);
		if (!there.skipped)
			take(left, there, (n) => (byTitle[n] || near[n]) && there.files[n].season !== null);
	}
	const files = [...placed.files];
	for (const { at, show, year } of left) {
		const hits = found.get(at) ?? [];
		if (new Set(hits.map((hit) => hit.answer.tmdbId)).size !== 1) continue;
		const [{ answer, file }] = hits;
		const other = await sources.show(answer.tmdbId!);
		// the file's own name names that show: one the release's show's name does not hold, the one
		// the id sent names, the one TVDB numbers as the release's series, or the one of the year it gives
		const theirs = names(other).some((name) => name.includes(letters(show)));
		const ours = names(shown).some((name) => name.includes(letters(show)));
		const dated = apart(year) !== null && yearOf(other?.first_air_date) === year;
		if (
			!theirs ||
			(ours && answer.tmdbId !== sent?.tmdbId && file.how !== 'tvdbSeries' && !dated)
		)
			continue;
		files[at] = {
			...file,
			path: files[at].path,
			kind: 'tv',
			...(answer.imdbId ? { imdbId: answer.imdbId } : {}),
			tmdbId: answer.tmdbId!,
			...(answer.tvdbId ? { tvdbId: answer.tvdbId } : {}),
		};
	}
	return { ...placed, files };
}

/** A season and episode written out as such in a name (`S03E11`), never counted or guessed. */
const writtenNumbers = (name: string): string | null => {
	const hit = /(?<![a-z\d])s(\d{1,2})[\s._-]?e(\d{1,3})(?!\d)/i.exec(name);
	return hit && `${Number(hit[1])}|${Number(hit[2])}`;
};

/**
 * A post of one video named as another show's episode than the post is, placed as the video's own
 * name says: Usenet's `Fringe.S03E11.BluRay…-BHDStudio` holds `Spartacus.House.of.Ashur.S01E01.DOMINUS…`,
 * which read as Fringe's show with the file's numbers was Fringe's pilot. Taken only where the
 * post and its video each write a season and episode and the two differ, the video's show is by its
 * whole name one other show TMDB lists (of the year it gives, when it gives one), and TMDB's search
 * for that name does not know it as a title of the post's show (`Ikoku Nikki` is Journal with
 * Witch), and that show lists the episode.
 */
async function postedAsLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	const own = placed.tmdbId;
	if (placed.skipped || placed.kind !== 'tv' || own === null || release.files.length !== 1)
		return placed;
	const stem = release.files[0].path.split('/').pop() ?? '';
	const [posted, written] = [writtenNumbers(release.name), writtenNumbers(stem)];
	if (!posted || !written || posted === written) return placed;
	const { title, year } = parseName(stem);
	const show = letters(title);
	if (show.length < 4 || show === letters(parseName(release.name).title)) return placed;
	const shown = await sources.show(own);
	const alike = [shown?.name, shown?.original_name]
		.map((name) => letters(name))
		.some((name) => name && (name.includes(show) || show.includes(name)));
	if (!shown || alike) return placed;
	const rows = ((await sources.searchTv(title))?.results ?? []) as any[];
	if (rows.some((row) => row?.id === own)) return placed;
	const named = rows.filter(
		(row) =>
			Number.isInteger(row?.id) &&
			[row.name, row.original_name].some((name) => letters(name) === show) &&
			(!year || String(row.first_air_date ?? '').startsWith(String(year)))
	);
	if (named.length !== 1) return placed;
	const external = (await sources.show(named[0].id))?.external_ids?.imdb_id;
	const imdbId = typeof external === 'string' && /^tt\d{7,}$/.test(external) ? external : null;
	const there = await placeOnShow(
		{ ...release, name: stem, imdbId },
		{ kind: 'tv', imdbId, tmdbId: named[0].id },
		false,
		sources,
		anime
	);
	// that show's lists not read just now: asked again, never answered as the post's
	return there.skipped || there.files[0]?.season != null ? there : placed;
}

/**
 * A file its release's show left unplaced whose title is TMDB's but for its spelling
 * (`spelledAlike`), in its own season or the one before or after: The Backyardigans' `S04E04
 * Attack of the 50 Foot Worman` is S4E12 "Attack of the Fifty-Foot Worman", The Crocodile Hunter's
 * `s03e02 - Journey to the Red Centre` S4E4 "Journey to the Red Center". Asked last, of the files
 * every other rule left unplaced, so it moves no file and decides no show; an episode another
 * file holds is not given twice.
 */
async function spellingLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	const { tmdbId } = placed;
	if (placed.skipped || placed.kind !== 'tv' || tmdbId === null) return placed;
	// numbered as TVDB or IMDb do, not on TMDB's lists
	if (placed.files.some((file) => file.how === 'tvdbSeries' || file.how === 'imdb'))
		return placed;
	const single = release.files.length === 1;
	const asked = release.files.flatMap((file, at) => {
		const numbers =
			placed.files[at].season === null && !placed.files[at].kind
				? fileNumbers(release.name, file.folder, file.path, single)
				: null;
		const title =
			numbers?.season != null && numbers.end === null
				? titleOf(file.path.split('/').pop() ?? file.path, numbers)
				: null;
		return title ? [{ at, season: numbers!.season!, title: title.whole }] : [];
	});
	if (!asked.length) return placed;
	const listed = new Set(
		(((await sources.show(tmdbId))?.seasons as any[]) ?? []).map((row) => row?.season_number)
	);
	const lists = new Map<
		number,
		Promise<{ season: number; episode: number; name: string; id: unknown }[]>
	>();
	const episodes = (season: number) => {
		if (!lists.has(season))
			lists.set(
				season,
				sources.season(tmdbId, season).then((list) =>
					((list?.episodes as any[]) ?? []).flatMap((row) =>
						Number.isInteger(row?.episode_number) && typeof row.name === 'string'
							? [
									{
										season,
										episode: row.episode_number as number,
										name: row.name as string,
										id: row.id,
									},
								]
							: []
					)
				)
			);
		return lists.get(season)!;
	};
	const taken = new Set(
		placed.files.flatMap((file) =>
			file.season === null ? [] : [`${file.season}|${file.episode}`]
		)
	);
	const files = [...placed.files];
	for (const { at, season, title } of asked) {
		// a slice at a time: a pack's unplaced files, each against up to three seasons' titles,
		// held the loop for one whole release
		await slice();
		// specials only for a special
		const near = [season - 1, season, season + 1].filter(
			(n) => listed.has(n) && (n > 0 || season === 0)
		);
		const found = spelledAlike(title, (await Promise.all(near.map(episodes))).flat());
		const key = found && `${found.season}|${found.episode}`;
		if (!found || taken.has(key!)) continue;
		taken.add(key!);
		files[at] = {
			...files[at],
			season: found.season,
			episode: found.episode,
			how: 'tmdb',
			tmdbEpisodeId: Number.isInteger(found.id) ? (found.id as number) : null,
		};
	}
	return { ...placed, files };
}

/**
 * Another look at a release DMM could not name, or whose show holds none of its numbered
 * files: the identifier's own answers for the release's name and, when that names nothing,
 * for its first numbered file (`Season 3`, a folder of `Dragon Ball Z Abridged - S03E25 …`).
 * Each title it offers is checked by placing the files on it, and one is taken only if it
 * alone places them; a film only when the release has no numbered file and the title is the
 * name's own. The ids zurg sends come from DMM's hash map, which zurg fills from Plex's
 * matcher: `The.Magicians.S03` came as The Ancient Magus' Bride, `The.100.S04` as It's All
 * About the Looks, and their files placed nowhere on those shows.
 *
 * An answer below the identifier's 98% bar counts only when its title is the name's own by
 * letters, as `ReZERO.-Starting.Life.in.Another.World-.S04E13` reads Re: Zero - Starting
 * Life in Another World. That is a deterministic check, not a lower bar: lowering the bar
 * was measured to add answers right only ~40% of the time (2026-10-12), while a title
 * spelled as the name and a show holding the file's episode are two facts that agree.
 */
/**
 * The show a release's titled files name, when it is another show than the one it was placed
 * on: one TMDB lists under the same name (the 2003 PBS Berenstain Bears beside the 1985 CBS
 * one), one the identifier ranked beside it (`Batman - 086 - Holiday Knights` from a pack of
 * Batman TAS seasons 2-3 is The New Batman Adventures' S1E1), or a franchise show that holds a
 * title as a season (TMDB's Power Rangers numbers Dino Charge as its season 22, which TMDB's
 * find for Dino Charge's own IMDb id does not know). Taken only when most of the release's
 * titled files place on it by their titles, more than on the show it had: the release is
 * placed whole, so a pack that mixes two shows stays on the one most of it is.
 */
async function siblingLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	if (placed.skipped || placed.kind !== 'tv') return placed;
	const single = release.files.length === 1;
	const titles = release.files.flatMap((file) => {
		const numbers = fileNumbers(release.name, file.folder, file.path, single);
		return (numbers && titleOf(file.path.split('/').pop() ?? file.path, numbers)) || [];
	});
	const titled = titles.length;
	// a title that only counts (`Elle (2026) Season 1 Episode 2- Episode 2`) names no show
	const telling = titles.filter(
		({ whole }) => !/\b(?:episode|ep|part|chapter) \d+\b|^tb[ac]\b/.test(whole)
	).length;
	const had = titledFiles.get(placed) ?? 0;
	// a release on IMDb's own list still looks for a show TMDB lists that its titles name as
	// well: Plex's agent knows Power Rangers Dino Charge only as Power Rangers' season 22, not by
	// Dino Charge's IMDb id (tt3521854), which IMDb lists as a series of its own
	const onImdb = placed.tmdbId === null && placesFiles(placed);
	if (titled < 2 || (had * 2 >= titled && !onImdb)) return placed;
	const shown = placed.tmdbId === null ? null : await sources.show(placed.tmdbId);
	const queries = [parseName(release.name).title, shown?.name].filter(
		(query): query is string => typeof query === 'string' && letters(query).length >= 3
	);
	const answer = (await sources.identifier([release.name]))?.get(release.name);
	const ranked = await Promise.all(
		(answer?.kind === 'tv' ? answer.matches.slice(0, 5) : []).map(
			async (match) => (await sources.find(match.imdbId))?.tv_results?.[0]?.id
		)
	);
	// a show TMDB names as the title or a part of it (Power Rangers in Power Rangers Dino Charge),
	// never one that only shares a word (Among Friends, Thomas & Friends for Friends)
	const searched = await Promise.all(
		[...new Set(queries.map((query) => query.toLowerCase()))].map(async (query) =>
			((await sources.searchTv(query))?.results ?? [])
				.filter((row: any) => {
					const name = letters(row?.name);
					return name.length >= 3 && letters(query).includes(name);
				})
				.slice(0, 5)
				.map((row: any) => row?.id)
		)
	);
	// where not one title is the show's own, any other TMDB finds for it, if three in four of at least
	// four titles are that one's: `Voltron.Defender.of.the.Universe.S02E01.In.Search.of.New.Worlds` is
	// Vehicle Force Voltron's (95477), whose name the release's does not hold
	const found = new Set<number>();
	if (had === 0 && telling >= Math.max(titled * 0.75, 4) && placed.tmdbId !== null)
		for (const query of new Set(queries.map((query) => query.toLowerCase())))
			for (const row of ((await sources.searchTv(query))?.results ?? []).slice(0, 5))
				if (typeof row?.id === 'number') found.add(row.id);
	const named = new Set<unknown>([...ranked, ...searched.flat()]);
	const shows = [...new Set([...named, ...found])].filter(
		(id): id is number => typeof id === 'number' && id !== placed.tmdbId
	);
	let best = placed;
	let most = Math.max(had, Math.ceil(titled / 2) - 1, 1);
	for (const tmdbId of shows.slice(0, 8)) {
		const details = await sources.show(tmdbId);
		const external = details?.external_ids?.imdb_id;
		const imdbId =
			typeof external === 'string' && /^tt\d{7,}$/.test(external) ? external : null;
		const there = await placeOnShow(
			release,
			{ kind: 'tv', imdbId, tmdbId },
			false,
			sources,
			anime
		);
		const count = titledFiles.get(there) ?? 0;
		if (!named.has(tmdbId) && count < Math.max(titled * 0.75, 4)) continue;
		if (!there.skipped && (count > most || (onImdb && best === placed && count >= most)))
			[best, most] = [there, count];
	}
	return best;
}

/**
 * A show TMDB lists under the release's own title, by its name or a season's, when the show it
 * was placed on leaves numbered files unplaced: the id sent with `[HEVC] Nodame Cantabile
 * [Season 1]` is the 11-episode drama (34142), the 23 files the anime of that name (45527); TMDB
 * files `[Delta] Rascal Does Not Dream of Santa Claus S02` as season 2, "Rascal Does Not Dream of
 * Santa Claus", of Bunny Girl Senpai (82739), and that title's own show is a one-episode stub.
 * Taken only where one such show places more of the files than any other and than the one it had,
 * or, of those that place as many, is the one made for the service the name was taken from
 * (`streamedOn`). A release DMM named nothing is looked for so too: the identifier reads
 * `JoJos.Bizarre.Adventure.E25…` as a film, and of TMDB's two JoJo's Bizarre Adventure only the
 * 2012 series has an E25, not the 13-episode OVA of 1993.
 */
async function namesakeLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	const unnamed = !placed.kind && !placed.imdbId;
	if (placed.skipped || (!unnamed && (placed.kind !== 'tv' || placed.tmdbId === null)))
		return placed;
	const single = release.files.length === 1;
	const numbered = release.files.filter(
		(file) => fileNumbers(release.name, file.folder, file.path, single) !== null
	).length;
	const count = (answer: PlacedRelease) =>
		answer.files.filter((file) => file.season !== null).length;
	const parsed = parseName(release.name);
	const title = letters(parsed.title);
	const country = countryOf(parsed.title);
	// a release named for another country's series than the show it was placed on, which numbers its
	// episodes too, is not that show's: `survivor.au.s10e23` on the American Survivor
	const shown = country && placed.tmdbId !== null ? await sources.show(placed.tmdbId) : null;
	const foreign = Boolean(
		country &&
		shown?.origin_country?.length &&
		!shown.origin_country.includes(country.code) &&
		// never one named otherwise: a title can end in a word a country's tag is spelt as
		[shown.name, shown.original_name].some(
			(name) => typeof name === 'string' && letters(name) === letters(country.title)
		)
	);
	const here = foreign ? 0 : count(placed);
	if (!numbered || here >= numbered) return placed;
	// a number by a day written year, month and day is a site's scene, no episode: `Freeze.25.03.21…`
	if (unnamed && SHORT_DATE.test(release.name)) return placed;
	// a title of three letters or fewer is searched for only beside a season's number, and only one
	// show of that name answers it: `24.S04E18.1080p.DSNP.WEB-DL`, never Time Bokan's season "24"
	const short = title.length < 4;
	if (
		!title ||
		(short && !/(?:^|[\s._-])s\d{1,2}(?:[\s._-]*e\d{1,3})?(?![a-z\d])/i.test(release.name))
	)
		return placed;
	const rows = async (query: string) =>
		((await sources.searchTv(query))?.results ?? []).filter(
			(row: any) => typeof row?.id === 'number' && row.id !== placed.tmdbId
		);
	const found: any[] = (await rows(parsed.title)).slice(0, 8);
	const add = (more: any[]) => {
		const known = new Set(found.map((row) => row.id));
		found.push(...more.filter((row) => !known.has(row.id)).slice(0, 8));
	};
	// a year its name gives may be the title's own: `Space.1999.S02` is Space: 1999
	const whole = parsed.year ? `${title}${parsed.year}` : null;
	if (whole) add(await rows(`${parsed.title} ${parsed.year}`));
	if (country)
		add(
			(await rows(country.title)).filter((row: any) =>
				row.origin_country?.includes(country.code)
			)
		);
	const dated: number[] = [];
	const exact: number[] = [];
	const local: number[] = [];
	for (const { id } of found) {
		const details = await sources.show(id);
		const names = [
			details?.name,
			details?.original_name,
			...(short ? [] : ((details?.seasons as any[]) ?? []).map((row) => row?.name)),
		].flatMap((name) => (typeof name === 'string' ? [letters(name)] : []));
		if (whole && names.includes(whole)) dated.push(id);
		else if (names.includes(title)) exact.push(id);
		else if (
			country &&
			details?.origin_country?.includes(country.code) &&
			names.some((name) => country.names.includes(name))
		)
			local.push(id);
	}
	if (short && exact.length !== 1) return placed;
	const on = async (ids: number[]) => {
		const better: PlacedRelease[] = [];
		for (const tmdbId of ids) {
			const external = (await sources.show(tmdbId))?.external_ids?.imdb_id;
			const imdbId =
				typeof external === 'string' && /^tt\d{7,}$/.test(external) ? external : null;
			const there = await placeOnShow(
				release,
				{ kind: 'tv', imdbId, tmdbId },
				false,
				sources,
				anime
			);
			if (!there.skipped && count(there) > here) better.push(there);
		}
		return better;
	};
	// a name that is a show's whole is that show's: `This.Is.Us` is no American `This Is`
	const named = [dated, exact, local].find((ids) => ids.length) ?? [];
	const listed: PlacedRelease[] = [];
	// never by another episode that shares only a short title: `S03E18-John` is no S2E10
	for (const there of await on(named))
		if (!(await titledSo(release, there, sources)).stray) listed.push(there);
	// a title that is an episode's says more than any year: `Shameless.2010.S07E05.Own.Your.Shit` is
	// the American series', though the British aired its S7E5 that year
	const titled = await titledAlike(release, listed, sources);
	const dating = await ofYear(named === dated ? null : parsed.year, named, listed, sources);
	const unsure =
		dating.unsure ||
		(!parsed.year &&
			!titled.alike.length &&
			(await rivalLists(release, named, listed, sources)));
	const ofThen = unsure ? [] : dating.shows;
	// never one that places fewer of a pack's files than those the year leaves
	const top = Math.max(0, ...(unsure ? listed : ofThen).map(count));
	const alike = titled.alike.filter(
		(there) => count(there) >= top && (titled.sure || ofThen.includes(there))
	);
	const full = ofThen.filter((there) => count(there) === top);
	const most = alike.length
		? alike
		: full.length > 1 && !titled.contradicted
			? full.filter((there) => !titled.other.includes(there))
			: full;
	// a show named otherwise is the release's where its episodes are titled as the files are, and no
	// show of the very name could be: `101.Dalmatians.S02E53`, TMDB's 101 Dalmatians: The Series
	if (
		unnamed &&
		!short &&
		(!named.length || titled.contradicted) &&
		titlesOf(release).some((own) => letters(own).length >= 8)
	) {
		const proven: PlacedRelease[] = [];
		for (const there of await on(
			found.map((row) => row.id).filter((id: number) => !named.includes(id))
		)) {
			const { alike, other, letters: length } = await titledSo(release, there, sources);
			if (alike && !other && length >= 8) proven.push(there);
		}
		if (proven.length === 1) return proven[0];
	}
	// a title none of them gives is a dub's, or another show's: then only one the service made is
	// taken by it (`Big.Mouth.S01E02.Todos.Sangran.NF`), never one for want of a rival's
	const made =
		most.length < 2
			? most
			: titled.contradicted && servedBy(release.name)
				? await madeFor(release, most, sources)
				: await streamedOn(release, most, sources);
	const timed = made.length > 1 ? await runsAsLong(release, made, sources) : made;
	// a rip of a streaming service leaves the year out of a remake's name too (both MacGyvers are on
	// Prime Video), so there a name without one says nothing
	const [best, ...tied] =
		timed.length > 1 && !servedBy(release.name)
			? await tvdbTitled(release, timed, sources)
			: timed;
	return best && !tied.length ? best : placed;
}

/**
 * Of shows a release places as well on, the one TheTVDB titles as the name does, with no year or
 * country beside it: scene names follow TVDB, which titles the 2002 BBC series `Top Gear` and the
 * original `Top Gear (1978)`, so `Top.Gear.S29E03.1080p.WEB.H264-CBFM` is the 2002 series, though
 * TMDB names both Top Gear and both hold an S29E03 (a sponsor's zurg, Discord, 2026-11-01).
 * Narrowed only for a name giving no year, where TVDB answered for every show, titles one alone so,
 * and content-identifier ranks that show first for the name.
 */
async function tvdbTitled(
	release: PlaceRequest,
	shows: PlacedRelease[],
	sources: PlacementSources
): Promise<PlacedRelease[]> {
	const { title, year } = parseName(release.name);
	if (year || !sources.tvdbNamesOf) return shows;
	const names = await Promise.all(
		shows.map((there) => (there.imdbId ? sources.tvdbNamesOf!(there.imdbId) : null))
	);
	if (names.some((list) => list === null)) return shows;
	const titledSo = shows.filter((_, at) =>
		names[at]!.some((name) => letters(name) === letters(title))
	);
	// and the show content-identifier ranks first for the name: a P2P name drops the year scene
	// keeps, so `The.Flash.S01E04.Going.Rogue…` is the 2014 series TVDB titles `The Flash (2014)`
	const top = (await sources.identifier([release.name]))?.get(release.name)?.matches[0];
	return titledSo.length === 1 && top && titledSo[0].imdbId === top.imdbId ? titledSo : shows;
}

/**
 * A show TVDB finds by the release's title and year where TMDB's search cannot: TMDB names the
 * 1995 TBS drama Second Chance (130211) only `セカンド．チャンス`, with no English title, so
 * `Second.Chance.1995.dvdrip-xpost`'s `Second.Chance.01`-`12` found no show, while TVDB (342780)
 * names it Second Chance in English and links TMDB's id. Taken only for a release that places
 * nothing and whose name gives a year, where one TMDB show is linked from the TVDB series of that
 * title first aired that year, and that show places its files.
 */
async function tvdbNameLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	if (placed.skipped || placed.tmdbId !== null || placesFiles(placed) || !sources.searchTvdb)
		return placed;
	const { title, year } = parseName(release.name);
	if (!year || letters(title).length < 4) return placed;
	const shows = new Set<number>();
	for (const row of (await sources.searchTvdb(title, year)) ?? []) {
		const names = [row?.name, ...Object.values(row?.translations ?? {})];
		if (
			Number(row?.year) !== year ||
			!names.some((name) => typeof name === 'string' && letters(name) === letters(title))
		)
			continue;
		for (const remote of row?.remote_ids ?? [])
			if (remote?.sourceName === 'TheMovieDB.com' && Number(remote.id) > 0)
				shows.add(Number(remote.id));
	}
	if (shows.size !== 1) return placed;
	const [tmdbId] = shows;
	const external = (await sources.show(tmdbId))?.external_ids?.imdb_id;
	const imdbId = typeof external === 'string' && /^tt\d{7,}$/.test(external) ? external : null;
	const there = await placeOnShow(release, { kind: 'tv', imdbId, tmdbId }, false, sources, anime);
	return !there.skipped && placesFiles(there) ? there : placed;
}

/** How far a file's length may be from its episode's runtime on TMDB and still be that episode. */
const RUNTIME_SHARE = 0.2;

/**
 * Of shows a release places as well on, the one whose episodes run as long as its files, by the
 * lengths the caller sent: TMDB's two JoJo's Bizarre Adventure both hold an E01, and
 * `JoJos.Bizarre.Adventure.E01…`'s 24.2 minutes are the 2012 series' 24, not the 1993 OVA's 35
 * (zurg-usenet on fun, 2026-11-10). Narrowed only where every other show has a file running
 * further than RUNTIME_SHARE from the runtime TMDB lists for its episode (or episodes); a show
 * with no such runtime, a file sent without a length, or one placed as a part, rules out nothing.
 */
async function runsAsLong(
	release: PlaceRequest,
	shows: PlacedRelease[],
	sources: PlacementSources
): Promise<PlacedRelease[]> {
	const verdicts = await Promise.all(
		shows.map(async (there) => {
			let fits: boolean | null = null;
			for (const [at, file] of there.files.entries()) {
				const seconds = release.files[at]?.duration;
				if (!seconds || file.season === null || file.episode === null || file.part)
					continue;
				const list = (await sources.season(there.tmdbId!, file.season))?.episodes ?? [];
				let minutes = 0;
				for (let e = file.episode; e <= (file.episodeEnd ?? file.episode); e++) {
					const runtime = list.find((row: any) => row?.episode_number === e)?.runtime;
					if (typeof runtime !== 'number' || runtime <= 0) return null;
					minutes += runtime;
				}
				if (Math.abs(seconds / 60 - minutes) > RUNTIME_SHARE * minutes) return false;
				fits = true;
			}
			return fits;
		})
	);
	const fitting = shows.filter((_, at) => verdicts[at]);
	return fitting.length === 1 && verdicts.every((v) => v !== null) ? fitting : shows;
}

const SHORT_DATE = /(?<!\d)\d{2}([\s._-])(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])(?!\d)/;

// The service a scene name says it was taken from, as TMDB's network id: `Kingdom.S02E02.1080p.NF.
// WEB-DL…-ExREN` is Netflix's Korean Kingdom, beside three other Kingdoms that hold an S02E02
const SERVICES: [RegExp, number[]][] = [
	[/(?:^|[\s._-])NF(?=[\s._-]|$)/i, [213]], // Netflix
	[/(?:^|[\s._-])AMZN(?=[\s._-]|$)/i, [1024]], // Prime Video
	[/(?:^|[\s._-])DSNP(?=[\s._-]|$)/i, [2739]], // Disney+
	[/(?:^|[\s._-])ATVP(?=[\s._-]|$)/i, [2552]], // Apple TV
	[/(?:^|[\s._-])HULU(?=[\s._-]|$)/i, [453]], // Hulu
	[/(?:^|[\s._-])ALL4(?=[\s._-]|$)/i, [26]], // Channel 4
	[/(?:^|[\s._-])iP(?=[\s._-]|$)/, [4, 332]], // BBC iPlayer: BBC One, BBC Two
];

const servedBy = (name: string) => SERVICES.find(([tag]) => tag.test(name))?.[1];
// the networks above whose shows are on no rival service
const STREAMERS = [213, 1024, 2739, 2552];

// The country a release's name says a show is of, after its title: `Survivor.AU`, `Love.Island.US`.
// ponytail: the countries releases were seen to name; add one when it turns up
const COUNTRIES: [RegExp, string, string[]][] = [
	[/\s(?:USA?)$/i, 'US', ['us', 'usa']],
	[/\s(?:UK|GB)$/i, 'GB', ['uk']],
	[/\s(?:AU|AUS)$/i, 'AU', ['au', 'australia', 'australian']],
	[/\sNZ$/i, 'NZ', ['nz', 'newzealand']],
	[/\s(?:ZA|SA)$/i, 'ZA', ['za', 'southafrica']],
	[/\sCA$/i, 'CA', ['ca', 'canada']],
	[/\sKR$/i, 'KR', ['kr', 'korea']],
];
function countryOf(name: string): { title: string; code: string; names: string[] } | null {
	const [tag, code, words] = COUNTRIES.find(([ending]) => ending.test(name)) ?? [];
	if (!tag || !code || !words) return null;
	const title = name.replace(tag, '').trim();
	const own = letters(title);
	if (own.length < 3) return null;
	return { title, code, names: [own, ...words.flatMap((word) => [own + word, word + own])] };
}

/** Whether an episode's title tells one show from another: every show has a `Pilot`, and a `2화` ("episode 2"). */
const telling = (title: string): boolean =>
	!GENERIC.test(title) &&
	!/^(?:the )?(?:(?:series|season) )?(?:pilot|finale|premiere)(?: (?:episode|part))?(?: \d+)?$/.test(
		title
	) &&
	!/^第?\s*\d+\s*(?:화|회|話|话|集|回)?$/.test(title.normalize('NFC'));

/** Each file's title after its numbers, a lone file's as its release gives it where its name has none. */
function titlesOf(release: PlaceRequest): string[] {
	const single = release.files.length === 1;
	const show = letters(parseName(release.name).title);
	return release.files.map(({ folder, path }) => {
		const numbers = fileNumbers(release.name, folder, path, single);
		if (!numbers) return '';
		const given = [titleOf(path.split('/').pop() ?? path, numbers)?.whole];
		if (single) given.push(titleOf(release.name, numbers)?.whole);
		// a show's name after a token that comes first is no title: `[S01E02] Big Mouth`
		return given.find((title) => title && telling(title) && letters(title) !== show) ?? '';
	});
}

/**
 * How many of a release's files are titled as the episode of their own numbers, which they are
 * placed on, and how many otherwise, with the letters of the longest title alike. Where TMDB calls
 * it `Episode 5`, which says neither, TVDB's title does: the British Shameless' S6E5 is its
 * "Miscarriage of Marriage", as the file is. An episode found by its title at other numbers counts
 * half, and only by a long title: `Spider.Man.S01E12.Halloween.Moon` is TMDB's S1E11, but every
 * Deal or No Deal has a Dave. A lone file placed so is a "stray".
 */
async function titledSo(
	release: PlaceRequest,
	there: PlacedRelease,
	sources: PlacementSources
): Promise<{ alike: number; other: number; letters: number; sure: boolean; stray: boolean }> {
	const single = release.files.length === 1;
	const tvdbId = (await sources.show(there.tmdbId!))?.external_ids?.tvdb_id;
	const listed = (tvdbId ? await sources.tvdbEpisodes?.(tvdbId) : null) ?? [];
	const titles = titlesOf(release);
	const score = { alike: 0, other: 0, letters: 0, sure: false, stray: false };
	const own = (name: unknown) => {
		const text = typeof name === 'string' ? titleText(name)?.whole : undefined;
		return text && telling(text) ? letters(text) : '';
	};
	const same = (asked: string, name: string) =>
		asked === name ||
		(Math.min(asked.length, name.length) >= 4 &&
			(asked.includes(name) ||
				name.includes(asked) ||
				distance(asked, name) <= Math.floor(name.length / 5)));
	for (const [at, file] of there.files.entries()) {
		if (file.season === null || file.episode === null) continue;
		const { folder, path } = release.files[at];
		const numbers = titles[at] ? fileNumbers(release.name, folder, path, single) : null;
		const asked = letters(titles[at]);
		if (!numbers || !asked) continue;
		const rows = (await sources.season(there.tmdbId!, file.season))?.episodes ?? [];
		const placed = rows.find((row: any) => row?.episode_number === file.episode);
		const meant = listed.find(
			(row) => row.seasonNumber === numbers.season && row.number === numbers.episode
		);
		const [tmdb, tvdb] = [own(placed?.name), own(meant?.name)];
		const name = tmdb || tvdb;
		if (!name) continue;
		if (!same(asked, name)) {
			// a title of two or three letters is as likely a tag
			if (asked.length >= 4) score.other++;
			continue;
		}
		const numbered =
			numbers.season === null ||
			(numbers.season === file.season && numbers.episode === file.episode);
		const long = Math.min(asked.length, name.length) >= 8;
		// TheTVDB's episode of those numbers is TMDB's of others where they air the same week
		const apart = Math.abs(Date.parse(placed?.air_date ?? '') - Date.parse(meant?.aired ?? ''));
		const sure =
			numbered || (tvdb && same(asked, tvdb) && (long || apart <= 7 * 24 * 60 * 60 * 1000));
		if (!sure && !long) {
			score.stray ||= single;
			continue;
		}
		score.alike += sure ? 1 : 0.5;
		score.sure ||= Boolean(sure);
		score.letters = Math.max(score.letters, Math.min(asked.length, name.length));
	}
	return score;
}

/**
 * Of shows a release is placed on, those whose episodes are titled as its files are, best first
 * told apart (`Shameless.S07E05.Own.Your.Shit` is the American series', not the British), and
 * those titled otherwise. `contradicted` where the files' titles are none of the shows': the one
 * that titles nothing is no more the release's for that (`Shameless.S01E05.Tres.Chicos` is no
 * Russian Shameless).
 */
async function titledAlike(
	release: PlaceRequest,
	shows: PlacedRelease[],
	sources: PlacementSources
): Promise<{
	alike: PlacedRelease[];
	other: PlacedRelease[];
	contradicted: boolean;
	sure: boolean;
}> {
	const scores = await Promise.all(
		shows.map(async (there) => {
			const { alike, other, sure } = await titledSo(release, there, sources);
			return { net: alike - other, sure };
		})
	);
	const best = Math.max(0, ...scores.map(({ net }) => net));
	const alike = best > 0 ? shows.filter((_, at) => scores[at].net === best) : [];
	const other = shows.filter((_, at) => scores[at].net < 0);
	return {
		alike,
		other,
		contradicted: shows.length > 1 && !alike.length && other.length >= shows.length - 1,
		sure: scores.some(({ net, sure }) => net === best && sure),
	};
}

/** The year a show a release is placed on began, and those the season and episode it is placed on aired. */
async function yearsOf(
	there: PlacedRelease,
	sources: PlacementSources
): Promise<{ began: number | null; aired: (number | null)[] }> {
	const yearIn = (date: unknown) =>
		typeof date === 'string' && date ? Number(date.slice(0, 4)) : null;
	const details = await sources.show(there.tmdbId!);
	const aired: (number | null)[] = [];
	// all of them: a season's episodes air in two years as often as in one
	for (const number of new Set(there.files.map((file) => file.season))) {
		if (number === null) continue;
		aired.push(
			yearIn(details?.seasons?.find((row: any) => row?.season_number === number)?.air_date)
		);
		const placed = new Set(
			there.files.filter((file) => file.season === number).map((file) => file.episode)
		);
		for (const row of (await sources.season(there.tmdbId!, number))?.episodes ?? [])
			if (placed.has(row?.episode_number)) aired.push(yearIn(row?.air_date));
	}
	return { began: yearIn(details?.first_air_date), aired };
}

const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000;
/** Whether a show had a season lately, so that TMDB's list of it may be behind. */
const growing = (show: any): boolean =>
	(show?.seasons ?? []).some(
		(row: any) => Date.parse(row?.air_date ?? '') > Date.now() - TWO_YEARS_MS
	);

/**
 * Whether another show of the name still airs and TheTVDB lists the release's episode of it, where
 * TMDB does not yet: 2023's British Deal or No Deal has an S3E23, "Geri", as 2005's has.
 */
async function rivalLists(
	release: PlaceRequest,
	named: number[],
	shows: PlacedRelease[],
	sources: PlacementSources
): Promise<boolean> {
	const single = release.files.length === 1;
	const asked = release.files
		.map(({ folder, path }) => fileNumbers(release.name, folder, path, single))
		.find((numbers) => numbers?.season);
	if (!asked || !shows.length) return false;
	for (const id of named) {
		if (shows.some((there) => there.tmdbId === id)) continue;
		const show = await sources.show(id);
		const tvdbId = show?.external_ids?.tvdb_id;
		if (!growing(show) || !tvdbId) continue;
		const rows = (await sources.tvdbEpisodes?.(tvdbId)) ?? [];
		if (rows.some((row) => row.seasonNumber === asked.season && row.number === asked.episode))
			return true;
	}
	return false;
}

/**
 * Of shows a release is placed on, those of the year its name gives: begun in it, or airing the
 * episode or its season then (`Deal.or.No.Deal.UK.2023.S02E66` is the series of 2023,
 * `The.Equalizer.2023.S03E10` the one that aired it), else begun a year either side of it.
 * `unsure` where one of the name begun that year does not list the episode, though it may yet, and
 * none aired it then.
 */
async function ofYear(
	year: number | null,
	named: number[],
	shows: PlacedRelease[],
	sources: PlacementSources
): Promise<{ shows: PlacedRelease[]; unsure: boolean }> {
	if (!year) return { shows, unsure: false };
	const years = await Promise.all(shows.map((there) => yearsOf(there, sources)));
	const placedOn = new Set(shows.map((there) => there.tmdbId));
	let unlisted = false;
	let behind = false;
	for (const id of named) {
		if (placedOn.has(id)) continue;
		const show = await sources.show(id);
		if (!String(show?.first_air_date ?? '').startsWith(`${year}`)) continue;
		unlisted = true;
		// the list of a show long over is whole: 2005's American Deal or No Deal has no season 11
		behind ||= growing(show);
	}
	const aired = shows.filter((_, at) => years[at].aired.includes(year));
	const begun = shows.filter((_, at) => years[at].began === year);
	if (behind) {
		const others = aired.filter((there) => !begun.includes(there));
		return others.length ? { shows: others, unsure: false } : { shows: begun, unsure: true };
	}
	const then = shows.filter((there) => begun.includes(there) || aired.includes(there));
	if (then.length) return { shows: then, unsure: false };
	const near = shows.filter(
		(_, at) => !unlisted && Math.abs((years[at].began ?? 0) - year) === 1
	);
	return { shows: near.length ? near : shows, unsure: !near.length };
}

const networksOf = async (there: PlacedRelease, sources: PlacementSources): Promise<number[]> =>
	((await sources.show(there.tmdbId!))?.networks ?? []).map((row: any) => row?.id);

/** Of shows a release places as well on, those TMDB lists as made for the service its name says it was taken from. */
async function madeFor(
	release: PlaceRequest,
	shows: PlacedRelease[],
	sources: PlacementSources
): Promise<PlacedRelease[]> {
	const networks = servedBy(release.name) ?? [];
	const own = await Promise.all(shows.map((there) => networksOf(there, sources)));
	return shows.filter((_, at) => own[at].some((id) => networks.includes(id)));
}

/**
 * Those made for that service, else those no rival made: a service carries what others made too, but
 * never a rival's own, so `Big.Mouth.S01E01.1080p.DSNP` is the Korean drama, not Netflix's cartoon.
 */
async function streamedOn(
	release: PlaceRequest,
	shows: PlacedRelease[],
	sources: PlacementSources
): Promise<PlacedRelease[]> {
	if (!servedBy(release.name)) return shows;
	const made = await madeFor(release, shows, sources);
	if (made.length) return made;
	const own = await Promise.all(shows.map((there) => networksOf(there, sources)));
	return shows.filter(
		(_, at) => !own[at].length || own[at].some((id) => !STREAMERS.includes(id))
	);
}

// A film a show's release carries beside its episodes: `[Movie 02] Heroes Rising`, `One Piece Movie
// 05 (2004) - The Cursed Holy Sword`, `Mask of The Phantasm (1993 - 1080p BluRay)`, a `Movies` folder.
// A title's words: a number (`Jujutsu Kaisen 0`), never an article (`Ranma ½: The Movie, Big Trouble…`).
const titleWords = (text: string) =>
	text
		.toLowerCase()
		.replace(/['’`]/g, '')
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => (word.length > 2 || /^\d+$/.test(word)) && word !== 'the');
const FILM_WORD = /(?:^|[^a-z])(?:movies?|films?)(?:[^a-z]|$)/i;
const FILM_YEAR = /[[(]\s*(?:19|20)\d{2}\b/;
const FILM_FOLDER = /(?:^|\/)[^/]*\b(?:movies?|films?|tv movies)\b[^/]*$/i;

/**
 * Each film of a show's release named on its own: a file left unplaced whose name or folder says
 * it is a film, asked about by its name with the show's title before it where the name lacks it,
 * and taken where the identifier is sure of a film, or its film is titled as the name by letters
 * in the year the name says, and TMDB's find knows the film.
 */
async function filmLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	if (placed.skipped || placed.kind !== 'tv') return placed;
	const shown = placed.tmdbId === null ? null : await sources.show(placed.tmdbId);
	const show = shown?.name ?? parseName(release.name).title;
	const asked = placed.files.flatMap((file, at) => {
		if (file.season !== null) return [];
		const { path, folder } = release.files[at];
		const stem = (path.split('/').pop() ?? path).replace(/\.[a-z0-9]{2,4}$/i, '');
		// or a release's one file: `[Arid] Fate kaleid liner Prisma☆Illya Prisma☆Phantasm`
		const shaped =
			FILM_WORD.test(stem) ||
			FILM_YEAR.test(stem) ||
			FILM_FOLDER.test(folder ?? '') ||
			release.files.length === 1;
		// or any of a release that says it holds a film, asked of TMDB's search alone (below):
		// `[Tsuki-Hatsuyuki-Kaitou]_Fairy_Tail_OVA-Movie`'s `Fairy_Tail_-_The_Phoenix_Priestess`
		if (!shaped && !FILM_WORD.test(release.name)) return [];
		const own = stem.replace(/^\s*(?:\[[^\]]*\][\s._-]*)+/, '');
		const name = letters(own).includes(letters(show)) ? own : `${show} ${own}`;
		return [{ at, name, shaped }];
	});
	if (!asked.length) return placed;
	const names = [...new Set(asked.flatMap((a) => (a.shaped ? [a.name] : [])))];
	const answers = names.length ? await sources.identifier(names) : null;
	const files = [...placed.files];
	for (const { at, name, shaped } of asked) {
		if (!shaped) continue;
		const answer = answers?.get(name);
		const top = answer?.matches[0];
		if (!answer || !top || answer.kind !== 'movie' || refused(name, answer)) continue;
		const spelled =
			letters(top.title) === letters(answer.parsedTitle) &&
			(!answer.parsedYear || !top.year || Math.abs(answer.parsedYear - top.year) <= 1);
		if (!answer.confident && !spelled) continue;
		// the film's own title in the name, the show's words aside: `Beavis and Butt-Head {1995}
		// Virtual Stupidity` is no Beavis and Butt-Head Do America, and the Six Million Dollar Man's
		// three pilot films all read as the one titled as the show
		// or, the film's words and number left out, as the name may leave them (`Ranma ½: The Movie 2,
		// Nihao My Concubine` is `Ranma_½_Movie_Nihao_My_Concubine`)
		const named = titleWords(name);
		const holds = (title: string) => {
			const own = titleWords(title).filter((word) => !titleWords(show).includes(word));
			return own.length > 0 && own.every((word) => named.includes(word));
		};
		if (!holds(top.title) && !holds(top.title.replace(/\b(?:movie|film)s?\s*\d*/gi, ' ')))
			continue;
		const movie = (await sources.find(top.imdbId))?.movie_results?.[0]?.id;
		if (typeof movie !== 'number') continue;
		files[at] = { ...files[at], kind: 'movie', imdbId: top.imdbId, tmdbId: movie };
	}
	// else TMDB's one film titled as the show and the words the file names beyond it, in the year the
	// name gives if it does: `[Anime Time] Fairy Tail - Movie 01 - Dragon Cry` is "Fairy Tail: Dragon
	// Cry", `[SubsPlease] Kaijuu 8-gou - Mission Recon` "Kaiju No. 8: Mission Recon" (a fansub's title
	// before its first ` - ` is the show's, however it spells it)
	for (const { at } of asked) {
		if (files[at].kind || !sources.searchMovie || !sources.movieIds) continue;
		const stem = (release.files[at].path.split('/').pop() ?? release.files[at].path)
			.replace(/\.[a-z0-9]{2,4}$/i, '')
			.replace(/^\s*(?:\[[^\]]*\][\s._-]*)+/, '');
		const dashed = fansubShaped(release.files[at].path) ? stem.split(' - ') : [];
		const named = dashed.length > 1 ? dashed.slice(1).join(' - ') : stem;
		const { year } = parseName(stem);
		const yearOf = (row: any) => Number(String(row?.release_date ?? '').slice(0, 4));
		// a name with no year that says no film names only one titled with the show's name too:
		// `Rivales [HDTV] 1080p][Cap.208]`, sent with Rivals' id, is no part of the 2008 film Rivales
		const withShow = (title: string) => {
			const all = new Set(titleText(title)?.whole.split(' ') ?? []);
			return (titleText(show)?.whole.split(' ') ?? []).every((word) => all.has(word));
		};
		// words in parentheses may be the title's (`The_Phoenix_Priestess_(Prologue)`) or not
		// (`(iTunes)`): asked with them first, and without them where TMDB finds nothing so named
		for (const own of new Set([filmWords(named, show, true), filmWords(named, show)])) {
			if (letters(own).length < 4) continue;
			const rows = (
				(await sources.searchMovie(`${show} ${own}`, year ?? undefined))?.results ?? []
			).filter(
				(row: any) =>
					typeof row?.title === 'string' &&
					(year
						? Math.abs(yearOf(row) - year) <= 1
						: FILM_WORD.test(stem) || withShow(row.title))
			);
			if (!rows.length) continue;
			let found = rows.filter((row: any) => filmWords(row.title, show) === own);
			// else the one film the search finds, where TMDB titles it elsewhere with every word the
			// name gives: `Fairy_Tail_-_The_Phoenix_Priestess_(Prologue)` is "Fairy Tail: Phoenix
			// Priestess - The First Morning", in the US "Fairy Tail the Movie Prologue: Phoenix
			// Priestess - The First Morning"
			if (!found.length && rows.length === 1 && sources.movieTitles) {
				const titles = (await sources.movieTitles(rows[0].id))?.titles ?? [];
				const held = titles.some((other: any) => {
					const all = filmWords(String(other?.title ?? ''), show).split(' ');
					return own.split(' ').every((word) => all.includes(word));
				});
				if (held) found = rows;
			}
			const imdbId =
				found.length === 1 ? (await sources.movieIds(found[0].id))?.imdb_id : null;
			if (typeof imdbId === 'string' && /^tt\d{7,}$/.test(imdbId))
				files[at] = { ...files[at], kind: 'movie', imdbId, tmdbId: found[0].id };
			break;
		}
	}
	return { ...placed, files };
}

/**
 * A film's title as words, the show's, a film's words and its number in the series, an episode token
 * and the release's tags left out: `Movie 01 - Dragon Cry` and "Fairy Tail: Dragon Cry" are both
 * `dragon cry` beside Fairy Tail. `parenthesized` keeps the words in parentheses.
 */
function filmWords(text: string, show: string, parenthesized = false): string {
	const shown = new Set(titleText(show)?.whole.split(' ') ?? []);
	const tags = parenthesized ? /\[[^\]]*\]/g : /[[(][^\])]*[\])]/g;
	const list = (titleText(text.replace(tags, ' '))?.whole ?? '').split(' ');
	return list
		.filter(
			(word, n) =>
				word &&
				!shown.has(word) &&
				!/^(?:movies?|films?|the|an?)$/.test(word) &&
				!/^s\d{1,2}e\d{1,3}$/.test(word) &&
				!(/^\d+$/.test(word) && /^(?:movies?|films?)$/.test(list[n - 1] ?? ''))
		)
		.join(' ');
}

async function secondLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	const single = release.files.length === 1;
	const numbered = release.files.filter(
		(file) => fileNumbers(release.name, file.folder, file.path, single) !== null
	);
	const unnamed = placed.tmdbId === null;
	// files placed by their numbers alone, while their titles name none of the episodes there, are
	// not that show's: `Season 3` came with Chihayafuru's episode tt2741248, and Dragon Ball Z
	// Abridged's `S03E01 - There's Something About Maron` landed on Chihayafuru's S3E1
	const titled = numbered.filter((file) => {
		const numbers = fileNumbers(release.name, file.folder, file.path, single);
		return numbers && titleOf(file.path.split('/').pop() ?? file.path, numbers);
	}).length;
	const untitled = titled >= 2 && (titledFiles.get(placed) ?? 0) === 0;
	if (
		placed.skipped ||
		(unnamed && placesFiles(placed)) ||
		(!unnamed &&
			(placed.kind !== 'tv' || !numbered.length || (placesFiles(placed) && !untitled)))
	) {
		return placed;
	}
	const file = numbered[0]?.path
		.split('/')
		.pop()
		?.replace(/\.[a-z0-9]{2,4}$/i, '');
	const names = [...new Set([release.name, ...(file ? [file] : [])])];
	const answers = await sources.identifier(names);
	for (const name of names) {
		const answer = answers?.get(name);
		const top = answer?.matches[0];
		if (!answer || !top || !answer.kind || refused(name, answer)) continue;
		// a title the name only spells, with no other fact behind it, never overrides the id sent:
		// `Batman - 086 - Holiday Knights` spells the 1966 Batman, whose season 2 has an E52
		if (!answer.confident && !unnamed) continue;
		// the title as the identifier read the name, or as DMM does where the identifier runs on past
		// it: `Would.I.Lie.to.You-S16E03-Shirley.Ballas…` is one title to the identifier, and
		// `[philosophy-raws][Samurai Champloo][26]…` none
		const spelled = [answer.parsedTitle, parseName(name).title]
			.flatMap((title = '') => [title, title.replace(TITLE_EPISODE, '')])
			.map((title) => letters(title))
			.filter((title) => title.length >= 3);
		const own = (match: IdentifierMatch) => spelled.includes(letters(match.title));
		const leading = answer.matches.findIndex((match) => !own(match));
		const offered = answer.confident
			? [top]
			: answer.matches
					.slice(0, leading === -1 ? undefined : leading)
					.filter(
						(match) =>
							!(
								answer.kind === 'movie' &&
								answer.parsedYear &&
								match.year &&
								Math.abs(answer.parsedYear - match.year) > 1
							)
					);
		// a title IMDb spells otherwise than the name and TMDB as it, among the identifier's: `KonoSuba`
		// is an alternative title of TMDB's KONOSUBA - God's blessing on this wonderful world!,
		// `Teasing Master Takagi-san` TMDB's name for IMDb's Karakai Jouzu no Takagi-san, and `Would I
		// Lie To You AU` the Australian show's, which the identifier ranks below the British one
		if (!offered.length && answer.kind === 'tv' && spelled.length) {
			for (const match of answer.matches.slice(0, 5)) {
				const tv = (await sources.find(match.imdbId))?.tv_results?.[0]?.id;
				const shown = typeof tv === 'number' ? await sources.show(tv) : null;
				const names = [
					shown?.name,
					shown?.original_name,
					...((shown?.alternative_titles?.results as any[]) ?? []).map(
						(row) => row?.title
					),
				];
				if (names.some((name) => spelled.includes(letters(name)))) offered.push(match);
			}
		}
		if (answer.kind === 'movie') {
			if (!unnamed || numbered.length || offered.length !== 1) continue;
			const title = await resolve(offered[0].imdbId, 'movie', release, sources);
			if (title?.kind === 'movie' && title.tmdbId !== null) {
				return { ...title, files: release.files.map((f) => unplaced(f.path)) };
			}
			continue;
		}
		const tried: PlacedRelease[] = [];
		for (const match of offered) {
			const title = await resolve(match.imdbId, 'tv', release, sources);
			if (
				title?.kind !== 'tv' ||
				(title.tmdbId === null && !title.listed) ||
				(title.tmdbId ?? title.imdbId) === (placed.tmdbId ?? placed.imdbId)
			)
				continue;
			const there = await placeRelease(release, title, sources, anime);
			const show = (answer: PlacedRelease) => answer.tmdbId ?? answer.imdbId;
			// two titles can land on one show: the 2024 drama Teasing Master Takagi-san, holding no
			// season 2, hands `S02E01` to the anime index's show, the anime the identifier ranked first
			if (!there.skipped && placesFiles(there) && !tried.some((t) => show(t) === show(there)))
				tried.push(there);
		}
		// never one that places fewer of the files than the id sent: `Die.schweizer.Familie.Robinson.S01`'s
		// German titles name none of Flone of the Mysterious Island's, where all 50 files are placed, and
		// the identifier offered the 1975 Swiss Family Robinson by its German title, holding 20
		const count = (answer: PlacedRelease) =>
			answer.files.filter((f) => f.season !== null).length;
		const held = unnamed ? 0 : count(placed);
		tried.splice(0, tried.length, ...tried.filter((there) => count(there) >= held));
		if (tried.length === 1) return tried[0];
		// shows titled alike that both hold the files' numbers (Animaniacs of 1993 and of 2020): the
		// one whose episodes the files' titles name, at their own numbers before elsewhere (Fruits
		// Basket of 2019 lists "Let's Go Home" as S1E24, that of 2001 as S1E26)
		const rank = (there: PlacedRelease) =>
			(agreedFiles.get(there) ?? 0) * (release.files.length + 1) +
			(titledFiles.get(there) ?? 0);
		const [best, next] = tried.map(rank).sort((a, b) => b - a);
		if (best > 0 && best > next) return tried.find((there) => rank(there) === best)!;
		// the id sent placed nothing and the identifier is sure of another title, which TMDB
		// cannot number the files on either: that title, unplaced, rather than one it is not
		if (answer.confident && !unnamed && !tried.length) {
			// TMDB's find knows neither Dragon Ball Z Abridged nor Power Rangers Dino Charge
			const title = await resolve(top.imdbId, 'tv', release, sources);
			// a sequel TMDB files under its show is no other title: `Mushishi Zoku Shou` is Mushi-Shi's
			// season 2, `Monogatari Series Second Season` Monogatari's
			const shown = placed.tmdbId === null ? null : await sources.show(placed.tmdbId);
			const own = [shown?.name, shown?.original_name]
				.map((name) => letters(name))
				.filter(Boolean);
			const sequel = own.some(
				(name) => letters(top.title).includes(name) || name.includes(letters(top.title))
			);
			if (
				title &&
				!sequel &&
				(title.kind ?? 'tv') === 'tv' &&
				title.imdbId !== placed.imdbId &&
				title.tmdbId !== placed.tmdbId
			) {
				return { ...title, kind: 'tv', files: release.files.map((f) => unplaced(f.path)) };
			}
		}
		// a file is asked about only when the release's own name names nothing: `The Avengers (EMH)
		// - S01 E15` in Earth's Mightiest Heroes' pack reads as the 1961 Avengers
		if (answer.confident || offered.length) break;
	}
	return placed;
}

/**
 * A film neither the id sent nor the identifier names, by TMDB's search for the name's title in
 * the year it gives: the identifier reads Chaplin's `The.Bank.1915…` as the 2018 series The Bank
 * and `The.Immigrant.1917…` as the 2013 film, where TMDB's search for the title in that year finds
 * the 1915 and 1917 shorts. Only for a release DMM knows nothing of, with no numbered file, and
 * only where one film of that year (a year either way, where none is of it) is titled as the name
 * by letters, under its title or else its original title (`Macbeth.2010` is the English TV film,
 * not the Polish `Makbet` TMDB also titles Macbeth), or as one of the titles the name gives apart,
 * and TMDB knows its IMDb id. A release placed
 * on a show that first aired after that year is no episode of it either (`laterShow`).
 */
async function filmByTitle(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	inPack = false
): Promise<PlacedRelease> {
	if (placed.skipped || !sources.searchMovie || !sources.movieIds) return placed;
	const { title, year } = parseName(release.name);
	// a pack's `Toy Story 4 (2019)` is numbered by its own title, no fourth episode
	const titleNumber = (n: FileNumbers) =>
		inPack && n.season === null && new RegExp(`\\b0*${n.episode}\\b`).test(title);
	if (releaseNumbers(release).some((n) => n && !titleNumber(n))) return placed;
	if (!year || letters(title).length < 3) return placed;
	if ((placed.kind || placed.imdbId) && !(await laterShow(placed, year, sources))) return placed;
	const yearOf = (row: any) => Number(String(row?.release_date ?? '').slice(0, 4));
	const results: any[] = (await sources.searchMovie(title, year))?.results ?? [];
	const near = results.filter((row) => Math.abs(yearOf(row) - year) <= 1);
	const titledAs = (spell: (text: string) => string) =>
		near.filter((row) =>
			[row?.title, row?.original_title].some((text) => spell(text) === spell(title))
		);
	// a leading article only where nothing is titled as the name: `Burlesque.on.Carmen.1915` is A
	// Burlesque on Carmen; the title before its colon only where neither is: `Berlin.1927` is Berlin:
	// Symphony of a Great City, `Puffs.2018` Puffs: Filmed Live Off Broadway
	// one of the titles a name gives after ` - ` or ` aka ` only where none of these is:
	// `High Voltage - Vergebung ist keine Option aka Asian Cops 1995` is High Voltage
	const aliases = title
		.split(/\s+-\s+|\s+aka\s+/i)
		.map((alias) => letters(alias))
		.filter((alias) => alias.length >= 3);
	const aliased = () =>
		aliases.length > 1
			? near.filter((row) =>
					[row?.title, row?.original_title].some((text) =>
						aliases.includes(letters(text))
					)
				)
			: [];
	const titled =
		// never in a franchise's pack, where `Batman.2018.Batman.Ninja.PL` would be any Batman of 2018
		[letters, unarticled, ...(inPack ? [] : [(text = '') => letters(text.split(':')[0])])]
			.map(titledAs)
			.find((rows) => rows.length) ?? aliased();
	const exact = titled.filter((row: any) => yearOf(row) === year);
	let found = exact.length ? exact : titled;
	// nor by its original title there: `Macbeth (2010) [Makbet]` is not the English one
	if (found.length > 1 && !inPack)
		found = found.filter((row: any) => letters(row?.original_title) === letters(title));
	if (found.length !== 1) return placed;
	const imdbId = (await sources.movieIds(found[0].id))?.imdb_id;
	if (typeof imdbId !== 'string' || !/^tt\d{7,}$/.test(imdbId)) return placed;
	const files = release.files.map((file) => unplaced(file.path));
	const film = await resolve(imdbId, 'movie', release, sources);
	if (film?.kind === 'movie' && film.tmdbId !== null) return { ...film, files };
	// TMDB's film of an IMDb id IMDb lists as an episode, which resolves to its series:
	// `Falsettos.2017` is IMDb's episode of Live from Lincoln Center and TMDB's film of it alone
	const own = ((await sources.find(imdbId))?.movie_results ?? []).some(
		(row: any) => row?.id === found[0].id
	);
	return own ? { kind: 'movie', imdbId, tmdbId: found[0].id, files } : placed;
}

/**
 * TMDB's film of the IMDb id a release was sent with, where IMDb lists that id as an episode, so
 * `resolve` named its series, and the release numbers no episode and placed none of it: zurg sent
 * tt1160997, IMDb's Great Performances episode, with `Company (Raul Esparza).avi`, TMDB's film
 * Company: A Musical Comedy (2008), and tt0099851, American Playhouse's, with `into-the-woods-1991`,
 * TMDB's Into the Woods (1991).
 */
async function filmOfEpisodeId(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	const id = release.imdbId;
	if (placed.skipped || placed.kind !== 'tv' || placesFiles(placed) || !id) return placed;
	if (releaseNumbers(release).some(Boolean) || !(await sources.episodeShow(id))) return placed;
	const film = (await sources.find(id))?.movie_results?.[0]?.id;
	return typeof film === 'number'
		? {
				kind: 'movie',
				imdbId: id,
				tmdbId: film,
				files: release.files.map((f) => unplaced(f.path)),
			}
		: placed;
}

/**
 * Whether a release of no numbered file was placed on a show that first aired after the year its
 * name gives, and holds none of it: the ids zurg sent with `Wings.1927…`, `The.Great.Train.Robbery.1903…`
 * and `Behind.The.Screen.1916…` name the 1990 sitcom, the 2013 miniseries and the 1981 soap.
 */
async function laterShow(
	placed: PlacedRelease,
	year: number,
	sources: PlacementSources
): Promise<boolean> {
	if (placed.kind !== 'tv' || placed.tmdbId === null || placesFiles(placed)) return false;
	const aired = (await sources.show(placed.tmdbId))?.first_air_date;
	return Number(String(aired ?? '').slice(0, 4)) > year + 1;
}

/**
 * A miniseries whose id names its namesake film: DMM's hash map gave `Shogun 1980 1080p WEBRip
 * x264 [i_c]` (`Shogun 1980 Episode 1`-`4`) tt0083069, the 1980 TV film, and its name lookup `The
 * Last Place on Earth` (`Last Place on Earth 1 Poles Apart`-`7 Rejoice`) tt0218390, the 2002
 * film, where both are IMDb's miniseries of those titles (tt0080274, tt0088551), and rex filed
 * each episode as a film (2026-11-03). A release of numbered episodes placed as no show goes to
 * the one series IMDb titles as its film, in the year the release names, where TMDB places files.
 */
async function seriesLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	if (placed.skipped || placed.kind === 'tv' || !placed.imdbId || !sources.namesakeSeries) {
		return placed;
	}
	const episodes = new Set(releaseNumbers(release).map((n) => n?.episode ?? null));
	episodes.delete(null);
	if (episodes.size < 2) return placed;
	const { year } = parseName(release.name);
	const series = ((await sources.namesakeSeries(placed.imdbId)) ?? []).filter(
		({ startYear, endYear }) =>
			year === null ||
			(startYear !== null && year >= startYear - 1 && year <= (endYear ?? startYear) + 1)
	);
	if (series.length !== 1) return placed;
	const title = await resolve(series[0].imdbId, 'tv', release, sources);
	if (title?.kind !== 'tv' || (title.tmdbId === null && !title.listed)) return placed;
	const there = await placeRelease(release, title, sources, anime);
	return !there.skipped && placesFiles(there) ? there : placed;
}

// `Last Place on Earth 1 Poles Apart`: the title, then the episode's number and its own title
const COUNTED = /^(.*?\S)[\s._-]+(\d{1,3})(?:[\s._-]+\S.*)?$/;
// `Part 2`, `Disc 2` and `cd2` number no episode
const PARTED = /(?:^|[\s._-])(?:pt|part|prt|cd|disc|disk|vol|volume)$/i;

/**
 * Episodes a release numbers only beside its title, 1 to n with one file each, where no file's
 * name numbers it otherwise: `Last Place on Earth 1 Poles Apart`-`7 Rejoice`. Null for any other.
 */
function countedRun(release: PlaceRequest): FileNumbers[] | null {
	const reads = batches.getStore()?.reads;
	if (!reads) return readCountedRun(release);
	if (!reads.counted.has(release)) reads.counted.set(release, readCountedRun(release));
	return reads.counted.get(release)?.map((numbers) => ({ ...numbers })) ?? null;
}

function readCountedRun(release: PlaceRequest): FileNumbers[] | null {
	const show = letters(parseName(release.name).title);
	if (release.files.length < 2 || show.length < 4) return null;
	if (release.files.some((f) => fileNumbers(release.name, f.folder, f.path, false))) return null;
	const read = release.files.map((f) =>
		COUNTED.exec((f.path.split('/').pop() ?? f.path).replace(/\.[a-z0-9]{2,4}$/i, ''))
	);
	if (read.some((found) => !found || PARTED.test(found[1]))) return null;
	const heads = new Set(read.map((found) => letters(found![1])));
	const [head] = heads;
	if (heads.size !== 1 || head.length < 4 || !(show.includes(head) || head.includes(show))) {
		return null;
	}
	const episodes = read.map((found) => Number(found![2]));
	if (new Set(episodes).size !== episodes.length) return null;
	if (Math.min(...episodes) !== 1 || Math.max(...episodes) !== episodes.length) return null;
	return episodes.map((episode) => ({ season: null, episode, end: null }));
}

type Read = FileNumbers | null | undefined;
/**
 * What a batch has read of its files' names: placement reads each file's numbers about a dozen
 * times while it places a pack (12,040 reads of 1,025 files for five 205-file TMNT packs), with
 * no break in between, and parses its name again for each. Numbers by release, folder (null
 * kept apart from every name), path, and whether the file is its release's only one; counted
 * runs by release; names as `parseName` reads them; TMDB's season pages, each read about five
 * times over. Null once the batch is placed, so nothing one sponsor's batch read outlives it or
 * reaches another's.
 */
interface Batch {
	reads: {
		numbers: Map<string, Map<string | null, Map<string, [Read, Read]>>>;
		counted: WeakMap<PlaceRequest, FileNumbers[] | null>;
		names: Map<string, ParsedName>;
		seasons: Map<string, Promise<any>>;
	} | null;
}
const batches = new AsyncLocalStorage<Batch>();

/** A season's page, read once a batch; one that could not be read is asked for again. */
function seasonPage(tmdbId: number, season: number): Promise<any> {
	const read = () =>
		settle(() =>
			seasonUnlessMissing(tmdbId, season, () =>
				getMetadataCache().getTmdbPassthrough(`tv/${tmdbId}/season/${season}`, {})
			)
		);
	const pages = batches.getStore()?.reads?.seasons;
	if (!pages) return read();
	const key = `${tmdbId}/${season}`;
	const known = pages.get(key);
	if (known) return known;
	const page = read().then((answer) => {
		if (answer === null) pages.delete(key);
		return answer;
	});
	pages.set(key, page);
	return page;
}

/** How many seasons shows do not list are asked for at once, by every batch of this process. */
const UNLISTED_AT_ONCE = 5;
const unlisted: (() => Promise<unknown>)[] = [];
let askingUnlisted = 0;

/** Asks what waits in `unlisted`, in turn. */
async function drainUnlisted() {
	if (askingUnlisted >= UNLISTED_AT_ONCE) return;
	askingUnlisted++;
	try {
		for (let next = unlisted.shift(); next; next = unlisted.shift()) await next();
	} finally {
		askingUnlisted--;
	}
}

/**
 * Asks for the seasons a pack numbers and TMDB's record of the show does not list, several at once:
 * each file asks for its own as it is placed, one after another, and a pack of 51 seasons tried on
 * a namesake of one waited for 50 answers in turn. They are asked for all the same, as the record
 * may be older than a season TMDB has added.
 */
async function askUnlisted(placement: PlacementShow, seasons: Iterable<number>) {
	const listed = new Set(placement.seasons.map((row) => row.season));
	await Promise.all(
		[...seasons]
			.filter((season) => !listed.has(season))
			.map(
				(season) =>
					new Promise<void>((done) => {
						// each asks from its own batch, whose pages it reads into
						const ask = AsyncResource.bind(() => placement.episodes(season));
						unlisted.push(() =>
							ask().then(
								() => done(),
								() => done()
							)
						);
						void drainUnlisted();
					})
			)
	);
}
keepParsedNames(() => batches.getStore()?.reads?.names);

/** `fileNumbers` of `@/utils/episodePlacement`, read once a batch; callers get a copy. */
function fileNumbers(
	release: string,
	folder: string | null,
	path: string,
	single: boolean
): FileNumbers | null {
	const reads = batches.getStore()?.reads;
	if (!reads) return nameNumbers(release, folder, path, single);
	const folders =
		reads.numbers.get(release) ?? new Map<string | null, Map<string, [Read, Read]>>();
	reads.numbers.set(release, folders);
	const paths = folders.get(folder) ?? new Map<string, [Read, Read]>();
	folders.set(folder, paths);
	const both = paths.get(path) ?? [undefined, undefined];
	paths.set(path, both);
	const at = single ? 1 : 0;
	if (both[at] === undefined) both[at] = nameNumbers(release, folder, path, single);
	const read = both[at];
	return read && { ...read };
}

/** Each file's numbers, as its name gives them or a counted run of the release does. */
function releaseNumbers(release: PlaceRequest): (FileNumbers | null)[] {
	return (
		countedRun(release) ??
		release.files.map((f) => fileNumbers(release.name, f.folder, f.path, false))
	);
}

/**
 * `releaseNumbers`, its names read a slice at a time: a batch's titles are resolved together
 * before any release is placed, so every pack's names read in one go held the loop at once.
 */
async function slicedReleaseNumbers(release: PlaceRequest): Promise<(FileNumbers | null)[]> {
	const read: (FileNumbers | null)[] = [];
	for (const f of release.files) {
		await slice();
		read.push(fileNumbers(release.name, f.folder, f.path, false));
	}
	// a counted run is of files no name numbers
	return (!read.some(Boolean) && countedRun(release)) || read;
}

/** The answer zurg reads as "skipped, ask again": nothing known, every file unplaced, in order. */
export function skipped(release: PlaceRequest): PlacedRelease {
	return {
		kind: null,
		imdbId: null,
		tmdbId: null,
		files: release.files.map((file) => unplaced(file.path)),
		skipped: true,
	};
}

/**
 * The movie or show an IMDb id names on TMDB. `tmdbId` is null when TMDB cannot use the id:
 * its find knows nothing by it, or it is a film while the release's files name seasons (DMM's
 * hash map files Star Wars: The Clone Wars S02 under the 2008 film). Undefined when TMDB could
 * not be asked.
 */
async function resolve(
	given: string,
	identified: 'movie' | 'tv' | null,
	release: PlaceRequest,
	sources: PlacementSources
): Promise<Title | undefined> {
	// DMM's hash map files a season pack under one of its episodes (Arrow's pilot for the series)
	const show = await sources.episodeShow(given);
	const imdbId = show ?? given;
	const found = await sources.find(imdbId);
	if (!found) return undefined;
	const tv = found.tv_results?.[0]?.id ?? found.tv_episode_results?.[0]?.show_id;
	const movie = found.movie_results?.[0]?.id;
	// files numbered as a run of episodes are no film either: zurg sent tt0117579, the 1996 film
	// Second Chance, for `Second.Chance.1995.dvdrip-xpost`'s `Second.Chance.01`-`12`, and rex-fun
	// showed eleven copies of it (2026-11-01); `Part 2`, `Disc 2` and `cd2` number no episode
	const numbers = await slicedReleaseNumbers(release);
	const episodes = new Set(numbers.map((n) => n?.episode).filter((n) => n != null));
	// nor is one episode named by its bare `E` number, the film of the id sent: zurg sent tt0108906,
	// the 1998 film The Kingdom II, for each of `Kingdom.2.E09`-`E39` (25 minutes each, the release's
	// one file named by a hash), and the Calamity's film for `Bleach.Thousand-Year.Blood.War.Part.4.E03`;
	// no film in rex-fun's 4,550 has such a token (2026-12-05). Nor the show of that id: TMDB's find
	// gives tt0108906 Lars von Trier's The Kingdom too, the anime's namesake
	const coded =
		release.files.length > 0 &&
		release.files.every((file) =>
			[
				file.path.split('/').pop() ?? '',
				...(release.files.length === 1 ? [release.name] : []),
			].some((name) => EPISODE_CODE.test(name))
		);
	const seasons = numbers.some((n) => n?.season != null) || episodes.size > 1;
	let kind: 'movie' | 'tv' | null = show ? 'tv' : null;
	if (typeof tv === 'number' && typeof movie === 'number') {
		kind ??= identified ?? (seasons ? 'tv' : 'movie');
	} else if (typeof tv === 'number') kind = 'tv';
	else if (typeof movie === 'number' && !seasons) kind = 'movie';
	if (kind === 'movie' && coded && !identified) return { kind: null, imdbId, tmdbId: null };
	const tmdbId = kind === 'movie' ? movie : kind === 'tv' ? tv : undefined;
	if (typeof tmdbId !== 'number') {
		if (kind === 'movie') return { kind, imdbId, tmdbId: null };
		const listed = await listedSeries(imdbId, sources);
		return listed
			? { kind: 'tv', imdbId, tmdbId: null, listed }
			: { kind, imdbId, tmdbId: null };
	}
	// DMM's cached find for tt14986406 names show 335660, which TMDB has since deleted: one TMDB
	// cannot use, so the release's name names it
	if (kind === 'tv' && deleted(await sources.show(tmdbId))) {
		const listed = await listedSeries(imdbId, sources);
		return { kind, imdbId, tmdbId: null, ...(listed ? { listed } : {}) };
	}
	return { kind, imdbId, tmdbId };
}

/**
 * Whether a title a release's name names places fewer of its files than the id the release holds: the
 * by-name answer then yields to that id, as `secondLook` keeps the id sent. `Die.schweizer.Familie.
 * Robinson.S01` names the 1975 Swiss Family Robinson (19 of its 50 files), where the id it holds,
 * Flone of the Mysterious Island's, places all 50.
 */
export async function namedPlacesFewer(
	release: PlaceRequest,
	named: string,
	sources: PlacementSources,
	deadline: number
): Promise<boolean> {
	if (!release.imdbId || release.imdbId === named || release.files.length === 0) return false;
	const ask = { ...release, parts: true as const, shows: true as const };
	const none: Identify = async (list) => list.map(() => null);
	const { releases } = await placeReleases(
		[ask, { ...ask, imdbId: named }],
		none,
		sources,
		deadline
	);
	if (releases.some((answer) => answer.skipped)) return false;
	const count = (answer: PlacedRelease) => answer.files.filter((f) => f.season !== null).length;
	const [held, byName] = releases.map(count);
	return byName < held;
}

/**
 * The TMDB show a series TMDB's find does not know is, where IMDb's own id of the first episode of each
 * of its seasons finds an episode of that one show: IMDb's Bleach: Thousand-Year Blood War
 * (tt14986406), whose four seasons' first episodes are Bleach's (30984) S2E1, E14, E27 and E41. Never a
 * series whose seasons TMDB keeps as shows of their own (IMDb's Monster, `splitSeries`'s). Null else.
 */
async function seriesOfEpisodes(
	imdbId: string,
	listed: ImdbSeries,
	sources: PlacementSources
): Promise<number | null> {
	const seasons = [
		...new Set(
			listed.episodes.flatMap((row) =>
				row.season !== null && row.season > 0 ? [row.season] : []
			)
		),
	];
	if (seasons.length === 0) return null;
	const shows = await Promise.all(
		seasons.map(async (season) => {
			const ids = await sources.seasonEpisodes(imdbId, season);
			const first = [...(ids ?? new Map<number, string>())].sort((a, b) => a[0] - b[0])[0];
			const hit = first ? (await sources.find(first[1]))?.tv_episode_results?.[0] : null;
			return typeof hit?.show_id === 'number' ? hit.show_id : null;
		})
	);
	const found = new Set(shows);
	if (found.size !== 1 || found.has(null)) return null;
	const [tmdbId] = found as Set<number>;
	return deleted(await sources.show(tmdbId)) ? null : tmdbId;
}

/**
 * IMDb's episodes of a series TMDB cannot use, when IMDb numbers them: TMDB has deleted Dragon
 * Ball Z Abridged (tt10710138, `tv/337297` a 404) and its find knows neither it nor Digimon
 * Adventure 02 (tt0243694), while IMDb lists both by season and episode, as Plex's agent does.
 */
async function listedSeries(imdbId: string, sources: PlacementSources) {
	const series = await sources.imdbSeries(imdbId);
	return series &&
		/^tv(?:Mini)?Series$/.test(series.titleType) &&
		series.episodes.some((row) => row.season !== null && row.season > 0 && row.episode !== null)
		? series
		: null;
}

/** TMDB's answer for a show it has deleted: `/3/tv/335660` is a 404 with `status_code` 34. */
const deleted = (answer: any) => answer?.status_code === 34;

// `Detective.Conan.EP1212.Episode.1212.1080p.NF.WEB-DL.JPN.AAC2.0…`: Japanese audio
const JAPANESE = /(?:^|[\s._\-[(])(?:jpn|jap|japanese)(?=[\s._\-\])]|$)/i;

// `E14`, `EP14`: an episode's number alone; never `Episode 4`, `S01E01`, `Part 2`, `CD2` or `Se7en`
const EPISODE_CODE = /(?:^|[\s._\-[(])ep?\d{1,4}(?:v\d)?(?=[\s._\-\])]|$)/i;

/**
 * A release's show: the one its title names, else the one the anime index names by the
 * release's name. That is a fansub's name, or a scene name of numbered episodes something else
 * says is anime: Japanese audio, or a TV title its id or the identifier named that TMDB cannot
 * use. The identifier names neither `Detective.Conan.EP1212…JPN…` nor
 * `Kingdom.S02E06.1080p.NF.WEB-DL…-ExREN`, which is Netflix's Korean Kingdom and no anime.
 * The anime index's show also stands in for a Japanese show of TMDB's that holds none of the
 * release's numbers, and for a film's on a fansub cour of numbered episodes.
 */
async function placeRelease(
	release: PlaceRequest,
	title: Title | null,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	const numbered = release.files.some(
		(file) =>
			fileNumbers(release.name, file.folder, file.path, release.files.length === 1) !== null
	);
	const named = () =>
		anime ? lookupAnime(anime, release.name, release.files[0]?.path ?? '') : null;
	const onIndex = (hit: ReturnType<typeof named>) =>
		hit && { kind: 'tv' as const, imdbId: title?.imdbId ?? null, tmdbId: hit.target.tmdb };
	const animeShaped =
		fansubShaped(release.name) ||
		(numbered &&
			(JAPANESE.test(release.name) || (title?.kind === 'tv' && title.tmdbId === null)));
	// TMDB knows tt43383343 only as the Calamity's film, and `[Onalrie] Bleach Sennen Kessen Hen -
	// Kashin Tan - E08` is the cour's eighth episode: Bleach's S2E48
	const film =
		title?.kind === 'movie' && title.tmdbId !== null && fansubShaped(release.name) && numbered;
	const hit = (title?.tmdbId == null && animeShaped) || film ? named() : null;
	const indexed = hit && (!film || hit.target.season > 0) ? onIndex(hit) : null;
	const listed = title?.listed
		? await placeOnImdb(release, { ...title, listed: title.listed }, anime)
		: null;
	// an answer on IMDb's list alone, on the show TMDB keeps those episodes under where it has one
	const onTmdb = async (answer: PlacedRelease) => (await splitSeries(answer, sources)) ?? answer;
	if (
		listed &&
		placesFiles(listed) &&
		title?.listed?.title &&
		letters(title.listed.title) === letters(parseName(release.name).title)
	) {
		const linked = await linkedSeries(release, listed, title.listed.title, sources, anime);
		if (linked) return linked;
		// "gift" is also the alias of a .hack special. A match to a special alone
		// does not move an ordinary season off the series IMDb already numbered.
		if (hit?.target.season === 0 && listed.files.some((file) => (file.season ?? 0) > 0))
			return onTmdb(listed);
	}
	if (indexed) {
		const there = await placeOnShow(release, indexed, true, sources, anime);
		if (!listed || !placesFiles(listed)) return there;
		// the anime index's show is read off the name, IMDb's list is the id sent: the list wins
		// where more of the files' titles name its episodes (`Season 2`'s `Dragon Ball Z Abridged -
		// S02E01 - …` read as another series), or where the index's show only counted them
		// (`Digimon.Adventure.02.E03` as Digimon: Digital Monsters' S1E3, the 1999 series); else
		// the index's numbering stands (Thousand-Year Blood War's `S04E01` as Bleach's S2E41)
		const titles = (answer: PlacedRelease) => titledFiles.get(answer) ?? 0;
		const counted = there.files.every((file) => file.how === null || file.how === 'absolute');
		return titles(listed) > titles(there) || counted ? onTmdb(listed) : there;
	}
	// IMDb's list placing none of the files: the TMDB show its seasons' episodes find, where one does
	// (`Feibanyama-Bleach Thousand Year Blood War S01E44`, sent with tt14986406)
	if (listed && !placesFiles(listed) && title?.listed && title.imdbId) {
		// an episode list that cannot be read bridges nothing
		const bridged = await seriesOfEpisodes(title.imdbId, title.listed, sources).catch(
			() => null
		);
		const external =
			bridged === null ? null : (await sources.show(bridged))?.external_ids?.imdb_id;
		if (bridged !== null) {
			const there = await placeOnShow(
				release,
				{
					kind: 'tv',
					imdbId:
						typeof external === 'string' && /^tt\d{7,}$/.test(external)
							? external
							: title.imdbId,
					tmdbId: bridged,
				},
				false,
				sources,
				anime
			);
			if (!there.skipped && placesFiles(there)) return there;
		}
	}
	if (listed) return onTmdb(listed);
	if (title?.kind !== 'tv' || title.tmdbId === null) {
		return {
			kind: title?.kind ?? null,
			imdbId: title?.imdbId ?? null,
			tmdbId: title?.tmdbId ?? null,
			files: release.files.map((file) => unplaced(file.path)),
		};
	}
	const placed = await placeOnShow(
		release,
		{ ...title, tmdbId: title.tmdbId },
		false,
		sources,
		anime
	);
	// TMDB's live find for tt14986406 names `Bleach: Sennen Kessen-hen` (336301), a Japanese
	// stub whose one season holds an E13 alone, and none of the release's numbers: the anime
	// index's show, if it does
	if (placed.skipped || !numbered || placed.files.some((file) => file.season !== null)) {
		return placed;
	}
	if ((await sources.show(title.tmdbId))?.original_language !== 'ja') return placed;
	const other = onIndex(named());
	if (!other || other.tmdbId === title.tmdbId) return placed;
	const there = await placeOnShow(release, other, true, sources, anime);
	return there.files.some((file) => file.season !== null) ? there : placed;
}

/**
 * TMDB lists Seoul Busters under a retired IMDb id. Follow the current id through
 * TVDB only when both links are unique, the show points back to that TVDB series,
 * and its name and episode numbers agree with IMDb. Keep the current IMDb id.
 */
async function linkedSeries(
	release: PlaceRequest,
	listed: PlacedRelease,
	name: string,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease | null> {
	if (!listed.imdbId || !sources.tvdbSeriesOf || !sources.findTvdb) return null;
	const series = await sources.tvdbSeriesOf(listed.imdbId);
	if (series?.length !== 1) return null;
	const hits = (await sources.findTvdb(series[0]))?.tv_results;
	if (hits?.length !== 1 || typeof hits[0]?.id !== 'number') return null;
	const tmdbId = hits[0].id;
	const show = await sources.show(tmdbId);
	if (show?.external_ids?.tvdb_id !== series[0] || letters(show.name) !== letters(name))
		return null;
	const there = await placeOnShow(
		release,
		{ kind: 'tv', imdbId: listed.imdbId, tmdbId },
		false,
		sources,
		anime
	);
	return !there.skipped &&
		listed.files.every(
			(file, i) =>
				file.season === null ||
				(there.files[i].season === file.season &&
					there.files[i].episode === file.episode &&
					there.files[i].episodeEnd === file.episodeEnd)
		)
		? there
		: null;
}

/**
 * A series IMDb lists whole whose seasons TMDB keeps as shows of their own, without the series' id:
 * IMDb's Monster (tt13207736) is TMDB's DAHMER (113988), Monsters: The Lyle and Erik Menendez Story
 * (225634) and Monster: The Ed Gein Story (286801), and TMDB's find knows the series not at all.
 * Each file IMDb's list placed is the TMDB episode IMDb's own id of it finds, where every one of
 * them finds an episode of one show: `Monster.S02E01.Blame.It.on.the.Rain` is 225634's S1E1.
 */
async function splitSeries(
	listed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease | null> {
	if (!listed.imdbId || listed.tmdbId !== null) return null;
	const imdbId = listed.imdbId;
	const placed = listed.files.filter((file) => file.season !== null && file.episode !== null);
	if (placed.length === 0 || placed.some((file) => file.episodeEnd !== null)) return null;
	const seasons = new Map<number, Promise<Map<number, string>>>();
	const found = await Promise.all(
		placed.map(async (file) => {
			if (!seasons.has(file.season!)) {
				seasons.set(file.season!, sources.seasonEpisodes(imdbId, file.season!));
			}
			const tconst = (await seasons.get(file.season!)!)?.get(file.episode!);
			const hit = tconst ? (await sources.find(tconst))?.tv_episode_results?.[0] : null;
			return hit &&
				typeof hit.show_id === 'number' &&
				Number.isInteger(hit.season_number) &&
				Number.isInteger(hit.episode_number)
				? {
						path: file.path,
						show: hit.show_id as number,
						season: hit.season_number as number,
						episode: hit.episode_number as number,
					}
				: null;
		})
	);
	if (found.some((hit) => !hit)) return null;
	const shows = new Set(found.map((hit) => hit!.show));
	if (shows.size !== 1) return null;
	const [tmdbId] = shows;
	if (deleted(await sources.show(tmdbId))) return null;
	const at = new Map(found.map((hit) => [hit!.path, hit!]));
	const files = await Promise.all(
		listed.files.map(async (file) => {
			const hit = at.get(file.path);
			if (!hit) return file;
			const id =
				((await sources.season(tmdbId, hit.season))?.episodes as any[] | undefined)?.find(
					(row) => row?.episode_number === hit.episode
				)?.id ?? null;
			return {
				...file,
				season: hit.season,
				episode: hit.episode,
				episodeEnd: null,
				tmdbEpisodeId: Number.isInteger(id) ? (id as number) : null,
			};
		})
	);
	return { ...listed, tmdbId, files };
}

/** A release's files on one TMDB show; `hit` when the anime index named the show. */
async function placeOnShow(
	release: PlaceRequest,
	title: Title & { tmdbId: number },
	hit: boolean,
	sources: PlacementSources,
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	const { kind, tmdbId } = title;
	let imdbId = title.imdbId;
	const answer = (files: PlacedFile[]): PlacedRelease => ({ kind, imdbId, tmdbId, files });
	const showId = tmdbId;
	const details = await sources.show(showId);
	if (deleted(details)) return answer(release.files.map((file) => unplaced(file.path)));
	// TMDB's show could not be read: ask again rather than answer it unplaced
	if (!details?.seasons) return skipped(release);
	const external = details.external_ids?.imdb_id;
	const showImdb = typeof external === 'string' && /^tt\d{7,}$/.test(external) ? external : null;
	// the show's own id where the anime index named it: `Monogatari Series Second Season`'s
	// tt2922300 is a title TMDB files under Monogatari (tt1480925)
	imdbId = hit ? (showImdb ?? imdbId) : (imdbId ?? showImdb);
	const lists = new Map<
		number,
		Promise<
			| {
					episode: number;
					name: string;
					airDate: string | null;
					id?: number;
					runtime?: number;
			  }[]
			| null
		>
	>();
	const episodes = (season: number) => {
		if (!lists.has(season)) {
			lists.set(
				season,
				sources.season(showId, season).then((list) =>
					Array.isArray(list?.episodes)
						? (list.episodes as any[])
								.filter((row) => Number.isInteger(row?.episode_number))
								.map((row) => ({
									episode: row.episode_number as number,
									name: typeof row.name === 'string' ? row.name : '',
									airDate: typeof row.air_date === 'string' ? row.air_date : null,
									...(Number.isInteger(row.id) ? { id: row.id as number } : {}),
									...(Number(row.runtime) > 0
										? { runtime: row.runtime as number }
										: {}),
								}))
								.sort((a, b) => a.episode - b.episode)
						: null
				)
			);
		}
		return lists.get(season)!;
	};
	const placement: PlacementShow = {
		episodes,
		tmdbId,
		imdbId,
		names: [details.name, details.original_name].filter(
			(name): name is string => typeof name === 'string'
		),
		seasons: (details.seasons as any[]).flatMap((row) =>
			Number.isInteger(row?.season_number)
				? [
						{
							season: row.season_number as number,
							episodes: Number.isInteger(row.episode_count) ? row.episode_count : 0,
							airDate: typeof row.air_date === 'string' ? row.air_date : null,
							...(typeof row.name === 'string' ? { name: row.name } : {}),
						},
					]
				: []
		),
	};
	placement.tvdbOrder = tvdbOrderLookup(showId, sources, TVDB_ORDER);
	placement.aligned = alignedLookup(showId, details, sources, release);
	placement.tvdbListed = tvdbListedLookup(details, sources);
	if (release.parts) placement.parts = true;
	if (DUBBED.test(release.name)) placement.dubOrder = tvdbOrderLookup(showId, sources, DUB_ORDER);
	placement.packOrder = await packOrderLookup(release, placement.seasons, showId, sources);
	placement.namedRun = await namedRunLookup(
		release,
		placement.seasons,
		episodes,
		placement.names
	);
	placement.continuous = await continuousLookup(release, placement.seasons, showId, sources);
	placement.subtitled = subtitledLookup(release, details, showId, placement.seasons, sources);
	const imdb = imdbId ? imdbLookup(imdbId, tmdbId, sources) : null;
	return placeFiles(release, placement, anime, imdb, (files) => answer(files));
}

// One for the module: a batch of releases is one stretch of work, however it splits into calls.
const slice = eventLoopSlicer();

/**
 * A release's files on one show, by the rules in `@/utils/episodePlacement`, as `answer` reports
 * them; `how` rewrites each file's rule.
 */
// what comes before a bare number after a spaced hyphen: `Monogatari Series - 18_[720x400p]`
const DASHED_EPISODE = /^(.+?)\s+-\s+0*(\d{1,3})(?=[\s._[(]|$)/;
function dashedLead(stem: string, episode: number): string | null {
	const m = DASHED_EPISODE.exec(stem);
	return m && Number(m[2]) === episode ? letters(m[1]) || null : null;
}
const ROMAN_SEQUEL: Record<string, number> = { ii: 2, iii: 3, iv: 4, v: 5 };
// `<show> ii ep01`, `<show>.III.E05`: the show's name, a roman numeral of its sequel, then the episode
// what comes before a bare episode token: `Steel.Ball.Run.E06`, `Steel Ball Run - 06`
const BARE_EPISODE = /^(.+?)[\s._-]+(?:e|ep|episode)[\s._-]*0*(\d{1,3})(?![\d])/i;
const SEQUEL_EPISODE =
	/^(.+?)[\s._-]+(ii|iii|iv|v)[\s._-]+(?:ep?|episode)?[\s._-]*(\d{1,3})(?![\d])/i;

/**
 * A pack's file named as the show with a sequel's roman numeral before its episode, and no season of
 * its own, is that sequel's season where TMDB lists it as one: `Meteor Garden Complete Series` holds
 * `meteor_garden_ep01` and `meteor_garden_ii_ep01`, TMDB's Meteor Garden S1E1 and S2E1 (Meteor
 * Garden II). Only a name the show's own is, so a title ending in a numeral is not read as one.
 */
// `<show> ii ep30-31`: a sequel's range, which no other rule numbers
const SEQUEL_RANGE =
	/^(.+?)[\s._-]+(ii|iii|iv|v)[\s._-]+(?:ep?|episode)[\s._-]*(\d{1,3})-(\d{1,3})(?![\d])/i;
// `King.1978.Part.1`, `King.1978.Part2`: the show's name, its year, and a part
const NAMED_PART = /^(.+?)[\s._-]+(?:(19|20)\d{2}[\s._-]+)?part[\s._-]*(\d{1,2})(?![\d])/i;

/**
 * The numbers of a file no other rule numbers: a sequel's range (`meteor_garden_ii_ep30-31#[jem]`,
 * Meteor Garden II's S2E30-E31), or the one file of a release of a miniseries TMDB lists as one
 * season, named as the show and a part (`King.1978.Part2`, the second of King's three episodes; a
 * file named by a hash read by its release's name). Null otherwise.
 */
function unnumberedSeason(
	release: PlaceRequest,
	at: number,
	shows: string[],
	placement: PlacementShow,
	regular: TmdbSeason[]
): FileNumbers | null {
	const stem = (release.files[at].path.split('/').pop() ?? '').replace(/\.[a-z0-9]{2,4}$/i, '');
	const range = SEQUEL_RANGE.exec(stem);
	if (range && shows.includes(letters(range[1]))) {
		const season = ROMAN_SEQUEL[range[2].toLowerCase()];
		const [first, last] = [Number(range[3]), Number(range[4])];
		const listed = placement.seasons.find((row) => row.season === season);
		if (listed && first < last && last <= listed.episodes)
			return { season, episode: first, end: last };
	}
	if (release.files.length !== 1 || regular.length !== 1) return null;
	const named = /^[0-9a-f]{16,}$/i.test(stem) ? release.name : stem;
	const part = NAMED_PART.exec(named);
	if (!part || !shows.includes(letters(part[1]))) return null;
	const episode = Number(part[3]);
	return episode >= 1 && episode <= regular[0].episodes
		? { season: regular[0].season, episode, end: null }
		: null;
}

function sequelSeasons(
	release: PlaceRequest,
	placement: PlacementShow,
	numbers: (FileNumbers | null)[],
	anime: AnimeIndex | null
): (FileNumbers | null)[] {
	const shows = placement.names.map(letters).filter(Boolean);
	const regular = placement.seasons.filter((row) => row.season > 0);
	const stemOf = (at: number) =>
		(release.files[at].path.split('/').pop() ?? '').replace(/\.[a-z0-9]{2,4}$/i, '');
	const leads = new Map<string, number>();
	for (const [at, own] of numbers.entries()) {
		const dashed =
			own && own.season === null && own.end === null
				? dashedLead(stemOf(at), own.episode)
				: null;
		if (dashed) leads.set(dashed, Math.max(leads.get(dashed) ?? 0, own!.episode));
	}
	return numbers.map((own, at) => {
		if (!own) return unnumberedSeason(release, at, shows, placement, regular);
		if (own.season !== null || own.end !== null) return own;
		const stem = (release.files[at].path.split('/').pop() ?? '').replace(
			/\.[a-z0-9]{2,4}$/i,
			''
		);
		const m = SEQUEL_EPISODE.exec(stem);
		const sequel =
			m && Number(m[3]) === own.episode && shows.includes(letters(m[1]))
				? ROMAN_SEQUEL[m[2].toLowerCase()]
				: undefined;
		// or the show's name and then a season TMDB names so: `JoJos.Bizarre.Adventure.Steel.Ball.Run.E06`
		// is JoJo's season 6, "STEEL BALL RUN"
		const lead = BARE_EPISODE.exec(stem);
		const rest =
			lead && Number(lead[2]) === own.episode
				? shows
						.filter((show) => letters(lead[1]).startsWith(show))
						.map((show) => letters(lead[1]).slice(show.length))
						.find(Boolean)
				: undefined;
		const named =
			rest && rest.length >= 6
				? placement.seasons.filter(
						(row) => row.season > 0 && letters(row.name ?? '') === rest
					)
				: [];
		// the anime index's own entry of that season places it already (`JoJo's Bizarre Adventure STONE
		// OCEAN  Episode 13`)
		const indexed = named.length === 1 && anime ? lookupAnime(anime, release.name, stem) : null;
		const byIndex =
			indexed?.numbered &&
			indexed.target.tmdb === placement.tmdbId &&
			indexed.target.season === named[0].season;
		const season = sequel ?? (named.length === 1 && !byIndex ? named[0].season : undefined);
		const listed = placement.seasons.find((row) => row.season === season);
		if (listed && own.episode <= listed.episodes) return { ...own, season: season! };
		// or, before ` - NN`, a season's own name, or its name's start where one season alone that begins
		// so holds the pack's every number after it: `Monogatari (season1-4+SP+Movie)`'s `Monogatari
		// Series - 18` is S3E18, of "Monogatari Series: Second Season" (23), not of "MONOGATARI Series
		// OFF & MONSTER Season" (15); its `Nisemonogatari - 01` S2E1, never the show's own name
		const dashed = dashedLead(stem, own.episode);
		if (!dashed || shows.includes(dashed)) return own;
		const most = leads.get(dashed) ?? own.episode;
		const exact = regular.filter((row) => letters(row.name ?? '') === dashed);
		const begun = regular.filter(
			(row) => letters(row.name ?? '').startsWith(dashed) && row.episodes >= most
		);
		const hit = exact.length === 1 ? exact[0] : begun.length === 1 ? begun[0] : null;
		return hit && own.episode <= hit.episodes
			? { ...own, season: hit.season, seasonNamed: true }
			: own;
	});
}

async function placeFiles(
	release: PlaceRequest,
	placement: PlacementShow,
	anime: AnimeIndex | null,
	imdb: ImdbLookup | null,
	answer: (files: PlacedFile[]) => PlacedRelease,
	how: (found: Placement) => PlacementRule | null = (found) => found.how,
	byTitle = false
): Promise<PlacedRelease> {
	const run = countedRun(release);
	// a pack's names are read a slice at a time too: read in one go, hundreds of them held the
	// loop before the first file was placed
	const read: { folder: string | null; numbers: ReturnType<typeof fileNumbers> }[] = [];
	for (const [at, file] of release.files.entries()) {
		await slice();
		read.push({
			folder: file.folder,
			numbers:
				run?.[at] ??
				fileNumbers(release.name, file.folder, file.path, release.files.length === 1),
		});
	}
	const sequeled = sequelSeasons(
		release,
		placement,
		stackedParts(absoluteFolders(read, placement.seasons)),
		anime
	);
	const numbers = await joinedPairs(placement, release, sequeled);
	const packSeasons = new Map<number, Set<number>>();
	for (const n of numbers)
		if (n && n.season !== null && n.end === null)
			packSeasons.set(n.season, (packSeasons.get(n.season) ?? new Set()).add(n.episode));
	const packFirst = new Map<string, number>();
	numbers.forEach((n, at) => {
		if (!n || n.season !== null || n.end !== null) return;
		const title = packTitle(release.files[at].path);
		packFirst.set(title, Math.min(packFirst.get(title) ?? Infinity, n.episode));
	});
	placement = {
		...placement,
		packSeasons: new Map([...packSeasons].map(([season, set]) => [season, set.size])),
		packFirst,
	};
	await askUnlisted(placement, packSeasons.keys());
	await slice();
	// a release's one file named by a hash is titled as the release: Usenet's
	// `SpongeBob.SquarePants.1999.S10E25.Yeti.Krabs.…` holds `1501ec8cb21ed376ee71db04c4bb2dfb.mkv`
	const titledAs = (path: string) => {
		const stem = (path.split('/').pop() ?? path).replace(/\.[a-z0-9]{2,4}$/i, '');
		return release.files.length === 1 && /^[0-9a-f]{16,}$/i.test(stem) ? release.name : path;
	};
	// a release whose titles name TMDB's episodes at its own numbers, where TVDB's list differs,
	// numbers as TMDB does
	if (
		placement.aligned &&
		!(await numberedByTvdb(
			placement,
			release.files.map((file) => titledAs(file.path)),
			numbers
		))
	)
		placement = { ...placement, aligned: undefined };
	const placed: (Placement | null)[] = [];
	for (const [at, file] of release.files.entries()) {
		await slice();
		placed.push(
			numbers[at]
				? await placeFile(
						placement,
						anime,
						release.name,
						titledAs(file.path),
						numbers[at]!,
						imdb
					)
				: // a release of one file may carry the air date its file's name leaves out
					((await airDated(placement, titledAs(file.path))) ??
						(release.files.length === 1
							? await airDated(placement, release.name)
							: null) ??
						(await specialOf(placement, release.name, file.path)))
		);
	}
	// one title most of a pack's titled files carry, three at least, numbered apart and all placed on the
	// one episode it names, names none of them: EPSiLON's Blue Planet II titles each of `S01E01`-`S01E06`
	// "Coasts", TMDB's S1E6, so their numbers place them
	const shared = new Map<string, number[]>();
	for (const [at, found] of placed.entries()) {
		const path = titledAs(release.files[at].path);
		const own = numbers[at];
		const title = found?.titled && own && titleOf(path.split('/').pop() ?? path, own)?.whole;
		if (title) shared.set(title, [...(shared.get(title) ?? []), at]);
	}
	const titledCount = placed.filter((found) => found?.titled).length;
	for (const list of shared.values()) {
		const own = new Set(list.map((at) => `${numbers[at]!.season}|${numbers[at]!.episode}`));
		const on = new Set(list.map((at) => `${placed[at]!.season}|${placed[at]!.episode}`));
		if (
			list.length < 3 ||
			own.size < list.length ||
			on.size > 1 ||
			list.length * 2 <= titledCount
		)
			continue;
		for (const at of list) {
			await slice();
			placed[at] = await placeFile(
				placement,
				anime,
				release.name,
				titledAs(release.files[at].path),
				numbers[at]!,
				imdb,
				false
			);
		}
	}
	// two files their numbers placed, each titled but for a letter or two as the episode the other's
	// number places it on, trade places: History's Greatest Mysteries' `S04E09 The Puzzling Pyramids of
	// Egpt` and `S04E10 Decoding the Mysterious Antikytheria Mechanism` are TMDB's S4E10 "The Puzzling
	// Pyramids of Egypt" and S4E9 "Decoding the Mysterious Antikythera Mechanism"
	const nameOf = async (found: Placement) =>
		titleText(
			(await placement.episodes(found.season))?.find((row) => row.episode === found.episode)
				?.name ?? ''
		)?.whole;
	const near = (title: string, name: string | undefined) =>
		Boolean(
			name &&
			title.length >= 12 &&
			Math.abs(title.length - name.length) <= 2 &&
			title !== name &&
			distance(title, name) <= 2
		);
	const loose = await Promise.all(
		placed.map(async (found, at) => {
			const own = numbers[at];
			const path = titledAs(release.files[at].path);
			const title =
				found &&
				!found.titled &&
				found.episodeEnd === null &&
				!found.part &&
				own &&
				titleOf(path.split('/').pop() ?? path, own)?.whole;
			return title && found ? { found, title, name: await nameOf(found) } : null;
		})
	);
	for (const [at, a] of loose.entries()) {
		if (!a || near(a.title, a.name)) continue;
		await slice();
		const pairs = loose.flatMap((b, n) =>
			b &&
			n !== at &&
			b.found.season === a.found.season &&
			b.found.episode !== a.found.episode &&
			near(a.title, b.name) &&
			near(b.title, a.name) &&
			!near(b.title, b.name)
				? [n]
				: []
		);
		if (pairs.length !== 1 || pairs[0] < at) continue;
		const [n] = pairs;
		[placed[at], placed[n]] = [loose[n]!.found, a.found];
	}
	const ordered = keepImdbOrder(numbers, placed);
	// a second copy of an episode keeps it: Bob's Burgers' pack holds `Season 5/Bob's.Burgers.S05E01.Work.
	// Hard.or.Die.Trying,.Girl` and NOMA's `Bobs.Burgers.S05E01.1080p.WEB`, both S5E1. A file named only
	// by its show's name (and the year it began) and `SxxEyy` stays on the episode its numbers place it,
	// where a file numbered alike holds it by its title; one named as another show still yields
	// (`Ghost.Adventures.House.Calls.S01E01`, `Melrose.Place.2009.S01E01` in a pack of the 1992 series)
	const first = Math.min(
		...placement.seasons.flatMap((row) =>
			row.season > 0 && row.airDate ? [Number(row.airDate.slice(0, 4))] : []
		)
	);
	const yielded: (Placement | null)[] = [];
	for (const [at, found] of yieldToTitles(ordered).entries()) {
		yielded.push(await keptTwin(found, at));
	}
	async function keptTwin(found: Placement | null, at: number): Promise<Placement | null> {
		const own = numbers[at];
		const was = ordered[at];
		if (found || !was || !own || own.season === null || own.end !== null) return found;
		if (was.season !== own.season || was.episode !== own.episode || was.part) return found;
		const stem = titledAs(release.files[at].path).split('/').pop() ?? '';
		const show = letters(/^(.*?)[\s._-]*s\d{1,2}[\s._-]?e\d{1,3}(?!\d)/i.exec(stem)?.[1]);
		const named = placement.names.some(
			(name) => show === letters(name) || show === `${letters(name)}${first}`
		);
		if (!show || !named || titleOf(stem, own)) return found;
		// or numbered over a run holding it: Zoku's One Piece `s19e807` beside its `807 + 808 - A
		// Heartbreaking Duel! … - Part 1+2`, TMDB's S19E807-E808
		const holds = (from: number, to: number | null | undefined, n: number) =>
			from <= n && n <= (to ?? from);
		const twin = ordered.some(
			(other, n) =>
				n !== at &&
				other?.titled &&
				numbers[n]?.season === own.season &&
				holds(numbers[n]!.episode, numbers[n]!.end, own.episode) &&
				other.season === was.season &&
				holds(other.episode, other.episodeEnd, was.episode) &&
				(numbers[n]!.end === null) === (other.episodeEnd === null) &&
				!other.part
		);
		if (twin) return was;
		// or numbered otherwise but alike: iAHD's My Hero Academia `S02E11` beside the pack's `[Episode 24]
		// Fight on, Iida`, whose count TMDB's S2E11 is as well as its title
		for (const [n, other] of ordered.entries()) {
			const theirs = numbers[n];
			if (
				n === at ||
				!other?.titled ||
				other.part ||
				other.episodeEnd !== null ||
				!theirs ||
				theirs.end !== null ||
				theirs.titledOnly ||
				other.season !== was.season ||
				other.episode !== was.episode
			)
				continue;
			await slice();
			const path = titledAs(release.files[n].path);
			const counted = await placeFile(
				placement,
				anime,
				release.name,
				path,
				theirs,
				imdb,
				false
			);
			if (counted?.season === was.season && counted.episode === was.episode) return was;
		}
		return found;
	}
	// once a release's titled files show its numbers are not TMDB's (most of them), a file whose title placed it
	// nowhere is not placed by its number either: the 2003 Berenstain Bears' `E53 (New Neighbors)`,
	// a title TMDB lacks, counted to S2E26 "Count Their Blessings"
	const titles = release.files.map((file, at) => {
		const own = numbers[at];
		const path = titledAs(file.path);
		return own ? titleOf(path.split('/').pop() ?? path, own) : null;
	});
	// most of them: QI's pack numbers as TMDB does, its one titled stray aside. Moved from where its
	// numbers place it by the rules, not from the numbers as written: Shangri-La Frontier's
	// `S02E01` is TMDB's S1E26 by its title and by its number alike, TMDB numbering on through S1
	// one at a time: started together, their awaits on cached answers ran back to back as
	// microtasks, and a hand-back in one let the rest run on
	const movedBy: boolean[] = [];
	for (const [at, found] of yielded.entries()) {
		// a half's file (`S06P02E05`) has no numbers of its own to be moved off
		if (!found?.titled || !numbers[at] || numbers[at]!.titledOnly) {
			movedBy.push(false);
			continue;
		}
		await slice();
		const path = titledAs(release.files[at].path);
		const own = await placeFile(
			placement,
			anime,
			release.name,
			path,
			numbers[at]!,
			imdb,
			false
		);
		movedBy.push(own?.season !== found.season || own?.episode !== found.episode);
	}
	await slice();
	const moved = movedBy.filter(Boolean).length * 2 > titles.filter(Boolean).length;
	// scene notation is the list's own numbering; a count or a folder's season is not
	const counted = (at: number) =>
		numbers[at]!.season === null || Boolean(numbers[at]!.coded || numbers[at]!.borrowed);
	// a file its name dates, before its number, to years before the show began is another show's: the
	// 1939 serial's `Buck Rogers 1939 E02 Tragedy on Saturn`, in a pack of 1979's Buck Rogers in the
	// 25th Century, is no S1E2 of it. Its specials count: A Bit of Fry and Laurie's pilot is of 1987 and
	// The Chosen's of 2017, the year their packs give (`A Bit of Fry and Laurie 1987 S01E01`), two
	// years before their first seasons
	const began = Math.min(
		...placement.seasons.flatMap((row) =>
			row.airDate ? [Number(row.airDate.slice(0, 4))] : []
		)
	);
	const earlier = (at: number) => {
		const stem = release.files[at].path.split('/').pop() ?? '';
		const year =
			/(?:^|[\s._([-])((?:19|20)\d{2})[\s._)\]-]+(?:s\d{1,2}[\s._-]*)?e\d{1,3}(?!\d)/i.exec(
				stem
			)?.[1];
		// never a year the show's own name carries: `Reply.1988.S01E01` is Reply 1988, of 2015
		const titled = year !== undefined && placement.names.some((name) => name.includes(year));
		return year !== undefined && !titled && Number(year) < began - 1;
	};
	// and the unmarked first of a pair whose marked second took the same episode
	const dropped = await unmarkedFirstParts(
		placement,
		titles,
		yielded.map((found, at) =>
			found &&
			!found.titled &&
			// a part of TMDB's episode TVDB's numbers name stays: Samurai Jack's `S01E02.II.The.Samurai.
			// Called.Jack` is part 2 of "The Trilogy", in a pack its titles otherwise place
			!found.part &&
			((titles[at] && (moved || (byTitle && counted(at)))) || earlier(at))
				? null
				: found
		)
	);
	// a file its title and numbers placed nowhere, between the nearest files numbered before and after
	// it that their titles placed as many episodes apart as their numbers are: Hell's Paradise's
	// `S02E06.Conflict.and.Growing.Together` is TMDB's S1E19 "Hindering and Restoration", `S02E05` and
	// `S02E07` S1E18 and S1E20 by their titles; [bonkai77]'s `Bleach.Episode.35`-`38` lie between
	// `Episode.34` and `Episode.39`, S1E34 and S1E39 by theirs
	// every episode of a run taken: Animaniacs' `S01E19 - Meatballs or Consequences & A Moving
	// Experience` holds S1E42-E43, so `S01E20` is no S1E43 after it
	const taken = new Set(
		dropped.flatMap((p) =>
			p
				? Array.from(
						{ length: (p.episodeEnd ?? p.episode) - p.episode + 1 },
						(_, n) => `${p.season}|${p.episode + n}`
					)
				: []
		)
	);
	const titledAt = new Map<string, Placement>();
	numbers.forEach((n, i) => {
		const found = dropped[i];
		const key = `${n?.season}|${n?.episode}`;
		if (n && n.end === null && !n.titledOnly && found?.titled && !titledAt.has(key))
			titledAt.set(key, found);
	});
	// ponytail: a gap of up to a cour's episodes; widen it when a longer one turns up
	const nearest = (season: number | null, episode: number, step: 1 | -1) => {
		for (let k = 1; k <= 13; k++) {
			const found = titledAt.get(`${season}|${episode + step * k}`);
			if (found) return { found, k };
		}
		return null;
	};
	const kept: (Placement | null)[] = [];
	for (const [at, found] of dropped.entries()) {
		const own = numbers[at];
		const [before, after] =
			// nor a file only its title may place (`S06P02E05`): the numbers it shares are another half's
			found || !own || own.end !== null || own.titledOnly || earlier(at)
				? [null, null]
				: [nearest(own.season, own.episode, -1), nearest(own.season, own.episode, 1)];
		const between = before &&
			after &&
			before.found.season === after.found.season &&
			after.found.episode - before.found.episode === before.k + after.k && {
				season: before.found.season,
				episode: before.found.episode + before.k,
			};
		if (!between || taken.has(`${between.season}|${between.episode}`)) {
			kept.push(found);
			continue;
		}
		// never a file whose title names episodes apart: Batwheels' `S01E10.Grass.is.Greener.&.Bams.
		// Clawful.Mistake`, TMDB's S1E16 and S1E18, is no S1E18 between `S01E09` and `S01E11`
		await slice();
		const path = titledAs(release.files[at].path);
		kept.push(
			(await namesApart(placement, own!, path.split('/').pop() ?? path))
				? found
				: { ...between, episodeEnd: null, how: before!.found.how }
		);
	}
	// an OVA named by its show and season alone is the special after that season's episodes it holds
	await slice();
	const held = kept.filter((found): found is Placement => Boolean(found && found.season > 0));
	const specials = await Promise.all(
		kept.map((found, at) =>
			found || numbers[at]
				? found
				: seasonSpecialOf(placement, release.name, release.files[at], held)
		)
	);
	// the one file of an episode beside a later part of it named so is its first: `Lost.S01E24`
	// beside `Lost.S01E24.Part.2`
	const parted = placement.parts
		? specials.map((found) => {
				const same = (other: Placement | null) =>
					other?.season === found?.season && other?.episode === found?.episode;
				return found &&
					!found.part &&
					found.episodeEnd === null &&
					specials.some((other) => same(other) && (other?.part ?? 0) > 1) &&
					specials.filter((other) => same(other) && !other?.part).length === 1
					? { ...found, part: 1 }
					: found;
			})
		: specials;
	const halved = await halvedDouble(placement, release, numbers, parted);
	// every rule lands on an episode of TMDB's season lists, which carry its id; IMDb's list has none
	const episodeId = async (found: Placement) =>
		placement.tmdbId > 0
			? ((await placement.episodes(found.season))?.find(
					(row) => row.episode === found.episode
				)?.id ?? null)
			: null;
	const placedAnswer = answer(
		await Promise.all(
			halved.map(async (found, at) => {
				const path = release.files[at].path;
				const rule = found && how(found);
				return found && rule
					? {
							path,
							season: found.season,
							episode: found.episode,
							episodeEnd: found.episodeEnd,
							how: rule,
							tmdbEpisodeId: await episodeId(found),
							...(found.part ? { part: found.part } : {}),
						}
					: unplaced(path);
			})
		)
	);
	titledFiles.set(placedAnswer, kept.filter((found) => found?.titled).length);
	titledEach.set(
		placedAnswer,
		kept.map((found) => Boolean(found?.titled))
	);
	agreedFiles.set(placedAnswer, kept.filter((found, at) => found?.titled && !movedBy[at]).length);
	return placedAnswer;
}

/**
 * A file numbered by two episodes written together (`DuckTales.S01E0102`), read as one number past
 * every episode TMDB lists in its season: the first of the two, alone where the file runs as long as
 * TMDB's first and not both (DuckTales (2017)'s 44-minute `S01E0102` is TMDB's 42-minute S1E1
 * "Woo-oo!", the pack's next file `S01E03` TMDB's S1E3; fun, 2026-12-19), else both.
 */
async function joinedPairs(
	placement: PlacementShow,
	release: PlaceRequest,
	numbers: (FileNumbers | null)[]
): Promise<(FileNumbers | null)[]> {
	return Promise.all(
		numbers.map(async (n, at) => {
			if (!n || n.season === null || n.end !== null || n.episode < 100) return n;
			const stem = release.files[at].path.split('/').pop() ?? '';
			const written = /s\d{1,2}[ ._-]?e(0\d)(\d\d)(?!\d)/i.exec(stem);
			if (!written) return n;
			const [first, second] = [Number(written[1]), Number(written[2])];
			if (first < 1 || second !== first + 1) return n;
			// among files of the season written with two digits: a pack padding every number to
			// four (`One.Piece.S01E0102`) counts the show on, its episode 102
			const twoDigits = release.files.some((f, other) => {
				const m = /s(\d{1,2})[ ._-]?e(\d+)/i.exec(f.path.split('/').pop() ?? '');
				return other !== at && m !== null && Number(m[1]) === n.season && m[2].length === 2;
			});
			if (!twoDigits) return n;
			const listed = (await placement.episodes(n.season)) ?? [];
			if (listed.some((row) => row.episode === n.episode)) return n;
			const runtime = (e: number) => listed.find((row) => row.episode === e)?.runtime ?? NaN;
			if (!(runtime(first) > 0) || !(runtime(second) > 0)) return n;
			const minutes = (release.files[at].duration ?? NaN) / 60;
			const alone =
				Math.abs(minutes - runtime(first)) <= runtime(first) * 0.15 &&
				Math.abs(minutes - runtime(first) - runtime(second)) > runtime(second) * 0.5;
			return { ...n, episode: first, end: alone ? null : second };
		})
	);
}

/**
 * A run of a release's files numbered one past the episodes TMDB lists in the season they land in,
 * two of them together as long as TMDB's one episode of double length: they are its halves, and
 * every later file TMDB's episode before its number. MTBB's `Owarimonogatari S1 - 01` (27 minutes)
 * and `- 02` (24) are TMDB's S4E1 "Ougi Formula" (50), and its `- 13` TMDB's S4E12, which TVDB
 * lists alike (fun, 2026-12-19). Only by the files' own durations; untimed, the run stays as placed.
 */
async function halvedDouble(
	placement: PlacementShow,
	release: PlaceRequest,
	numbers: (FileNumbers | null)[],
	found: (Placement | null)[]
): Promise<(Placement | null)[]> {
	const runs = new Map<string, number[]>();
	numbers.forEach((n, at) => {
		if (!n || n.end !== null || n.part !== undefined) return;
		const key = `${packTitle(release.files[at].path)}|${n.season}`;
		runs.set(key, [...(runs.get(key) ?? []), at]);
	});
	let out = found;
	for (const ats of runs.values()) {
		const byNumber = new Map(ats.map((at) => [numbers[at]!.episode, at]));
		const last = Math.max(...byNumber.keys());
		if (
			byNumber.size !== ats.length ||
			byNumber.size < 4 ||
			byNumber.size !== last ||
			!byNumber.has(1)
		)
			continue;
		// the season most of the run lands in, each at its number shifted alike
		const landed = ats.flatMap((at) =>
			found[at] && found[at]!.season > 0 && found[at]!.episodeEnd === null
				? [`${found[at]!.season}|${found[at]!.episode - numbers[at]!.episode}`]
				: []
		);
		const [top] = [...new Set(landed)].sort(
			(a, b) => landed.filter((x) => x === b).length - landed.filter((x) => x === a).length
		);
		if (!top || landed.filter((x) => x === top).length < byNumber.size - 2) continue;
		const [season, shift] = top.split('|').map(Number);
		const listed = (await placement.episodes(season)) ?? [];
		if (listed.length !== last - 1 + shift || listed.some((row, n) => row.episode !== n + 1))
			continue;
		const minutes = (n: number) =>
			byNumber.has(n) ? (release.files[byNumber.get(n)!].duration ?? NaN) / 60 : NaN;
		const runtimes = listed
			.map((row) => row.runtime ?? NaN)
			.filter((m) => m > 0)
			.sort((a, b) => a - b);
		const usual = runtimes[Math.floor(runtimes.length / 2)];
		const doubles = listed.filter((row, n) => {
			const k = n + 1 - shift;
			const runtime = row.runtime ?? NaN;
			const both = minutes(k) + minutes(k + 1);
			return (
				k >= 1 &&
				k < last &&
				runtime >= usual * 1.6 &&
				Math.abs(both - runtime) <= runtime * 0.15 &&
				minutes(k) < runtime * 0.75 &&
				minutes(k + 1) < runtime * 0.75
			);
		});
		if (doubles.length !== 1) continue;
		const k = doubles[0].episode - shift;
		const how = found[byNumber.get(k)!]?.how ?? 'tmdb';
		out = out.map((was, at) => {
			const n = ats.includes(at) ? numbers[at]!.episode : null;
			if (n === null) return was;
			const episode = n <= k ? n + shift : n - 1 + shift;
			const part = n === k ? 1 : n === k + 1 ? 2 : undefined;
			return {
				season,
				episode,
				episodeEnd: null,
				how: was?.season === season ? was.how : how,
				...(part && placement.parts ? { part } : {}),
			};
		});
	}
	return out;
}

/**
 * A release's files on IMDb's episode list of a series TMDB cannot use, by the same rules as on
 * TMDB's (a file's own title first) and all answered `imdb`: the show's ids are IMDb's alone, and
 * Plex's agent knows the show by them with IMDb's seasons. A number counted through the seasons is
 * taken only for a series of one season, and a file numbered by a count or its folder, with a
 * title, only by its title: TFS numbers Dragon Ball Z Abridged on through its seasons and IMDb
 * splits episodes in parts (`DBZ Abridged - 025 - Nail Is Piccolo, And So Can You!` is IMDb's
 * S2E15, `DragonBall Z Abridged Episode 11` its S2E1), which only `countedThroughParts` counts.
 */
async function placeOnImdb(
	release: PlaceRequest,
	title: Title & { listed: ImdbSeries },
	anime: AnimeIndex | null
): Promise<PlacedRelease> {
	const bySeason = new Map<number, { episode: number; name: string; airDate: string | null }[]>();
	for (const row of title.listed.episodes) {
		if (row.season === null || row.episode === null) continue;
		const list = bySeason.get(row.season) ?? [];
		list.push({ episode: row.episode, name: row.name, airDate: null });
		bySeason.set(row.season, list);
	}
	for (const list of bySeason.values()) list.sort((a, b) => a.episode - b.episode);
	const placement: PlacementShow = {
		episodes: async (season) => bySeason.get(season) ?? null,
		// no TMDB show, so no anime entry names it
		tmdbId: -1,
		imdbId: title.imdbId,
		names: title.listed.title ? [title.listed.title] : [],
		seasons: [...bySeason]
			.map(([season, list]) => ({ season, episodes: list.length, airDate: null }))
			.sort((a, b) => a.season - b.season),
	};
	const seasons = placement.seasons.filter((row) => row.season > 0);
	// whether IMDb lists every episode up to one a count reached
	const whole = (season: number, episode: number) => {
		const list = bySeason.get(season) ?? [];
		return (
			list[0]?.episode <= 1 &&
			list.findIndex((row) => row.episode === episode) === episode - list[0].episode
		);
	};
	const placed = await placeFiles(
		release,
		placement,
		anime,
		null,
		(files) => ({ kind: 'tv', imdbId: title.imdbId, tmdbId: null, files }),
		// a count only through a series of one season: Digimon Adventure 02's 50
		// (and only where IMDb lists every episode before it: of 15 of them left on 2026-12-25, E4, E8, E11…, the third is E11)
		(found) =>
			found.how === 'absolute' &&
			(seasons.length > 1 || !whole(found.season!, found.episode!))
				? null
				: 'imdb',
		// a file with a title only by it: TFS's `Episode 11 - TeamFourStar (TFS)` is IMDb's S2E1
		true
	);
	return placement.seasons.filter((row) => row.season > 0).length > 1
		? countedThroughParts(release, title.listed, placed)
		: placed;
}

// `DragonBall Z Abridged Episode 10 Part 2 - TeamFourStar (TFS)`, `DBZ Abridged - 011 - Looks Like…`:
// what leads the number, and a part right after it
const LEADING_NUMBER = (episode: number) =>
	new RegExp(String.raw`^(.*?)(?:^|[\s._-])0*${episode}(?=$|[\s._-])(.*)$`);
const PART_AFTER = /^[\s._-]*(?:-[\s._-]*)?part[\s._-]*(\d{1,2})(?=$|[\s._-])/i;
const EPISODE_WORD = /(?:^|[\s._-])(?:episode|ep)[\s._-]*$/i;
// IMDb's `The Punchline Part 1`-`3`: one episode of the series' own count, in parts
const PART_TITLE = /^(.*?)[\s:,-]*\bpart\s*(\d{1,2})$/i;

/**
 * A multi-season series IMDb lists, numbered by a count through its seasons where IMDb splits an
 * episode in parts: TFS numbers Dragon Ball Z Abridged 1-60 and IMDb lists its 10, 30 and 60 as
 * `Part 1`-`3` each (`The Punchline`, `Freeza: The Final Cut`, `Cell-Out`), so TFS's `Episode 11`
 * is IMDb's S2E1, `Episode 30 Part 2` its S2E21; [iKaos]' pack counts so too (its `025 - Nail Is
 * Piccolo` is S2E15 by its title). Only a file the placement left unplaced, numbered with no season,
 * led by the series' title (`Episode` aside) or by the words leading the files its titles placed
 * (`DBZ Abridged - `), never a side series' (`DBZ Abridged Movie - 005`, `DragonShortz Episode 1`);
 * and only where every file its title placed lies where the count puts it, and some does or the
 * parts the files name are IMDb's. A file of an episode in parts names its part.
 */
function countedThroughParts(
	release: PlaceRequest,
	listed: ImdbSeries,
	placed: PlacedRelease
): PlacedRelease {
	const slots: { season: number; episode: number; base: string; part: number }[][] = [];
	const rows = listed.episodes
		.filter(
			(row) =>
				row.season !== null && row.season > 0 && row.episode !== null && row.episode > 0
		)
		.sort((a, b) => a.season! - b.season! || a.episode! - b.episode!);
	for (const row of rows) {
		const parted = PART_TITLE.exec(row.name ?? '');
		const at = {
			season: row.season!,
			episode: row.episode!,
			base: parted ? letters(parted[1]) : '',
			part: parted ? Number(parted[2]) : 0,
		};
		const last = slots[slots.length - 1]?.at(-1);
		if (
			last &&
			at.part > 1 &&
			last.season === at.season &&
			last.base === at.base &&
			last.part === at.part - 1
		)
			slots[slots.length - 1].push(at);
		else slots.push([at]);
	}
	// nothing in parts: the count is the one placeFiles refused
	if (slots.length === rows.length) return placed;
	const titled = titledEach.get(placed) ?? [];
	const read = release.files.map((file, at) => {
		const own = fileNumbers(release.name, file.folder, file.path, release.files.length === 1);
		// a season its folder gives must be the count's: [iKaos]' `2 - Season 2/DBZ Abridged - 011 - …`
		if (!own || (own.season !== null && !own.borrowed) || own.end !== null) return null;
		const stem = (file.path.split('/').pop() ?? file.path).replace(/\.[a-z0-9]{2,4}$/i, '');
		const found = LEADING_NUMBER(own.episode).exec(stem);
		if (!found) return null;
		const lead = letters(found[1].replace(EPISODE_WORD, ''));
		const part = PART_AFTER.exec(found[2]);
		return {
			at,
			number: own.episode,
			season: own.season,
			lead,
			part: part ? Number(part[1]) : null,
		};
	});
	// the count is the release's where its titled files lie on it, or where every part it names
	// right after a number is one of IMDb's runs: TFS's `Episode 10 Part 1`-`3`, `30`, `60`. Yu-Gi-Oh!'s
	// `059 - The ESP Duelist (Part 2)` numbers each part on its own
	const parted = read.flatMap((n) => (n?.part ? [n] : []));
	const partsAreRuns =
		parted.length > 0 &&
		parted.every((n) => (slots[n.number - 1]?.length ?? 0) >= Math.max(n.part!, 2));
	const counted = (n: { number: number; season: number | null; part: number | null }) => {
		const slot = slots[n.number - 1];
		if (!slot || (n.season !== null && slot[0].season !== n.season)) return null;
		// a file naming no part of an episode in parts is none of them: `Episode 60 - Epilogue`
		if (n.part === null) return slot.length === 1 ? slot[0] : null;
		return slot.length > 1 ? (slot[n.part - 1] ?? null) : null;
	};
	const leads = new Set<string>();
	for (const n of read) {
		if (!n || !titled[n.at]) continue;
		const file = placed.files[n.at];
		const there = counted(n);
		// a titled file holding a whole run (`010 - The Punchline`) says nothing of the count
		if (!there) continue;
		if (there.season !== file.season || there.episode !== file.episode) return placed;
		leads.add(n.lead);
	}
	if (!leads.size && !partsAreRuns) return placed;
	const own = letters(listed.title ?? '');
	let changed = false;
	const files = placed.files.map((file, at) => {
		const n = read[at];
		if (file.season !== null || !n || !n.lead || !(n.lead === own || leads.has(n.lead)))
			return file;
		const there = counted(n);
		if (!there) return file;
		changed = true;
		return {
			...file,
			season: there.season,
			episode: there.episode,
			episodeEnd: null,
			how: 'imdb' as const,
		};
	});
	if (!changed) return placed;
	// what the titles placed is the same answer's: placeRelease weighs it against the anime index's
	const counts = { ...placed, files };
	titledFiles.set(counts, titledFiles.get(placed) ?? 0);
	titledEach.set(counts, titled);
	agreedFiles.set(counts, agreedFiles.get(placed) ?? 0);
	return counts;
}

/** How many of an answer's files placeOnShow placed by their own titles. */
const titledFiles = new WeakMap<PlacedRelease, number>();
/** How many of those its titles placed on the episode its numbers name as well. */
const agreedFiles = new WeakMap<PlacedRelease, number>();
/** Which of an answer's files placeOnShow placed by their own titles. */
const titledEach = new WeakMap<PlacedRelease, boolean[]>();

// TMDB names Detective Conan's "Aired Order (TheTVDB)": `S33E26.a.Ghost` (Crunchyroll's, TVDB's
// season 33) is its S1E1173 "It's a Ghost!"
const TVDB_ORDER = /tvdb/i;
const DUB_ORDER = /\bdub\b/i;
// `[Rillant] Medabots S01-03 (English Dubbed)`: numbered in the dub's own seasons
const DUBBED = /(?:^|[\s._([-])(?:english[\s._-]+)?dub(?:bed)?(?=[\s._)\]-]|$)/i;

/**
 * TMDB's episode for another order's season and episode: the nth episode of that season in the
 * show's episode group of that order ("TVDB Order", "Dub Order"), read once per release and only
 * when a file needs it.
 */
/** One episode group's seasons, by its order: each the TMDB season and episode of its nth episode. */
async function groupSeasons(
	id: string,
	sources: PlacementSources
): Promise<Map<number, [number, number][]>> {
	const groups: any[] = (await sources.episodeGroup(id))?.groups ?? [];
	const seasons = new Map<number, [number, number][]>();
	for (const group of groups) {
		if (!Number.isInteger(group?.order)) continue;
		const episodes: any[] = (group.episodes ?? []).filter(
			(row: any) =>
				Number.isInteger(row?.order) &&
				Number.isInteger(row?.season_number) &&
				Number.isInteger(row?.episode_number)
		);
		episodes.sort((a, b) => a.order - b.order);
		seasons.set(
			group.order,
			episodes.map((row) => [row.season_number, row.episode_number])
		);
	}
	return seasons;
}

/**
 * The season a release names after the show, each by a name TMDB gives it in some language:
 * `[ANi] 小書痴的下剋上 為了成為圖書管理員不擇手段！領主的養女 - 21` is Ascendance of a Bookworm,
 * as Taiwan's TMDB names it, and then 領主的養女, Hong Kong's name for its season 2. Null where
 * not exactly one season is named; the seasons' names are read only when asked for.
 */
function subtitledLookup(
	release: PlaceRequest,
	details: any,
	tmdbId: number,
	seasons: TmdbSeason[],
	sources: PlacementSources
): PlacementShow['subtitled'] {
	const ask = sources.seasonTranslations;
	if (!ask) return undefined;
	const title = normalizeTitle(parseName(release.name).title);
	const shows = [
		details.name,
		details.original_name,
		...(details.translations?.translations ?? []).map((row: any) => row?.data?.name),
	].flatMap((name) => (typeof name === 'string' ? [normalizeTitle(name)] : []));
	const rests = shows.flatMap((name) =>
		name && title.startsWith(`${name} `) ? [title.slice(name.length + 1)] : []
	);
	if (rests.length === 0) return undefined;
	let found: Promise<number | null> | null = null;
	const read = async () => {
		const named = await Promise.all(
			seasons
				.filter((row) => row.season > 0)
				.map(async (row) => {
					const names = [
						row.name,
						...((await ask(tmdbId, row.season))?.translations ?? []).map(
							(t: any) => t?.data?.name
						),
					];
					return names.some(
						(name) => typeof name === 'string' && rests.includes(normalizeTitle(name))
					)
						? [row.season]
						: [];
				})
		);
		const hits = named.flat();
		return hits.length === 1 ? hits[0] : null;
	};
	return () => (found ??= read());
}

/**
 * The run of episodes TMDB names after a release whose numbered files are one season, numbered 1
 * to n: a season of the release's name (smol's `[smol] Monogatari Series Second Season` numbers
 * its 23 files `S04E01`-`E23`, TMDB's season 3 "Monogatari Series: Second Season"), or the
 * episodes titled after it (`[smol] Zoku Owarimonogatari`'s `S10E01`-`E06` are S0E42-E47 "Zoku
 * Owarimonogatari: Koyomi Reverse (1)"-"(6)"). Taken where exactly one such run is n long.
 */
async function namedRunLookup(
	release: PlaceRequest,
	seasons: TmdbSeason[],
	episodes: PlacementShow['episodes'],
	names: string[]
): Promise<PlacementShow['namedRun'] | undefined> {
	const title = letters(parseName(release.name).title);
	if (title.length < 8) return undefined;
	// a release titled by the show alone names no run of it, though TMDB name a season so: Overlord's
	// first season is "Overlord" (its others "Overlord II"-"IV"), so YURASUKA's `Overlord.S04E01`
	// was no S1E1, nor cappybara's `Chihayafuru - S02E01` of TMDB's season "Chihayafuru"
	if (names.some((name) => letters(name) === title)) return undefined;
	const single = release.files.length === 1;
	const held = new Map<number, Set<number>>();
	for (const file of release.files) {
		const numbers = fileNumbers(release.name, file.folder, file.path, single);
		if (!numbers || numbers.season === null || numbers.coded) continue;
		held.set(numbers.season, (held.get(numbers.season) ?? new Set()).add(numbers.episode));
	}
	if (held.size !== 1) return undefined;
	const [[season, set]] = [...held];
	if (set.size < 4 || Math.max(...set) !== set.size) return undefined;
	const lists = await Promise.all(
		seasons.map(async (row) => ({ row, list: (await episodes(row.season)) ?? [] }))
	);
	const runs: [number, number][][] = [];
	for (const { row, list } of lists) {
		if (row.season > 0 && row.season !== season && letters(row.name ?? '') === title) {
			runs.push(list.map((item) => [row.season, item.episode]));
		}
	}
	const titled = lists.flatMap(({ row, list }) =>
		list.flatMap((item) => {
			const name = letters(item.name);
			return name.startsWith(title) && name.length > title.length
				? [[row.season, item.episode] as [number, number]]
				: [];
		})
	);
	if (titled.length) runs.push(titled);
	const fit = runs.filter((run) => run.length === set.size);
	if (fit.length !== 1) return undefined;
	const [run] = fit;
	return async (at, episode) => (at === season ? (run[episode - 1] ?? null) : null);
}

/**
 * The order of a pack numbered in one of the show's episode groups rather than as TMDB aired it:
 * the group whose seasons hold exactly as many episodes as the pack's, in more of its seasons
 * than TMDB's own list does, used for the seasons where it does and TMDB's does not. The Polish
 * `Futurama HD PL` numbers seasons 7-10 by 13 as TMDB's "Digital Order" does, where TMDB lists
 * 26 and 10s, so its `s08e05` is not TMDB's S8E5 of 2023. Read only when a season of four
 * files or more runs past TMDB's list; two groups alike leave the pack to TMDB's numbering.
 */
async function packOrderLookup(
	release: PlaceRequest,
	seasons: TmdbSeason[],
	tmdbId: number,
	sources: PlacementSources
): Promise<PlacementShow['packOrder'] | undefined> {
	const single = release.files.length === 1;
	const held = new Map<number, Set<number>>();
	for (const file of release.files) {
		const numbers = fileNumbers(release.name, file.folder, file.path, single);
		if (
			!numbers ||
			numbers.season === null ||
			numbers.season < 1 ||
			numbers.coded ||
			numbers.borrowed
		)
			continue;
		const set = held.get(numbers.season) ?? new Set<number>();
		for (let episode = numbers.episode; episode <= (numbers.end ?? numbers.episode); episode++)
			set.add(episode);
		held.set(numbers.season, set);
	}
	const aired = new Map(seasons.map((row) => [row.season, row.episodes]));
	const runs = [...held].filter(([, set]) => set.size >= 4);
	if (!runs.some(([season, set]) => Math.max(...set) > (aired.get(season) ?? 0)))
		return undefined;
	// a season the pack holds whole: as many episodes as the order lists, numbered 1 to n
	const whole = (season: number, size: number | undefined) => {
		const set = held.get(season)!;
		return size === set.size && Math.max(...set) === size;
	};
	const own = runs.filter(([season]) => whole(season, aired.get(season))).length;
	const results: any[] = (await sources.episodeGroups(tmdbId))?.results ?? [];
	let best: { order: Map<number, [number, number][]>; count: number } | null = null;
	let tie = false;
	// an order in seasons (aired, DVD, digital, production, TV), never an absolute or story-arc one
	for (const group of results.filter((group) => [1, 3, 4, 6, 7].includes(group?.type))) {
		if (typeof group?.id !== 'string') continue;
		const order = await groupSeasons(group.id, sources);
		// the group agrees with TMDB's list wherever that holds the pack's season, and names no special
		const agrees = runs.every(
			([season]) =>
				!whole(season, aired.get(season)) ||
				order.get(season)?.every(([s, e], at) => s === season && e === at + 1)
		);
		// a season the group numbers whole where TMDB's list does not, and only regular episodes
		const used = runs.filter(
			([season]) =>
				whole(season, order.get(season)?.length) && !whole(season, aired.get(season))
		);
		const regular = used.every(([season]) => order.get(season)!.every(([s]) => s > 0));
		const count = runs.filter(([season]) => whole(season, order.get(season)?.length)).length;
		if (!agrees || !regular || !used.length || count <= own) continue;
		if (!best || count > best.count) [best, tie] = [{ order, count }, false];
		else if (count === best.count) tie = true;
	}
	if (!best || tie) return undefined;
	const { order } = best;
	const used = new Set(
		runs.flatMap(([season]) =>
			whole(season, order.get(season)?.length) && !whole(season, aired.get(season))
				? [season]
				: []
		)
	);
	// nor a season of the pack the group numbers otherwise than TMDB, where the pack's other seasons
	// hold TMDB's season of that number: the Polish pack's 16 `s06` files are no S6E1-E16, the group's
	// season 6 being the four films and its `s07` and `s08` TMDB's S6
	const claimed = new Set([...used].flatMap((season) => order.get(season)!.map(([at]) => at)));
	const refused = new Set(
		[...held.keys()].filter(
			(season) =>
				!used.has(season) &&
				claimed.has(season) &&
				order.get(season)?.some(([s, e], at) => s !== season || e !== at + 1)
		)
	);
	// a refused season of k files to each of the group's entries there, every k of them running together
	// as long as TMDB's entry, is those entries cut in parts: the Polish pack's `s06e01`-`s06e16`, 22
	// minutes each, are the group's four films (TMDB's S0E1, S0E3, S0E5, S0E6, 88-90 minutes), four
	// parts apiece
	const durations = new Map<string, number>();
	for (const file of release.files) {
		const n = fileNumbers(release.name, file.folder, file.path, single);
		if (n?.season != null && n.end === null && file.duration)
			durations.set(`${n.season}|${n.episode}`, file.duration / 60);
	}
	const cut = new Map<number, number>();
	for (const season of refused) {
		const entries = order.get(season) ?? [];
		const set = held.get(season)!;
		const k = entries.length > 0 ? set.size / entries.length : 0;
		if (!Number.isInteger(k) || k < 2 || k > 4 || Math.max(...set) !== set.size) continue;
		let fits = true;
		for (const [at, [s, e]] of entries.entries()) {
			const runtime = (await sources.season(tmdbId, s))?.episodes?.find(
				(row: any) => row?.episode_number === e
			)?.runtime;
			const parts = Array.from({ length: k }, (_, n) =>
				durations.get(`${season}|${at * k + n + 1}`)
			);
			const total = parts.reduce<number>((sum, d) => sum + (d ?? NaN), 0);
			if (!(runtime > 0) || !(Math.abs(total - runtime) <= runtime * 0.15)) fits = false;
		}
		if (fits) cut.set(season, k);
	}
	return async (season, episode) => {
		if (used.has(season)) return order.get(season)?.[episode - 1] ?? null;
		const k = cut.get(season);
		const entry = k ? order.get(season)?.[Math.ceil(episode / k) - 1] : undefined;
		if (k && entry) return [entry[0], entry[1], ((episode - 1) % k) + 1];
		return refused.has(season) ? false : null;
	};
}

/**
 * TMDB's episode for a pack's season 1 number past TMDB's season 1, by the show's one absolute
 * episode group: the dubbed `Kurulus.Osman.S01.DUB.WEBRip.1080p` numbers `S01E001`-`S01E085` on
 * through TMDB's seasons of 27 and 37, as TMDB's group "ترقيم مستمر" (type 2) does, so its `S01E036`
 * is S2E9. Read only when every numbered file is of season 1, their numbers run past TMDB's season 1,
 * and the group lists TMDB's season 1 first (that group lists its E15 before E13) and holds them all.
 */
async function continuousLookup(
	release: PlaceRequest,
	seasons: TmdbSeason[],
	tmdbId: number,
	sources: PlacementSources
): Promise<PlacementShow['continuous'] | undefined> {
	const single = release.files.length === 1;
	const numbered = release.files.flatMap((file) => {
		const numbers = fileNumbers(release.name, file.folder, file.path, single);
		return numbers && numbers.season !== null ? [numbers] : [];
	});
	const first = seasons.find((row) => row.season === 1)?.episodes ?? 0;
	const last = Math.max(0, ...numbered.map((n) => n.end ?? n.episode));
	if (!first || last <= first || numbered.some((n) => n.season !== 1)) return undefined;
	const groups = ((await sources.episodeGroups(tmdbId))?.results ?? []).filter(
		(group: any) => group?.type === 2
	);
	if (groups.length !== 1 || typeof groups[0]?.id !== 'string') return undefined;
	const order = await groupSeasons(groups[0].id, sources);
	const [list] = order.values();
	const opening = new Set(
		list?.slice(0, first).map(([season, episode]) => `${season}|${episode}`)
	);
	if (
		order.size !== 1 ||
		list.length < last ||
		Array.from({ length: first }, (_, n) => `1|${n + 1}`).some((at) => !opening.has(at))
	)
		return undefined;
	return async (episode) => list[episode - 1] ?? null;
}

/** A show's `alignTvdb` in one of TVDB's orders, with the last episode each list numbers a season to. */
interface Alignment {
	aligned: Map<string, AlignedEpisode | null>;
	/** TVDB's episodes that are parts of TMDB's (`alignParts`), for a season numbered past TMDB's list. */
	parts: Map<string, AlignedEpisode>;
	tvdbLast: Map<number, number>;
	tmdbLast: Map<number, number>;
}

/** Each show's alignments, kept as long as the season lists they are read from. */
const alignments = new WeakMap<
	PlacementSources,
	Map<string, { until: number; alignment: Promise<Alignment | null> }>
>();
const ALIGNMENT_MS = 12 * 3600_000;

const listedEpisodes = (rows: any[], season: string, episode: string, aired: string) =>
	rows.flatMap((row) =>
		Number.isInteger(row?.[season]) && Number.isInteger(row?.[episode])
			? [
					{
						season: row[season] as number,
						episode: row[episode] as number,
						airDate: typeof row[aired] === 'string' ? (row[aired] as string) : null,
						name: typeof row.name === 'string' ? (row.name as string) : '',
						runtime:
							typeof row.runtime === 'number' && row.runtime > 0 ? row.runtime : null,
					},
				]
			: []
	);

const lastOf = (rows: { season: number; episode: number }[]) => {
	const last = new Map<number, number>();
	for (const row of rows) last.set(row.season, Math.max(last.get(row.season) ?? 0, row.episode));
	return last;
};

/** A show's alignment in TVDB's `order`, read once per show and kept; null where a list cannot be read. */
/**
 * TVDB's episodes titled in English where its own titles are mostly in another script: it titles Full
 * Metal Panic!'s episodes in Japanese, so none paired with TMDB's by title, and air dates alone, which
 * run in another order than TVDB numbers its season 2, paired none either (fun, 2026-12-19). Each
 * episode keeps its own title where TVDB has no English one.
 */
async function englishTitled(
	listed: any[] | null,
	english: (own: any[]) => Promise<any[]>
): Promise<any[] | null> {
	if (!listed) return listed;
	const latin = (name: unknown) => typeof name === 'string' && /[a-z]/i.test(name);
	const named = listed.filter((row) => typeof row?.name === 'string' && row.name.trim());
	if (named.length === 0 || named.filter((row) => latin(row.name)).length * 2 >= named.length)
		return listed;
	const titles = new Map((await english(listed)).map((row: any) => [row?.id, row?.name]));
	return listed.map((row) =>
		latin(titles.get(row?.id)) ? { ...row, name: titles.get(row.id) } : row
	);
}

function showAlignment(
	showId: number,
	details: any,
	tvdbId: number,
	asked: PlacementSources,
	order?: 'dvd' | 'alternate'
) {
	const sources = origins.get(asked) ?? asked;
	const shows = alignments.get(sources) ?? new Map();
	alignments.set(sources, shows);
	const at = `${showId}/${order ?? 'default'}`;
	let cached = shows.get(at);
	if (!cached || cached.until < Date.now()) {
		const read = async (): Promise<Alignment | null> => {
			const listed = await englishTitled(await sources.tvdbEpisodes!(tvdbId, order), (own) =>
				sources.tvdbEpisodes!(tvdbId, order, 'eng').then((rows) => rows ?? own)
			);
			const seasons = await Promise.all(
				(details.seasons as any[])
					.filter((row) => Number.isInteger(row?.season_number))
					.map((row) => sources.season(showId, row.season_number))
			);
			if (!listed || seasons.some((list) => !Array.isArray(list?.episodes))) return null;
			const tvdb = listedEpisodes(listed, 'seasonNumber', 'number', 'aired');
			const tmdb = listedEpisodes(
				seasons.flatMap((list) => list.episodes),
				'season_number',
				'episode_number',
				'air_date'
			);
			return {
				aligned: alignTvdb(tvdb, tmdb, order === 'alternate'),
				parts: alignParts(tvdb, tmdb),
				tvdbLast: lastOf(tvdb),
				tmdbLast: lastOf(tmdb),
			};
		};
		const alignment = read().catch(() => null);
		cached = { until: Date.now() + ALIGNMENT_MS, alignment };
		shows.set(at, cached);
		// a list that could not be read is asked again next time
		void alignment.then((found) => found || shows.delete(at));
	}
	return cached.alignment;
}

/** TVDB's aired episodes of a show whose TVDB id TMDB records, read once a file asks. */
function tvdbListedLookup(details: any, sources: PlacementSources): PlacementShow['tvdbListed'] {
	const tvdbId = Number(details.external_ids?.tvdb_id);
	if (!sources.tvdbEpisodes || !(tvdbId > 0)) return undefined;
	let listed: Promise<ReturnType<typeof listedEpisodes> | null> | undefined;
	return () =>
		(listed ??= sources.tvdbEpisodes!(tvdbId)
			.then((rows) => (rows ? listedEpisodes(rows, 'seasonNumber', 'number', 'aired') : null))
			.catch(() => null));
}

/**
 * A file every rule left unplaced whose own title is one TVDB episode's alone, where no TMDB episode of
 * the show is titled so and TVDB pairs that one with none of TMDB's (`alignTvdb`): TVDB's episode itself, by TVDB's numbers and id (`tvdbSeries`), which is
 * how Plex numbers it. Animaniacs' `S05E24.Star.Warners` is TVDB's S5E24, an episode TMDB lists not
 * at all; Diners, Drive-Ins and Dives' `S11E01 From Pork to Tofu` TVDB's S11E1.
 */
async function tvdbTitleLook(
	release: PlaceRequest,
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	const tmdbId = placed.tmdbId;
	if (placed.skipped || placed.kind !== 'tv' || tmdbId === null || !sources.tvdbEpisodes)
		return placed;
	const single = release.files.length === 1;
	const asked = release.files.flatMap((file, at) => {
		if (placed.files[at].season !== null || placed.files[at].kind) return [];
		const numbers = fileNumbers(release.name, file.folder, file.path, single);
		const stem = file.path.split('/').pop() ?? file.path;
		const title = numbers && titleOf(stem, numbers);
		const name = title ? title.whole.replace(/ /g, '') : '';
		return name.length >= 6 ? [{ at, name, special: numbers!.season === 0 }] : [];
	});
	if (!asked.length) return placed;
	const details = await sources.show(tmdbId);
	const tvdbId = Number(details?.external_ids?.tvdb_id);
	if (!details || !Array.isArray(details.seasons) || !(tvdbId > 0)) return placed;
	const rows: any[] = (await sources.tvdbEpisodes(tvdbId)) ?? [];
	const key = (text: unknown) =>
		(titleText(typeof text === 'string' ? text : '')?.whole ?? '').replace(/ /g, '');
	const tmdbLists = await Promise.all(
		(details.seasons as any[])
			.filter((row) => Number.isInteger(row?.season_number))
			.map((row) => sources.season(tmdbId, row.season_number))
	);
	const tmdbTitles = new Set(
		tmdbLists.flatMap((list) => ((list?.episodes as any[]) ?? []).map((ep) => key(ep?.name)))
	);
	const tmdbAt = new Map<string, string>(
		tmdbLists.flatMap((list) =>
			((list?.episodes as any[]) ?? []).map(
				(ep) =>
					[`${ep?.season_number}|${ep?.episode_number}`, key(ep?.name)] as [
						string,
						string,
					]
			)
		)
	);
	const alignment = await showAlignment(tmdbId, details, tvdbId, sources);
	const held = new Set(
		placed.files.flatMap((f) => (f.season !== null ? [`${f.season}|${f.episode}`] : []))
	);
	const files = [...placed.files];
	let changed = false;
	const tvdbTitles = new Set(rows.map((row) => key(row?.name)).filter(Boolean));
	for (const { at, name, special } of asked) {
		// a special only for a file numbered as one: Invader ZIM's `S00E03 - The Unseen Seconds of The
		// Most Horrible X-Mas Ever`, TVDB's S0E3, TMDB's specials lacking it
		const hits = rows.filter(
			(row) =>
				(row?.seasonNumber > 0 || (special && row?.seasonNumber === 0)) &&
				key(row?.name) === name
		);
		if (hits.length !== 1 || !Number.isInteger(hits[0].id)) continue;
		const [hit] = hits;
		const paired = alignment?.aligned.get(`${hit.seasonNumber}|${hit.number}`);
		// TMDB lacks it: TVDB's pairing says so, or TMDB lists nothing at TVDB's numbers, or an episode
		// TVDB titles as another of its own: TMDB's As Told by Ginger S3E1 is "Wicked Game", TVDB's S3E4,
		// so the pack's `S03E01.Far.From.Home.1` is TVDB's S3E1 "Far From Home (1)", which TMDB lacks;
		// TMDB's Invader ZIM S0E3 "The Writers of Zim", TVDB's S0E6
		const there = tmdbAt.get(`${hit.seasonNumber}|${hit.number}`);
		const lacks =
			paired === null ||
			(paired === undefined && there === undefined) ||
			(there !== undefined && there !== name && tvdbTitles.has(there));
		// and titles it nowhere, whole or as one of the segments it joins (`A / B`)
		const titled = [...tmdbTitles].some((own) => own.includes(name));
		if (lacks && !titled) {
			files[at] = {
				...files[at],
				season: hit.seasonNumber,
				episode: hit.number,
				episodeEnd: null,
				how: 'tvdbSeries',
				tmdbEpisodeId: null,
				tvdbEpisodeId: hit.id,
				tvdbSeason: hit.seasonNumber,
				tvdbEpisode: hit.number,
			};
			changed = true;
		}
	}
	return changed ? { ...placed, files } : placed;
}

/**
 * Each placed episode's TVDB and IMDb ids beside TMDB's, from the lists placement reads anyway: TVDB's
 * episode at TMDB's (`alignTvdb`, where the lists agree at the same numbers), and IMDb's episode
 * titled as TMDB's alone in IMDb's list of the show. A file numbered by TVDB (`tvdbSeries`) is that
 * episode of TVDB's series; one numbered by IMDb (`imdb`) is IMDb's at its numbers. Never guessed:
 * an episode TVDB lists in parts or not at all, or IMDb titles alike twice, gets none.
 */
async function episodeIdsLook(
	placed: PlacedRelease,
	sources: PlacementSources
): Promise<PlacedRelease> {
	if (placed.skipped || placed.kind !== 'tv' || !placed.files.some((f) => f.season !== null))
		return placed;
	const idsOf = (tmdbId: number) => cachedEpisodeIds(tmdbId, sources);
	const tvdbRows = new Map<number, Promise<any[] | null>>();
	const imdbAt = new Map<string, Promise<Map<number, string> | null>>();
	const files = await Promise.all(
		placed.files.map(async (file) => {
			if (file.season === null || file.episode === null || file.kind === 'movie') return file;
			const ids: {
				tvdbEpisodeId?: number;
				tvdbSeason?: number;
				tvdbEpisode?: number;
				imdbEpisodeId?: string;
			} = {};
			if (file.how === 'imdb') {
				const imdbId = file.imdbId ?? placed.imdbId;
				if (!imdbId) return file;
				const key = `${imdbId}/${file.season}`;
				if (!imdbAt.has(key))
					imdbAt.set(
						key,
						sources.seasonEpisodes(imdbId, file.season).catch(() => null)
					);
				const tconst = (await imdbAt.get(key))?.get(file.episode);
				return tconst ? { ...file, imdbEpisodeId: tconst } : file;
			}
			if (file.how === 'tvdbSeries') {
				const series = placed.tvdbId;
				if (series && sources.tvdbEpisodes) {
					if (!tvdbRows.has(series))
						tvdbRows.set(
							series,
							sources.tvdbEpisodes(series).catch(() => null)
						);
					const row = ((await tvdbRows.get(series)) ?? []).find(
						(r: any) => r?.seasonNumber === file.season && r?.number === file.episode
					);
					if (Number.isInteger(row?.id))
						Object.assign(ids, {
							tvdbEpisodeId: row.id,
							tvdbSeason: file.season,
							tvdbEpisode: file.episode,
						});
				}
				return { ...file, ...ids };
			}
			const tmdbId = file.tmdbId ?? placed.tmdbId;
			if (tmdbId === null || tmdbId === undefined || file.tmdbEpisodeId === null) return file;
			const known = await idsOf(tmdbId);
			const at = `${file.season}|${file.episode}`;
			let tvdb = known?.tvdb.get(at);
			// where TVDB's date doubts the pairing, TMDB's own id for the episode, or none; where the
			// date cannot tell it from another aired that day, TMDB's own id, or the pairing
			if (tvdb?.doubted || tvdb?.ambiguous) {
				const asked = sources.episodeIds
					? await sources.episodeIds(tmdbId, file.season, file.episode).catch(() => null)
					: null;
				const own = Number(asked?.tvdb_id);
				const there = Number.isInteger(own) ? known!.tvdbAt.get(own) : undefined;
				tvdb = there ? { id: own, ...there } : tvdb.ambiguous ? tvdb : undefined;
			}
			if (tvdb !== undefined)
				Object.assign(ids, {
					tvdbEpisodeId: tvdb.id,
					tvdbSeason: tvdb.season,
					tvdbEpisode: tvdb.episode,
				});
			const twin =
				tvdb && tvdb.season !== file.season && !file.episodeEnd
					? await twinEpisode(tmdbId, file, tvdb, sources)
					: null;
			if (twin) return { ...file, ...twin, ...ids };
			// IMDb's only where TVDB's is not known: one of them is enough to find Plex's row
			const imdb = tvdb === undefined ? (await known?.imdb())?.get(at) : undefined;
			if (imdb !== undefined) ids.imdbEpisodeId = imdb;
			return Object.keys(ids).length ? { ...file, ...ids } : file;
		})
	);
	// an episode whose TVDB pairing went to the other listing of its season (`twinEpisode`), at the
	// offset its release's others moved by
	const moved = files.findIndex(
		(file, i) => file.how === placed.files[i].how && file.season !== placed.files[i].season
	);
	if (moved >= 0) {
		const [was, now] = [placed.files[moved], files[moved]];
		const tmdbId = was.tmdbId ?? placed.tmdbId;
		for (const [i, file] of files.entries()) {
			if (!tmdbId || file.tvdbEpisodeId || file.season !== was.season) continue;
			if (!file.episode || file.episodeEnd || (file.tmdbId ?? placed.tmdbId) !== tmdbId)
				continue;
			const at = { season: now.season!, episode: file.episode - was.episode! + now.episode! };
			const twin = await twinEpisode(tmdbId, file, at, sources);
			if (!twin) continue;
			files[i] = { ...file, ...twin };
		}
	}
	return { ...placed, files };
}

/**
 * TMDB's other listing of an episode, at TVDB's numbers. TMDB can list a whole season twice while it
 * is renumbered: Space Brothers' S2E1-E48 (2013-04-06 on) again as S1E52-E99, under new ids. Plex
 * keeps the season, its rows on the old ids, so files placed on the new ones matched no row (fun,
 * 2026-12-25). Only where every episode of that season TMDB dates, nine in ten at least, airs on the
 * day of one of the placed season's, most under the same titles, and this one's day, if it has one,
 * is the file's own.
 */
async function twinEpisode(
	tmdbId: number,
	file: PlacedFile,
	tvdb: { season: number; episode: number },
	sources: PlacementSources
): Promise<Pick<PlacedFile, 'season' | 'episode' | 'tmdbEpisodeId'> | null> {
	if (tvdb.season <= 0 || !file.season) return null;
	const [placedIn, other] = await Promise.all(
		[file.season, tvdb.season].map((season) => sources.season(tmdbId, season).catch(() => null))
	);
	const days = new Set((placedIn?.episodes ?? []).map((e: any) => e.air_date).filter(Boolean));
	const rows: any[] = other?.episodes ?? [];
	const dated = rows.filter((e) => e.air_date);
	if (dated.length < 2 || dated.length < rows.length * 0.9) return null;
	if (!dated.every((e) => days.has(e.air_date))) return null;
	// another run of the show can air on the same days: most titles are the same too ("Deneil-ized!")
	const titled = new Set((placedIn?.episodes ?? []).map((e: any) => letters(e.name ?? '')));
	if (rows.filter((e) => titled.has(letters(e.name ?? ''))).length < rows.length * 0.75)
		return null;
	const own = placedIn.episodes.find((e: any) => e.episode_number === file.episode);
	const twin = rows.find((e) => e.episode_number === tvdb.episode);
	if (!own || !twin || own.id === twin.id) return null;
	if (twin.air_date && twin.air_date !== own.air_date) return null;
	return { season: tvdb.season, episode: tvdb.episode, tmdbEpisodeId: twin.id };
}

interface EpisodeIds {
	/**
	 * `doubted` where TVDB dates its episode otherwise than TMDB: TMDB's own id for it decides;
	 * `ambiguous` where TVDB airs another of the season the same day: TMDB's own id, if it has one
	 */
	tvdb: Map<
		string,
		{ id: number; season: number; episode: number; doubted?: true; ambiguous?: true }
	>;
	/** TVDB's numbers of each of its episode ids */
	tvdbAt: Map<number, { season: number; episode: number }>;
	/** read on first ask: most files have TVDB's */
	imdb: () => Promise<Map<string, string>>;
}

const episodeIdCache = new WeakMap<
	PlacementSources,
	Map<number, { until: number; ids: Promise<EpisodeIds | null> }>
>();

/** `showEpisodeIds`, kept as long as TVDB's alignment of the show is. */
function cachedEpisodeIds(tmdbId: number, asked: PlacementSources): Promise<EpisodeIds | null> {
	const sources = origins.get(asked) ?? asked;
	const shows = episodeIdCache.get(sources) ?? new Map();
	episodeIdCache.set(sources, shows);
	let cached = shows.get(tmdbId);
	if (!cached || cached.until < Date.now()) {
		const ids = showEpisodeIds(tmdbId, sources).catch(() => null);
		cached = { until: Date.now() + ALIGNMENT_MS, ids };
		shows.set(tmdbId, cached);
		void ids.then((found) => found || shows.delete(tmdbId));
	}
	return cached.ids;
}

/** TVDB's and IMDb's ids of a TMDB show's episodes, keyed by TMDB's `season|episode`. */
async function showEpisodeIds(
	tmdbId: number,
	sources: PlacementSources
): Promise<EpisodeIds | null> {
	const details = await sources.show(tmdbId);
	if (!details || !Array.isArray(details.seasons)) return null;
	const tvdb = new Map<
		string,
		{ id: number; season: number; episode: number; doubted?: true; ambiguous?: true }
	>();
	const tvdbAt = new Map<number, { season: number; episode: number }>();
	const tvdbId = Number(details.external_ids?.tvdb_id);
	if (sources.tvdbEpisodes && tvdbId > 0) {
		const rows: any[] = (await sources.tvdbEpisodes(tvdbId)) ?? [];
		const alignment = await showAlignment(tmdbId, details, tvdbId, sources);
		if (rows.length && alignment) {
			const idAt = new Map<string, number>();
			const airedAt = new Map<string, string>();
			// how many of a season's TVDB episodes air on each day
			const sameDay = new Map<string, number>();
			const nameAt = new Map<string, string>();
			const onDay = new Map<string, string[]>();
			for (const row of rows)
				if (
					Number.isInteger(row?.seasonNumber) &&
					Number.isInteger(row?.number) &&
					Number.isInteger(row?.id)
				) {
					idAt.set(`${row.seasonNumber}|${row.number}`, row.id);
					tvdbAt.set(row.id, { season: row.seasonNumber, episode: row.number });
					if (typeof row.name === 'string')
						nameAt.set(`${row.seasonNumber}|${row.number}`, letters(row.name));
					if (typeof row.aired === 'string' && row.aired) {
						airedAt.set(`${row.seasonNumber}|${row.number}`, row.aired);
						const day = `${row.seasonNumber}|${row.aired}`;
						sameDay.set(day, (sameDay.get(day) ?? 0) + 1);
						onDay.set(day, [
							...(onDay.get(day) ?? []),
							`${row.seasonNumber}|${row.number}`,
						]);
					}
				}
			// TMDB's episode → the TVDB episodes alignment maps onto it
			const onto = new Map<string, string[]>();
			for (const [key, found] of alignment.aligned) {
				if (!found) continue;
				const whole = !found.part && (found.episodeEnd ?? null) === null;
				const target = `${found.season}|${found.episode}`;
				onto.set(target, [...(onto.get(target) ?? []), whole ? key : '']);
			}
			const tmdbRows = await Promise.all(
				(details.seasons as any[])
					.filter((row) => Number.isInteger(row?.season_number))
					.map((row) => sources.season(tmdbId, row.season_number))
			);
			for (const list of tmdbRows)
				for (const ep of (list?.episodes as any[]) ?? []) {
					const at = `${ep?.season_number}|${ep?.episode_number}`;
					const mapped = onto.get(at);
					// one TVDB episode onto it whole, or none and TVDB's of the same numbers mapped nowhere else
					const key =
						mapped?.length === 1 && mapped[0]
							? mapped[0]
							: !mapped && !alignment.aligned.has(at)
								? at
								: null;
					// TVDB's episode of these numbers a part of another of TMDB's: the one TVDB episode of the
					// season aired the day TMDB's did (Samurai Jack's TMDB S1E2 "IV", 2001-08-13, is TVDB's S1E4,
					// TVDB's S1E2 being part 2 of "The Trilogy"); none where TVDB airs several or none that day
					if (!mapped && !key && alignment.aligned.get(at)?.part) {
						const that = typeof ep?.air_date === 'string' ? ep.air_date : '';
						const aired = that ? (onDay.get(`${ep?.season_number}|${that}`) ?? []) : [];
						if (aired.length === 1) {
							const [season, episode] = aired[0].split('|').map(Number);
							tvdb.set(at, { id: idAt.get(aired[0])!, season, episode });
						}
						continue;
					}
					const id = key ? idAt.get(key) : undefined;
					if (key && id !== undefined) {
						const [season, episode] = key.split('|').map(Number);
						// TVDB's title paired them, its date another: Diners, Drive-Ins and Dives' TMDB
						// S3E7 "American Classics" (2008-05-26) is TVDB's S3E9 by title (2008-05-12), and
						// TMDB, and Plex after it, give it TVDB's S3E7 (2008-05-26)
						const aired = airedAt.get(key);
						// (a day apart is a time zone's)
						const apart =
							typeof ep?.air_date === 'string' && aired !== undefined
								? Math.abs(Date.parse(aired) - Date.parse(ep.air_date)) / 86_400_000
								: NaN;
						const doubted = apart > 1;
						// TVDB airs another of the season that day, so its date cannot tell the two
						// apart: JoJo's Bizarre Adventure's TMDB S0E6 "Thus Spoke Kishibe Rohan #16: At a
						// Confessional" and S0E7 "#9: The Run" both aired 2020-03-25, and TVDB numbers
						// them the other way round (S0E6 "#09 ザ・ラン", S0E7 "#16 懺悔室")
						// (unless both title it alike: Mickey Mouse Works' "Pluto Gets the Paper: Vending
						// Machine" is TVDB's S2E1 by its title, though TMDB's own id for it is S2E6's)
						const ambiguous =
							!doubted &&
							aired !== undefined &&
							(sameDay.get(`${season}|${aired}`) ?? 0) > 1 &&
							nameAt.get(key) !==
								letters(typeof ep?.name === 'string' ? ep.name : '');
						tvdb.set(at, {
							id,
							season,
							episode,
							...(doubted ? { doubted: true } : {}),
							...(ambiguous ? { ambiguous: true } : {}),
						});
					}
				}
		}
	}
	let imdbRead: Promise<Map<string, string>> | null = null;
	const imdb = () =>
		(imdbRead ??= (async () => {
			const out = new Map<string, string>();
			const imdbId = details.external_ids?.imdb_id;
			if (typeof imdbId === 'string' && /^tt\d{7,}$/.test(imdbId)) {
				const series = await sources.imdbSeries?.(imdbId);
				if (series?.episodes?.length) {
					const titled = new Map<string, { season: number; episode: number }[]>();
					for (const row of series.episodes as any[])
						if (row?.season > 0 && row?.episode > 0 && typeof row?.name === 'string') {
							const name = letters(row.name);
							if (name.length >= 4)
								titled.set(name, [...(titled.get(name) ?? []), row]);
						}
					const tmdbRows = await Promise.all(
						(details.seasons as any[])
							.filter((row) => Number.isInteger(row?.season_number))
							.map((row) => sources.season(tmdbId, row.season_number))
					);
					const lists = new Map<number, Promise<Map<number, string>>>();
					for (const list of tmdbRows)
						for (const ep of (list?.episodes as any[]) ?? []) {
							const hits = titled.get(letters(ep?.name ?? ''));
							if (hits?.length !== 1) continue;
							const [hit] = hits;
							if (!lists.has(hit.season))
								lists.set(hit.season, sources.seasonEpisodes(imdbId, hit.season));
							const tconst = (await lists.get(hit.season)!)?.get(hit.episode);
							if (tconst) out.set(`${ep.season_number}|${ep.episode_number}`, tconst);
						}
				}
			}

			return out;
		})().catch(() => new Map<string, string>()));
	return { tvdb, tvdbAt, imdb };
}

/**
 * TMDB's episode for TVDB's numbers on a show whose TVDB id TMDB records (`alignTvdb`), read once
 * a file asks; undefined for every number where a list cannot be had. TVDB's aired order, but its
 * DVD order for a season the release numbers past both that and TMDB's list: HiQVE's Lost BluRay
 * numbers "Exodus (2)", TVDB's aired S1E24 and TMDB's, as E24 and E25. A show TMDB records no
 * TVDB id for is `tvdbLook`'s.
 */
function alignedLookup(
	showId: number,
	details: any,
	sources: PlacementSources,
	release: PlaceRequest
): PlacementShow['aligned'] {
	const tvdbId = Number(details.external_ids?.tvdb_id);
	if (!sources.tvdbEpisodes || !(tvdbId > 0)) return undefined;
	const choose = async () => {
		const aired = await showAlignment(showId, details, tvdbId, sources);
		if (!aired) return null;
		const last = new Map<number, number>();
		for (const file of release.files) {
			const numbers = fileNumbers(
				release.name,
				file.folder,
				file.path,
				release.files.length === 1
			);
			if (numbers?.season != null && numbers.season > 0)
				last.set(
					numbers.season,
					Math.max(last.get(numbers.season) ?? 0, numbers.end ?? numbers.episode)
				);
		}
		const past = [...last].filter(
			([season, episode]) =>
				episode > (aired.tvdbLast.get(season) ?? Infinity) &&
				episode > (aired.tmdbLast.get(season) ?? Infinity)
		);
		const dvd = past.length
			? await showAlignment(showId, details, tvdbId, sources, 'dvd')
			: null;
		const onDvd = new Set(
			past.flatMap(([season, episode]) =>
				(dvd?.tvdbLast.get(season) ?? 0) >= episode ? [season] : []
			)
		);
		// TVDB's alternate order where neither its aired nor its DVD one lists as many episodes of a season
		// as the release numbers, and the release numbers every season to that order's length, in two
		// or more seasons where it differs from the aired one: TURG's Amazon `The Office S01-S09` runs
		// to 25, 28, 27 and 27 in seasons 3, 5, 7 and 9, as that order does, where TMDB lists 23, 26, 24
		// and 23, so its `S07E23` is "Goodbye, Michael (2)", the second part of TMDB's S7E21
		const alternate = past.some(([season]) => !onDvd.has(season))
			? await showAlignment(showId, details, tvdbId, sources, 'alternate')
			: null;
		const onAlternate =
			alternate &&
			[...last].every(([season, episode]) => alternate.tvdbLast.get(season) === episode) &&
			[...last].filter(([season, episode]) => aired.tvdbLast.get(season) !== episode).length >
				1;
		// TVDB's parts of TMDB's episodes only for a season the release numbers past TMDB's list: in one
		// it may number as TMDB does, `S01E05` is TMDB's own fifth
		const parted = new Set(
			[...last].flatMap(([season, episode]) =>
				episode > (aired.tmdbLast.get(season) ?? Infinity) ? [season] : []
			)
		);
		// and for a season whose files at the numbers of TVDB's parts of one of TMDB's episodes, TMDB's
		// own numbers the first of them, run together as long as TMDB's episode: the release numbers the
		// season as TVDB does even where it numbers no further than TMDB. "The Big Bang Theory S01-S12 +
		// Extras BluRay" ends S12 at `E24`, as TMDB's list does, but its `E23` and `E24` (20 and 23
		// minutes) are TVDB's halves of TMDB's 42-minute S12E23, its `E24` "The Stockholm Syndrome" and
		// not TMDB's S12E24, the farewell special
		const minutes = new Map<string, number>();
		for (const file of release.files) {
			const numbers = fileNumbers(
				release.name,
				file.folder,
				file.path,
				release.files.length === 1
			);
			if (numbers?.season != null && numbers.end === null && file.duration)
				minutes.set(`${numbers.season}|${numbers.episode}`, file.duration / 60);
		}
		const halves = new Map<string, string[]>();
		for (const [key, found] of aired.parts)
			if (found.part && found.season === Number(key.split('|')[0]))
				halves.set(`${found.season}|${found.episode}`, [
					...(halves.get(`${found.season}|${found.episode}`) ?? []),
					key,
				]);
		for (const [whole, keys] of halves) {
			const [season, episode] = whole.split('|').map(Number);
			if (parted.has(season) || !last.has(season)) continue;
			const numbered = keys.map((key) => Number(key.split('|')[1])).sort((a, b) => a - b);
			if (
				numbered.length < 2 ||
				numbered[0] !== episode ||
				numbered.some((n, at) => n !== episode + at)
			)
				continue;
			const total = numbered.reduce(
				(sum, n) => sum + (minutes.get(`${season}|${n}`) ?? NaN),
				0
			);
			const runtime = (await sources.season(showId, season))?.episodes?.find(
				(row: any) => row?.episode_number === episode
			)?.runtime;
			if (runtime > 0 && Math.abs(total - runtime) <= runtime * 0.15) parted.add(season);
		}
		// a season numbered past both lists in TVDB's aired order, then on through the episodes TMDB
		// closes it with that TVDB files elsewhere, as many as the release numbers past TVDB's: TeamHD's
		// The Big Bang Theory BluRay numbers TVDB's S12E23 and E24, the halves of TMDB's S12E23, and then
		// `S12E25` "Unraveling the Mystery: A Big Bang Farewell", TMDB's S12E24 and TVDB's S0E6
		const closing = new Map<number, number[]>();
		for (const [season, episode] of past) {
			if (onAlternate || onDvd.has(season)) continue;
			const tvdbLast = aired.tvdbLast.get(season)!;
			// TMDB's episodes TVDB's of the season land on, as this lookup answers them: its pairing, its
			// parts, or TMDB's own of the same numbers where it pairs none
			const claimed = new Set<number>();
			for (let number = 1; number <= tvdbLast; number++) {
				const at = `${season}|${number}`;
				const found = aired.aligned.has(at)
					? aired.aligned.get(at)
					: parted.has(season) && aired.parts.has(at)
						? aired.parts.get(at)
						: { season, episode: number, episodeEnd: null, part: null };
				if (found?.season === season)
					for (let n = found.episode; n <= (found.episodeEnd ?? found.episode); n++)
						claimed.add(n);
			}
			const rest = Array.from(
				{ length: aired.tmdbLast.get(season)! },
				(_, n) => n + 1
			).filter((n) => !claimed.has(n));
			if (
				rest.length > 0 &&
				episode === tvdbLast + rest.length &&
				rest.every((n) => n > Math.max(0, ...claimed))
			)
				closing.set(season, rest);
		}
		return (season: number, episode: number) => {
			const at = `${season}|${episode}`;
			const found = (onAlternate ? alternate : onDvd.has(season) ? dvd! : aired).aligned.get(
				at
			);
			const closed = closing.get(season)?.[episode - aired.tvdbLast.get(season)! - 1];
			if (found === undefined && closed !== undefined)
				return { season, episode: closed, episodeEnd: null, part: null };
			return found === undefined && parted.has(season) ? aired.parts.get(at) : found;
		};
	};
	let chosen: ReturnType<typeof choose> | null = null;
	return async (season, episode) => {
		chosen ??= choose();
		return (await chosen)?.(season, episode);
	};
}

function tvdbOrderLookup(
	tmdbId: number,
	sources: PlacementSources,
	name: RegExp
): PlacementShow['tvdbOrder'] {
	let order: Promise<Map<number, [number, number][]> | null> | null = null;
	const read = async () => {
		const results: any[] = (await sources.episodeGroups(tmdbId))?.results ?? [];
		const named = results.filter((group) => name.test(group?.name ?? ''));
		const id = (named.find((group) => group?.type === 1) ?? named[0])?.id;
		if (typeof id !== 'string') return null;
		return groupSeasons(id, sources);
	};
	return async (season, episode) => {
		order ??= read();
		return (await order)?.get(season)?.[episode - 1] ?? null;
	};
}

/** IMDb's episode by these numbers, and the TMDB episode TMDB's find names for it if it is this show's. */
function imdbLookup(show: string, tmdbId: number, sources: PlacementSources): ImdbLookup {
	const seasons = new Map<number, Promise<Map<number, string>>>();
	return async (season, episode) => {
		if (!seasons.has(season)) seasons.set(season, sources.seasonEpisodes(show, season));
		const tconst = (await seasons.get(season)!).get(episode);
		if (!tconst) return null;
		const hit = (await sources.find(tconst))?.tv_episode_results?.[0];
		return hit?.show_id === tmdbId &&
			Number.isInteger(hit.season_number) &&
			Number.isInteger(hit.episode_number)
			? [hit.season_number, hit.episode_number]
			: null;
	};
}

let animeIndex: {
	from: FranchiseIndex;
	synonyms: Map<number, string[]> | null;
	index: AnimeIndex;
} | null = null;

/**
 * The anime index, rebuilt whenever the Fribb dataset (about daily) or manami's synonyms
 * (weekly) are; null while the Fribb dataset cannot load.
 */
async function currentAnimeIndex(): Promise<AnimeIndex | null> {
	const franchise = await getFranchiseIndex();
	if (!franchise) return null;
	const synonyms = await getAnimeSynonyms((id) => Boolean(franchise.byAnidb.get(id)?.tmdb));
	if (animeIndex?.from !== franchise || animeIndex.synonyms !== synonyms) {
		const ids = [...franchise.byAnidb.values()].filter((e) => e.tmdb).map((e) => e.anidbId);
		const titles = await repository.getAnimeTitles(ids);
		const names = [...(synonyms ?? [])].map(([anidbId, list]) => ({ anidbId, names: list }));
		animeIndex = {
			from: franchise,
			synonyms,
			index: buildAnimeIndex(franchise, [...titles, ...names]),
		};
	}
	return animeIndex.index;
}

/** TMDB's 404 body in place of the error, so a show TMDB deleted is not one it could not be asked about. */
function tmdbNotFound(error: unknown): unknown {
	const response = (error as { response?: { status?: number; data?: any } } | null)?.response;
	if (response?.status === 404 && deleted(response.data)) return response.data;
	throw error;
}

/** DMM's own caches: TMDB through `metadataCache`, IMDb's episodes and anime titles from the database. */
export const cachedSources: PlacementSources = {
	find: (imdbId) =>
		getTmdbAuth()
			? settle(() => getMetadataCache().searchTmdbByImdb(imdbId))
			: Promise.resolve(null),
	show: (tmdbId) =>
		getTmdbAuth()
			? settle(() =>
					getMetadataCache().getTmdbTvInfo(tmdbId, TMDB_TV_APPEND).catch(tmdbNotFound)
				)
			: Promise.resolve(null),
	season: (tmdbId, season) =>
		getTmdbAuth() ? seasonPage(tmdbId, season) : Promise.resolve(null),
	seasonTranslations: (tmdbId, season) =>
		getTmdbAuth()
			? settle(() =>
					getMetadataCache().getTmdbPassthrough(
						`tv/${tmdbId}/season/${season}/translations`,
						{}
					)
				)
			: Promise.resolve(null),
	episodeGroups: (tmdbId) =>
		getTmdbAuth()
			? settle(() => getMetadataCache().getTmdbPassthrough(`tv/${tmdbId}/episode_groups`, {}))
			: Promise.resolve(null),
	episodeGroup: (id) =>
		getTmdbAuth()
			? settle(() => getMetadataCache().getTmdbPassthrough(`tv/episode_group/${id}`, {}))
			: Promise.resolve(null),
	episodeShow: (imdbId) => repository.getImdbEpisodeShow(imdbId),
	seasonEpisodes: (show, season) => repository.getImdbSeasonEpisodeIds(show, season),
	anime: () => settle(currentAnimeIndex),
	imdbSeries: (imdbId) => repository.getImdbSeries(imdbId),
	namesakeSeries: (imdbId) => repository.getNamesakeSeries(imdbId),
	searchTv: (query) =>
		getTmdbAuth()
			? settle(() => getMetadataCache().searchTmdbTitles('tv', query))
			: Promise.resolve(null),
	searchMovie: (query, year) =>
		getTmdbAuth()
			? settle(() => getMetadataCache().searchTmdbTitles('movie', query, year))
			: Promise.resolve(null),
	movie: (tmdbId) =>
		getTmdbAuth()
			? settle(() => getMetadataCache().getTmdbMovieInfo(tmdbId))
			: Promise.resolve(null),
	movieIds: (tmdbId) =>
		getTmdbAuth()
			? settle(() => getMetadataCache().getTmdbExternalIds(tmdbId, 'movie'))
			: Promise.resolve(null),
	episodeIds: (tmdbId, season, episode) =>
		getTmdbAuth()
			? settle(() => getMetadataCache().getTmdbEpisodeIds(tmdbId, season, episode))
			: Promise.resolve(null),
	movieTitles: (tmdbId) =>
		getTmdbAuth()
			? settle(() =>
					getMetadataCache().getTmdbPassthrough(`movie/${tmdbId}/alternative_titles`, {})
				)
			: Promise.resolve(null),
	// asks about at most 300 names it has not answered today: zurg asks again daily
	identifier: (names) =>
		settle(() => identifyFilenamesRemembered(names, 300)).then((r) => r?.answers ?? null),
	tvdbSeriesOf: (imdbId) =>
		settle(() => getMetadataCache().getTvdb(`search/remoteid/${imdbId}`)).then(
			(answer) =>
				answer &&
				(answer.data ?? [])
					.map((row: any) => row?.series?.id)
					.filter((id: unknown) => typeof id === 'number')
		),
	tvdbNamesOf: (imdbId) =>
		settle(() => getMetadataCache().getTvdb(`search/remoteid/${imdbId}`)).then(
			(answer) =>
				answer &&
				(answer.data ?? [])
					.map((row: any) => row?.series?.name)
					.filter((name: unknown) => typeof name === 'string')
		),
	searchTvdb: (query, year) =>
		settle(() =>
			getMetadataCache().getTvdb(
				`search?query=${encodeURIComponent(query)}&type=series&year=${year}`
			)
		).then((answer) => answer && (answer.data ?? [])),
	onePace: () => onePaceCatalogue(),
	findTvdb: (id) =>
		getTmdbAuth()
			? settle(() =>
					getMetadataCache().getTmdbPassthrough(`find/${id}`, {
						external_source: 'tvdb_id',
					})
				)
			: Promise.resolve(null),
	tvdbEpisodes: async (tvdbId, order, language) => {
		const episodes: any[] = [];
		// 500 a page: Kitchen Nightmares' 126 episodes are one
		for (let page = 0; page < 20; page++) {
			const answer = await settle(() =>
				getMetadataCache().getTvdb(
					`series/${tvdbId}/episodes/${order ?? 'default'}${language ? `/${language}` : ''}?page=${page}`
				)
			);
			if (!answer) return null;
			episodes.push(...(answer.data?.episodes ?? []));
			if (!answer.links?.next) break;
		}
		return episodes;
	},
};
