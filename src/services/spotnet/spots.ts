// Spotnet spots as a source for DMM's own Newznab API.
//
// A spot is a signed post in free.pt describing one release: title, size, category codes, an
// optional website (often IMDb) and the article ids of its compressed NZB. The spot reader on
// sorrel reads them (UsenetServer may only be used from sorrel's IP) and pushes them here in
// batches; this module decides which ones DMM keeps and what each one is.
//
// Measured on 44k spots of 2026-12-16: 83% are video, and of those 49% erotic (`z03`), 19%
// series (`z01`), 17% films (`z00`) and 13% books (`z02`). 9% of video spots carry an IMDb link.

import ptt from 'parse-torrent-title';

/** A spot as the reader sends it. */
export interface SpotIn {
	/** The spot's Message-ID, without angle brackets. */
	messageId: string;
	/** The article's Date header, seconds since the epoch. */
	postedAt: number;
	title: string;
	/** Bytes, from the spot's own `<Size>`. */
	size: number;
	/** Spotnet's main category: 1 video, 2 audio, 3 games, 4 applications. */
	category: number;
	/** Comma-separated subcategory codes, e.g. `01a09,01b04,01d11,01z01`. */
	subcats: string | null;
	website: string | null;
	nzbSegments: string[];
	/** The spotter's RSA modulus (base64). */
	spotterKey: string;
}

export type SpotKind = 'movie' | 'show';

const VIDEO = 1;
/** Below this a film or series spot is subtitles, a sample or a link, not the release. */
const MIN_RELEASE_BYTES = 25_000_000;

function subcatCodes(spot: Pick<SpotIn, 'subcats'>): string[] {
	return (spot.subcats ?? '')
		.split(',')
		.map((code) => code.trim().toLowerCase())
		.filter(Boolean);
}

/** The `z` code says what a video spot is: z00 film, z01 series, z02 book, z03 erotic. */
function typeCodes(spot: Pick<SpotIn, 'subcats'>): Set<string> {
	return new Set(
		subcatCodes(spot)
			.map((code) => /z(\d\d)$/.exec(code)?.[1])
			.filter((code): code is string => Boolean(code))
	);
}

/**
 * Why a spot is not served, or null when it is. Only films and series: books, audio, games and
 * applications have no Newznab client here, and erotic spots are never served, whatever else
 * they are tagged with.
 */
export function droppedBecause(spot: SpotIn): string | null {
	if (spot.category !== VIDEO) return 'not video';
	const types = typeCodes(spot);
	if (types.has('03')) return 'erotic';
	if (!types.has('00') && !types.has('01')) return 'not a film or series';
	if (types.has('00') && types.has('01')) return 'both film and series';
	if (!spot.nzbSegments.length) return 'no NZB';
	if (!(spot.size > 0)) return 'no size';
	// Subtitle-only spots are filed as the film or series they are for: `….nl.srt` (1.4 MB),
	// `… (NL Subs ONLY)` (64 KB), `Ondertitels voor Oderbruch. s01` (3.8 MB). Served as a
	// release, a client would grab subtitles for a film. A real release is hundreds of MB.
	if (spot.size < MIN_RELEASE_BYTES) return 'too small for a release';
	return null;
}

/** Film or series, for a spot `droppedBecause` let through. */
export function spotKind(spot: SpotIn): SpotKind {
	return typeCodes(spot).has('01') ? 'show' : 'movie';
}

const IMDB_TITLE = /imdb\.com\/(?:[a-z]{2}\/)?title\/(tt\d{7,9})/i;

/** The IMDb id a spot's website names, as `tt1234567`, or null. */
export function imdbFromWebsite(website: string | null): string | null {
	return website ? (IMDB_TITLE.exec(website)?.[1]?.toLowerCase() ?? null) : null;
}

const pad = (n: string) => n.padStart(2, '0');

// `afl.5`, `Afl 6-7`, `Afl: 1-2-3`, `aflevering 3 t/m 5`: one episode or a run of them.
const DUTCH_EPISODES =
	/\b(?:afl(?:evering(?:en)?)?|aflv)[.:]?\s*(\d{1,3}(?:\s*(?:-|,|&|t\/?m|tot)\s*\d{1,3})*)\b/gi;

/**
 * Dutch spot titles in the forms the title parser reads: `Seizoen 2` → `Season 2`,
 * `S2 Afl 6-7` → `S2 E06-E07`. Seen in real spots (fixture of 2026-12-16): `All Creatures Great
 * and Small 2020 Seizoen 7 afl.5`, `Dexter Resurrection S2 Afl 6-7`, `P-Valley S3 ( HEVC) Afl: 1-2-3`.
 */
export function dutchNormalized(title: string): string {
	return (
		title
			// how many parts a series has, not which one: `S01 - 4-delige Serie`, `Miniserie 4 delen`,
			// `Seizoen 05 van 9` (the parser read the first as episode 4)
			.replace(/\b\d{1,3}[- ]?delige?\b|\b\d{1,3}\s+delen\b|\bvan\s+\d{1,3}\b/gi, ' ')
			.replace(/\bseizoen(?:en)?\b/gi, 'Season')
			.replace(DUTCH_EPISODES, (_, list: string) => {
				const numbers = list.match(/\d{1,3}/g)!.map(Number);
				const first = Math.min(...numbers);
				const last = Math.max(...numbers);
				return last > first
					? `E${pad(String(first))}-E${pad(String(last))}`
					: `E${pad(String(first))}`;
			})
	);
}

// `Breendonk.S01E01.FLEMISH.1080p.WEB.h264-TRIPEL tm Breendonk.S01E06.FLEMISH.1080p.WEB.h264-TRIPEL`:
// a run of episodes spelled as its first and last release, joined by `tm` (tot en met).
const NAMED_RUN = /S(\d{1,2})E(\d{1,3})\b.*?\s(?:tm|t\/m|-)\s.*?S(\d{1,2})E(\d{1,3})\b/i;

export interface SpotEpisode {
	season: number | null;
	episode: number | null;
	episodeEnd: number | null;
}

/** Season and episode(s) a series spot's title names. A season pack has no episode. */
export function episodeOf(title: string): SpotEpisode {
	const run = NAMED_RUN.exec(title);
	if (run && run[1] === run[3]) {
		const first = Number(run[2]);
		const last = Number(run[4]);
		return { season: Number(run[1]), episode: first, episodeEnd: last > first ? last : null };
	}
	const parsed = ptt.parse(dutchNormalized(title));
	const seasons = parsed.seasons ?? (parsed.season !== undefined ? [parsed.season] : []);
	const episodes = parsed.episodes ?? (parsed.episode !== undefined ? [parsed.episode] : []);
	// Several seasons in one spot (`S01-S03`) is a collection: findable by the show only.
	const season = seasons.length === 1 ? seasons[0] : null;
	if (season === null || episodes.length === 0)
		return { season, episode: null, episodeEnd: null };
	const first = Math.min(...episodes);
	const last = Math.max(...episodes);
	return { season, episode: first, episodeEnd: last > first ? last : null };
}

/**
 * The Newznab category a spot is served under, from the resolution its title names. Only ids
 * the caps document already advertises (2000/2040/2045, 5000/5030/5040/5045).
 */
export function newznabCategory(kind: SpotKind, title: string): string {
	const resolution = (ptt.parse(title).resolution ?? '').toLowerCase();
	const uhd =
		resolution === '2160p' || resolution === '4k' || /\b(?:2160p|uhd|4k)\b/i.test(title);
	const hd = ['1080p', '1080i', '720p'].includes(resolution);
	if (kind === 'movie') return uhd ? '2045' : hd ? '2040' : '2000';
	return uhd ? '5045' : hd ? '5040' : '5030';
}

/** The parent category a client filtering on `2000` or `5000` expects alongside. */
export function categoryWithParent(category: string): string[] {
	const parent = `${category[0]}000`;
	return parent === category ? [category] : [parent, category];
}
