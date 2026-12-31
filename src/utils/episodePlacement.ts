/**
 * Which TMDB season and episode a show's file is, for the sponsor placement API
 * (`/api/sponsor/place`). Nothing here asks a provider: the caller hands in the show's TMDB
 * seasons, the anime index and an IMDb lookup, so the rules run the same over captured
 * answers in tests as over live ones.
 *
 * A file is placed by the first rule that lands on an episode TMDB lists, else not at all:
 *
 * - `anime`: a fansub-shaped name (`[Group] ...` or a `[CRC32]`) whose title the anime index
 *   knows, numbered the way the entry's cour is (`Hibike Euphonium 3 - 01` is Sound!
 *   Euphonium S3E1); or a scene name of a mapped anime numbered as TVDB numbers it
 *   (`Jujutsu.Kaisen.S03E03` is TMDB's S1E50).
 * - `tmdb`: the numbers as named, or a year-numbered season (`MythBusters.2004x01`) as
 *   TMDB's season that aired that year.
 * - `imdb`: IMDb's episode by those numbers, and the TMDB episode TMDB's find names for it,
 *   when that is the identified show's (Detective Conan S33, which TMDB keeps in season 1).
 * - `absolute`: a number with no season, counted through TMDB's seasons.
 * - `airdate`: a daily show's file named by its air date, the episode TMDB lists that day.
 *
 * The rules are rex's (`rust/src/runtime/anime.rs`, `scan.rs`), each measured on a production
 * library; rex keeps its own name parser for whatever arrives here unplaced.
 */
import type { FranchiseIndex } from '@/services/anime/animeFranchise';
import { parseAnimeEpisode } from '@/utils/animeEpisodes';
import { fansubShaped, namedEpisodes, namedSeasons, SPANISH_CHAPTER } from '@/utils/seasonNaming';
import { FANSUB_SEASON } from '@/utils/tvEpisodes';
import ptt from 'parse-torrent-title';

export { fansubShaped } from '@/utils/seasonNaming';

export type PlacementRule =
	| 'tmdb'
	| 'anime'
	| 'imdb'
	| 'tvdb'
	| 'tvdbSeries'
	| 'aligned'
	| 'dub'
	| 'group'
	| 'absolute'
	| 'airdate';

/** A file's numbers as its name (or its folder, or its release) gives them. */
export interface FileNumbers {
	season: number | null;
	episode: number;
	/** The last episode of a multi-episode file (`S04E17E18`), else null. */
	end: number | null;
	/** The season came from the file's folder or release, not its own name. */
	borrowed?: true;
	/** The number is a pack's running code (`102a-b - …`, `14. …`), not the name's episode. */
	coded?: true;
	/** The release numbers this season from its start, so a number past its end is not the show's. */
	fromStart?: true;
	/** The show's running number, named beside the season and episode (`S11E01 - 286`). */
	running?: number;
	/** A part Plex stacks the file as, named right after its episode (`S01E24.Part.2`, `S04E13 - pt1`). */
	part?: number;
	/** The numbers count only where the file's title names the episode (`S06P02E05`, a half's own count). */
	titledOnly?: true;
	/** The season is the one TMDB names as the file's name does (`Monogatari Series - 18`). */
	seasonNamed?: true;
}

export interface TmdbSeason {
	season: number;
	episodes: number;
	airDate: string | null;
	/** TMDB's name for the season, where it gave one. */
	name?: string;
}

/** The identified show as TMDB has it. */
export interface PlacementShow {
	tmdbId: number;
	imdbId: string | null;
	/** TMDB's name and original name: a release named as one of them plus a subtitle is another series. */
	names: string[];
	/** How many episodes the release's files number in each season they name (`s02e01`-`s02e22`: 22). */
	packSeasons?: Map<number, number>;
	/**
	 * The lowest number the release's files of each title count from where they name no season
	 * (`[Erai-raws] Spy x Family Part 2 - 01`: 1), by `packTitle`.
	 */
	packFirst?: Map<string, number>;
	seasons: TmdbSeason[];
	/**
	 * The episodes TMDB lists in a season, ascending; null when the list could not be read.
	 * Counts alone cannot tell: TMDB numbers One Piece's season 21 from 892.
	 */
	episodes(
		season: number
	): Promise<
		| { episode: number; name: string; airDate: string | null; id?: number; runtime?: number }[]
		| null
	>;
	/** TMDB's episode for TVDB's season and episode, by the show's TVDB Order episode group. */
	tvdbOrder?: (season: number, episode: number) => Promise<[number, number] | null>;
	/** TMDB's episode for an English dub's season and episode, by the show's Dub Order group. */
	dubOrder?: (season: number, episode: number) => Promise<[number, number] | null>;
	/**
	 * TMDB's episode for a pack's season and episode, by the episode group its seasons match; false
	 * for a season of the pack that group numbers neither as the pack nor as TMDB does.
	 */
	/** The episode a pack's number is in the order it follows, and the part of it where the pack cuts it in parts. */
	packOrder?: (
		season: number,
		episode: number
	) => Promise<[number, number] | [number, number, number] | null | false>;
	/** TMDB's episode for a pack's season 1 number past TMDB's season 1, by the show's absolute group. */
	continuous?: (episode: number) => Promise<[number, number] | null>;
	/** TMDB's episode for a release's season and episode, by the run TMDB names after the release. */
	namedRun?: (season: number, episode: number) => Promise<[number, number] | null>;
	/** The season the release names by its name after the show's, or null. */
	subtitled?: () => Promise<number | null>;
	/**
	 * TMDB's episode for TVDB's season and episode where the two list the show otherwise
	 * (`alignTvdb`): undefined where they agree or cannot tell, null where TMDB has none.
	 */
	aligned?: (season: number, episode: number) => Promise<AlignedEpisode | null | undefined>;
	/** The caller reads `part`, so a file may be placed as a part of TMDB's episode. */
	parts?: true;
	/** TVDB's episodes in its aired order, read once a year-numbered file asks (`ofYear`). */
	tvdbListed?: () => Promise<
		{ season: number; episode: number; name: string; airDate: string | null }[] | null
	>;
}

export interface Placement {
	season: number;
	episode: number;
	episodeEnd: number | null;
	how: PlacementRule;
	/** The file's part of TMDB's episode, where it holds only one (only for a caller that reads `part`). */
	part?: number;
	/** The file's own title named this episode (not part of the API's answer). */
	titled?: true;
	/** Its title named every episode of the run, not its numbers alone (not part of the API's answer). */
	titledRun?: true;
}

/** TMDB's season and episode for IMDb's episode of the show by these numbers, if TMDB files it under that show. */
export type ImdbLookup = (season: number, episode: number) => Promise<[number, number] | null>;

/** Lowercase letters and digits, words split on everything else: `Hibike! Euphonium 3` is `hibike euphonium 3`. */
export function normalizeTitle(title: string): string {
	return title
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean)
		.join(' ');
}

const CRC32 = /[[(][0-9A-F]{8}[\])]/gi;
const LEADING_GROUPS = /^\s*(?:\[[^\]]*\][\s._-]*)+/;
const FIRST_GROUP = /^\s*\[[^\]]*\][\s._-]*/;
// `[ANi] 入間同學入魔了！第四季 - 20`, `犯罪心理 [第15季]`: a Chinese season, which ptt leaves in the title.
// ponytail: `第N期` is left out, a Chinese variety show's twelfth episode is its `第12期`
const CJK_SEASON = /第\s*(\d{1,2}|[一二三四五六七八九]?十?[一二三四五六七八九]?)\s*季/;
const CJK_DIGITS = '一二三四五六七八九';
function cjkSeason(text: string): number | null {
	const number = CJK_SEASON.exec(text)?.[1];
	if (!number) return null;
	if (/^\d+$/.test(number)) return Number(number) || null;
	const digit = (char = '') => CJK_DIGITS.indexOf(char) + 1;
	const [tens, ones] = number.split('十');
	return (
		(number.includes('十') ? (tens ? digit(tens) : 1) * 10 + digit(ones) : digit(number)) ||
		null
	);
}

export type ParsedName = { title: string; year: number | null; season: number | null };
// Where `parseName` keeps the names it read, for the placement batch it runs in; none unless a
// server caller sets one. Placement parses a pack's name again for each of its files, 1,456 times
// for a batch of five 205-file TMNT packs.
let parsedNames: () => Map<string, ParsedName> | null | undefined = () => undefined;

/** Has `parseName` keep each name it reads in the map `store` returns at the time, if any. */
export function keepParsedNames(store: () => Map<string, ParsedName> | null | undefined): void {
	parsedNames = store;
}

/** A name's title, year and single season, the release group left off. Callers get a copy. */
export function parseName(name: string): ParsedName {
	const kept = parsedNames();
	if (!kept) return readName(name);
	let parsed = kept.get(name);
	if (!parsed) kept.set(name, (parsed = readName(name)));
	return { ...parsed };
}

const YEAR_SEASON = /[\s._-]+S(?:19|20)\d{2}E\d{2}(?!\d)/i;
function readName(name: string): ParsedName {
	let stripped = name.replace(LEADING_GROUPS, '');
	let parsed = ptt.parse(stripped);
	// a name all in brackets has its title in the one after the group's:
	// `[philosophy-raws][Samurai Champloo][26][BDRIP][Hi10P FLAC][1920X1080]`
	if (!parsed.title?.trim() && stripped !== name) {
		stripped = name.replace(FIRST_GROUP, '');
		parsed = ptt.parse(stripped);
	}
	const spaced = stripped.replace(/[._]/g, ' ');
	// ptt reads `Saga` as a collection's word and ends the title before it (`Vinland Saga - 01` is
	// Vinland): one it ends right there is read again with the word hidden from it, unless the
	// name says it is a collection (`Yuru Camp - THE COMPLETE SAGA`)
	const cut = (parsed.title ?? '').trim();
	if (
		cut &&
		spaced.startsWith(cut) &&
		!/\bcomplete$/i.test(cut) &&
		/^[\s-]*saga\b/i.test(spaced.slice(cut.length))
	) {
		parsed = ptt.parse(
			stripped.replace(/saga/gi, (word) => `${word[0]}\u200b${word.slice(1)}`)
		);
	}
	// a season named by its year is none ptt knows: it reads `A Place In The Sun S2026E47` as "A Place In
	// The Sun S" of 2026
	const dated = YEAR_SEASON.exec(stripped);
	if (dated?.index)
		parsed = { title: ptt.parse(`${stripped.slice(0, dated.index)} S01E01`).title };
	const seasons = parsed.seasons ?? [];
	// a fansub's version tag is no part of the title: ptt keeps `Mushishi v2.1` and `Mushishi 01v2`
	const title = (parsed.title ?? '')
		.replace(/\u200b/g, '')
		.trim()
		.replace(/(?:\s+|(?<=\d))v\d+(?:\.\d+)?$/i, '');
	// ptt reads the `Ru` of `Motto To Love-Ru` as Russian and drops it: a short word joined to
	// the title by a hyphen is the title's own
	const glued =
		title && spaced.startsWith(title)
			? /^-\p{L}{1,3}(?![\p{L}\p{N}])/u.exec(spaced.slice(title.length))
			: null;
	const whole = glued ? title + glued[0] : title;
	const cjk = cjkSeason(whole);
	return {
		title: cjk === null ? whole : whole.replace(CJK_SEASON, '').trim() || whole,
		year: typeof parsed.year === 'number' ? parsed.year : null,
		season: seasons.length === 1 ? seasons[0] : seasons.length ? null : cjk,
	};
}

/**
 * The season pages a show's release belongs on, ascending; empty when its name names no
 * season. DMM's one answer for every writer of `tv:<imdb>:<season>` (scraps' hashlist ingest
 * reads it from `/api/metadata/identify`). A fansub's `S2 - 15` is season 2 alone; anything
 * else is every season `namedSeasons` reads (`South Park Season 1 - 26` is 26 of them). Always
 * within `namedSeasons`, so the verdict job never moves a release off a page this filed it on.
 */
export function releaseSeasons(name: string): number[] {
	const fansub = fansubShaped(name) ? FANSUB_SEASON.exec(name) : null;
	const seasons = fansub ? [Number(fansub[1] ?? fansub[2])] : [...namedSeasons(name)];
	return seasons.sort((a, b) => a - b);
}

// `Season 6`, `Stagione 6`, `S2 (2009-11)`, `Saturday Night Live -  Season 05`, `Season #3`; `Season
// 2006` names none.
const FOLDER_SEASON =
	/(?:^|[\s._-])(?:season|stagione|staffel|saison|temporada|s)[\s._-]*#?(\d{1,2})(?:$|[^\d\-–+&,e])/i;
// A name of several seasons: `Season 1 2 3 4`, `S01-S07`, `Seasons 1-15`, `Complete Series`; not
// one season complete: `Wagon Train - Season 3 complete - cOOt`
const SEVERAL_SEASONS =
	/seasons|(?<!(?:season|\bs)[\s._-]*\d{1,2}[\s._-]*)complete|\bs\d{1,2}\s*[-+&]\s*s?\d|season[\s._]*\d{1,2}[\s._,&+-]+\d/i;
// A folder of what is not an episode: Smallville's `Stagione 6/Extra`.
const EXTRAS_FOLDER =
	/^(?:extras?|bonus|featurettes?|behind the scenes|deleted scenes|interviews?|trailers?|samples?|other)$/i;
// or one named for them beside other words: Farscape's `Farscape Extras/Season 02 Extras`, La Femme
// Nikita's `LFN - Deleted Scenes`
const EXTRAS_WORD = /\b(?:extras?|bonus|featurettes?|behind the scenes|deleted scenes)\b/i;
// but a pack that holds them beside its episodes is no folder of them: `… Seasons 1 to 9 with Extras`
const WITH_EXTRAS = /(?:\b(?:with|including|incl\.?)|[+&])\s+(?:extras?|bonus|featurettes?)\b/gi;
// A number in brackets before the title, no group's name: La Femme Nikita's `[1x01] Nikita`, My
// Life as a Teenage Robot's `Season 1/[10] Speak No Evil [The Cyclonus Horde]`; never a season 0,
// which is a group (`[0x539] Seishun Buta Yarou…`)
const BRACKETED_NUMBER = /^\[(\d{1,3}|0?[1-9]\d?x\d{1,3})\](?=\s)/i;
// but a group's number where the name numbers the episode itself after it: `[224] Katekyo Hitman
// Reborn! - S02 - 034` is the group 224's S2E34
const NUMBERED_AFTER =
	/(?:^|[\s._([-])(?:s\d{1,2}(?:e\d{1,4})?|e\d{1,4}|ep\.?\s?\d{1,4})(?![a-z0-9])|\s-\s\d{1,4}(?![\dx])/i;
// The episode's own token in brackets before the name: `[S01.E11] American Horror Story - Birth`
const BRACKETED_TOKEN = /^\[(s\d{1,2}[\s._-]*e\d{1,3})\](?=[\s._-])/i;
const unbracketed = (stem: string) => {
	const token = BRACKETED_TOKEN.exec(stem);
	if (token)
		return NUMBERED_AFTER.test(stem.slice(token[0].length))
			? stem
			: stem.replace(BRACKETED_TOKEN, '$1');
	const bracket = BRACKETED_NUMBER.exec(stem);
	return bracket && !NUMBERED_AFTER.test(stem.slice(bracket[0].length))
		? stem.replace(BRACKETED_NUMBER, '$1')
		: stem;
};
// `35. Returning Memories`, `02 - Who Mourns for Adonais`, `-01 Are You Afraid of the Dark`.
const LEADING = /^-?(\d{1,3})(?:\.\s*|\s+-\s+|\s+)[^\d\s]/;
// The season's number before the episode's, in that season's folder: `601 - The Tale of…`, `1.01. A Night…`.
const SEASON_LEADING =
	/^(\d{1,2})\.?(\d{2})(?:[a-z](?:-[a-z])?|-\d{1,2})?(?:\.\s*|\s+-\s+|\s+)[^\d\s]/;
// `011 - Terror Of The Ancient Noh Mask`: absolute, zero-padded to three digits.
const LEADING_ABSOLUTE = /^([01]\d{2})(?:-[01]\d{2})?(?:\.\s*|\s+-\s+)\S/;
// `MythBusters.2004x01`, `MythBusters.S2009E05`: a season numbered by its year (`1920x816` is a frame size).
const YEAR_EPISODE = /(?:^|[^a-z0-9])s?((?:19|20)\d{2})[xe](\d{2})(?![0-9])/i;
// `MLB_S6EP01_Climatiqueen`, `Seinfeld  (S01EP02)  The Stake Out`, `Grand.Blue.Season.3-09`, `Kingdom.4th.Season-21`.
const UNDERSCORE_SEASON_EP = /(?:^|[\s._\-([])S(\d{1,2})[._-]?EP?(\d{1,4})(?:[^\da-z]|$)/i;
// The second half of a double episode after it: `(S09EP23) plus EP24 The Finale`.
const PLUS_EP = /^[)\]]?\s*plus\s+EP?(\d{1,4})(?![\da-z])/i;
const SEASON_DASH_EP =
	/(?:^|[\s._-])(?:Season[\s._]*(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)[\s._]Season)[\s._]*-[\s._]*(\d{1,4})(?:v\d)?(?:[^\da-z]|$)/i;
// `The Amazing World of Gumball - 207, 208 - The Phone - The Job`: season 2's 7th and 8th.
const PAIRED_CODES = /(?:^|\s-\s)(\d{3}),\s*(\d{3})\s-\s/;
// `The Amazing World of Gumball - 105a - The Pressure (…) [449]`: the show's name, then a
// production code of a season, a half hour and its segment (`- 105 -` alone is Yu-Gi-Oh!'s
// absolute 105th)
const SHOW_CODE = /^(.*?\S)\s+-\s+([1-9])(\d{2})([ab])\s+-\s+\S/i;
// `aaf-wilty.302` in `Would.I.Lie.To.You.S03E01`, `Family.Guy.2301` in a season 23 pack: the
// season and episode as one number.
const SCENE_SHORTHAND = /(?:^|[\s._-])(\d{1,2})(\d{2})(?=[\s._-]|$)/g;
// `Happy Days - Season 3/Happy Days - 3-07 - Jailhouse Rock`: the season unpadded, a hyphen, the
// episode; `01-02` is a range.
const SEASON_HYPHEN = /(?:^|[\s._-])([1-9]\d?)-(\d{2})(?=[\s._-]|$)/g;
// `[CyC] Natsume Yuujinchou Shi 03`: a season as a Japanese numeral (shi, four), capitalised.
const JAPANESE_NUMERALS = ['Ni', 'San', 'Shi', 'Go', 'Roku', 'Nana', 'Hachi', 'Kyuu', 'Juu'];
const JAPANESE_SEASON = new RegExp(
	`[\\s._](${JAPANESE_NUMERALS.join('|')})[\\s._]+(\\d{2,3})(?:v\\d)?(?:[\\s._(\\[]|$)`
);
// A fansub's name posted with dots for spaces, its episode joined to the title by a hyphen:
// `[SubsPlease].Bungou.Stray.Dogs-38.1080p` is `[SubsPlease] Bungou Stray Dogs - 38 (1080p)`.
const DOTTED_EPISODE = /(?<=\p{L})-(\d{2,4}(?:v\d)?)(?=[.[(]|$)/u;
// `Title - 07`, `Title - 17v2`: a fansub's episode, before a space, the end or an underscore
// (`Monogatari Series - 18_[720x400p]`).
const DASHED_NUMBER = /\s-\s\d{1,4}(?:v\d)?(?=[\s_]|$)/g;
// A file of two to four of a run's episodes: `Swiss Family Robinson - 07+08 - English dub`,
// `Detective_Conan_-_701-704_(Special)_-_The_Jet-Black_Mystery_Train`.
const EPISODE_RANGE =
	/(?:^|[\s_])-[\s_]+(\d{2,4})[\s_]*[-+][\s_]*(\d{2,4})(?=[\s_]+-[\s_]|[\s_]*[[(]|$)/;
// `One Piece - 0160 - 10 Survival Rate!`: a run's zero-padded number before a title that has its own.
const ZERO_PADDED = /\s-\s(0\d{3})(?:v\d)?\s-\s/;
// `Fairy Tail - 023 - 15 Minutes`: the number before a title that starts with one of its own.
const NUMBERED_TITLE = /\s-\s(\d{2,4})(?:v\d)?\s-\s(?=\d)/;
// `Détective Conan S11E01 - 286 [MULTI]`: the running number after the episode, nothing but tags after it.
const SCENE_RUNNING = /s\d{1,2}[\s._-]*e\d{1,3}\s+-\s+(\d{2,4})\s*(?=[[(]|$)/i;
// `Thomas The Tank Engine & Friends - S02E01 - 027 - Thomas, Percy and the Coal`: the running
// number, three digits, between the episode and its title: neither the end of a range nor a title
// (nor a count to check, which a production code there would fail)
const TITLED_RUNNING = /(?<=s\d{1,2}[\s._-]*e\d{1,3})\s+-\s+\d{3}(?=\s+-\s+\S)/i;
const TITLED_RUNNING_LEAD = /^\s+-\s+\d{3}(?=\s+-\s+\S)/;
// `Carl.Sagans.Cosmos.10of13`.
const OF_COUNT = /(?:^|[\s._-])(\d{1,3})of(\d{1,3})(?:[\s._-]|$)/i;
// `[Coalgirls]_Hunter_X_Hunter_001_(…)`, `House M.D. 14 - Private Lives`: the show's name, then the number.
const TITLE_NUMBER = /^(.*?\S)\s+(\d{2,4})(?:v\d)?(?:\s.*)?$/;
// What a release holds beside its episodes, named like them: `To LOVE-Ru OVA 04`, `Mawaru_Penguindrum_NCED_07`.
const NOT_EPISODE =
	/\b(?:nc(?:op|ed)\w*|ova|oad|op|ed|sp|pv|cm|special|specials|movie|menu|preview|trailer|recap|extra|extras|bonus|featurette|interview|behind|making|creditless|clean|teaser|promo|omake)\b/i;
// Plex's local-extra suffixes: `002 - Deleted Scene Episodes 2-4 [iKaos]-deleted`.
const EXTRA_SUFFIX =
	/-(?:behindthescenes|deleted|featurette|interview|scene|short|trailer|other)$/i;
// zurg's own `-other` on a file its season map could not number, asked about under that name: an
// OVA's number still counts (`[Tsuki-Hatsuyuki]_Fairy_Tail_OVA_-_01_[DVD]…-other`), a music video's
// never (Beavis and Butt-Head's `01 ~ Nirvana - I Hate Myself And Want To Die-other`), nor one
// before the word (`Durarara!!x2 - 19.5 - Ketsu OVA`)
const ZURG_EXTRA = /-other$/;
const OVA_NUMBER = /(?:^|[^a-z\d])(?:ova|oad|ona)[\s._-]*(?:ep[\s._-]*)?\d/i;
const BRACKETS = /[[(][^\])]*[\])]/g;
const SAMPLE = /(?:^|[\s._-])sample(?:[\s._-]|$)/i;
const EXTENSION = /\.[a-z0-9]{2,4}$/i;
const SPECIAL_ZERO = /(?:^|[^a-z0-9])s\d{1,2}[\s._-]*e0{1,3}(?![0-9])/i;
const MEDIA_EXTENSION =
	/\.(?:mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|mts|mpg|mpeg|webm|flv|vob|iso|divx|ogm|3gp|rmvb|asf|srt|ass|ssa|sub|idx)$/i;
const RESOLUTIONS = new Set([480, 576, 720, 1080, 2160]);
// `Spider-Man and His Amazing Friends - s01x01 - …`: `3x04` with an `s` before it.
const S_NXM = /(?<![a-z\d])s(?=\d{1,2}x\d)/gi;
const NXM_TOKEN = /(?<![a-z\d])\d{1,2}x\d{1,3}(?![a-z\d])/gi;
// An episode token written another way: with a Cyrillic look-alike, The Eternaut's `S01Е06` (an `Е`)
// and Scrubs' `3х10` (an `х`, which Real-Debrid lists as `3õ10`); run into the show's name,
// `StrangerThingsS03x03`; Portuguese, `T01E02` (temporada). Two digits after the `х`: a dub
// studio's `2х2` is none
const LOOKALIKE_E = /(?<![\p{L}\d])([Ss]\d{1,2})[Ее](?=\d{1,3}(?!\d))/gu;
const LOOKALIKE_X = /(?<![\p{L}\d])(\d{1,2})[хХõ](?=\d{2,3}(?!\d))/gu;
const RUN_INTO_NAME = /(?<=\p{Ll})(?=S\d{1,2}[xE]\d{1,3}(?!\d))/gu;
const TEMPORADA = /(?<![\p{L}\d])T(?=\d{1,2}E\d{1,3}(?!\d))/gu;
// A season aired in halves, each numbered from 1: Vikings' `S06P02E05.All.At.Sea` is TMDB's S6E15
const HALF_SEASON = /(?:^|[^a-z0-9])s(\d{1,2})p\d{1,2}e(\d{1,3})(?![0-9])/i;
// A season padded to three digits: Outback Opal Hunters' `S016E10`, Futurama's `S003E01`
const PADDED_SEASON = /(?<![\p{L}\d])S0(?=\d{2}[\s._-]*E\d{1,3}(?!\d))/giu;
// A season past 99: `House.Hunters.International.S197E01.A.New.Beginning.in.Kaiserslautern`
const LONG_SEASON = /(?:^|[^a-z0-9])s([1-9]\d{2})[\s._-]*e(\d{1,3})(?!\d)/i;
// A scene group's short name run into the token, `flhd-sps13e01`, `hthesopranoss01e12`: read only
// where the release names that season, and never before a real token
const RUN_IN_TOKEN = /(?<=[a-z])s(\d{2})e(\d{2,3})(?=e\d|[^a-z\d]|$)/i;
const tokened = (stem: string) =>
	stem
		.replace(PADDED_SEASON, 'S')
		.replace(LOOKALIKE_E, '$1E')
		.replace(LOOKALIKE_X, '$1x')
		.replace(RUN_INTO_NAME, ' ')
		.replace(TEMPORADA, 'S');

// A daily show's air date: `WWE.RAW.2026.10.05`, `RAW 2026.09.14 1080`, `Saturday Night Live 2018 12.04`.
const AIR_DATE = /(?<!\d)((?:19|20)\d{2})[\s._-](0[1-9]|1[0-2])[\s._-](0[1-9]|[12]\d|3[01])(?!\d)/;
// The day and month before the year, either way round: `WWE Monday Night Raw 14 07 2025`.
const AIR_DATE_YEAR_LAST = /(?<!\d)(\d{2})[\s._-](\d{2})[\s._-]((?:19|20)\d{2})(?!\d)/;
// The year, the show's running number, then the day and the month: `WWE.Raw.2001.404.19.02.WEB.h264-WD`.
const AIR_DATE_NUMBERED = /(?<!\d)((?:19|20)\d{2})\.\d{3,4}\.(\d{2})\.(\d{2})(?!\d)/;

/**
 * The days a name says it aired, as TMDB writes them (`2026-10-05`): none, one, or two where
 * the name puts the year last and the day and month could be either.
 */
export function airDates(name: string): string[] {
	const real = (y: string, m: string, d: string) => {
		const day = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
		return day.getUTCMonth() === Number(m) - 1 && day.getUTCDate() === Number(d)
			? [`${y}-${m}-${d}`]
			: [];
	};
	const first = AIR_DATE.exec(name);
	if (first) return real(first[1], first[2], first[3]);
	const numbered = AIR_DATE_NUMBERED.exec(name);
	if (numbered) return real(numbered[1], numbered[3], numbered[2]);
	const last = AIR_DATE_YEAR_LAST.exec(name);
	if (!last) return [];
	return [...new Set([...real(last[3], last[2], last[1]), ...real(last[3], last[1], last[2])])];
}

const positive = (raw: string | undefined) => {
	const value = Number(raw);
	return Number.isInteger(value) && value > 0 ? value : null;
};
const fold = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/** Scene notation, which proves a season and an episode together: `S04E17E18`, `3x04`, `2004x01`, `S6EP03`. */
function sceneNumbers(name: string): FileNumbers | null {
	const year = YEAR_EPISODE.exec(name);
	if (year) return { season: Number(year[1]), episode: Number(year[2]), end: null };
	// the name up to a running number before the title: Bleach's `S11E02 - 207 - 12th Divisions New
	// Captain` is no run S11E2-12, the title's own number read as its end
	const running = TITLED_RUNNING.exec(name);
	const scene = running ? name.slice(0, running.index) : name;
	const pairs = [...namedEpisodes(scene.replace(S_NXM, ''))].map((key) =>
		key.split(':').map(Number)
	);
	if (pairs.length > 0) {
		// the first as named: `Family Guy - S11E16 - 12 and a Half Angry Men` is no episode 12
		const [season, first] = pairs[0];
		// and the run after it (`S04E17E18`, `S01E01-E03`): `Détective Conan S11E01 - 286` is
		// one episode and the show's running number, not episodes 1 to 286
		const named = new Set(pairs.filter(([s]) => s === season).map(([, e]) => e));
		let last = first;
		while (named.has(last + 1)) last++;
		const running = positive(SCENE_RUNNING.exec(name)?.[1]);
		return first < 1
			? null
			: {
					season,
					episode: first,
					end: last > first ? last : null,
					...(running ? { running } : {}),
				};
	}
	const long = LONG_SEASON.exec(name);
	if (long && positive(long[2])) {
		// read as a season 1's, for the run after it: `S197E01E02`, `S197_E01-S197_E02`
		const rest = name
			.slice(long.index)
			.replace(new RegExp(`s${long[1]}[\\W_]*(?=e\\d)`, 'gi'), ' S01');
		const read = LONG_SEASON.test(rest) ? null : sceneNumbers(rest);
		return {
			season: Number(long[1]),
			episode: Number(long[2]),
			end: read?.episode === Number(long[2]) ? read.end : null,
		};
	}
	const underscored = UNDERSCORE_SEASON_EP.exec(name);
	const dashed = underscored ?? SEASON_DASH_EP.exec(name);
	if (dashed) {
		const season = positive(dashed[1] ?? dashed[2]);
		const episode = positive(dashed.at(-1));
		// the match ends on the character after the number, which may open `) plus EP24`
		const plus = underscored
			? positive(PLUS_EP.exec(name.slice(dashed.index + dashed[0].length - 1))?.[1])
			: null;
		const end = episode && plus && plus > episode ? plus : null;
		return season && episode ? { season, episode, end } : null;
	}
	const paired = PAIRED_CODES.exec(name);
	if (paired) {
		const [a, b] = [Number(paired[1]), Number(paired[2])];
		if (Math.floor(a / 100) === Math.floor(b / 100) && b === a + 1 && a % 100 > 0) {
			return { season: Math.floor(a / 100), episode: a % 100, end: b % 100 };
		}
	}
	return null;
}

/** Fansub and loose numbering: `Oshi no Ko S2 - 05`, `Kingdom 4th Season - 21`, `- 05`, `[05]`, `10of13`. */
function looseNumbers(stem: string): FileNumbers | null {
	// a director's cut's prime after a fansub's number, right after its title: `[Sephirotic]
	// Evangelion - 21' [MULTI]…`, not `Evangelion - The End of Evangelion - 25'`, the film's chapter
	stem = stem.replace(/^((?:\[[^\]]*\][\s._-]*)*(?:(?!\s-\s).)+\s-\s\d{1,4})'(?=[\s[(]|$)/, '$1');
	if (fansubShaped(stem) && !/\s/.test(stem.replace(LEADING_GROUPS, ''))) {
		stem = stem.replace(DOTTED_EPISODE, ' - $1 ');
	}
	// the words before the number only: after it is the episode's own title, `One Piece - 0700 -
	// The Ultimate Power! The Secret of the Op-Op Fruit!`, `- 0918 - … The Special Operation …`,
	// `One.Piece.EP1154.The.Truth.Behind.the.Secret.Plan`, `[Episode 58] Special Episode：Save the
	// World with Love!`
	const head = stem.split(
		/\s-\s\d{2,4}(?:v\d)?\s-\s|(?:^|[\s._\-[(])(?:ep?|episode[\s._]?)\d{1,4}(?:v\d)?(?=[\s._\-\])]|$)/i
	)[0];
	if (NOT_EPISODE.test(head.replace(BRACKETS, ' ').replace(/_/g, ' '))) return null;
	const fansub = FANSUB_SEASON.exec(stem);
	if (fansub && fansub[4] === undefined) {
		const episode = positive(fansub[3]);
		if (episode) return { season: Number(fansub[1] ?? fansub[2]), episode, end: null };
	}
	const japanese = JAPANESE_SEASON.exec(stem);
	if (japanese) {
		const episode = positive(japanese[2]);
		const season = JAPANESE_NUMERALS.indexOf(japanese[1]) + 2;
		if (episode) return { season, episode, end: null };
	}
	const range = EPISODE_RANGE.exec(stem);
	if (range) {
		const [first, last] = [Number(range[1]), Number(range[2])];
		if (first > 0 && first < 1900 && last > first && last - first <= 3)
			return { season: null, episode: first, end: last };
	}
	const padded = positive((ZERO_PADDED.exec(stem) ?? NUMBERED_TITLE.exec(stem))?.[1]);
	if (padded) return { season: null, episode: padded, end: null };
	const anime = parseAnimeEpisode(stem);
	if (anime?.kind === 'episode' && anime.episode > 0) {
		// the episode's own number is no season: `Monogatari Series - Off & Monster Season - 07`
		const seasons = namedSeasons(stem.replace(BRACKETS, ' ').replace(DASHED_NUMBER, ' '));
		return {
			season: seasons.size === 1 ? [...seasons][0] : null,
			episode: anime.episode,
			end: null,
		};
	}
	const counted = OF_COUNT.exec(stem);
	if (counted && Number(counted[1]) >= 1 && Number(counted[1]) <= Number(counted[2])) {
		return { season: null, episode: Number(counted[1]), end: null };
	}
	return null;
}

/**
 * A zero-padded episode number the name parser leaves at the end of a title, which no title ends
 * in: `Dragonball.Z.061.1080p.BluRay…` is Dragonball Z's 61st.
 */
export const TITLE_EPISODE = /\s(0\d{2})$/;

/**
 * `Lovely Runner 14`, `[Zurako]_Mawaru_Penguindrum_08_…`: the release's own title, then a
 * number, so `To LOVE-Ru OVA 04` or `Room 104` never reads as an episode. A file at the top of
 * a one-folder release is an episode of it whatever it calls the show (`[EG]Cowbop_Bebop_01`).
 */
function titleNumber(release: string, folder: string | null, stem: string): number | null {
	const found = TITLE_NUMBER.exec(stem.replace(/[_.]/g, ' ').replace(BRACKETS, ' ').trim());
	const number = positive(found?.[2]);
	if (!found || !number) return null;
	if ((found[2].length === 4 && number >= 1900 && number <= 2099) || RESOLUTIONS.has(number)) {
		return null;
	}
	const [head, show] = [fold(found[1]), fold(parseName(release).title)];
	const alone = found[2].length === 4 && show === `${head}${found[2]}`;
	const named =
		head.length >= 4 &&
		(alone || show === head || (show.startsWith(head) && !/^\d/.test(show.slice(head.length))));
	const topLevel = folder === '' && head.length >= 4 && !NOT_EPISODE.test(found[1]);
	return named || topLevel ? number : null;
}

// Plex's stacking words, as the next word after the episode: `Lost.S01E24.Part.2.1080p`, `Lost -
// S04E13 - pt1`, `cd1`, `disc2`. Not `dvd`, which scene names use for the disc format (`DVD9`),
// and never after a title: `Friends.S06E24.The.One.with.the.Proposal.Part.1` is TMDB's episode.
const PART_TOKEN = /^[\s._-]+(?:pt|part|prt|cd|disc|disk)[\s._-]*([1-9]\d?)(?![\da-z])/i;

function partToken(stem: string): number | null {
	const token = SCENE_TOKEN.exec(stem);
	if (!token) return null;
	const rest = stem.slice(token.index + token[0].length).replace(MORE_EPISODES, '');
	return positive(PART_TOKEN.exec(rest)?.[1]);
}

/**
 * A release's numbers with a part its file names kept only beside another file of the same
 * episode, as Plex stacks them (`Lost.S01E24` beside `Lost.S01E24.Part.2`): Grey's Anatomy's
 * `S05E01.Part1` and `S05E02.Part2` are two episodes, Twin Peaks' `S03E05.Part.5` its title.
 */
export function stackedParts(numbers: (FileNumbers | null)[]): (FileNumbers | null)[] {
	return numbers.map((own) => {
		if (own?.part === undefined) return own;
		const beside = numbers.some(
			(other) =>
				other !== own && other?.season === own.season && other?.episode === own.episode
		);
		if (beside) return own;
		const { part: _, ...rest } = own;
		return rest;
	});
}

/** The one season a release names, unless it names several. */
function releaseSeason(release: string): number | null {
	if (SEVERAL_SEASONS.test(release)) return null;
	const fansub = FANSUB_SEASON.exec(release);
	if (fansub) return Number(fansub[1] ?? fansub[2]);
	const seasons = namedSeasons(release.replace(DASHED_NUMBER, ' '));
	if (seasons.size > 1) {
		// a dub studio's name is no season: `Симпсоны  The Simpsons  Сезон 24 … (2x2 VO-production)`
		const worded = namedSeasons(release.replace(DASHED_NUMBER, ' ').replace(NXM_TOKEN, ' '));
		return worded.size === 1 ? [...worded][0] : null;
	}
	return seasons.size === 1 ? [...seasons][0] : cjkSeason(release);
}

/**
 * Whether a file is named as an extra of the episode its token numbers: the word comes first after
 * the token and show, or after a dash (`[S13E01] South Park - Deleted Scenes`), or an advertisement's
 * comes last (`flhd-sps13e02-promo`). `[S07E08] Sister Wives - Kody Behind the Scenes` is an episode.
 */
function namedExtra(bare: string, show: string): boolean {
	const after = bare
		.replace(/^.*?s\d{1,3}[\s._-]*e\d{1,4}(?:[\s._-]*e\d{1,4})*\]?/i, '')
		.replace(/[([{][^)\]}]*[)\]}]/g, ' ')
		.replace(/\s-+\s/g, ' | ')
		.replace(/[._-]+/g, ' ')
		.trim();
	const name = words(show).join(' ');
	return after
		.split('|')
		.map((part) => words(part).join(' '))
		.map((part) => (name && part.startsWith(name) ? part.slice(name.length).trim() : part))
		.some(
			(part) =>
				/^(?:extras?|bonus|featurettes?|behind the scenes|deleted scenes?)\b/.test(part) ||
				/\b(?:promo|trailer|preview|teaser)s?(?: \d+)?$/.test(part)
		);
}

/**
 * A show file's numbers: its name's scene notation; else the shapes that number a file only
 * beside its season (Smallville's `Stagione 6/01 - …` is numbered from 01 in every season of
 * its pack, so a leading number counts only under a season folder, or a release of one season);
 * else fansub and loose numbering; else, for a release of one file, the release's own numbers.
 * A season the name leaves out comes from its folder, else its release. `folder` is where the
 * provider lists the file inside its release, `""` at the top, null when unknown.
 */
export function fileNumbers(
	release: string,
	folder: string | null,
	path: string,
	single: boolean
): FileNumbers | null {
	const file = path.split('/').pop() ?? path;
	// Suits' `Extras/Season 03/Episode 16 Alternate Opening`; never the show's own name (Ricky
	// Gervais' `Extras Season 1`) nor the release's own folder (`Adventure Time … + Extras`)
	const extras = (part: string) => {
		// a pack that holds extras beside its episodes is no folder of them: `Seasons 1 to 9 with Extras`
		const word = EXTRAS_WORD.exec(part.replace(WITH_EXTRAS, ' '))?.[0];
		return Boolean(
			word &&
			part.trim() !== release.trim() &&
			!` ${words(parseName(release).title).join(' ')} `.includes(` ${words(word).join(' ')} `)
		);
	};
	const extra = Boolean(
		folder?.split('/').some((part) => EXTRAS_FOLDER.test(part.trim()) || extras(part))
	);
	const bare = file.replace(EXTENSION, '');
	// a padded, long, bracketed or run-in token numbers no extra, in a folder of them or named so;
	// a plain one does (`SisterWivesS07E08.Kody.Behind.The.Scenes`)
	const unusual =
		[PADDED_SEASON, LONG_SEASON, BRACKETED_TOKEN].some((token) => bare.search(token) >= 0) ||
		(RUN_IN_TOKEN.test(bare) && !/[a-z]S\d{2}E\d/.test(bare));
	if (unusual && (extra || namedExtra(bare, parseName(release).title))) return null;
	const named = unbracketed(tokened(bare));
	const stem = OVA_NUMBER.test(named) ? named.replace(ZURG_EXTRA, '') : named;
	if (SAMPLE.test(stem) || EXTRA_SUFFIX.test(stem)) return null;
	const below = (folder?.split('/').pop() ?? '').trim();
	const folderSeason =
		below && !SEVERAL_SEASONS.test(below) ? positive(FOLDER_SEASON.exec(below)?.[1]) : null;
	const season = folderSeason ?? releaseSeason(release);
	const withSeason = (found: FileNumbers | null): FileNumbers | null =>
		found &&
		(found.season === null && season !== null ? { ...found, season, borrowed: true } : found);
	// a chapter of another season than the release or its folder names is none of its
	const chapter = (name: string): FileNumbers | null => {
		const found = SPANISH_CHAPTER.exec(name);
		const episode = positive(found?.[2]);
		return found && episode && (season === null || season === Number(found[1]))
			? { season: Number(found[1]), episode, end: null }
			: null;
	};
	const coded = (episode: number, from: number | null): FileNumbers => ({
		season: from,
		episode,
		end: null,
		coded: true,
		...(from === null ? {} : { borrowed: true }),
	});

	// a CRC is no year-numbered episode: `One Piece (1999) - s21e1082 - [Erai-raws][1080p][HEVC][1900E31E]`
	const unchecked = stem.replace(LEADING_GROUPS, '').replace(CRC32, ' ');
	const scene = sceneNumbers(unchecked);
	if (scene) {
		const part = partToken(unchecked);
		return withSeason(part ? { ...scene, part } : scene);
	}
	// a season's episode 0 is a special `specialOf` places, and the tags after it number nothing:
	// `Would.I.Lie.to.You.S15E00.At.Christmas.1080p.iP.WEB-DL.AAC2.0.H.264-NTb` is no S2E64
	if (SPECIAL_ZERO.test(unchecked)) return null;
	if (extra) return null;
	const runIn = RUN_IN_TOKEN.exec(unchecked);
	if (
		runIn &&
		positive(runIn[2]) &&
		(season === null
			? namedSeasons(release).has(Number(runIn[1]))
			: season === Number(runIn[1]))
	) {
		return sceneNumbers(unchecked.slice(runIn.index));
	}
	const chaptered = chapter(unchecked);
	if (chaptered) return chaptered;
	// how far the halves before it run is TMDB's to say, so only its title places it
	const half = HALF_SEASON.exec(unchecked);
	if (half && positive(half[1]) && positive(half[2])) {
		return { season: Number(half[1]), episode: Number(half[2]), end: null, titledOnly: true };
	}

	// a folder named by a number alone is its season where the file's code starts with it: Penn &
	// Teller: Bullshit!'s `1/101 Talking to the dead` (never a number elsewhere: `1` can be a disc)
	const codeSeason = folderSeason ?? (/^[1-9]\d?$/.test(below) ? Number(below) : null);
	const leadCode = codeSeason === null ? null : SEASON_LEADING.exec(stem);
	if (leadCode && positive(leadCode[1]) === codeSeason && positive(leadCode[2])) {
		return coded(Number(leadCode[2]), codeSeason);
	}
	if (folderSeason !== null) {
		// the folder's season before the episode, joined by a hyphen
		const hyphened = [...stem.matchAll(SEASON_HYPHEN)].find(
			(found) => Number(found[1]) === folderSeason && positive(found[2])
		);
		if (hyphened) return { season: folderSeason, episode: Number(hyphened[2]), end: null };
	}
	// any number of the name that starts with its season: a year may come first
	const shorthand =
		season === null
			? undefined
			: [...stem.matchAll(SCENE_SHORTHAND)].find(
					(found) => Number(found[1]) === season && positive(found[2])
				);
	if (shorthand) return { season: season!, episode: Number(shorthand[2]), end: null };
	const leading = positive(LEADING.exec(stem)?.[1]);
	if (season !== null && leading) return coded(leading, season);
	if (season === null && !SEVERAL_SEASONS.test(release)) {
		const absolute = positive(LEADING_ABSOLUTE.exec(stem)?.[1]);
		if (absolute) return coded(absolute, null);
		// a file at the top of a one-folder release: no pack's seasons were folded into it
		if (folder === '' && leading) return coded(leading, null);
	}

	const code = season === null ? SHOW_CODE.exec(stem) : null;
	if (code && fold(code[1]) === fold(parseName(release).title) && positive(code[3])) {
		// TMDB lists such a show by segment: 105a and 105b are season 1's ninth and tenth
		return coded(
			Number(code[3]) * 2 - (code[4].toLowerCase() === 'a' ? 1 : 0),
			Number(code[2])
		);
	}
	// a daily show's episode is its air date (`airDated`), and the loose numbers beside it are
	// none: `RAW 2026.09.14 1080` is no episode 1080, `WWE Monday Night Raw 14 07 2025` no 14
	if (airDates(stem).length) return null;
	const loose = looseNumbers(stem);
	if (loose) return withSeason(loose);
	const titled = titleNumber(release, folder, stem);
	if (titled) return withSeason({ season: null, episode: titled, end: null });
	if (single) {
		const padded = positive(TITLE_EPISODE.exec(parseName(release).title)?.[1]);
		return withSeason(
			sceneNumbers(release) ??
				chapter(release) ??
				(airDates(release).length
					? null
					: (looseNumbers(release) ??
						(padded ? { season: null, episode: padded, end: null } : null)))
		);
	}
	return null;
}

/** One anime entry (an AniDB cour) as TMDB numbers it. */
export interface AnimeTarget {
	anidb: number;
	tmdb: number;
	/** TMDB's season; -1 when TMDB numbers the show absolutely, which names the show and numbers nothing. */
	season: number;
	offset: number;
	tvdbSeason: number | null;
	tvdbOffset: number;
}

export interface AnimeIndex {
	titles: Map<string, number[]>;
	targets: Map<number, AnimeTarget>;
	byShow: Map<number, AnimeTarget[]>;
}

/** The Fribb dataset's TMDB places, named by every title and alias the `Anime` table holds for each entry. */
export function buildAnimeIndex(
	franchise: Pick<FranchiseIndex, 'byAnidb'>,
	titles: { anidbId: number; names: string[] }[]
): AnimeIndex {
	const targets = new Map<number, AnimeTarget>();
	const byShow = new Map<number, AnimeTarget[]>();
	for (const entry of franchise.byAnidb.values()) {
		const place = entry.tmdb;
		if (!place) continue;
		const target: AnimeTarget = {
			anidb: entry.anidbId,
			tmdb: place.show,
			season: place.season ?? -1,
			offset: place.offset,
			tvdbSeason: place.tvdbSeason,
			tvdbOffset: place.tvdbOffset,
		};
		targets.set(target.anidb, target);
		byShow.set(target.tmdb, [...(byShow.get(target.tmdb) ?? []), target]);
	}
	const index = new Map<string, Set<number>>();
	for (const { anidbId, names } of titles) {
		if (!targets.has(anidbId)) continue;
		for (const name of names) {
			const key = normalizeTitle(name);
			if (key) index.set(key, (index.get(key) ?? new Set()).add(anidbId));
		}
	}
	return {
		titles: new Map([...index].map(([key, ids]) => [key, [...ids]])),
		targets,
		byShow,
	};
}

/**
 * The entry a title names, the first season's when several share it: `Ranma ½` names the
 * 1989 series, Nettou Hen and the 2024 remake alike, and `Dragon Ball Z` the show and its
 * specials. Asked for a season, an entry of that season comes first: manami gives
 * `Dorohedoro Season 2` to both of Dorohedoro's entries.
 */
function findTitle(index: AnimeIndex, title: string, season?: number): AnimeTarget | null {
	const rank = (t: AnimeTarget) => [
		season === undefined || t.tvdbSeason === season || t.season === season ? 0 : 1,
		t.season === 0 ? 1 : 0,
		Math.max(t.season, 1),
		t.offset,
		t.anidb,
	];
	let best: AnimeTarget | null = null;
	for (const id of index.titles.get(normalizeTitle(title)) ?? []) {
		const target = index.targets.get(id);
		if (!target) continue;
		if (!best) best = target;
		else {
			const [a, b] = [rank(target), rank(best)];
			const at = a.findIndex((value, n) => value !== b[n]);
			if (at >= 0 && a[at] < b[at]) best = target;
		}
	}
	return best;
}

const ordinal = (n: number) =>
	n % 10 === 1 && n % 100 !== 11
		? 'st'
		: n % 10 === 2 && n % 100 !== 12
			? 'nd'
			: n % 10 === 3 && n % 100 !== 13
				? 'rd'
				: 'th';

interface AnimeHit {
	target: AnimeTarget;
	/** The name's numbers are this entry's own (a bare title with a later season names only the show). */
	numbered: boolean;
}

function lookupEntry(index: AnimeIndex, name: string): AnimeHit | null {
	const { title, year, season } = parseName(name);
	if (!title) return null;
	// AniDB names a sequel by its year: `Mairimashita! Iruma-kun (2026)`.
	if (year) {
		const target = findTitle(index, `${title} (${year})`);
		if (target) return { target, numbered: true };
	}
	if (season !== null && season > 1) {
		for (const candidate of [
			`${title} ${season}${ordinal(season)} Season`,
			`${title} Season ${season}`,
			`${title} ${season}`,
		]) {
			const target = findTitle(index, candidate, season);
			if (target) return { target, numbered: true };
		}
		const target = findTitle(index, title);
		// TVDB's numbering of the show (`Bleach-Thousand-Year.Blood.War-S17E23`) is the entry's.
		return target ? { target, numbered: target.tvdbSeason === season } : null;
	}
	const target = findTitle(index, title);
	if (target) return { target, numbered: true };
	const words = normalizeTitle(title).split(' ');
	// `Jojo's Bizarre Adventure Stone Ocean 25 (1920x1080 Blu-Ray Opus)`: the episode, left in the title
	const last = words.length > 1 && /^\d{1,4}$/.test(words.at(-1)!);
	// `Bleach 2 Sennen Kessen-hen - 46`: a series number between the title's words, which AniDB leaves out
	const lone = words.findIndex(
		(word, at) => at > 0 && at < words.length - 1 && /^\d{1,2}$/.test(word)
	);
	const without =
		(last ? findTitle(index, words.slice(0, -1).join(' ')) : null) ??
		(lone >= 0 ? findTitle(index, words.filter((_, at) => at !== lone).join(' ')) : null);
	return without ? { target: without, numbered: true } : null;
}

function lookup(index: AnimeIndex, name: string): AnimeHit | null {
	const hit = lookupEntry(index, name);
	return hit && { target: hit.target, numbered: hit.numbered && hit.target.season >= 0 };
}

/**
 * A file of a release: the release's entry, else the file's. A batch named for its first
 * season, or several (`[Reza] Food Wars`, `[Pog42] Bakuman Seasons 1-3`), holds files naming
 * their own (`S03E01`): such a file is the entry its own name finds, numbered as that lookup
 * says, and keeps its own numbers otherwise. rex also required the file's
 * season to be TVDB's, which refused the cour's own numbering of `BLEACH Thousand-Year Blood
 * War - S01E04` (TVDB's season 17) and `Shiguang Dailiren Season 3 - 01` (TVDB's season 4).
 */
export function lookupAnime(index: AnimeIndex, release: string, file: string): AnimeHit | null {
	const named = lookup(index, release);
	const mine = lookup(index, file);
	// a file naming another entry of the show than its pack's is that entry's: `Monogatari
	// (season1-4+SP+Movie)` names Bakemonogatari, and its `Nisemonogatari - 01` is Nisemonogatari's
	// first, TMDB's S2E1. Never a file named less than its pack: `[Group] Bleach Sennen Kessen-hen`'s
	// `Bleach - 01` stays the pack's entry
	const fileTitle = normalizeTitle(parseName(file).title);
	const narrower =
		named &&
		mine?.numbered &&
		mine.target.tmdb === named.target.tmdb &&
		mine.target.anidb !== named.target.anidb &&
		fileTitle.length > 0 &&
		!normalizeTitle(parseName(release).title).startsWith(fileTitle);
	const found = narrower ? mine : (named ?? mine);
	if (!found) return null;
	const { season } = parseName(file);
	if (season === null || season === found.target.tvdbSeason) return found;
	// a season no entry of the show is in TVDB's numbering is the packer's own: smol numbers the
	// Monogatari series in seasons of its own, so `[smol] Owarimonogatari`'s `S07E01` is the
	// Owarimonogatari entry's first episode, TMDB's S4E1
	const tvdbSeasons = new Set(
		(index.byShow.get(found.target.tmdb) ?? []).map((target) => target.tvdbSeason)
	);
	if (found.numbered && found.target.season > 0 && season > 0 && !tvdbSeasons.has(season)) {
		return found;
	}
	const own = lookup(index, file);
	// Scene notation in a batch is TVDB's (`[Reza] Food Wars S04E01`, `Fruits Basket (2019) -
	// s02e01`) unless it is a cour's own first season; a special (`Aria The Animation -
	// S00E01`, a `Dragon Ball Z (1989)` special) is never a TV cour's episode.
	const scene = namedEpisodes(file).size > 0;
	return own &&
		own.target.season > 0 &&
		season > 0 &&
		(season === own.target.tvdbSeason || season === 1 || !scene)
		? own
		: { target: (own ?? found).target, numbered: false };
}

/**
 * The special a file of the show's spin-off is: its name before its numbers holds the show's name and
 * more (`The QI Quickies`), and TMDB titles one special of the show that name and the file's episode
 * (`QI Quickies - E01 Engineering`). Null otherwise.
 */
async function spinOffSpecial(
	show: PlacementShow,
	numbers: FileNumbers,
	file: string
): Promise<[number, number] | null> {
	const lead = parseName(file).title;
	const bare = (text: string) =>
		normalizeTitle(text)
			.replace(/^(?:the|a|an) /, '')
			.replace(/ /g, '');
	const spin = bare(lead);
	const names = show.names.map(bare).filter(Boolean);
	if (spin.length < 6 || names.includes(spin) || !names.some((name) => spin.includes(name)))
		return null;
	const specials = (await show.episodes(0)) ?? [];
	const hits = specials.filter((row) => {
		const m = /^(.*?)\s*[-:–]\s*(?:e|ep|episode)\s*0*(\d{1,3})\b/i.exec(row.name);
		return m && bare(m[1]) === spin && Number(m[2]) === numbers.episode;
	});
	return hits.length === 1 ? [0, hits[0].episode] : null;
}

/** Words run together, no "and" and no leading article among them. */
const segmentKey = (list: string[]) => {
	const out = list.filter((word) => word !== 'and' && word !== '&');
	while (out.length > 1 && /^(?:the|a|an)$/.test(out[0])) out.shift();
	return out.join('');
};
const segmentTitleKey = remembered((title) => segmentKey(words(title)));

/**
 * The first of two segments a file's title glues together with no mark between, each the title of
 * exactly one of the show's regular episodes (`Shell.Games.Senior.Discount`: "Shell Games" and
 * "Senior Discount"), apart from each other, where the episode at the file's own number is neither.
 * Null otherwise.
 */
async function gluedSegments(
	show: PlacementShow,
	numbers: FileNumbers,
	file: string
): Promise<[number, number] | null> {
	// glued inside a word too, the second's capital the only mark: the JHS packs'
	// `S10E01.WhirlybrainsMermaidPants` ("Whirlybrains", "MermaidPants") and
	// `S11E07.Spin.the.BottleTheres.a.Sponge.in.My.Soup`
	const title = titleOf(file.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, '.'), numbers)?.whole;
	if (!title || numbers.season === null) return null;
	const own = title.split(' ');
	// only titles glued with no mark: a file that joins its segments with `&`, `and` or `+` is the
	// segment rules' (two apart are left unplaced there: `Karen.2.0.and.InSpongeiac`)
	const stem = file.split('/').pop() ?? file;
	if (own.length < 3 || own.includes('and') || /[&+]|[\s._]-[\s._]/.test(stem)) return null;
	const byKey = new Map<string, { season: number; episode: number }[]>();
	for (const row of show.seasons.filter((r) => r.season > 0)) {
		for (const ep of (await show.episodes(row.season)) ?? []) {
			const k = segmentTitleKey(ep.name);
			if (k.length >= 5)
				byKey.set(k, [
					...(byKey.get(k) ?? []),
					{ season: row.season, episode: ep.episode },
				]);
		}
	}
	const at = ((await show.episodes(numbers.season)) ?? []).find(
		(ep) => ep.episode === numbers.episode
	);
	const atKey = at ? segmentTitleKey(at.name) : '';
	for (let cut = 1; cut < own.length; cut++) {
		const [a, b] = [segmentKey(own.slice(0, cut)), segmentKey(own.slice(cut))];
		const [first, second] = [byKey.get(a), byKey.get(b)];
		if (first?.length !== 1 || second?.length !== 1) continue;
		if (atKey === a || atKey === b) return null;
		// neighbours are a run, which the rules for runs place whole (`S04E03.First.Day.of.Med.School.&.…`)
		if (
			first[0].season === second[0].season &&
			Math.abs(first[0].episode - second[0].episode) === 1
		)
			return null;
		return [first[0].season, first[0].episode];
	}
	return null;
}

const ROMAN_TITLE = /^[ivxlc]+$/;
/**
 * A file's episode by the roman numeral its title opens with, in a season TMDB titles mostly by such a
 * numeral alone: the one of that name; false where none is and the episode at the file's number is
 * another numeral's; null otherwise.
 */
async function romanTitled(
	show: PlacementShow,
	numbers: FileNumbers,
	file: string
): Promise<[number, number, number?] | false | null> {
	const [own, ...rest] = titleOf(file, numbers)?.whole.split(' ') ?? [];
	if (!own || !ROMAN_TITLE.test(own) || numbers.season === null) return null;
	const listed = (await show.episodes(numbers.season)) ?? [];
	const named = (name: string) => {
		const text = words(name).join(' ');
		return ROMAN_TITLE.test(text) ? text : null;
	};
	if (listed.filter((row) => named(row.name)).length * 2 <= listed.length) return null;
	const hit = listed.filter((row) => named(row.name) === own);
	if (hit.length === 1) return [numbers.season, hit[0].episode];
	// or the episode TMDB titles by the rest of it, and which part: `S04E06.XLV.Scotsman.Saves.Jack.Part.1`
	// is the first half of S4E5 "Scotsman Saves Jack" (fun, 2026-12-24)
	const [, title, part] = /^(.+?)(?: part (\d))?$/.exec(rest.join(' ')) ?? [];
	const whole = title ? listed.filter((row) => words(row.name).join(' ') === title) : [];
	if (hit.length === 0 && whole.length === 1)
		return [numbers.season, whole[0].episode, part ? Number(part) : undefined];
	const at = listed.find((row) => row.episode === numbers.episode);
	return hit.length === 0 && at && named(at.name) ? false : null;
}

const DAY = 86_400_000;
const datedIndexes = new WeakMap<PlacementShow, Promise<AnimeIndex>>();
/**
 * The index with a show's entries starting where TMDB's own air dates start them. The dataset keeps the
 * offsets of a numbering TMDB has since changed: it starts Re:Zero's 2nd Season at S1E27, and TMDB lists
 * its first, "Each One's Promise" (2020-07-08, TVDB's S2E1), at S1E26, so the whole season sat one on
 * (fun, 2026-12-25). Only by up to three, onto the one episode TMDB airs the day TVDB airs the entry's
 * first, and only where a break of a month and a half leads up to it: a premiere TMDB dates by a
 * stream a week early has its second episode on TVDB's first day, and no break before that.
 */
function onAirDates(show: PlacementShow, index: AnimeIndex): Promise<AnimeIndex> {
	const known = datedIndexes.get(show);
	if (known) return known;
	const dated = (async () => {
		const entries = index.byShow.get(show.tmdbId) ?? [];
		if (!show.tvdbListed || !entries.some((t) => t.season > 0 && t.offset > 0)) return index;
		const tvdb = (await show.tvdbListed()) ?? [];
		const moved = new Map<number, AnimeTarget>();
		for (const target of entries) {
			if (target.season <= 0 || target.offset <= 0 || (target.tvdbSeason ?? 0) <= 0) continue;
			const first = tvdb.find(
				(row) => row.season === target.tvdbSeason && row.episode === target.tvdbOffset + 1
			);
			if (!first?.airDate) continue;
			const day = Date.parse(first.airDate);
			const listed = (await show.episodes(target.season)) ?? [];
			const same = listed.filter(
				(row) => row.airDate && Math.abs(Date.parse(row.airDate) - day) <= DAY
			);
			const shift = same.length === 1 ? same[0].episode - target.offset - 1 : 0;
			if (shift === 0 || Math.abs(shift) > 3) continue;
			const before = listed.find((row) => row.episode === same[0].episode - 1);
			if (!before?.airDate || day - Date.parse(before.airDate) < 45 * DAY) continue;
			// and the second episodes on one day too: a first TMDB dates by a preview months ahead leaves
			// its second alone on the day TVDB airs both
			const next = tvdb.find(
				(row) => row.season === target.tvdbSeason && row.episode === target.tvdbOffset + 2
			);
			const after = listed.find((row) => row.episode === same[0].episode + 1);
			if (!next?.airDate || !after?.airDate) continue;
			if (Math.abs(Date.parse(next.airDate) - Date.parse(after.airDate)) > DAY) continue;
			moved.set(target.anidb, { ...target, offset: target.offset + shift });
		}
		if (moved.size === 0) return index;
		return {
			...index,
			targets: new Map([...index.targets, ...moved]),
			byShow: new Map(index.byShow).set(
				show.tmdbId,
				entries.map((target) => moved.get(target.anidb) ?? target)
			),
		};
	})();
	datedIndexes.set(show, dated);
	return dated;
}

/**
 * Whether TMDB airs an entry's episode at the numbers the dataset gives it more than a year from the
 * day TVDB aired the entry's episode: the dataset's season is then another series' at TMDB.
 */
async function airsElsewhere(
	show: PlacementShow,
	target: AnimeTarget,
	[tmdbSeason, tmdbEpisode]: [number, number],
	season: number | null,
	episode: number
): Promise<boolean> {
	if (target.season <= 0 || (target.tvdbSeason ?? 0) <= 0) return false;
	const tmdb = ((await show.episodes(tmdbSeason)) ?? []).find(
		(row) => row.episode === tmdbEpisode
	);
	// TVDB's episode of the entry: at its own numbers where the file names that season, else counted
	// from the entry's offset (`Owarimonogatari S2 - 01` names the 2nd Season, TVDB's S5E1), as TMDB's
	// is: ToonsHub's `Bleach_ Thousand-Year Blood War - The Separation - S01E19` counts the series, its
	// S2E19 being TVDB's S17E19 and not thirteen on
	const at =
		season === target.tvdbSeason ? episode : tmdbEpisode - target.offset + target.tvdbOffset;
	const tvdb = ((await show.tvdbListed?.()) ?? []).find(
		(row) => row.season === target.tvdbSeason && row.episode === at
	);
	if (!tmdb?.airDate || !tvdb?.airDate) return false;
	const apart = (a: string, b: string) =>
		Math.abs(Date.parse(a) - Date.parse(b)) > 366 * 86_400_000;
	if (!apart(tmdb.airDate, tvdb.airDate)) return false;
	// a premiere TMDB dates by its preview is the season's own where the next episode airs together:
	// Fate/strange Fake's first is 2024-12-31 at TMDB and 2026-01-03 at TVDB, its second 2026-01-10 at
	// both (fun, 2026-12-24). Never a later episode: Re:Zero's `S02E25` would be S3's premiere, S1E51
	if (tmdbEpisode !== 1 || at !== 1 || tmdb.airDate > tvdb.airDate) return true;
	const second = ((await show.episodes(tmdbSeason)) ?? []).find((row) => row.episode === 2);
	const next = ((await show.tvdbListed?.()) ?? []).find(
		(row) => row.season === target.tvdbSeason && row.episode === 2
	);
	return !second?.airDate || !next?.airDate || apart(second.airDate, next.airDate);
}

/**
 * TMDB's special for an entry the dataset files among the specials at numbers TMDB's specials
 * do not reach: TVDB's special at the entry's TVDB numbers, where TMDB lists one special alone
 * aired that day. The dataset files Gintama°'s "Love Potion Arc" OVA (AniDB 11850) at the specials
 * past 12 on both sides, TVDB's S0E13 "恋のない所に煙は立たない" (2016-08-04) and S0E14 "永遠の花"
 * (2016-11-04); TMDB lists eleven specials, its S0E8 "A Heart Without Love Does Not Smoke" and
 * S0E9 "An Everlasting Flower" aired those days.
 */
async function specialOfTvdbDay(
	show: PlacementShow,
	target: AnimeTarget,
	season: number | null,
	episode: number
): Promise<number | null> {
	if (season !== null) return null;
	// or an episode of a season's entry past every one TMDB lists in that season, which TMDB keeps
	// among its specials: `[MTBB] Bakemonogatari - 13` to `- 15`, the web-only Tsubasa Cat (3)-(5),
	// are TVDB's S1E13-E15 and TMDB's S0E2-E4, aired the same days (fun, 2026-12-19)
	const past =
		target.season > 0 &&
		(target.tvdbSeason ?? 0) > 0 &&
		episode + target.offset >
			(show.seasons.find((row) => row.season === target.season)?.episodes ?? Infinity);
	if (!past && (target.season !== 0 || target.tvdbSeason !== 0)) return null;
	const at = target.tvdbOffset + episode;
	const tvdb = ((await show.tvdbListed?.()) ?? []).filter(
		(row) => row.season === target.tvdbSeason && row.episode === at
	);
	if (tvdb.length !== 1 || !tvdb[0].airDate) return null;
	// (a day apart being a time zone's: TVDB once dated Bakemonogatari's S1E13 2009-11-02, TMDB its S0E2
	// 2009-11-03)
	const day = Date.parse(tvdb[0].airDate);
	const listed = ((await show.episodes(0)) ?? []).filter(
		(row) => row.airDate && Math.abs(Date.parse(row.airDate) - day) <= 86_400_000
	);
	return listed.length === 1 ? listed[0].episode : null;
}

/**
 * The specials TMDB titles after one arc (`Hanamonogatari: Suruga Devil (1)`-`(5)`), in order, by the
 * arc's name or, where only one arc of the show begins so, its first word (`Nekomonogatari (Black)`
 * is TMDB's "Nekomonogatari Kuro"); a short extra among them (two minutes) aside. Null without one.
 */
async function specialsRun(show: PlacementShow, title: string): Promise<number[] | null> {
	const own = words(title);
	if (own.length === 0) return null;
	const listed = (await show.episodes(0)) ?? [];
	// the arc's own number of a chapter aside: TMDB's JoJo specials "Thus Spoke Kishibe Rohan #5:
	// Millionaire Village", "… #2: Mutsukabe Hill", "… #16: At a Confessional", "… #9: The Run"
	const arcOf = (name: string) =>
		name.includes(':') ? words(name.split(':')[0].replace(/\s*#\d+\s*$/, '')) : null;
	const arcs = new Set(
		listed.flatMap((row) => (arcOf(row.name) ? [arcOf(row.name)!.join(' ')] : []))
	);
	const named = [...arcs].filter((arc) => arc === own.join(' '));
	const first = [...arcs].filter((arc) => arc.split(' ')[0] === own[0]);
	const arc = named.length === 1 ? named[0] : first.length === 1 ? first[0] : null;
	if (!arc) return null;
	const run = listed
		.filter((row) => arcOf(row.name)?.join(' ') === arc && !((row.runtime ?? 25) < 5))
		.map((row) => row.episode);
	return run.length >= 2 ? run : null;
}

/** A file's title as `PlacementShow.packFirst` keys it: its name before its numbers, normalized. */
export function packTitle(file: string): string {
	return normalizeTitle(parseName(file.split('/').pop() ?? file).title);
}

/**
 * TMDB's season and episode for an entry's episode: numbered within its cour (`Kashin Tan -
 * 01` is Bleach S2E41), already counted from the show's first cour (`Bleach 2 Sennen
 * Kessen-hen - 46`), or in TVDB's season (`S17E23`).
 * ponytail: a number past the offset is read as already absolute only when the offset is 10
 * or more, a whole cour; an entry that starts two episodes in is counted from its own first.
 */
export function animeNumbers(
	target: AnimeTarget,
	season: number | null,
	episode: number,
	relative = false
): [number, number] {
	// a number past the cour's offset is the show's own count, unless its release counts the cour
	// from 1 (`relative`)
	const counted =
		season !== null && season === target.tvdbSeason && season > 1
			? episode - target.tvdbOffset + target.offset
			: target.offset >= 10 && episode > target.offset && !relative
				? episode
				: episode + target.offset;
	return [target.season, Math.max(counted, 1)];
}

/**
 * TMDB's numbers for a file of a mapped anime show numbered as TVDB numbers it
 * (`Jujutsu.Kaisen.S03E03`, `Oshi.no.Ko.S02E01`): the show's entry for that TVDB season whose
 * offset the episode is past. A season TVDB lacks, of a show TVDB keeps as one season of cours,
 * is the cour by that number (Bookworm's BD remux `S02E01` is TMDB's S1E15).
 */
export function tvdbToTmdb(
	index: AnimeIndex,
	show: number,
	season: number,
	episode: number
): [number, number] | null {
	const all = index.byShow.get(show) ?? [];
	const entries = all.filter((t) => t.season >= 0 && t.tvdbSeason === season);
	if (entries.length === 0) {
		if (season <= 1) return null;
		const cours = all.filter((t) => t.season > 0);
		if (cours.length === 0 || cours.some((t) => t.tvdbSeason !== 1)) return null;
		cours.sort((a, b) => a.tvdbOffset - b.tvdbOffset || a.anidb - b.anidb);
		const cour = cours[season - 1];
		return cour ? [cour.season, episode + cour.offset] : null;
	}
	const past = entries.filter((t) => t.tvdbOffset < episode);
	const target = (past.length ? past : entries).reduce((a, b) =>
		past.length ? (b.tvdbOffset > a.tvdbOffset ? b : a) : b.tvdbOffset < a.tvdbOffset ? b : a
	);
	return [target.season, episode - target.tvdbOffset + target.offset];
}

/**
 * TMDB's numbers for a file of a series TVDB keeps as one season of cours, numbered by its
 * cours instead (`BLEACH.Thousand-Year.Blood.War.S04E01` is the Calamity's first, TMDB's
 * S2E41, TVDB's S17E41): the `season`th cour of the season the release's entry is in, when
 * the episode is within it.
 */
function courNumbers(
	index: AnimeIndex,
	show: number,
	hit: AnimeHit | null,
	season: number,
	episode: number
): [number, number] | null {
	if (!hit || hit.numbered) return null;
	const entry = hit.target;
	if (entry.tmdb !== show || entry.season < 1 || entry.tvdbSeason === null) return null;
	if (entry.tvdbSeason === season) return null;
	const cours = (index.byShow.get(show) ?? [])
		.filter((t) => t.tvdbSeason === entry.tvdbSeason && t.season === entry.season)
		.sort((a, b) => a.tvdbOffset - b.tvdbOffset || a.anidb - b.anidb);
	const [cour, next] = [cours[season - 1], cours[season]];
	if (cours.length < 2 || !cour || (next && episode > next.offset - cour.offset)) return null;
	return [cour.season, cour.offset + episode];
}

/**
 * Whether the index gives a title to entries of two or more of the show's seasons, which makes it the
 * show's own name whatever TMDB calls it: "Boku no Hero Academia" names My Hero Academia's seasons,
 * so SubsPlease's `Boku no Hero Academia - 139` counts through them to S7E1 (fun, 2026-12-24).
 * "Bakemonogatari" names Monogatari's first season alone, and "Pokémon the Series: Black & White" its
 * 14th and 15th, whose numbers are their own.
 */
function namesSeasons(index: AnimeIndex, show: number, title: string): boolean {
	const seasons = (index.titles.get(normalizeTitle(title)) ?? []).flatMap((id) => {
		const target = index.targets.get(id);
		return target?.tmdb === show && target.season > 0 ? [target.season] : [];
	});
	return seasons.includes(1) && new Set(seasons).size > 1;
}

/** Whether the release names the show and then a subtitle: `BLEACH.Thousand-Year.Blood.War` under Bleach is another series of it. */
function namesASubtitle(release: string, show: PlacementShow): boolean {
	const title = normalizeTitle(parseName(release).title);
	return show.names.some((name) => {
		const named = normalizeTitle(name);
		return named !== '' && title !== named && title.startsWith(`${named} `);
	});
}

const SEASON_EPISODE = /s\d{1,2}[\s._-]*e\d{1,3}/i;
/** Whether a file is titled the show's name and then its own episode number (`S02E22.Sub.Bleach.22`). */
function countsTheShow(file: string, show: PlacementShow, episode: number): boolean {
	const code = SEASON_EPISODE.exec(file);
	if (!code) return false;
	const rest = words(file.slice(code.index + code[0].length));
	if (rest[0] === 'sub' || rest[0] === 'dub') rest.shift();
	return show.names.some((name) => {
		const named = words(name);
		const count = rest[named.length] ?? '';
		return (
			named.length > 0 &&
			named.every((word, n) => rest[n] === word) &&
			/^\d+$/.test(count) &&
			Number(count) === episode
		);
	});
}

/** A name without the group hyphened before the show's own: `Feibanyama-Bleach_Thousand_Year_Blood_War_S01E44` is Bleach's. */
function ungrouped(name: string, show: PlacementShow): string {
	const rest = /^[^\s._\-[(]+-(?=\S)/.exec(name) ? name.slice(name.indexOf('-') + 1) : null;
	if (!rest) return name;
	const title = normalizeTitle(parseName(rest).title);
	return show.names.some((n) => {
		const named = normalizeTitle(n);
		return named !== '' && (title === named || title.startsWith(`${named} `));
	})
		? rest
		: name;
}

/**
 * Where a show's file goes on TMDB, by the first rule that lands on an episode TMDB lists,
 * or null. `anime` is null when the index could not be loaded; `imdb` when the show has no
 * IMDb id. A file naming the show's running number beside its season and episode is placed
 * only where TMDB's count reaches that number: `Détective Conan S11E01 - 286`, numbered in
 * the French dub's seasons, is IMDb's S11E01 (TMDB's S1E271) by its first two numbers.
 */
export async function placeFile(
	show: PlacementShow,
	anime: AnimeIndex | null,
	release: string,
	path: string,
	numbers: FileNumbers,
	imdb: ImdbLookup | null,
	byTitle = true
): Promise<Placement | null> {
	const found = await placeCounted(show, anime, release, path, numbers, imdb, byTitle);
	return found && show.parts ? withPart(show, numbers, found) : found;
}

/**
 * The part of TMDB's episode a placed file is: the one its name says (`Lost.S01E24.Part.2`, the
 * second half of TMDB's "Exodus (2)"), unless TMDB titles the episode so (Twin Peaks' S3E2 "Part
 * 2"); else the one TVDB's list makes it, where it lands on that episode.
 */
async function withPart(
	show: PlacementShow,
	numbers: FileNumbers,
	found: Placement
): Promise<Placement> {
	if (numbers.end !== null || found.episodeEnd !== null) return found;
	if (numbers.part !== undefined) {
		const name = (await show.episodes(found.season))?.find(
			(row) => row.episode === found.episode
		)?.name;
		return words(name ?? '').join(' ') === `part ${numbers.part}`
			? found
			: { ...found, part: numbers.part };
	}
	const aligned =
		numbers.season === null ? undefined : await show.aligned?.(numbers.season, numbers.episode);
	return aligned?.part && aligned.season === found.season && aligned.episode === found.episode
		? { ...found, part: aligned.part }
		: found;
}

/**
 * The special a file numbered in a season's run is titled as, where TMDB titles several of the show's
 * specials so: the one aired in that season's run. Would I Lie to You?'s `S08E08.At.Christmas` aired
 * 2014-12-22, between S8E7 and S8E8 (2015-01-08), and is S0E3, one of fourteen named "At Christmas";
 * by its numbers it was S8E8 "Adrian Chiles, Seann Walsh…" (fun, 2026-12-25).
 */
async function seasonsSpecial(
	show: PlacementShow,
	season: number,
	title: string,
	file: string
): Promise<number | null> {
	// a part's or an episode's label is no title
	if (
		title.split(' ').length < 2 ||
		/^(?:part|pt|episode|ep|chapter|volume|vol) \w+$/.test(title)
	)
		return null;
	const has = (n: number) => show.seasons.some((row) => row.season === n);
	if (!has(0) || !has(season)) return null;
	const named = (row: { name: string }) => words(row.name).join(' ') === title;
	const alike = ((await show.episodes(0)) ?? []).filter(named);
	if (alike.length < 2) return null;
	const listed = (await show.episodes(season)) ?? [];
	if (listed.some(named)) return null;
	const days = listed.flatMap((row) => row.airDate ?? []).sort();
	// (the year the file writes after its numbers, `S08E08.At.Christmas.2015`, is the special's)
	const year = /e\d{1,3}\b.*?\b((?:19|20)\d\d)\b(?!p)/i.exec(file.replace(/[._]/g, ' '))?.[1];
	const during = alike.filter(
		(row) =>
			row.airDate &&
			(year
				? row.airDate.startsWith(year)
				: row.airDate > days[0] && row.airDate < days[days.length - 1])
	);
	return during.length === 1 ? during[0].episode : null;
}

async function placeCounted(
	show: PlacementShow,
	anime: AnimeIndex | null,
	release: string,
	path: string,
	numbers: FileNumbers,
	imdb: ImdbLookup | null,
	byTitle: boolean
): Promise<Placement | null> {
	const found = await placeByRules(show, anime, release, path, numbers, imdb, byTitle);
	// a number TMDB titles the episode with is its title, not a running count: Earth's Mightiest
	// Heroes' `S01 E15 - 459` is TMDB's S1E15 "459", Family Guy's `S07E12 - 420` its S7E12 "420"
	if (!found || numbers.running === undefined || found.season < 1 || found.titled) return found;
	// and one TMDB titles it with alone, a year its title reader cuts as a tag: Parks and Recreation's
	// `S07E01 - 2017` is S7E1 "2017"
	const name = (await show.episodes(found.season))?.find(
		(row) => row.episode === found.episode
	)?.name;
	if (name !== undefined && words(name).join(' ') === String(numbers.running)) return found;
	return (await countOf(show, found)) === numbers.running ? found : null;
}

/** An episode's place in the show's run, counted through TMDB's numbered seasons. */
async function countOf(show: PlacementShow, found: Placement): Promise<number> {
	const before = show.seasons
		.filter((row) => row.season > 0 && row.season < found.season)
		.reduce((sum, row) => sum + row.episodes, 0);
	const listed = await show.episodes(found.season);
	const nth = listed
		? listed.findIndex((row) => row.episode === found.episode) + 1
		: found.episode;
	return before + nth;
}

async function placeByRules(
	show: PlacementShow,
	anime: AnimeIndex | null,
	release: string,
	path: string,
	numbers: FileNumbers,
	imdb: ImdbLookup | null,
	byTitle: boolean
): Promise<Placement | null> {
	// a range's end that is the number a title begins with, where a title of the season begins with it
	// too, is the title's: The Simpsons' `S07E21 - 22 Short Films About Springfield` is S7E21 alone,
	// Hell's Kitchen's `S12E01 - 20 Chefs Compete` S12E1
	const lead = numbers.end === null ? '' : `${numbers.end} `;
	if (
		lead &&
		numbers.season !== null &&
		titleOf(path.split('/').pop() ?? path, numbers)?.whole.startsWith(lead) &&
		((await show.episodes(numbers.season)) ?? []).some((row) =>
			words(row.name).join(' ').startsWith(lead)
		)
	)
		numbers = { ...numbers, end: null };
	const counts = new Map(show.seasons.map((row) => [row.season, row.episodes]));
	const fits = async (season: number, episode: number) => {
		if (!counts.has(season) || episode < 0) return false;
		const listed = await show.episodes(season);
		return listed
			? listed.some((row) => row.episode === episode)
			: episode >= 1 && episode <= counts.get(season)!;
	};
	const { season, episode } = numbers;
	const span = numbers.end === null ? 0 : numbers.end - episode;
	const placed = async (at: [number, number], how: PlacementRule): Promise<Placement | null> => {
		if (!(await fits(at[0], at[1]))) return null;
		const end = span > 0 && (await fits(at[0], at[1] + span)) ? at[1] + span : null;
		// an anime rule that lands where the name already said is the name's own numbering
		const own = how === 'anime' && at[0] === season && at[1] === episode;
		return { season: at[0], episode: at[1], episodeEnd: end, how: own ? 'tmdb' : how };
	};
	const file = path.split('/').pop() ?? path;
	const mapped = anime?.byShow.has(show.tmdbId) ? await onAirDates(show, anime) : null;

	// a spin-off of the show TMDB keeps among its specials by name and number: `The QI Quickies - s05e01
	// - Engineering` is QI's S0E47 "QI Quickies - E01 Engineering", not S5E1 "Engineering"
	const spun = await spinOffSpecial(show, numbers, file);
	if (spun) {
		const found = await placed(spun, 'tmdb');
		if (found) return { ...found, titled: true };
	}
	// a file's own title outranks its numbers: Firefly's DVD-ordered `S01E01.Serenity` is TMDB's S1E11
	const titledAt = byTitle ? await byName(show, numbers, file, release) : null;
	// the part a title names of an episode TMDB lists whole: Family Ties' `S05E19 (A Battle of the Sexes
	// - Pt2)` is the second part of S5E19 "Battle of the Sexes"
	const marked =
		titledAt && !titledAt[2]
			? / (?:part|pt) (\d{1,2})$/.exec(titleOf(file, numbers)?.whole ?? '')
			: null;
	const list = marked ? ((await show.episodes(titledAt![0])) ?? []) : [];
	const whole = list.find((row) => row.episode === titledAt![1]);
	const held = whole && !PART.test(words(whole.name).join(' ')) ? heldParts(list, whole) : 0;
	// a later part only for a caller that reads `part`: one that does not files it as a copy
	const part =
		titledAt?.[3] ?? (marked && Number(marked[1]) <= held ? Number(marked[1]) : undefined);
	if (part && part > 1 && !show.parts) return null;
	const named = titledAt && (await placed([titledAt[0], titledAt[1]], 'tmdb'));
	// the show's running number between the code and the title, where the file's numbers land on
	// that very count and on an episode whose title the file's begins: `S06E05 - 114 - Reunion Ichigo
	// and Rukia` is Bleach's 114th, "Reunion, Ichigo and Rukia and Soul Reapers", not S1E41 "Reunion,
	// Ichigo and Rukia". A title that names another episode outright still outranks the numbers
	const between = named ? Number(/\d{3}/.exec(TITLED_RUNNING.exec(file)?.[0] ?? '')?.[0]) : 0;
	if (named && between > 0 && (await countOf(show, named)) !== between) {
		const numbered = await placeByRules(show, anime, release, path, numbers, imdb, false);
		const there =
			numbered &&
			(await show.episodes(numbered.season))?.find((row) => row.episode === numbered.episode);
		const begun = titleOf(file, numbers)?.whole;
		if (
			numbered &&
			there &&
			begun &&
			words(there.name).join(' ').startsWith(`${begun} `) &&
			(await countOf(show, numbered)) === between
		)
			return numbered;
	}
	// a double its numbers stretch over two episodes is the one its title names where TVDB's halves both
	// lie on it: SiQ's `The.Office.S06E04-E05.Niagara` is TMDB's S6E4 alone, its S6E5 being "Mafia"
	const halves =
		named &&
		named.episodeEnd &&
		!titledAt[2] &&
		show.aligned &&
		season !== null &&
		season < 1900
			? await Promise.all([show.aligned(season, episode), show.aligned(season, numbers.end!)])
			: [];
	const merged =
		halves.length > 0 &&
		halves.every((half) => half?.season === named!.season && half.episode === named!.episode);
	if (named)
		return {
			...named,
			...(merged ? { episodeEnd: null } : {}),
			...(titledAt[2] ? { episodeEnd: titledAt[2], titledRun: true as const } : {}),
			...(part && show.parts ? { part } : {}),
			titled: true,
		};
	if (numbers.titledOnly) return null;
	if (byTitle && season !== null && season > 0 && numbers.end === null) {
		const special = await seasonsSpecial(
			show,
			season,
			titleOf(file, numbers)?.whole ?? '',
			file
		);
		const found = special && (await placed([0, special], 'tmdb'));
		if (found) return { ...found, titled: true };
	}
	// two segments' titles a file glues together, each one of TMDB's: the first's episode, unless the
	// one at the file's number is either (`S12E03.FarmerBob.Gary.Spot` is SpongeBob's S11E48
	// "FarmerBob", not S12E3 "The Krusty Slammer")
	if (byTitle && season !== null) {
		const glued = await gluedSegments(show, numbers, file);
		if (glued) {
			const found = await placed(glued, 'tmdb');
			if (found) return { ...found, titled: true };
		}
	}
	// a season TMDB titles by roman numerals alone: the file's title opening with one is the episode of
	// that name, or none where none is (`Samurai.Jack.S01E04.IV.Jack.the.Woolies…` is S1E2 "IV", and
	// `S01E02.II.…` no S1E2, TMDB keeping I-III as "The Trilogy")
	if (byTitle && season !== null) {
		const roman = await romanTitled(show, numbers, file);
		// unless TVDB's episode at its numbers is a part of TMDB's: `S01E02.II.The.Samurai.Called.Jack`
		// is part 2 of "The Trilogy" (`alignTvdb`), placed as such below
		const parted =
			roman === false &&
			numbers.end === null &&
			numbers.part === undefined &&
			Boolean((await show.aligned?.(season, numbers.episode))?.part);
		if (roman === false && !parted) return null;
		if (roman) {
			// a later part only for a caller that reads `part`
			if ((roman[2] ?? 1) > 1 && !show.parts) return null;
			const found = await placed([roman[0], roman[1]], 'tmdb');
			if (found)
				return {
					...found,
					titled: true,
					// (both halves in one file are that one episode)
					...(roman[1] !== episode ? { episodeEnd: null } : {}),
					...(roman[2] && show.parts ? { part: roman[2] } : {}),
				};
		}
	}

	// the show's name and the episode's own number where a title would be: the show's running
	// number under another numbering's season. Hulu's `BLEACH.S02E22.Sub.Bleach.22` is Bleach's
	// 22nd episode, TVDB's season 2, and not TMDB's S2E22
	if (
		season !== null &&
		season > 1 &&
		numbers.end === null &&
		countsTheShow(file, show, episode)
	) {
		const found = await absolute(show, null, episode, Boolean(mapped), placed);
		if (found) return found;
	}

	// a dub's own seasons are TMDB's only through its Dub Order: Medabots' English dub season 3
	// is TMDB's season 2 (Damashii), its season 2 episodes TMDB files out of order in season 1
	if (show.dubOrder && season !== null && season > 0) {
		const dub = await show.dubOrder(season, episode);
		const found = dub && (await placed(dub, 'dub'));
		if (found) return found;
	}
	// a pack numbered in one of the show's episode groups (`Futurama HD PL`'s "Digital Order")
	if (show.packOrder && season !== null && season > 0) {
		const ordered = await show.packOrder(season, episode);
		if (ordered === false) return null;
		// a later part only for a caller that reads `part`: one that does not files it as a copy
		const part = ordered?.[2];
		if (part && part > 1 && !show.parts) return null;
		const found = ordered && (await placed([ordered[0], ordered[1]], 'group'));
		if (found) return part && show.parts ? { ...found, part } : found;
	}

	// a release numbered in the run of episodes TMDB names after it (smol's Monogatari arcs)
	if (show.namedRun && season !== null) {
		const named = await show.namedRun(season, episode);
		const found = named && (await placed(named, 'tmdb'));
		if (found) return found;
	}

	// a fansub name its title maps; otherwise the name's numbers are its own (scene) ones
	let scene = true;
	// whether the number may be counted through the show's seasons (`absolute`)
	let counted = true;
	// or a scene name that titles the show and then one of its series, which the index knows as
	// a cour: `Bleach.Thousand.Year.Blood.War.S01E43` is that series' 43rd, TMDB's S2E43; or a file
	// that does where its release names no entry, misspelling the show: `Jojo Bizzare Adventure Part 6
	// Stone's Ocean` holds `JoJo's Bizarre Adventure STONE OCEAN  Episode 13`, Stone Ocean's 13th, not
	// the show's. A release that names one is that entry's (`Monogatari (season1-4+SP+Movie)` is
	// Bakemonogatari's), and its `Monogatari Series - 05` no episode of it.
	const [ownRelease, ownFile] = [ungrouped(release, show), ungrouped(file, show)];
	// or a scene name numbering an entry whose title ends in a number: the German `Digimon.Adventure.02.
	// E45.Das.Tor.zur.Finsternis` is Digimon Adventure 02's 45th, TMDB's S2E45, not the show's own 45th.
	// A count, so that IMDb's own list of the series still outranks it where it is whole (IMDb listed 15
	// of the 50 on 2026-12-25, renumbered to season 2)
	const sequel =
		mapped && season === null
			? /^(.+?[\s._]\d{1,2})[\s._]+E0*(\d{1,3})(?!\d)/i.exec(ownRelease)
			: null;
	const entry = sequel && Number(sequel[2]) === episode && findTitle(mapped!, sequel[1]);
	if (entry && entry.tmdb === show.tmdbId && entry.season > 0) {
		const at = animeNumbers(entry, null, episode);
		const found =
			!(await airsElsewhere(show, entry, at, season, episode)) &&
			(await placed(at, 'absolute'));
		if (found) return found;
	}
	// or names an entry of the show other than its pack's: `Monogatari (season1-4+SP+Movie)`'s
	// `Hanamonogatari - 01_[720x400p]`
	const packEntry = mapped && lookup(mapped, ownRelease);
	const fileEntry = mapped && lookup(mapped, ownFile);
	const otherEntry = Boolean(
		season === null &&
		packEntry &&
		fileEntry?.numbered &&
		fileEntry.target.tmdb === show.tmdbId &&
		fileEntry.target.anidb !== packEntry.target.anidb &&
		normalizeTitle(parseName(ownFile).title) &&
		!normalizeTitle(parseName(ownRelease).title).startsWith(
			normalizeTitle(parseName(ownFile).title)
		)
	);
	// or names an entry of the show by a number past every episode TMDB lists in the entry's season, which
	// only the index can place: `Monogatari (season1-4+SP+Movie)`'s `Bakemonogatari - 13_[SP]` is the
	// special TMDB keeps as S0E2 (fun, 2026-12-19)
	const pastEntry = Boolean(
		season === null &&
		fileEntry?.numbered &&
		fileEntry.target.tmdb === show.tmdbId &&
		fileEntry.target.season > 0 &&
		episode + fileEntry.target.offset > (counts.get(fileEntry.target.season) ?? Infinity)
	);
	if (
		mapped &&
		!numbers.seasonNamed &&
		(fansubShaped(release) ||
			fansubShaped(file) ||
			otherEntry ||
			pastEntry ||
			namesASubtitle(ownRelease, show) ||
			(namesASubtitle(ownFile, show) && !lookup(mapped, ownRelease)))
	) {
		// an entry of this show the file names over another its pack names, of this show or not: Anime
		// Time's JoJo pack names the 1993 OVA, and its `Thus Spoke Kishibe Rohan - 01` is the OVA TMDB
		// lists among JoJo's specials, S0E1 "Thus Spoke Kishibe Rohan #5: Millionaire Village"
		const hit = otherEntry ? fileEntry : lookupAnime(mapped, ownRelease, ownFile);
		// A fansub cour whose numbers TMDB does not list is not counted through the show when
		// its title found a special or a later cour: `[Holomux] Gintama° Love Potion Arc 01` is
		// an OVA the dataset files as a special TMDB no longer lists, not Gintama's first episode.
		// Nor is a title the index does not know, of a show the dataset files cour by cour in
		// several TMDB seasons: `[Some-Stuffs] Pocket Monsters - Aim to be a Pokémon Master 10`
		// is a series of its own, numbered from its own first, not Pokémon's tenth episode.
		// unless its number runs past every episode of the cour's season, which no cour's own number
		// does: [DB]'s `Gintama (2017)_-_317_` counts the show's run to TMDB's S8E1, though its year
		// names Gintama. (2017), TMDB's 13-episode season 9
		const past =
			hit?.numbered &&
			hit.target.tmdb === show.tmdbId &&
			hit.target.season > 0 &&
			season === null &&
			episode > (counts.get(hit.target.season) ?? Infinity);
		counted = hit
			? past ||
				!(
					hit.numbered &&
					(hit.target.season === 0 || hit.target.season > 1 || hit.target.offset > 0)
				)
			: new Set(
					mapped.byShow.get(show.tmdbId)!.flatMap((t) => (t.season > 0 ? [t.season] : []))
				).size < 2;
		// a pack titled by the show itself whose scene-numbered file names a later season TMDB lists is
		// that season's, not the packer's own count of the show's first entry: `[Okay-Subs] Fate Zero`'s
		// `FateZero (2011) - s02e01` is TMDB's S2E1, though AniDB keeps the second cour on TVDB's season 1
		// as is one whose season holds as many episodes as TMDB's of that number: Exiled-Destiny's
		// `Monster Farm` `s02e01`-`s02e22` are Monster Rancher's S2, though the dataset files the second
		// Japanese series on TMDB's season 3
		const sized =
			season !== null &&
			(show.packSeasons?.get(season) ?? 0) >= 4 &&
			show.packSeasons?.get(season) === counts.get(season);
		const laterListed =
			hit?.numbered &&
			season !== null &&
			season > 1 &&
			season !== hit.target.tvdbSeason &&
			hit.target.season > 0 &&
			namedEpisodes(file).size > 0 &&
			((hit.target.season < season &&
				show.names.some(
					(name) => normalizeTitle(name) === normalizeTitle(parseName(ownRelease).title)
				)) ||
				sized) &&
			(await fits(season, episode));
		if (hit?.numbered && hit.target.tmdb === show.tmdbId && !laterListed) {
			scene = false;
			// an entry the dataset files among the specials with no offset is its run TMDB titles there:
			// `[MTBB] Hanamonogatari - 01v2` is Monogatari's S0E13 "Hanamonogatari: Suruga Devil (1)"
			const arc =
				hit.target.season === 0 && hit.target.offset === 0 && season === null
					? await specialsRun(show, parseName(ownFile).title)
					: null;
			if (arc && episode <= arc.length) {
				const found = await placed([0, arc[episode - 1]], 'anime');
				if (found) return found;
			}
			// a cour its release counts from its own first episode stays counted so past the cour's
			// offset: Erai-raws' `Spy x Family Part 2 - 01` to `- 13` are TMDB's S1E13-E25, and its
			// `- 13` is not the show's thirteenth (fun, 2026-12-19)
			const relative =
				season === null &&
				(show.packFirst?.get(packTitle(file)) ?? Infinity) <= hit.target.offset &&
				episode + hit.target.offset <= (counts.get(hit.target.season) ?? 0);
			const numbered = animeNumbers(hit.target, season, episode, relative);
			// the dataset's TMDB season for an entry, where TMDB airs it years from TVDB's day for the
			// entry's episode, is another series TMDB numbered there since: it files Owarimonogatari's
			// 2nd Season (2017) on Monogatari's season 5, which TMDB gives Off & Monster Season (2024),
			// keeping the 2nd Season among its specials, "Owarimonogatari: Mayoi Hell (1)" on (fun,
			// 2026-12-19); its run there by the entry's title, else nothing
			if (await airsElsewhere(show, hit.target, numbered, season, episode)) {
				const run = await specialsRun(show, parseName(ownFile).title);
				const found =
					run && episode <= run.length && (await placed([0, run[episode - 1]], 'anime'));
				if (found) return found;
				return null;
			}
			const found = await placed(numbered, 'anime');
			if (found) return found;
			const special = await specialOfTvdbDay(show, hit.target, season, episode);
			if (special) {
				const found = await placed([0, special], 'anime');
				if (found) return found;
			}
		}
	}
	// a pack named for TVDB's season whose files number the season TMDB keeps it as: `Season 17`'s
	// `Bleach (2004) - s02e01` is TMDB's S2E1, which is TVDB's S17E1, and not TVDB's S2E1
	if (mapped && season !== null && season > 0 && !numbers.borrowed) {
		const pack = releaseSeason(release);
		const there =
			pack !== null && pack !== season
				? tvdbToTmdb(mapped, show.tmdbId, pack, episode)
				: null;
		const found =
			there?.[0] === season && there[1] === episode && (await placed(there, 'tmdb'));
		if (found) return found;
	}
	if (mapped && scene && season !== null && season > 0) {
		const tvdb =
			tvdbToTmdb(mapped, show.tmdbId, season, episode) ??
			courNumbers(mapped, show.tmdbId, lookupAnime(mapped, release, file), season, episode);
		// the index's season at the file's own numbers is no answer where TVDB's list pairs that episode
		// with another of TMDB's (below): Full Metal Panic!'s TVDB S2E3 "Summer Illusion of Steel" is
		// TMDB's S2E2, TMDB joining TVDB's first two into one (fun, 2026-12-19)
		const own = tvdb?.[0] === season && tvdb[1] === episode;
		const paired =
			own && numbers.end === null && numbers.part === undefined
				? await show.aligned?.(season, episode)
				: undefined;
		const found = paired === undefined && tvdb && (await placed(tvdb, 'anime'));
		if (found) return found;
	}
	if (season !== null) {
		// a release numbers as TVDB does, which may list the season otherwise than TMDB: Lost's
		// S04E14 is the second half of TMDB's S4E13. A part the name says is TMDB's numbering,
		// and a season numbered by its year is `ofYear`'s, whose releases disagree with TVDB's.
		// A multi-episode file spans TMDB's episodes from its first number's to its last's: HiQVE's
		// The Office `S04E18E19`, TVDB's two halves of "Goodbye, Toby", is TMDB's one S4E14
		if (show.aligned && numbers.end !== null && numbers.part === undefined && season < 1900) {
			const [first, last] = await Promise.all([
				show.aligned(season, episode),
				show.aligned(season, numbers.end),
			]);
			const end = last ? (last.episodeEnd ?? last.episode) : 0;
			if (
				first &&
				last &&
				first.season === last.season &&
				end >= first.episode &&
				(first.season !== season || first.episode !== episode || end !== numbers.end) &&
				(await fits(first.season, end))
			) {
				const found = await placed([first.season, first.episode], 'aligned');
				if (found) return { ...found, episodeEnd: end > first.episode ? end : null };
			}
		}
		// nor a number TMDB lists itself in a season it numbers by the show's running count: Coalgirls'
		// Hunter x Hunter `s02e63` is TMDB's S2E63 (its S2 lists E63-E136), not TVDB's S2E63, TMDB's S2E121
		const running = ((await show.episodes(season)) ?? []) as { episode: number }[];
		const counted =
			running.length > 0 &&
			running[0].episode > 1 &&
			running.some((row) => row.episode === episode);
		const aligned =
			show.aligned &&
			!counted &&
			numbers.part === undefined &&
			numbers.end === null &&
			season < 1900
				? await show.aligned(season, episode)
				: undefined;
		// a later part only for a caller that reads `part`: one that does not files it as a copy
		if (aligned === null || (aligned && (aligned.part ?? 1) > 1 && !show.parts)) return null;
		// nor onto another segment than the file's title names: Richie Rich's `S04E06 - The Snowman
		// Cometh Zillion Dollar Adventures`, TVDB's S4E6 "The Ends of the Earth", is not part 2 of
		// S4E3 "The Snowman Cometh / The Ends of the Earth"
		const segments =
			aligned?.part && byTitle
				? ((await show.episodes(aligned.season))
						?.find((row) => row.episode === aligned.episode)
						?.name.split(' / ') ?? [])
				: [];
		const titled = segments.length > 1 ? titleOf(file, numbers) : null;
		if (
			titled &&
			!agrees(titled, segments[aligned!.part! - 1] ?? '') &&
			segments.some((name) => agrees(titled, name))
		)
			return null;
		// or onto a later part of TMDB's episode at its own numbers: Samurai Jack's `S01E02.II.The.Samurai.
		// Called.Jack` is part 2 of TMDB's S1E1 "The Trilogy"
		// nor to another season for a file titled as neither TVDB nor TMDB titles that episode, where TMDB
		// lists its numbers untitled: Happy Tree Friends' `S05E01 - The Wrong Side of the Tracks` is TMDB's
		// S5E1 "Episode 1", not TVDB's S5E1 "Still Alive: An Inconvenient Tooth", TMDB's S10E3
		const otherwise =
			aligned &&
			byTitle &&
			aligned.season !== season &&
			/^Episode \d+$/.test(
				((await show.episodes(season)) ?? []).find((row) => row.episode === episode)
					?.name ?? ''
			)
				? titleOf(file, numbers)
				: null;
		const theirNames = otherwise
			? [
					((await show.episodes(aligned!.season)) ?? []).find(
						(row) => row.episode === aligned!.episode
					)?.name,
					((await show.tvdbListed?.()) ?? []).find(
						(row) => row.season === season && row.episode === episode
					)?.name,
				].filter((name): name is string => Boolean(name))
			: [];
		const told = otherwise?.whole.split(' ').filter((word) => word.length > 3) ?? [];
		const elsewhere =
			theirNames.length === 2 &&
			told.length > 0 &&
			!theirNames.some((name) => words(name).some((word) => told.includes(word)));
		if (
			aligned &&
			!elsewhere &&
			(aligned.season !== season ||
				aligned.episode !== episode ||
				aligned.episodeEnd !== null ||
				(aligned.part ?? 1) > 1)
		) {
			const found = await placed([aligned.season, aligned.episode], 'aligned');
			if (found) return { ...found, episodeEnd: aligned.episodeEnd };
		}
		// a file of TVDB's episodes that are every part of one of TMDB's: Freakazoid's
		// `S01E14-E15-E16-E17-E18` is TMDB's S1E5, which TVDB lists as five segments
		if (show.aligned && numbers.part === undefined && numbers.end !== null && season < 1900) {
			const [first, last, next] = await Promise.all(
				[episode, numbers.end, numbers.end + 1].map((n) => show.aligned!(season, n))
			);
			const same = (x?: AlignedEpisode | null, y?: AlignedEpisode | null) =>
				Boolean(x && y && x.season === y.season && x.episode === y.episode);
			if (
				first?.part === 1 &&
				same(first, last) &&
				last!.part === numbers.end - episode + 1 &&
				!same(last, next)
			) {
				const found = await placed([first.season, first.episode], 'aligned');
				if (found) return { ...found, episodeEnd: null };
			}
		}
		// never onto another part than the one the file's title names: Family Ties' `S05E13 (Oh, Brother -
		// Pt2)` is not S5E13 "O'Brother (1)"; a file of several parts names them all (Seinfeld's
		// `S07E14E15.The.Cadillac.Part.1.and.Part.2` is S7E14 "The Cadillac (1)" on)
		const whole = (byTitle && titleOf(file, numbers)?.whole) || '';
		const own = / (?:part|pt) (\d{1,2})$/.test(whole)
			? [...whole.matchAll(/ (?:part|pt) (\d{1,2})(?= |$)/g)].map((m) => m[1])
			: [];
		const there =
			own.length > 0 &&
			(await show.episodes(season))?.find((row) => row.episode === episode)?.name;
		const theirs =
			there &&
			(/\((\d{1,2})\)\s*$/.exec(there)?.[1] ??
				/ part (\d{1,2})$/.exec(words(there).join(' '))?.[1]);
		const named =
			theirs && !own.includes(theirs) ? null : await placed([season, episode], 'tmdb');
		if (named) return named;
		if (season >= 1900) {
			const year = await ofYear(show, season, file);
			const found = year && (await placed(year, 'tmdb'));
			if (found) return found;
		}
		// A file's title must agree with the episode IMDb's numbers lead to inside a season TMDB
		// has (`Friends.S06E24.The.One.with.the.Proposal.Part.1` is TMDB's S6E23); an untitled
		// one is checked against its release's other files by `keepImdbOrder`.
		if (imdb && !namesASubtitle(release, show)) {
			const title = counts.has(season) ? titleOf(file, numbers) : null;
			const found = await imdb(season, episode);
			const name =
				found && title
					? (await show.episodes(found[0]))?.find((row) => row.episode === found[1])?.name
					: null;
			const answer =
				found && (!title || (name && agrees(title, name))) && (await placed(found, 'imdb'));
			if (answer) return answer;
		}
		// TMDB numbers One Piece's seasons by absolute episode (S23 is 1156-1180) where TVDB and
		// Crunchyroll count each from 1, and start S22 three episodes sooner: the show's TVDB
		// Order group makes `One.Piece.1999.S23E25` TMDB's S23E1180
		const tvdb = show.tvdbOrder && (await show.tvdbOrder(season, episode));
		const ordered = tvdb && (await placed(tvdb, 'tvdb'));
		if (ordered) return ordered;
	}
	// a number TMDB titles an episode with: Sesame Street's `Episode 3815 - Oscar's trash sale` is
	// its S30E30 "Oscar's Trash Sale (3815)", by production number
	if (season === null && episode >= 100) {
		const code = new RegExp(`\\(0*${episode}\\)\\s*$`);
		const lists = await Promise.all(
			show.seasons
				.filter((row) => row.season > 0)
				.map(async (row) =>
					((await show.episodes(row.season)) ?? []).map((item) => ({
						...item,
						season: row.season,
					}))
				)
		);
		const coded = lists.flat().filter((item) => code.test(item.name));
		const found =
			coded.length === 1 && (await placed([coded[0].season, coded[0].episode], 'tmdb'));
		if (found) return found;
	}
	// a bare number of a release titled the show and then one of its seasons is that season's
	if (season === null && show.subtitled) {
		const named = await show.subtitled();
		const found = named !== null && (await placed([named, episode], 'tmdb'));
		if (found) return found;
	}
	// a file named for an entry of the show other than the show itself numbers that entry alone:
	// `Monogatari (season1-4+SP+Movie)`'s `Bakemonogatari - 13_[SP]` is past Bakemonogatari's twelve,
	// and no Nisemonogatari episode
	const entryAlone =
		season === null &&
		fileEntry?.numbered &&
		fileEntry.target.tmdb === show.tmdbId &&
		fileEntry.target.season > 0 &&
		episode > (counts.get(fileEntry.target.season) ?? Infinity) &&
		!namesSeasons(mapped!, show.tmdbId, parseName(ownFile).title) &&
		!show.names.some(
			(name) => normalizeTitle(name) === normalizeTitle(parseName(ownFile).title)
		);
	const found =
		counted && !numbers.fromStart && !entryAlone
			? await absolute(show, season, episode, Boolean(mapped), placed)
			: null;
	if (found || mapped || season !== 1 || !show.continuous) return found;
	// a show's season 1 number past TMDB's season 1, which `absolute` counts through only for an anime,
	// counted on through the show's absolute episode group
	const at = episode > (counts.get(1) ?? Infinity) ? await show.continuous(episode) : null;
	return at && placed(at, 'group');
}

/**
 * TMDB's episode for a year-numbered one (`MythBusters.S2004E18.Exploding.House`, TVDB's
 * numbering) by the title after the number, among the episodes TMDB lists as aired that
 * year: TMDB numbers MythBusters' seasons 1 to 16, and releases disagree about TVDB's year
 * numbers (`2005x21` is Escape Slide Parachute in one, MythBusters Revisited in another).
 */
async function ofYear(
	show: PlacementShow,
	year: number,
	file: string
): Promise<[number, number] | null> {
	const token = YEAR_EPISODE.exec(file);
	if (!token) return null;
	const aired = show.seasons.filter((row) => {
		const started = Number(row.airDate?.slice(0, 4));
		// specials too: TVDB's year holds the ones TMDB files as season 0
		return row.season === 0 || started === year || started === year - 1;
	});
	const lists = await Promise.all(aired.map((row) => show.episodes(row.season)));
	// the title without the show's name before it: `2016e11.MythBusters - The Reunion` is "Reunion"
	const names = show.names.map((name) => words(name).join(' '));
	const own = (text: string) => {
		const name = names.find((name) => text === name || text.startsWith(`${name} `));
		return name ? text.slice(name.length).trim() : text;
	};
	const titleAt = (raw: string) => {
		const title = titleText(raw);
		const whole = title && own(title.whole);
		return whole ? { whole, first: own(title!.first) || whole } : null;
	};
	const rest = file.slice(token.index + token[0].length);
	const title = titleAt(rest);
	if (!title) return null;
	const candidates = aired.flatMap((row, n) =>
		(lists[n] ?? [])
			.filter((item) => item.airDate?.startsWith(String(year)))
			.map((item) => ({ ...item, season: row.season }))
	);
	// else by the first of the myths a file is titled by (`S2004E01.Explosive.Decompression,.Frog.
	// Giggin',.Rear.Axle` is "Explosive Decompression"), else the one episode of the year whose title
	// holds the file's (`2004x17.Christmas.Special` is "Viewers-Choice/Christmas Special")
	const first = rest.includes(',') ? titleAt(rest.split(',')[0]) : null;
	const bare = (text: string) => ` ${text.replace(PART, '')} `;
	const holding = candidates.filter((item) =>
		[title.whole, title.first].some(
			(text) =>
				text.replace(/ /g, '').length >= 3 &&
				bare(words(item.name).join(' ')).includes(bare(text))
		)
	);
	const found =
		titled(title, candidates) ??
		(first && titled(first, candidates)) ??
		(holding.length === 1 ? holding[0] : null) ??
		(await airedAsTvdbTitles(show, year, title, first, own, candidates));
	return found ? [found.season, found.episode] : null;
}

/**
 * The one episode TMDB aired the day TVDB aired the episode of that year, or the special, titled
 * as the file is: the packs title TVDB's year seasons as TVDB does, TMDB otherwise (`2011x01 -
 * Mission Impossible Face Off` is TVDB's, aired 2011-04-06, TMDB's S9E1 "Mission Impossible Mask";
 * `2015x01 - The Simpsons Special` its S13E1 "The Simpsons: D'oh!"), and a plural as one
 * (`2005x02 - Ultimate Mythbuster` is TVDB's "Ultimate MythBusters").
 */
async function airedAsTvdbTitles<T extends { airDate: string | null }>(
	show: PlacementShow,
	year: number,
	title: { whole: string; first: string },
	first: { whole: string; first: string } | null,
	own: (text: string) => string,
	candidates: T[]
): Promise<T | null> {
	const tvdb = ((await show.tvdbListed?.()) ?? [])
		.filter((row) => row.season === year || row.season === 0)
		.map((row) => ({ ...row, name: own(words(row.name).join(' ')) }));
	const one = (text: string) => text.replace(/(?<=\p{L}{3})s(?= |$)/gu, '');
	// by whole titles, never a part TVDB numbers that the file does not: `2007e23 Pirates Special
	// (2)` is no "Pirate Special" (2007x02)
	const whole = (text: string) => ({ whole: text, first: text });
	const forms = [0, 2];
	const twin =
		titled(whole(title.whole), tvdb, forms) ??
		(first && titled(whole(first.whole), tvdb, forms)) ??
		titled(
			whole(one(title.whole)),
			tvdb.map((row) => ({ ...row, name: one(row.name) })),
			forms
		);
	const day = twin?.airDate ? candidates.filter((item) => item.airDate === twin.airDate) : [];
	return day.length === 1 ? day[0] : null;
}

/**
 * How many of its season's usual episodes one is as long as: none unless half again as long as the
 * middle runtime (Cheers' 98-minute S11E25 "One for the Road" holds four of season 11's 22).
 */
function heldParts(listed: { runtime?: number }[], row: { runtime?: number }): number {
	const times = listed.flatMap((item) => (item.runtime ? [item.runtime] : []));
	const usual = times.sort((x, y) => x - y)[times.length >> 1];
	const fit = row.runtime && usual ? row.runtime / usual : 0;
	return fit >= 1.5 ? Math.round(fit) : 0;
}

/**
 * What `read` makes of a text, remembered by the text. One pack asks about the same few hundred
 * episode names for every file and every run of words in it: reading them afresh was 58% of all
 * dmm_web CPU on 2026-12-24 and held each replica up to 1.5 s, every other route waiting.
 */
function remembered<T extends {}>(read: (text: string) => T, most = 100_000): (text: string) => T {
	const known = new Map<string, T>();
	return (text) => {
		let found = known.get(text);
		if (found === undefined) {
			if (known.size >= most) known.clear();
			known.set(text, (found = read(text)));
		}
		return found;
	};
}

/** A title's words: lowercase letters and digits, apostrophes dropped (`Don't` is `dont`). */
// `Gary & Spot` is `Gary.and.Spot`, `Hulk vs the World` "Hulk Versus the World", `Pokemon` "Pokémon"
// Remembered by text: placement asks the same episode names again for every file of a pack,
// ~45% of a 12 s stall on 2026-11-11. Callers get a copy, since some shift and pop it.
const wordCache = new Map<string, readonly string[]>();
const PART_ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
const words = (text: string): string[] => {
	let cached = wordCache.get(text);
	if (!cached) {
		if (wordCache.size >= 100_000) wordCache.clear();
		cached = text
			.normalize('NFD')
			.replace(/\p{M}/gu, '')
			.toLowerCase()
			.replace(/['’`]/g, '')
			.replace(/&/g, ' and ')
			// a heart is read: SpongeBob's `S07E08.I.Heart.Dancing` is TMDB's "I ♥ Dancing"
			.replace(/[♥♡❤]\uFE0F?/g, ' heart ')
			.split(/[^\p{L}\p{N}]+/u)
			.filter(Boolean)
			.map((word) => (word === 'vs' ? 'versus' : word))
			// a part by its figure: Ratched's `Angel.of.Mercy.Part.II` is TMDB's "Angel of Mercy (2)", The
			// Dick Van Dyke Show's `Stacey Petrie - Pt1` its "Stacey Petrie: Part I"
			.flatMap((word) =>
				/^(?:part|pt)\d{1,2}$/.test(word) ? word.split(/(?<=[a-z])(?=\d)/) : [word]
			)
			.map((word, n, list) =>
				n && /^(?:part|pt)$/.test(list[n - 1]) && PART_ROMAN.includes(word)
					? String(PART_ROMAN.indexOf(word) + 1)
					: word
			);
		wordCache.set(text, cached);
	}
	return [...cached];
};
// TMDB's placeholders name no episode: `Episode 5` is in every season of some shows
/** An episode's name that is only its number: TMDB's `Episode 5`, which says nothing of what it is. */
export const GENERIC = /^(?:episode|ep|part|chapter|folge|episodio|capitulo) \d+$/;

// What a release puts after the episode in place of a title, or after its title; a second fix numbered
// (`Hall.Monitor.REPACK2`)
const RELEASE_WORDS =
	/^(?:proper\d?|repack\d?|rerip\d?|real|internal|extended|uncut|uncensored|remastered|dubbed|subbed|multi|dual|end|fin|final)$/;
const SCENE_WORDS = /^(?:proper\d?|repack\d?|rerip\d?|internal|multi)$/;
// A release's version before its tags, no word of the title: `Wolf.and.the.Amber.Melancholy.v2.1080p`
const VERSION_WORD = /^v[2-9]$/;
const TAGS =
	/^(?:\d{3,4}[pi]|[248]k|sd|(?:19|20)\d{2}|uhd|hd|hdr|hdr10|dv|sdr|web|webrip|webdl|amzn|nf|dsnp|hmax|atvp|hulu|uktv|upscaled|bluray|bd|bdrip|brrip|brip|bdremux|remux|hdtv|hdtvrip|pdtv|dvd|dvdrip|dvdr|ws|x264|x265|h|h264|h265|hevc|avc|xvid|divx|aac|aac2|aac5|ac3|eac3|dts|ddp|ddp2|ddp5|dd|dd2|dd5|flac|opus|ita|eng|english|german|ger|french|fre|truefrench|vostfr|subfrench|spanish|spa|latino|rus|jap|japanese|kor|korean|chs|cht|hindi|nordic|multisub|\d+bit)$/;
// What separates a pack file's titles, or a title from what follows it: `Stinky Goes Hollywood -
// Olga Gets Engaged`, `One of Us; Vanishing Act`, `Pup Pup Boogie + Pups in a Fog`, `The Magic
// Tree Of Nowhere. Robot Randy`, `The Gimme Ghost[59E47EF7]`, `Eugene's.Birthday__Stinky's.Pumpkin`;
// never an abbreviation's period: Hey Arnold's `Harold vs. Patty + Rich Guy` is two titles, not three.
const SEGMENT = /\s+[-+]\s+|;|(?<!\b(?:vs|mrs?|ms|dr|no))\.\s|__|--|[[(]/i;
const LEADING_MARKS = /^[\s._\-)\]]*(?:[[(][^\])]*[\])][\s._-]*)*/;
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * A name written as UTF-8 and read as Latin-1, as often as it was: `Fruits Basket S01E24 Letâ\u0080\u0099s
 * Go Home` is "Let’s Go Home". A name whose bytes are no UTF-8 is as given (`Pokémon`).
 */
function utf8(text: string): string {
	while (/[Â-ô][\u0080-¿]/.test(text) && /^[\u0000-ÿ]*$/.test(text)) {
		try {
			text = STRICT_UTF8.decode(Uint8Array.from(text, (char) => char.charCodeAt(0)));
		} catch {
			break;
		}
	}
	return text;
}

const spacedWords = remembered((name) => ` ${words(name).join(' ')} `);

/**
 * A title as a file names it, the whole and its first segment, each cut where the release's
 * tags begin (`Serenity.1080p.BRRip` is "serenity"); null when what follows the number is
 * tags alone (`S01E05.1080p.WEB.H264-GRP`). Given the titles of the episodes it may be, a tag's
 * or a release's word is a title's where one of them holds it beside the word next to it: PAW
 * Patrol's `Pups.Save.the.Elephant.Spa` is S10E36 "Pups Save the Elephant Spa", not a Spanish
 * dub's "Pups Save the Elephant", Diners' `S02E05 Real Deal BBQ` S2E6 "Real Deal BBQ".
 */
export function titleText(
	raw: string,
	names: string[] = []
): { whole: string; first: string } | null {
	// read only once a tag is met, which most titles never reach
	let spaced: string[] | undefined;
	const held = (...pair: (string | undefined)[]) =>
		pair.every(Boolean) &&
		(spaced ??= names.map(spacedWords)).some((name) => name.includes(` ${pair.join(' ')} `));
	const cut = (text: string) => {
		const list = words(text);
		while (list.length && RELEASE_WORDS.test(list[0]) && !held(list[0], list[1])) list.shift();
		const end = list.findIndex(
			(word, n) =>
				TAGS.test(word) && !(n && held(list[n - 1], word)) && !held(word, list[n + 1])
		);
		const title = end < 0 ? list : list.slice(0, end);
		// and a scene word between the title and the tags: `S10E24.Kenny.the.Cat.REPACK.1080p`,
		// `S02E01.Chocolate.Factory.MULTI.1080p`
		// (never `end` or `final`, which end titles: Gumball's "The End")
		while (
			title.length > 1 &&
			(SCENE_WORDS.test(title.at(-1)!) || (end >= 0 && VERSION_WORD.test(title.at(-1)!)))
		)
			title.pop();
		return title.join(' ');
	};
	// a video's or a subtitle's extension only: a title its name was cut to keeps its last short
	// word (`the.crocodile.hunter.s02e07.where.devils.run.wild` is "Where the Devils Run Wild")
	const rest = utf8(raw).replace(MEDIA_EXTENSION, '').replace(LEADING_MARKS, '');
	const whole = cut(rest);
	return whole ? { whole, first: cut(rest.split(SEGMENT)[0]) } : null;
}

/**
 * A season's episodes titled after the show's name and `and`/`and the` (`Octonauts and the Baby
 * Gator`) with that lead cut, where most of the season is titled so; null otherwise.
 */
function unprefixed<T extends { name: string }>(show: PlacementShow, listed: T[]): T[] | null {
	const leads = show.names.map((name) => words(name).join(' ')).filter(Boolean);
	const cut = (name: string) => {
		const text = words(name).join(' ');
		for (const lead of leads) {
			const m = new RegExp(
				`^${lead.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} and (?:the )?(.+)$`
			).exec(text);
			if (m) return m[1];
		}
		return null;
	};
	const rows = listed.map((row) => ({ row, rest: cut(row.name) }));
	if (rows.filter((r) => r.rest).length * 2 <= listed.length) return null;
	return rows.map(({ row, rest }) => ({ ...row, name: rest ?? row.name }));
}

/** An episode's title in each form `titled` compares; all empty for one too short or generic to name it. */
const titleKeys = remembered((title): readonly string[] => {
	const name = words(title).join(' ');
	const usable = name.replace(/ /g, '').length >= 3 && !GENERIC.test(name);
	// spacing aside (`Bulletproof.Water` is "Bullet Proof Water"), a part TMDB numbers
	// that the file does not (`Pirate.Special` is "Pirate Special (1)"), and a leading
	// article or a part written out on either side; and, asked for specials, the title
	// before a subtitle TMDB sets between dashes or tildes: Steins;Gate 0's `Valentine's of
	// Crystal Polymorphism` is its S0E1 "Valentine's of Crystal Polymorphism -Bittersweet
	// Intermedio-"
	const head = SUBTITLED.exec(title)?.[1];
	const short = head ? words(head) : [];
	// and a list's "and" before its last: Jimmy Neutron's `Win, Lose, Kaboom! (Part 2)` is TMDB's S0E5
	// "Win, Lose, and Kaboom!"
	const listed = /,\s+and\s/i.test(title)
		? plain(words(title.replace(/,\s+and\s+/gi, ', ')).join(' '))
		: '';
	return usable
		? [
				name.replace(/ /g, ''),
				name.replace(PART, '').replace(/ /g, ''),
				plain(name),
				short.length >= 3 ? short.join('') : '',
				listed,
			]
		: ['', '', '', '', ''];
});

/**
 * The one candidate titled as the file is, word for word (so `The Beast that Shouted 'Love'`
 * is no "The Beast"): by its whole title, else by its first segment. Null when none is, or
 * two are (a "Pilot" in the specials and in season 1).
 */
function titled<T extends { name: string }>(
	title: { whole: string; first: string },
	candidates: T[],
	forms = [0, 1, 2]
): T | null {
	const keys = candidates.map((item) => titleKeys(item.name));
	// a first segment cut before the part its whole title numbers names no other part: Freakazoid's
	// `The Chip (2)` is not TMDB's "The Chip: Part 1"
	const part = (text: string) => / (?:part |pt )?(\d{1,2})$/.exec(words(text).join(' '))?.[1];
	const own = title.first === title.whole ? undefined : part(title.whole);
	for (const text of new Set([title.whole, title.first])) {
		for (const form of forms) {
			const key = form === 2 ? plain(text) : text.replace(/ /g, '');
			const found = candidates.filter(
				(_, n) => keys[n][form] === key || (form === 2 && key && keys[n][4] === key)
			);
			const other =
				own &&
				text !== title.whole &&
				![own, undefined].includes(part(found[0]?.name ?? ''));
			if (found.length === 1 && other) continue;
			if (found.length) return found.length === 1 ? found[0] : null;
		}
	}
	return null;
}

const NUMBER_WORDS: Record<string, string> = Object.fromEntries([
	...[
		'zero',
		'one',
		'two',
		'three',
		'four',
		'five',
		'six',
		'seven',
		'eight',
		'nine',
		'ten',
		'eleven',
		'twelve',
		'thirteen',
		'fourteen',
		'fifteen',
		'sixteen',
		'seventeen',
		'eighteen',
		'nineteen',
		'twenty',
	].map((word, n) => [word, String(n)]),
	...['thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].map((word, n) => [
		word,
		String(30 + 10 * n),
	]),
]);
// what a title says as it is spoken: `Girls Just Wanna Have Fun` is "Girls Just Want to Have Fun"
const SPOKEN: Record<string, string[]> = {
	wanna: ['want', 'to'],
	gonna: ['going', 'to'],
	gotta: ['got', 'to'],
};
const ROMAN = /^(?:i{1,3}|iv|vi{0,3}|ix|xi{0,3})$/;

/**
 * A title's words, its spelling aside: no article, figures for number words (`50 Foot` is
 * "Fifty-Foot"), spoken forms written out, and American spellings (`Centre` is "Center", `Colour`
 * "Color").
 */
const spelling = (text: string) =>
	words(text)
		.flatMap((word) => SPOKEN[word] ?? [word])
		.filter((word) => !/^(?:the|a|an)$/.test(word))
		.map(
			(word) =>
				NUMBER_WORDS[word] ??
				word
					.replace(/(?<=..[^aeiou\d])re(?=s?$)/, 'er')
					.replace(/(?<=\D{3})our(?=$|s$|ed$|ing$|ite$|ites$)/, 'or')
					// `Judgement Day` is The New Batman Adventures' S2E9 "Judgment Day"
					.replace(/(?<=..)dgement(?=s?$)/, 'dgment')
		);

/** Letters inserted, dropped, changed or swapped with the next to make one word the other. */
function slips(a: string, b: string): number {
	const d = Array.from({ length: a.length + 1 }, (_, i) =>
		Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
	);
	for (let i = 1; i <= a.length; i++)
		for (let j = 1; j <= b.length; j++) {
			d[i][j] = Math.min(
				d[i - 1][j] + 1,
				d[i][j - 1] + 1,
				d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
			);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
				d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
		}
	return d[a.length][b.length];
}

/**
 * The one candidate titled as a file is but for its spelling: the same words once spelled alike
 * (`spelling`), else the same words but one, of three words or more, that a slip of at most a
 * third of its letters makes the other and that is no number (Becker's `Unbearable Wrongness of
 * Talking` is "The Unbelievable Wrongness of Talking", The Fairly OddParents' `Genie Meanie Minie
 * Mo` "Genie Meanie Minie Moe"). Null where none is, or where two are alike.
 */
export function spelledAlike<T extends { name: string }>(title: string, candidates: T[]): T | null {
	const own = spelling(title);
	if (own.join('').length < 6) return null;
	const near = candidates.flatMap((item) => {
		const other = spelling(item.name);
		if (other.length !== own.length) return [];
		const differ = own.flatMap((word, n) => (word === other[n] ? [] : [n]));
		if (!differ.length) return [{ item, slips: 0 }];
		if (differ.length > 1 || own.length < 3) return [];
		const [a, b] = [own[differ[0]], other[differ[0]]];
		if (/\d/.test(a + b) || ROMAN.test(a) || ROMAN.test(b)) return [];
		const count = slips(a, b);
		return count * 3 <= Math.max(a.length, b.length) ? [{ item, slips: count }] : [];
	});
	const least = Math.min(...near.map((row) => row.slips));
	const found = near.filter((row) => row.slips === least);
	return found.length === 1 ? found[0].item : null;
}

const PART = / (?:part |pt )?\d{1,2}$/;
const SUBTITLED = /^(.*?\S)\s+([-~～])[^-~～]+\2\s*$/;
const SPELLED: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5' };
/**
 * A title without its leading article and with its part as a bare number: TMDB's TMNT S4E19
 * "A Tale of Master Yoshi" is the pack's `Tale of Master Yoshi`, Ben 10 Omniverse's "Showdown
 * (1)" its `Showdown Part 1`, Earth's Mightiest Heroes' "Breakout (1)" its `Breakout, Part 1
 * of 2`, QI's "VG Part Two" its `VG (Part 2)`.
 */
const plain = (text: string) =>
	text
		// articles anywhere (`Pups.Save.a.Hum-Mover` is "Pups Save the Hum-Mover", `Crab and Urchin`
		// "The Crab and the Urchin"), and the years TMDB adds after a title ("Hitler's Germany: The
		// People's Community (1933–1939)")
		.replace(/(?:^|(?<= ))(?:the|a|an) /g, '')
		// a number's leading zeros (QI's `Series 01 - Bonus Bits & Bloopers` is "Series 1 Bonus Bits &
		// Bloopers")
		.replace(/(?:^|(?<= ))0+(?=\d)/g, '')
		// an ordinal as its figure (Happy Days' `3rd Anniversary Show` is "The Third Anniversary Show")
		.replace(SPELLED_ORDINAL, (word) => {
			const n = ORDINALS.indexOf(word) + 1;
			return `${n}${ordinal(n)}`;
		})
		.replace(/(?: (?:19|20)\d{2}){1,2}$/, '')
		.replace(
			/ (?:part |pt )?(one|two|three|four|five|\d{1,2})(?: of \d{1,2})?$/,
			(_, n: string) => ` ${SPELLED[n] ?? n}`
		)
		.replace(/ /g, '');

/**
 * Whether the episode at a file's number is titled as the file is, one title holding the
 * other: `Would.I.Lie.To.You.S03E09.Unseen.bits` is TMDB's S3E9 "The Unseen Bits (Series 3)",
 * not S17E10 "Unseen Bits".
 */
function agrees(title: { whole: string; first: string }, name: string): boolean {
	// part numbers aside: `Chuck.Versus.the.Ring.2` is "Chuck Versus the Ring: Part 2"
	const bare = (text: string) => ` ${text.replace(PART, '')} `;
	const named = bare(words(name).join(' '));
	// but never another part of it: Married... with Children's `S02E02 - Poppy's By the Tree (1)` is
	// not TMDB's S2E2 "Poppy's by the Tree (2)"
	const part = (text: string) => / (?:part |pt )?(\d{1,2})$/.exec(text)?.[1];
	const [mine, theirs] = [part(title.whole), part(words(name).join(' '))];
	if (mine && theirs && mine !== theirs) return false;
	// and never one word left of a number: QI's `s00e12 - Series 03 - Bonus Bits & Bloopers`, first
	// segment `Series 03`, is not S0E12 "Series 2 Banter Part 1"
	const usable = (text: string) =>
		text.replace(/ /g, '').length >= 3 && (!PART.test(text) || bare(text).trim().includes(' '));
	// the file's title inside TMDB's, or TMDB's inside the file's first segment: a pack file's
	// second segment (`102a-b - The Fast and the Phineas; Lawn Gnome Beach Party of Terror`) is
	// not the episode at its number
	return (
		[title.whole, title.first].some((text) => usable(text) && named.includes(bare(text))) ||
		(usable(title.first) && bare(title.first).includes(named))
	);
}

// What a pack's file name says before its title: `14. `, `1.01. `, `101a-b - `, `237-8 - `, `-01 `.
// The show's name before a production code: `The Amazing World of Gumball - 105a - …`.
const SHOW_CODE_LEAD = /^\D*?\S\s+-\s+(?=[1-9]\d{2}[ab]\s+-\s)/i;
const TITLE_LEAD = /^-?\d+(?:\.\d+)?(?:[a-z](?:-[a-z])?|-\d{1,2})?\.?\s*(?:-\s+)?/;
// The episode token of a scene name, and further episodes of a multi-episode file after it.
const SCENE_TOKEN =
	/(?:^|[^a-z0-9])(?:s\d{1,3}(?:p\d{1,2})?[\s._-]*e\d{1,3}|s?\d{1,2}x\d{1,3}|s?(?:19|20)\d{2}[xe]\d{2})(?![0-9])/i;
// Or the next one written whole after an `&`: Jimmy Neutron's `S03E09 & S03E10 - The League of Villains`.
const MORE_EPISODES =
	/^(?:[\s._-]*-?[\s._-]*e\d{1,3}(?![0-9])|[\s._]*&[\s._]*s\d{1,2}[\s._-]*e\d{1,3}(?![0-9]))*/i;
// A half-hour's segment letter joined to its number: `SpongeBob SquarePants S01E01B Reef Blower`.
const SEGMENT_LETTER = /^[a-d](?=[\s._-]|$)/i;

/** The title a file's name carries after its episode token, its code or its number. */
export function titleOf(
	file: string,
	numbers: FileNumbers,
	names?: string[]
): { whole: string; first: string } | null {
	const title = titleText(titleRest(file, numbers), names);
	// S01E01.Episode.1 repeats the number. It cannot distinguish two shows that
	// both call their first episode "Episode 1" (Seoul Busters and City Hunter).
	const repeated = /^(?:episode|ep) (\d+)$/.exec(title?.whole ?? '');
	return repeated && Number(repeated[1]) === numbers.episode ? null : title;
}

// A word that numbers a part of the show, not an episode: `JoJo's Bizarre Adventure Part 6 - Stone Ocean`.
// Not a season's: `SkyMed (2022) Season 4 Episode 4- Deadheading` keeps the title read after
// `Season 4`; read after `Episode 4`, it ran on to S4E5.
const NUMBERED_PART = /(?:^|[\s._\-[(])(?:part|pt|cour|vol(?:ume)?)[\s._-]*$/i;

/**
 * Where a file names its episode's number alone: the first time, unless that is the number of a
 * part of the show (Anime Time's `JoJo's Bizarre Adventure Part 6 - Stone Ocean - 06`, whose title
 * is not `Stone Ocean`, TMDB's S5E1); there the first time after it.
 */
function bareNumber(stem: string, episode: number): RegExpExecArray | null {
	const bare = new RegExp(`(?<!\\d)0*${episode}(?!\\d)`, 'g');
	const first = bare.exec(stem);
	for (let found = first; found; found = bare.exec(stem)) {
		if (!NUMBERED_PART.test(stem.slice(0, found.index))) return found;
	}
	return first;
}

/** What follows a file's episode token, its code or its number, where its title is. */
function titleRest(file: string, numbers: FileNumbers): string {
	const stem = unbracketed(tokened(file.replace(EXTENSION, '')));
	// a group's bracket is no episode token (`[0x539]`); it can be the number (`[Episode 19] …`), or
	// the token itself: Disenchantment's `[S01.E01] Disenchantment - A Princess, an Elf, …`, whose
	// `01` read first is the season's
	const grouped = /^\[s\d{1,2}[\s._-]*e\d{1,3}\]/i.test(stem)
		? 0
		: (stem.match(LEADING_GROUPS)?.[0].length ?? 0);
	const runIn = RUN_IN_TOKEN.exec(stem.slice(grouped));
	const token =
		SCENE_TOKEN.exec(stem.slice(grouped)) ??
		(runIn && Number(runIn[1]) === numbers.season && Number(runIn[2]) === numbers.episode
			? runIn
			: null);
	// its season before it too: `Happy Days - 4-04 - A place of his own` is titled after `4-04`
	const number =
		new RegExp(`(?<!\\d)0*${numbers.season}-0*${numbers.episode}(?!\\d)`).exec(stem) ??
		bareNumber(stem, numbers.episode);
	const raw = token
		? stem
				.slice(grouped + token.index + token[0].length)
				.replace(MORE_EPISODES, '')
				// and the running number before the title (`S02E01 - 027 - Thomas, Percy and the Coal`)
				.replace(TITLED_RUNNING_LEAD, '')
				// and the last episode of a range given bare: `Hey Arnold!_S05E19-20_The Journal`
				.replace(/^-(\d{1,3})(?!\d)/, (bare, end) =>
					Number(end) === numbers.end ? '' : bare
				)
				.replace(SEGMENT_LETTER, '')
		: numbers.coded
			? stem.replace(SHOW_CODE_LEAD, '').replace(TITLE_LEAD, '')
			: number
				? stem.slice(number.index + number[0].length)
				: '';
	// and the tags in brackets or braces after a title: Mickey Mouse Works' `2x04 (17) Mickey And The
	// Seagull {cut} [VHSRip]` is "Mickey and the Seagull"
	const untagged = raw.replace(/(?:[\s._-]*(?:\[[^[\]]*\]|\{[^{}]*\}))+[\s._-]*$/u, '');
	const rest = /\p{L}/u.test(untagged) ? untagged : raw;
	// a title in parentheses after the number is no group's tag: `Berenstain Bears - E53 (New Neighbors)`,
	// nor one of two words or more in brackets: `ODDTAXI - S00E14 [Picture Drama]`
	const bracketed = /^[\s._-]*\[([^[\]]*\p{L}[^[\]]*)\][\s._-]*$/u.exec(rest);
	if (bracketed && (titleText(bracketed[1])?.whole.split(' ').length ?? 0) >= 2)
		return ` ${bracketed[1]}`;
	// and before the release's tags: Lab Rats' `S04e20 (On The Edge Part 2) 720P Dnsy Web X264 Solar`
	const tagged = /^[\s._-]*\(([^()]*\p{L}[^()]*)\)(.*)$/u.exec(rest);
	if (tagged && !titleText(tagged[2])) return ` ${tagged[1]}`;
	return rest.replace(/^[\s._-]*\(([^()]*\p{L}[^()]*)\)[\s._-]*$/u, ' $1');
}

// What separates the titles of the segments a file holds: `Tutoring Torvald + Gerald Comes Over`,
// `Saftey First; Crime Sheen Investigation`, `Robin Brain, The Mummy`; never an initial's period:
// SpongeBob's `Stanely S. Squarepants`, Animaniacs' `H.M.S. Yakko` are one title each.
const SEGMENTS = /\s+[-+]\s+|;|,\s|(?<!\b(?:vs|mrs?|ms|dr|no|[a-z]))\.\s|__|--/i;
// A hyphen that can part them too, or join a title's words: `Zebra Donkey-Adios`, `Boo-Kini`.
const HYPHENED = /(?<=\p{L})-(?=\p{Lu})/u;

/**
 * The titles of a file's segments run together with no mark between them, read as the one way
 * they divide into titles each of one episode alone: the JHS SpongeBob packs'
 * `S11E11.Drive.HappyOld.Man.Patrick` is "Drive Happy" and "Old Man Patrick", their
 * `S13E17.Hot.Crossed.Nuts.Sir.Urchin.and.Snail.Fail` "Hot Crossed Nuts" and "Sir Urchin and
 * Snail Fail". Null where they divide no way, or more than one.
 */
function glued(rest: string, candidates: { name: string }[]): string[] | null {
	// a word begins at a capital after a small letter, or before one after capitals:
	// `Appointment.TVKarens.Virus` is "Appointment TV" and "Karen's Virus"
	const list =
		titleText(
			rest.replace(/(\p{Ll})(\p{Lu})|(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1$3 $2$4'),
			candidates.map((item) => item.name)
		)?.whole.split(' ') ?? [];
	// every candidate's title as titled() compares it, to try only the runs of words that name one
	const keys = new Set(
		candidates.flatMap((item) => {
			const { joined, bare } = titleForms(item.name);
			return [joined, bare];
		})
	);
	const ones = new Map<string, boolean>();
	const one = (part: string) => {
		let is = ones.get(part);
		if (is === undefined) {
			is =
				(keys.has(part.replace(/ /g, '')) || keys.has(plain(part))) &&
				titled({ whole: part, first: part }, candidates, [0, 2]) !== null;
			ones.set(part, is);
		}
		return is;
	};
	const exact = divide(list, one);
	if (exact) return exact;
	// or, where they divide no way so, two titles: one of one episode, the other one episode's title
	// alone, of three words or more, but for two slips at most of its letters, one in six, no number
	// among them (`slippedTitle`): the JHS SpongeBob pack's `S13E08.Food.PBFTT.Truck.Upturn.Girls`
	// is TMDB's "Food PBBFT! Truck" and "Upturn Girls", its `S13E15.The.Flower.Plot.SpongeBob.on.Parade`
	// "The Flower Plot" and "SpongeBob's on Parade"
	// (asked of the candidates that begin and end as it does alone, as `slippedTitle` requires: a long
	// title has thousands of runs of words)
	const ends = (joined: string) => `${joined.slice(0, 3)}|${joined.slice(-3)}`;
	const byEnds = new Map<string, string[]>();
	for (const { name } of candidates) {
		const key = ends(titleForms(name).joined);
		const alike = byEnds.get(key);
		if (alike) alike.push(name);
		else byEnds.set(key, [name]);
	}
	const slipped = (part: string) =>
		(byEnds.get(ends(part.replace(/ /g, ''))) ?? []).filter((name) => slippedTitle(part, name))
			.length === 1;
	const loose = divide(list, (part) => one(part) || slipped(part));
	// two titles alone: of three or more, a slip can as well hide where one ends (Animaniacs' `It, Dot - The
	// Macadamia Nut & Bully for Skippy` read "It Dot the Macadamia Nut" as "Dot - The Macadamia Nut")
	return loose?.length === 2 && loose.some(one) && !loose.every(one) ? loose : null;
}

/** An episode's title run together, as `plain` has it, its figures alone, and how many words it is. */
const titleForms = remembered((title) => {
	const list = words(title);
	const joined = list.join('');
	return {
		joined,
		bare: plain(list.join(' ')),
		digits: joined.replace(/\D/g, ''),
		count: list.length,
	};
});

/**
 * Whether a run of words is an episode's title of three words or more but for two slips at most of
 * its letters, one in six, inside it, no number among them (`glued`).
 */
function slippedTitle(part: string, name: string): boolean {
	const { joined: theirs, count: held, digits } = titleForms(name);
	if (held < 3) return false;
	const own = part.replace(/ /g, '');
	// two slips change its length by two at most
	if (Math.abs(own.length - theirs.length) > 2) return false;
	// within it, never at either end, where a slip can as well be another title's word: Animaniacs' `It,
	// Dot - The Macadamia Nut` is two
	if (own.slice(0, 3) !== theirs.slice(0, 3) || own.slice(-3) !== theirs.slice(-3)) return false;
	if (own.replace(/\D/g, '') !== digits) return false;
	const count = slips(own, theirs);
	return count <= 2 && count * 6 <= Math.max(own.length, theirs.length);
}

/** The one way `list`'s words divide into runs each `one` takes, of two runs or more; null otherwise. */
function divide(list: string[], one: (part: string) => boolean): string[] | null {
	// the ways the words from each on divide, two at most: a second is as good as many
	const ways: string[][][] = Array.from({ length: list.length + 1 }, () => []);
	ways[list.length] = [[]];
	for (let from = list.length - 1; from >= 0; from--) {
		for (let to = from + 1; to <= list.length && ways[from].length < 2; to++) {
			const part = list.slice(from, to).join(' ');
			if (!ways[to].length || !one(part)) continue;
			for (const after of ways[to].slice(0, 2 - ways[from].length))
				ways[from].push([part, ...after]);
		}
		// an "and" (or `&`) between two titles joins them, where no title holds it: SpongeBob's
		// `S08E08.Patrick's.Staycation.and.Walking.the.Plankton` is "Patrick's Staycation" and
		// "Walking the Plankton"; PAW Patrol's "Pups and Cats Save HumCatDingerMan" is one title
		if (from > 0 && list[from] === 'and')
			for (const after of ways[from + 1].filter((way) => way.length))
				if (ways[from].length < 2) ways[from].push(after);
	}
	return ways[0].length === 1 && ways[0][0].length > 1 ? ways[0][0] : null;
}

/**
 * The run of TMDB episodes a file holds, where its title names the segments TMDB lists one by one:
 * Hey Arnold's `S01E14 - Tutoring Torvald + Gerald Comes Over` is TMDB's S1E26-E27 ("Arnold the
 * Tutor", "Gerald Comes Over"), Pinky and the Brain's `S2E5 E6 - Robin Brain, The Mummy` its
 * S2E10-E11. Each segment titled as one episode alone, the rest the episodes their places in the
 * file say, and, where a place says one, every episode of the run aired within a day of the others.
 */
async function bySegments(
	show: PlacementShow,
	numbers: FileNumbers,
	file: string,
	candidates: { season: number; episode: number; name: string; airDate: string | null }[],
	least = 1
): Promise<[number, number, number] | { apart: [number, number] } | null> {
	// what a title says in parentheses is no segment of its own: `Идеально (англ. Perfect)`
	const rest = titleRest(file, numbers).replace(/\([^()]*\)/g, ' ');
	const names = candidates.map((item) => item.name);
	let whole = titleText(rest, names)?.whole;
	if (!whole) return null;
	// the segments before the release's tags
	const cut = (marks: RegExp) => {
		const list: string[] = [];
		for (const raw of rest.split(marks)) {
			if (list.join(' ') === whole) break;
			const part = titleText(raw, names)?.whole;
			if (part) list.push(part);
		}
		return list;
	};
	const named = (list: string[]) =>
		list.some((part) => titled({ whole: part, first: part }, candidates, [0, 2]));
	let parts = cut(SEGMENTS);
	let hyphened = false;
	// or, where no mark parts a title of one episode, as one run of words: a mark can be a title's own,
	// as the comma in El Tigre's `Fool's Goal-El Tigre, El Jefe` ("Fool's Goal", "El Tigre, El Jefe")
	// or where only some do, as the run of titles every word falls into: Animaniacs' `Deduces Wild, Rest
	// in Pieces & U.N. Me` is S3E1-E3, the period no mark between its segments
	const unnamed = parts.length === 1 || !named(parts);
	if (unnamed || !parts.every((part) => named([part]))) {
		const run = glued(rest, candidates);
		if (run) [parts, whole] = [run, run.join(' ')];
		// or at a hyphen joining a word to a capital's, where that names one: El Tigre's `The Moustache
		// Kid-Puma Licito` is S1E13 "The Mustache Kid" and S1E14 "Puma Licito"
		else if (unnamed && named(cut(HYPHENED))) [parts, hyphened] = [cut(HYPHENED), true];
	}
	if (parts.length < 2 || parts.join(' ') !== whole) return null;
	// a title TMDB gives one episode is that one's, commas and all: Johnny Bravo's "Welcome Back, Bravo"
	// (a short segment only where TMDB titles an episode exactly so: The Amazing World of Gumball's
	// `S01E08.Gi-Kiss` is S1E15 "The Gi" and S1E16 "The Kiss"; fun, 2026-12-19)
	if (
		parts.some(
			(part) =>
				part.replace(/ /g, '').length < 3 &&
				!titled({ whole: part, first: part }, candidates, [0, 2])
		) ||
		titled({ whole, first: whole }, candidates)
	)
		return null;
	// each segment titled as it, never as a part TMDB numbers (`Bravo` is no "Bravo 13")
	const hits = parts.flatMap((part, at) => {
		const found = titled({ whole: part, first: part }, candidates, [0, 2]);
		return found ? [{ at, found }] : [];
	});
	// and a segment TMDB titles twice, at the episode the others' places put it: Mickey Mouse Works lists
	// "Hansel and Gretel" at S2E2 and S2E25, and `1x09 (09) Rock Climbing;Hansel And Gretel; Donald On
	// Ice; Mickey's Mechanical House` is S2E1-E4
	const offsets = new Set(hits.map((hit) => `${hit.found.season}|${hit.found.episode - hit.at}`));
	if (hits.length && offsets.size === 1) {
		const { season } = hits[0].found;
		const from = hits[0].found.episode - hits[0].at;
		for (const [at, part] of parts.entries()) {
			if (hits.some((hit) => hit.at === at)) continue;
			const same = candidates.filter(
				(row) => row.season === season && words(row.name).join(' ') === part
			);
			const found =
				same.length > 1 ? same.find((row) => row.episode === from + at) : undefined;
			if (found) hits.push({ at, found });
		}
		hits.sort((a, b) => a.at - b.at);
	}
	// two segments neither titled as one, each as one of two episodes in a row aired within a day but for
	// a slip of its letters in six at most, those two alone: Jimmy Neutron's `S02E15 - Fowl Bull; The
	// Science Fair After` is TMDB's S2E17 "Foul Bull" and S2E18 "The Science Fair Affair"
	if (!hits.length && parts.length === 2 && least === 1) {
		const nearly = (part: string, name: string) => {
			const [own, theirs] = [part.replace(/ /g, ''), words(name).join('')];
			if (own.replace(/\D/g, '') !== theirs.replace(/\D/g, '')) return false;
			return slips(own, theirs) * 6 <= Math.max(own.length, theirs.length);
		};
		const pairs = candidates.flatMap((row) => {
			const next = candidates.find(
				(other) => other.season === row.season && other.episode === row.episode + 1
			);
			const [x, y] = [dayOf(row.airDate), dayOf(next?.airDate ?? null)];
			return next &&
				x !== null &&
				y !== null &&
				Math.abs(x - y) <= 1 &&
				nearly(parts[0], row.name) &&
				nearly(parts[1], next.name)
				? [row]
				: [];
		});
		if (pairs.length === 1) return [pairs[0].season, pairs[0].episode, pairs[0].episode + 1];
	}
	if (hits.length < least || new Set(hits.map((hit) => hit.found.season)).size > 1) return null;
	const { season } = hits[0].found;
	const episodes = hits.map((hit) => hit.found.episode);
	const lowest = Math.min(...episodes);
	const start =
		hits.length === parts.length
			? Math.max(...episodes) - lowest === parts.length - 1 &&
				new Set(episodes).size === parts.length
				? lowest
				: null
			: new Set(hits.map((hit) => hit.found.episode - hit.at)).size === 1
				? hits[0].found.episode - hits[0].at
				: null;
	// every segment titled as an episode, but no run of them: the titles say the file is none
	// (the first of their longest run in a row kept, else the first segment's: `apart`; Animaniacs'
	// `Very Special Opening, A Christmas Plotz & Little Drummer Warners` is S1E132-E133 with an opening
	// TMDB lists as S1E87 of another week)
	if (start === null) {
		if (hits.length !== parts.length) return null;
		const sorted = [...new Set(episodes)].sort((x, y) => x - y);
		let [best, from, length] = [1, sorted[0], 1];
		for (let k = 1; k < sorted.length; k++) {
			length = sorted[k] === sorted[k - 1] + 1 ? length + 1 : 1;
			if (length > best) [best, from] = [length, sorted[k] - length + 1];
		}
		const first = hits.find((hit) => hit.at === 0)?.found ?? hits[0].found;
		return { apart: [season, best > 1 ? from : first.episode] };
	}
	// and no untitled segment before one titled as the file's own episode: that one alone is the file.
	// Disenchantment's `[S01.E02] Disenchantment - For Whom the Pig Oinks` is S1E2, the show's name no
	// S1E1, and The Bill's `S24E08 - Witness - Deadly Secret` S24E8, no S24E7-E8
	const own = season === numbers.season ? numbers.episode - start : -1;
	if (
		hits.some((hit) => hit.at === own) &&
		parts.slice(0, own).some((_, at) => !hits.some((hit) => hit.at === at))
	)
		return [season, numbers.episode, numbers.episode];
	// every segment titled, the titles alone vouch for the run: TMDB dates Gumball's "The Pressure"
	// and "The Painting", one half-hour's segments, a week apart
	if (hits.length === parts.length) return [season, start, start + parts.length - 1];
	const listed = (await show.episodes(season)) ?? [];
	const run = Array.from({ length: parts.length }, (_, n) =>
		listed.find((row) => row.episode === start + n)
	);
	// and a segment parted at a hyphen shares a word with its episode's title: a release's group
	// (`Trash-GRP`) is no second segment
	const near = (part: string, name = '') =>
		spelling(part).some((word) => spelling(name).includes(word));
	if (
		hyphened &&
		parts.some((part, at) => !hits.some((hit) => hit.at === at) && !near(part, run[at]?.name))
	)
		return null;
	// each segment titled as its episode, one but for its spelling: their titles place the run, however
	// TMDB dates it (TMDB's SpongeBob S13E43 "The Flower Plot" a week before S13E44 "SpongeBob's on
	// Parade", the JHS pack's `S13E15.The.Flower.Plot.SpongeBob.on.Parade`)
	if (
		hits.length < parts.length &&
		parts.every(
			(part, at) =>
				hits.some((hit) => hit.at === at) || slippedTitle(part, run[at]?.name ?? '')
		)
	)
		return [season, start, start + parts.length - 1];
	// a day apart at most: TMDB dates Mickey Mouse Works' "Vending Machine" a day after the rest
	const days = run.map((row) => dayOf(row?.airDate ?? null));
	return days.every((day) => day !== null) &&
		Math.max(...(days as number[])) - Math.min(...(days as number[])) <= 1
		? [season, start, start + parts.length - 1]
		: null;
}

/**
 * Whether every segment a file's title names is an episode of its season and they are no run:
 * Batwheels' `S01E10.Grass.is.Greener.&.Bams.Clawful.Mistake` is TMDB's S1E16 and S1E18, so no
 * one episode between its neighbours' either.
 */
export async function namesApart(
	show: PlacementShow,
	numbers: FileNumbers,
	file: string
): Promise<boolean> {
	const { season } = numbers;
	const listed = season === null ? null : await show.episodes(season);
	return (
		Boolean(listed) &&
		(await bySegments(
			show,
			numbers,
			file,
			listed!.map((row) => ({ ...row, season: season! }))
		).then((found) => Boolean(found && !Array.isArray(found) && 'apart' in found)))
	);
}

/**
 * Whether a release numbers as TVDB does where TVDB's list and TMDB's differ: not where more of its
 * titled files name TMDB's episode at their own numbers than the one TVDB's numbers lead to
 * (`Robot Chicken S03E15 Tubba-Bubba's Now Hubba-Hubba` is TMDB's S3E15, TVDB's S3E14).
 */
export async function numberedByTvdb(
	show: PlacementShow,
	paths: string[],
	numbers: (FileNumbers | null)[]
): Promise<boolean> {
	let [tvdb, tmdb] = [0, 0];
	const nameAt = async (season: number, episode: number) =>
		(await show.episodes(season))?.find((row) => row.episode === episode)?.name;
	for (const [at, own] of numbers.entries()) {
		if (!own || own.season === null || own.end !== null || !show.aligned) continue;
		const title = titleOf(paths[at].split('/').pop() ?? paths[at], own);
		const to = title ? await show.aligned(own.season, own.episode) : undefined;
		if (!title || to === undefined || (to?.season === own.season && to.episode === own.episode))
			continue;
		const [here, there] = [
			await nameAt(own.season, own.episode),
			to && (await nameAt(to.season, to.episode)),
		];
		if (here && agrees(title, here)) tmdb++;
		else if (there && agrees(title, there)) tvdb++;
	}
	return tvdb >= tmdb;
}

/**
 * The TMDB episode a file's title names when the episode at its number is titled otherwise:
 * the named season's, else one of any season, specials included. Firefly's pack numbers its
 * files in DVD order (`S01E01.Serenity`, `S01E11.Trash`), TMDB in aired order with three
 * episodes as specials; TMDB files Phineas and Ferb by segment and its packs by the half hour
 * (`S1 (2007-9)/102a-b - The Fast and the Phineas`). A title that matches nothing, or two
 * episodes alike, leaves the number to the other rules.
 */
async function byName(
	show: PlacementShow,
	numbers: FileNumbers,
	file: string,
	release = ''
): Promise<[number, number, number?, number?] | null> {
	const { season, episode } = numbers;
	const listed = season === null ? null : await show.episodes(season);
	const title = titleOf(
		file,
		numbers,
		listed?.map((row) => row.name)
	);
	if (!title) return null;
	const at = listed?.find((row) => row.episode === episode);
	const agreed = Boolean(at && agrees(title, at.name));
	if (agreed && title.whole === words(at!.name).join(' ')) return [season!, episode];
	// a title that only begins as the episode at its number does, then names another word for word:
	// Sav1or's `S02E08 - A Goddess Comes to Japan (Part 1 The Suffering)` is Full Metal Panic!'s S2E7
	// "…(Part 1: The Suffering)", not S2E8 "…(Part 2: The Hot Spring)"
	const exact =
		agreed && !words(at!.name).join(' ').startsWith(title.whole)
			? listed!.filter((row) => words(row.name).join(' ') === title.whole)
			: [];
	if (exact.length === 1) return [season!, exact[0].episode];
	const segments =
		listed &&
		(await bySegments(
			show,
			numbers,
			file,
			listed.map((row) => ({ ...row, season: season! }))
		));
	// a run of one is that episode
	const run =
		Array.isArray(segments) && segments[1] === segments[2]
			? ([segments[0], segments[1]] as [number, number])
			: segments;
	// the whole run its segments name, where the episode at its number is one of them: Doc McStuffins'
	// `S04E03.First.Day.of.Med.School.&.Stuffy.Gets.His.Scrubs` is S4E2-E3, not S4E3 alone
	if (agreed)
		return Array.isArray(run) && run[1] <= episode && episode <= (run[2] ?? run[1])
			? run
			: [season!, episode];
	// or the title after the release's tags in parentheses, where it names the episode at the file's
	// number: `Star.Wars.The.Clone.Wars.-.S01E01.-.PGor.-.(BD-Rip.1080p…AC3-5.1).Ambush` is S1E1 "Ambush"
	const after = /\(([^()]*)\)[\s._-]*([^()]+)$/.exec(file.replace(EXTENSION, ''));
	const tail = after && !titleText(after[1]) ? titleText(after[2]) : null;
	if (at && tail && agrees(tail, at.name)) return [season!, episode];
	if (Array.isArray(run)) return run;
	// a file whose segments TMDB lists apart is the episode its first names, as a file numbered
	// `S01E23E26` is: SpongeBob's JHS `S12E13.Handemonium.Breakin` is TMDB's S12E24 "Handemonium" and
	// S12E16 "Breakin'", Gumball's `S01E13.The.Sock-The.Mustache` its S1E23 and S1E26 (fun, 2026-12-19)
	if (run && !Array.isArray(run) && 'apart' in run) return run.apart;
	// a file of several episodes titled as TMDB titles each of them but for its part, when they are
	// that many parts from the first, in a row and aired within a day: Hey Arnold's `S05E19-20_The
	// Journal` is TMDB's S5E33-E34 "The Journal (1)" and "The Journal (2)"
	// and Zoku's One Piece `807 + 808 - A Heartbreaking Duel! Luffy vs Sanji! - Part 1+2`, its title read
	// with the second code before it and the parts after it ("808 a heartbreaking … part 1 2")
	const runTitle =
		numbers.end === null
			? title.whole
			: title.whole
					.replace(new RegExp(`^${numbers.end} `), '')
					.replace(/ part \d{1,2}(?: \d{1,2})+$/, '');
	if (listed && numbers.end !== null && !PART.test(runTitle)) {
		const own = runTitle.replace(/ /g, '');
		const parts = listed.filter((row) => {
			const name = words(row.name).join(' ');
			return PART.test(name) && name.replace(PART, '').replace(/ /g, '') === own;
		});
		const days = parts.map((row) => dayOf(row.airDate));
		if (
			parts.length === numbers.end - numbers.episode + 1 &&
			parts.every(
				(row, n) =>
					row.episode === parts[0].episode + n &&
					/(\d{1,2})$/.exec(words(row.name).join(' '))?.[1] === String(n + 1)
			) &&
			days.every((day) => day !== null) &&
			Math.max(...(days as number[])) - Math.min(...(days as number[])) <= 1
		)
			return [season!, parts[0].episode, parts.at(-1)!.episode];
	}
	// a special by the title before its subtitle too, within the specials alone
	const inSeason = listed && titled(title, listed, season === 0 ? [0, 1, 2, 3] : undefined);
	// the later part a file marks of a title TMDB leaves unmarked is the file's own episode, where it is
	// that many after the titled one and TMDB titles it alike: Hell's Kitchen's `S15E09 - 10 Chefs
	// Compete (2)` is S15E9 "10 Chefs Again", after S15E8 "10 Chefs Compete"
	const later = Number(/\(\s*0*(\d)\s*\)/.exec(file.replace(EXTENSION, ''))?.[1] ?? 0);
	if (
		inSeason &&
		later > 1 &&
		inSeason.episode + later - 1 === episode &&
		title.whole.endsWith(` ${later}`) &&
		!PART.test(words(inSeason.name).join(' ')) &&
		spelling(at?.name ?? '').some((word) => spelling(inSeason.name).includes(word))
	)
		return [season!, episode];
	if (inSeason) return [season!, inSeason.episode];
	// or a part a roman numeral ends the title with, as TMDB numbers it: Freakazoid's
	// `S01E19.The.Chip.I` is TMDB's S1E6 "The Chip: Part 1"
	const roman = / (i{1,3}|iv|v)$/.exec(title.whole);
	if (listed && roman) {
		const n = ['i', 'ii', 'iii', 'iv', 'v'].indexOf(roman[1]) + 1;
		const parted = (text: string) => text.replace(/ (?:i{1,3}|iv|v)$/, ` part ${n}`);
		const named = titled({ whole: parted(title.whole), first: parted(title.first) }, listed);
		if (named) return [season!, named.episode];
	}
	// or titled as TMDB titles the episode after the show's own name: Octonauts' `S04E11 - Baby Gator`
	// is TMDB's S4E23 "Octonauts and the Baby Gator", where most of the season is titled so
	const prefixed = listed && unprefixed(show, listed);
	const bare = prefixed && titled(title, prefixed);
	if (bare) return [season!, bare.episode];
	// or the one title of three words or more its own ends with after a count or a label alone: ChucksMux's
	// Clannad `S00E03.Episode.49.OVA2.Another.World.Kyou.Chapter` is S0E5 "Another World: Kyou Chapter",
	// not S0E3 "The Event from One Year Before"
	const ending = (listed ?? []).filter((row) => {
		const name = words(row.name).join(' ');
		const lead = title.whole.endsWith(` ${name}`) ? title.whole.slice(0, -name.length - 1) : '';
		return (
			name.split(' ').length >= 3 &&
			lead !== '' &&
			lead.split(' ').every((word) => /^(?:episode|ep|ova|oad|special|sp)?\d*$/.test(word))
		);
	});
	if (ending.length === 1) return [season!, ending[0].episode];
	// or spelled alike in it: Married... with Children's `S02E07 - Girls Just Wanna Have Fun (2)` is
	// TMDB's S2E6 "Girls Just Want to Have Fun (2)", its part written out or not (`Girls.Just.Wanna.Have.
	// Fun.Part.1` is S2E5 "…(1)", not S2E6 "…(2)" at its number)
	const spoken = (text: string) =>
		spelling(text)
			.join(' ')
			.replace(/ (?:part|pt)(?= \d{1,2}$)/, '');
	const alike = (listed ?? []).filter((row) => spoken(row.name) === spoken(title.whole));
	if (alike.length === 1) return [season!, alike[0].episode];
	// a part of an episode TMDB titles by its segments, the file titled as one of them: Terra Nova's
	// `S01E12 - Resistance` is the second half of TMDB's S1E11 "Occupation / Resistance". A `;` or
	// a bare `/` parts two spellings of one title as well (Ghost in the Shell: SAC's "SA: Public
	// Security Section 9; SECTION-9"), so it parts segments only of an episode as long as two
	const times = (listed ?? []).flatMap((row) => (row.runtime ? [row.runtime] : []));
	const usual = times.sort((a, b) => a - b)[times.length >> 1] ?? Infinity;
	const halves = (listed ?? []).flatMap((row) => {
		const spaced = row.name.split(' / ');
		const parts =
			spaced.length > 1
				? spaced
				: (row.runtime ?? 0) >= 1.5 * usual
					? row.name.split(/\s*[;/]\s*/)
					: [];
		return parts.length > 1
			? parts.map((name, n) => ({ name, episode: row.episode, part: n + 1 }))
			: [];
	});
	const half =
		numbers.end === null && titled({ whole: title.whole, first: title.whole }, halves, [0, 2]);
	if (half) return [season!, half.episode, undefined, half.part];
	// a count the file sets after a title TMDB leaves uncounted, in a numbered season: Blue's Clues'
	// `S04E10.Making.Changes.5` (the fifth of an arc) is S4E9 "Making Changes"; never a part the
	// file marks as one (`Pirates Special (2)`, `Part 2`), nor an episode that is itself a part,
	// nor the file's own season and episode restated (Dark Matter's `S01E03.Episode.#1.3` is no S1E1
	// "Episode One")
	const counted =
		listed &&
		season !== null &&
		season >= 1 &&
		season < 1900 &&
		!` ${title.whole}`.endsWith(` ${season} ${episode}`)
			? / (\d{1,2})$/.exec(title.whole)
			: null;
	const marked =
		counted &&
		new RegExp(
			`\\(\\s*0*${counted[1]}\\s*\\)|(?:part|pt)[\\s._-]*0*${counted[1]}(?!\\d)`,
			'i'
		).test(file);
	// nor a sequel the episode at the file's number is: Robot Chicken's `S05E19 Casablankman 2` is
	// S5E19 "Casablankman II", not S5E12 "Casablankman"
	const sequel =
		counted && at && words(at.name).join(' ').includes(title.whole.slice(0, counted.index));
	if (counted && !marked && !sequel) {
		const bare = title.whole.slice(0, counted.index);
		const uncounted =
			bare.replace(/ /g, '').length >= 4
				? titled({ whole: bare, first: bare }, listed!, [0, 2])
				: null;
		// nor a count TMDB keeps itself: Breaking News' `S01E05 - The Don't Laugh Newsroom Challenge #5`
		// is no S1E1 "The Don't Laugh Newsroom Challenge" beside S1E2 "…Challenge: Episode 2"
		const counts = listed!.some(
			(row) => row !== uncounted && ` ${words(row.name).join(' ')} `.includes(` ${bare} `)
		);
		if (
			uncounted &&
			!counts &&
			!/ (?:part |pt )?\d{1,2}$/.test(words(uncounted.name).join(' '))
		) {
			// and on an episode as long as that many of the season's, the count is its part: Cheers'
			// `S11E27.One.for.the.Road.2` is the second part of S11E25 "One for the Road" (98 minutes)
			const part = Number(counted[1]);
			return part >= 1 && part <= heldParts(listed!, uncounted)
				? [season!, uncounted.episode, undefined, part]
				: [season!, uncounted.episode];
		}
	}
	// a year-numbered file's title among the episodes TMDB aired that year: MythBusters' `S2007E18
	// Myth Evolution` (TVDB's "Myth Evolution!" of 2007) is not TMDB's S7E18 "Myth Evolution" of
	// 2009, TVDB's "Myth Evolution 2", nor `S2008E20 Viewer Special Threequel` its S0E17, the 2010
	// Buster's Cut of S0E11
	// nor a title of the show aired before the year the release's name gives: `The.Great.British.Bake.Off-
	// S14-…-2023` is Channel 4's 2023 series, which TMDB lists apart, and its `S14E02-Biscuit.Week`
	// is no "Biscuit Week" of the BBC's 2016 series
	const since = parseName(release).year;
	// nor another season's title dated with another year than the file's, the years plain() drops on
	// both sides aside: WWE SmackDown's `S11E1 - SmackDown - Jan. 02, 2009` is no S5E1 "SmackDown -
	// Jan. 02, 2003"
	const yearsOf = (text: string) =>
		/(?: (?:19|20)\d{2}){1,2}$/
			.exec(` ${words(text).join(' ')}`)?.[0]
			.trim()
			.split(' ') ?? [];
	const rest = ` ${words(titleRest(file, numbers)).join(' ')} `;
	const from = rest.indexOf(` ${title.whole} `);
	const dated =
		yearsOf(title.whole).at(-1) ??
		(from < 0
			? undefined
			: /^(?:19|20)\d{2}$/.exec(
					rest.slice(from + title.whole.length + 2).split(' ')[0]
				)?.[0]);
	const aired = (item: { name: string; airDate: string | null }) =>
		(season === null || season < 1900 || Boolean(item.airDate?.startsWith(String(season)))) &&
		!(since && item.airDate && Number(item.airDate.slice(0, 4)) < since) &&
		!(dated && yearsOf(item.name).length && !yearsOf(item.name).includes(dated));
	const others = await Promise.all(
		show.seasons
			.filter((row) => row.season !== season)
			.map(async (row) =>
				((await show.episodes(row.season)) ?? []).filter(aired).map((item) => ({
					...item,
					season: row.season,
				}))
			)
	);
	// a title TMDB gives one episode, and the part of it a file holds: Star Wars Rebels'
	// `S02E01.The.Siege.of.Lothal.Part2` is the second part of TMDB's S0E6 "The Siege of Lothal";
	// never where the episode at the file's number is that title's sequel: Brooklyn Nine-Nine's
	// `S03E05_Halloween Part III` is S3E5 "Halloween III", not the third part of S1E6 "Halloween"
	const parted = /^(.*\S) (?:part|pt) ?(\d{1,2})$/.exec(title.whole);
	const followed = at && ` ${words(at.name).join(' ')} `.includes(` ${parted?.[1]} `);
	const partOf = <T extends { name: string }>(list: T[]) => {
		const whole =
			parted && !followed && numbers.end === null
				? titled({ whole: parted[1], first: parted[1] }, list, [0, 2])
				: null;
		return whole && !PART.test(words(whole.name).join(' ')) ? whole : null;
	};
	// in the file's own season before another season's title: MasterChef's `S01E10.Top.6.Compete.Part.1`
	// is the first part of S1E7 "Top 6 Compete", not S3E14 "Top 6 Compete, Pt. 1"
	const ownPart = partOf(listed ?? []);
	if (ownPart) return [season!, ownPart.episode, undefined, Number(parted![2])];
	// a title too short to search the show by, at the file's own number in the one other season
	// that titles it so: VARYG's `BLEACH.S01E27.A` is TMDB's S2E27 "A", not S1E27
	if (title.whole.replace(/ /g, '').length < 3 && numbers.end === null) {
		const short = others
			.flat()
			.filter((row) => row.episode === episode && words(row.name).join(' ') === title.whole);
		if (short.length === 1) return [short[0].season, short[0].episode];
	}
	const anywhere = titled(title, others.flat());
	// the part a file names of the one it is titled as before its part: Jimmy Neutron's `S02E20 - Win,
	// Lose, Kaboom! (Part 3)` is the third part of TMDB's S0E5 "Win, Lose, and Kaboom!" (73 minutes)
	// (for a caller reading parts: one that does not keeps it a version of the episode)
	if (anywhere && parted && !followed && numbers.end === null && show.parts && partOf([anywhere]))
		return [anywhere.season, anywhere.episode, undefined, Number(parted[2])];
	if (anywhere) return [anywhere.season, anywhere.episode];
	// or the run in another season, named by two of its segments at least: Mickey Mouse Works'
	// `1x10 (10) Street Cleaner; Donald's Dinner Date; …` is TMDB's S2E5-E9, TMDB counting its first
	// season to `1x08`
	for (const list of others) {
		const elsewhere = list.length && (await bySegments(show, numbers, file, list, 2));
		if (Array.isArray(elsewhere)) return elsewhere;
	}
	// TMDB's title with the show's name before it: Ed, Edd n Eddy's `S00E05 - Big Picture Show` is
	// "Ed, Edd n Eddy's Big Picture Show", ODDTAXI's `S00E14 [Picture Drama]` "Odd Taxi Picture Drama"
	// QI's two letters too, before a title only: its `s00e07 - QI Comic Relief 2022 Special` is S0E11
	// "Comic Relief 2022 Special"
	const shows = show.names.map((name) => words(name).join('')).filter((name) => name.length >= 2);
	const key = keyWithoutShow(shows);
	const own = key(title.whole);
	const all = [...(listed ?? []).map((row) => ({ ...row, season: season! })), ...others.flat()];
	const shown =
		own.length >= 6 && numbers.end === null ? all.filter((row) => key(row.name) === own) : [];
	if (shown.length === 1) return [shown[0].season, shown[0].episode];
	// else in any season
	const whole = partOf(all);
	return whole ? [whole.season, whole.episode, undefined, Number(parted![2])] : null;
}

/**
 * A title run together without its show's name (`shows`, each run together) and its leading article,
 * remembered per show: a pack asks it of every episode of the show for every file.
 */
const keysWithoutShow = new Map<string, (text: string) => string>();
function keyWithoutShow(shows: string[]): (text: string) => string {
	const id = shows.join('|');
	const before = keysWithoutShow.get(id);
	if (before) return before;
	// and the show's name after an article: Robot Chicken's `S07E16 Bitch Pudding Special` is "The
	// Robot Chicken Bitch Pudding Special"
	const unshown = (text: string) => {
		const list = words(text);
		for (const from of list[0] === 'the' ? [0, 1] : [0])
			for (let k = from + 1; k < list.length; k++) {
				const head = list.slice(from, k).join('');
				if (
					shows.some(
						(name) =>
							head === name || (head === `${name}s` && list[k - 1].endsWith('s'))
					)
				)
					return list.slice(k);
			}
		// or after it: The World at War's `S00E01 - The Making of the Series` is S0E9 "The Making of
		// the Series: The World at War"
		for (let k = list.length - 1; k > 0; k--) {
			const tail = list.slice(k).join('');
			if (tail.length >= 3 && shows.includes(tail)) return list.slice(0, k);
		}
		return list;
	};
	// what is left, its leading article aside: MythBusters' `S16E10_MythBusters-The_Reunion` is S14E11
	// "Reunion"
	const known = remembered((text) => {
		const rest = unshown(text);
		return (rest.length > 1 && /^(?:the|a|an)$/.test(rest[0]) ? rest.slice(1) : rest).join('');
	}, 10_000);
	if (keysWithoutShow.size >= 50) keysWithoutShow.clear();
	keysWithoutShow.set(id, known);
	return known;
}

// What names a special as one beside its title: `- OVA - Water Slide`, `DC Comics Special II`.
const SPECIAL_WORDS = /^(?:ova|oad|ona|special|specials|sp|movie|film|the|a|an|episode|part)$/;
const NUMBERED_SPECIAL = /^(?:ova|oad|ona|special|sp)$/;

/**
 * A special's title as letters, the release's tags, the show's name, the special words and the
 * number after one left out.
 */
function specialKey(text: string, shows: string[]): string {
	const key = words(text.replace(LEADING_GROUPS, '').replace(BRACKETS, ' '))
		// the number after a special word (Fairy Tail's `OVA 1 - Welcome To Fairy Hills!!` is S0E1
		// "Welcome to Fairy Hills!!"), and "and" as either language says it (`Yankee-Kun To
		// Yankee-Chan` is "Yankee-kun and Yankee-chan", Japanese と)
		.filter(
			(word, at, list) =>
				!TAGS.test(word) &&
				!SPECIAL_WORDS.test(word) &&
				!/^(?:and|to)$/.test(word) &&
				!(/^\d{1,3}$/.test(word) && at > 0 && NUMBERED_SPECIAL.test(list[at - 1]))
		)
		.join('');
	const show = shows.find((name) => name && key.length > name.length && key.startsWith(name));
	return show ? key.slice(show.length) : key;
}

/**
 * The special TMDB lists in season 0 under a file's own title, for a file that names no number:
 * Teasing Master Takagi-san's `[KH] Teasing Master Takagi-san - OVA - Water Slide` is TMDB's
 * S0E1 "Water Slide", Robot Chicken's `Robot Chicken DC Comics Special II Villains in Paradise`
 * its S0E13 "DC Comics Special II: Villains in Paradise". Only one special titled so, and a title
 * of six letters or more, or the show's name with it: `Clean Opening A` names no special. A file
 * naming only the show and a special word is the show's one special, where TMDB lists one.
 */
export async function specialOf(
	show: PlacementShow,
	release: string,
	path: string
): Promise<Placement | null> {
	// a sample is no special: `rob.and.romesh.vs.s05e00.christmas.on.ice…sample.mkv`
	if (!show.seasons.some((row) => row.season === 0) || SAMPLE.test(path)) return null;
	const shows = [...show.names, parseName(release).title]
		.map((name) => specialKey(name, []))
		.sort((a, b) => b.length - a.length);
	// a title is a title under zurg's mark: `Fairy_Tail_x_Rave_OVA_-_06_[DVD]…-other` is S0E6
	const stem = (path.split('/').pop() ?? path).replace(EXTENSION, '').replace(ZURG_EXTRA, '');
	const key = specialKey(stem, shows);
	// a file naming the show and a special word alone, no number, is the one special TMDB lists where
	// it lists one: `Second.Chance.SP` is S0E1, `[Judas] Upotte!! - OVA` S0E1 "Behold! Laugh!"
	const said = words(stem.replace(LEADING_GROUPS, '').replace(BRACKETS, ' ')).filter(
		(word) => !TAGS.test(word)
	);
	if (
		shows.includes(key) &&
		said.some((word) => NUMBERED_SPECIAL.test(word)) &&
		!said.some((word) => /^\d+$/.test(word))
	) {
		const all = (await show.episodes(0)) ?? [];
		if (all.length === 1)
			return { season: 0, episode: all[0].episode, episodeEnd: null, how: 'tmdb' };
	}
	// a title too short alone past the show's name, where TMDB's holds the name: Fairy Tail's
	// `Fairy_Tail_x_Rave_OVA_-_06` is S0E6 "Fairy Tail x Rave"; never the show's name alone
	const whole = specialKey(stem, []);
	const short = key.length < 6;
	if (short && (whole === key || shows.includes(whole))) return null;
	const specials = ((await show.episodes(0)) ?? []).filter(
		(row) => !GENERIC.test(words(row.name).join(' '))
	);
	// TMDB's title with the show's name in it, the file's after the show's name: Fairy Tail's `OVA 6
	// - Fairy Tail x Rave` is S0E6 "Fairy Tail x Rave"; never the show's name alone
	const found = specials.filter((row) =>
		short
			? specialKey(row.name, []) === whole
			: specialKey(row.name, shows) === key ||
				(!shows.includes(key) && specialKey(row.name, []) === key)
	);
	const at = (row: { episode: number }): Placement => ({
		season: 0,
		episode: row.episode,
		episodeEnd: null,
		how: 'tmdb',
		titled: true,
	});
	if (found.length || short) return found.length === 1 ? at(found[0]) : null;
	// the title after a season's special number or a season alone, up to the release's tags, its part
	// as a number: Archer's `S03E00.Heart.of.Archness,Pt.1.1080p.WEB…` is S0E3 "Heart of Archness (1)",
	// Would I Lie to You's `S10 - Children in Need Special` S0E5 "Children in Need (Series 10)", or
	// after a season's film number: The Animals of Farthing Wood's `S1M1 - The Journey Begins` is S0E1
	// "The Journey Begins", Diagnosis Murder's `S08M01 Town Without Pity` S0E4
	const token =
		SCENE_TOKEN.exec(stem) ?? /(?:^|[\s._-])s\d{1,2}(?:m\d{1,2})?(?=[\s._-])/i.exec(stem);
	// what TMDB puts in parentheses may be a part (`Heart of Archness (1)`) or not (`Children in Need
	// (Series 10)`); a file's are its tags
	const titledAs = (text: string, tagged = false) =>
		plain(
			words(titleText(tagged ? text.replace(BRACKETS, ' ') : text)?.whole ?? '')
				.filter((word) => !SPECIAL_WORDS.test(word))
				.join(' ')
		);
	const own = token ? titledAs(stem.slice(token.index + token[0].length), true) : '';
	// a title of six letters or more, or of four after a season's episode 0, which says the file is a
	// special: `How the West Was Won S01E00 Pilot` is S0E1 "Pilot"
	const long = own.length >= (SPECIAL_ZERO.test(stem) ? 4 : 6);
	const named = long
		? specials.filter((row) =>
				[false, true].some((tagged) => titledAs(row.name, tagged) === own)
			)
		: [];
	if (named.length === 1) return at(named[0]);
	// several titled so but for the part the file names in parentheses: Archer's
	// `S03E00.Heart.of.Archness.(2).BluRay…` is S0E4 "Heart of Archness (2)"
	const untagged = token ? titledAs(stem.slice(token.index + token[0].length)) : '';
	const parted = named.filter((row) => titledAs(row.name) === untagged);
	if (named.length > 1 && untagged !== own && parted.length === 1) return at(parted[0]);
	// several titled so: the one of the year the file names (`call.the.midwife.s11e00.christmas.special.
	// 2022` is "Christmas Special 2022"), else the one aired after the season before the file's and by
	// its own's end: Would I Lie to You's `S15E00.At.Christmas` is S0E12 "At Christmas 2021" of
	// fourteen "At Christmas"
	const year = token
		? /(?:^|\D)((?:19|20)\d{2})(?!\d)/.exec(stem.slice(token.index + token[0].length))?.[1]
		: undefined;
	if (named.length && year) {
		const dated = named.filter(
			(row) => row.airDate?.startsWith(year) || row.name.includes(year)
		);
		return dated.length === 1 ? at(dated[0]) : null;
	}
	const season = Number(/(?:^|[^a-z0-9])s(\d{1,2})/i.exec(token?.[0] ?? '')?.[1]);
	if (named.length && season > 0) {
		const last = async (n: number) =>
			((await show.episodes(n)) ?? [])
				.flatMap((row) => (row.airDate ? [row.airDate] : []))
				.sort()
				.at(-1);
		const [from, to] = await Promise.all([season > 1 ? last(season - 1) : '0', last(season)]);
		const within =
			from && to
				? named.filter((row) => row.airDate && row.airDate > from && row.airDate <= to)
				: [];
		return within.length === 1 ? at(within[0]) : null;
	}
	if (named.length) return null;
	// a season's episode 0 no special is titled as, but an episode TMDB lists in a season:
	// `King.Of.The.Road.US.S01E00.Highway.To.Hell.10.Years.On.The.Road` is S1E1
	if (long && SPECIAL_ZERO.test(stem)) {
		const lists = await Promise.all(
			show.seasons
				.filter((row) => row.season > 0)
				.map(async (row) =>
					((await show.episodes(row.season)) ?? []).map((item) => ({
						...item,
						season: row.season,
					}))
				)
		);
		const same = lists
			.flat()
			.filter((row) => [false, true].some((tagged) => titledAs(row.name, tagged) === own));
		if (same.length === 1)
			return {
				season: same[0].season,
				episode: same[0].episode,
				episodeEnd: null,
				how: 'tmdb',
				titled: true,
			};
	}
	// a special TMDB titles by its segments, the file by the same at its end: To Love-Ru Darkness'
	// `OVA - 01 - Prologue - Pollen Plan - Body touch` is S0E7 "Prologue ~Commence Project~ / Pollen
	// Plan ~Dangerous Sister Love~ / Body Touch? ~Nyanderful~"
	const tail = stem
		.replace(LEADING_GROUPS, '')
		.split(/\s+-\s+/)
		.map((part) => fold(part));
	const segmented = specials.filter((row) => {
		const parts = row.name
			.replace(/~[^~]*~/g, ' ')
			.split(' / ')
			.map((part) => fold(part));
		return (
			parts.length >= 2 &&
			parts.every(Boolean) &&
			parts.join('|') === tail.slice(-parts.length).join('|')
		);
	});
	return segmented.length === 1 ? at(segmented[0]) : null;
}

// A season written after a show's name: `S2`, `Season 2`, `2nd Season`, `II`, `Second Season`.
const ORDINALS = [
	'first',
	'second',
	'third',
	'fourth',
	'fifth',
	'sixth',
	'seventh',
	'eighth',
	'ninth',
	'tenth',
];
const SPELLED_ORDINAL = new RegExp(`(?:^|(?<= ))(?:${ORDINALS.join('|')})(?= |$)`, 'g');
const ROMAN_SEASONS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
// an OVA word and the number after it: `OVA`, `OAD`, `OVA1`, `OVA - 2`
const OVA_WORD = /(?:^|[^a-z\d])(?:ova|oad)(?:[\s._-]*(\d{1,2}))?(?![a-z\d])/gi;

/**
 * A name's words without the season after them, and that season: `Mob Psycho 100 II` is 2; a
 * release's OVA words left out (`[Commie] Haikyuu!! OADs`, `Durarara!!x2_Ten_(+OVA)`).
 */
function seasonOff(text: string): { key: string; season: number | null } {
	const list = words(text).filter((word) => !/^(?:ova|oad)s?$/.test(word));
	const named = [...namedSeasons(text)];
	let season: number | null = named.length === 1 ? named[0] : null;
	const last = list.at(-1) ?? '';
	if (/^s\d{1,2}$/.test(last)) list.pop();
	else if (list.length > 2 && list.at(-2) === 'season' && /^\d{1,2}$/.test(last)) list.splice(-2);
	else if (last === 'season' && list.length > 2) {
		const word = list.at(-2)!;
		const ordinal = ORDINALS.indexOf(word);
		if (ordinal >= 0) season = ordinal + 1;
		if (ordinal >= 0 || /^\d{1,2}(?:st|nd|rd|th)$/.test(word)) list.splice(-2);
	} else if (list.length > 1 && ROMAN_SEASONS.indexOf(last) > 0) {
		season = ROMAN_SEASONS.indexOf(last) + 1;
		list.pop();
	}
	return { key: list.join(''), season };
}

/**
 * The special an OVA named only by its show and season is: the first TMDB lists after the last of
 * that season's episodes the release holds and before the next season starts, as long as the file
 * where its length is known, else the one special between them. [sam]'s `Dungeon ni Deai wo
 * Motomeru no wa Machigatteiru Darou ka III - OVA` is DanMachi's S0E4 (2021-04-28), the first after
 * S3's last episode (2020-12-19); `[YURI] Durarara!!x2 Shou OVA`, beside Shou's twelve episodes,
 * S0E3 (2015-07-22) after S2E12, where Ten's S0E4 follows S2E24. Nothing but tags after the word:
 * `II - OVA - NCED` is a creditless ending, `OVA - Water Slide` a title (`specialOf`).
 */
export async function seasonSpecialOf(
	show: PlacementShow,
	release: string,
	file: { path: string; duration?: number },
	held: Placement[]
): Promise<Placement | null> {
	if (!show.seasons.some((row) => row.season === 0) || SAMPLE.test(file.path)) return null;
	const stem = (file.path.split('/').pop() ?? file.path)
		.replace(EXTENSION, '')
		.replace(ZURG_EXTRA, '')
		.replace(LEADING_GROUPS, '')
		.replace(BRACKETS, ' ');
	const marks = [...stem.matchAll(OVA_WORD)];
	if (marks.length !== 1) return null;
	const end = marks[0].index! + marks[0][0].length;
	const after = titleText(stem.slice(end))?.whole ?? '';
	if (after && !/^v\d$/.test(after)) return null;
	const number = marks[0][1] ? Number(marks[0][1]) : null;
	const own = seasonOff(stem.slice(0, marks[0].index!));
	const shows = [...show.names, parseName(release).title].map((name) => seasonOff(name).key);
	// or the show and a season by TMDB's name: `Haikyuu!! Karasuno High School vs. Shiratorizawa
	// Academy - OAD` is the third season's
	const titledSeason = show.seasons.find(
		(row) =>
			row.season > 0 &&
			row.name &&
			shows.some((key) => key && own.key === key + words(row.name!).join(''))
	)?.season;
	if (!own.key || (!shows.includes(own.key) && !titledSeason)) return null;
	const seasons = new Set(held.map((found) => found.season));
	const regular = show.seasons.filter((row) => row.season > 0);
	// a show of one season, or a release of its OVAs alone naming none: `[Commie] Haikyuu!! - OAD`
	const season =
		own.season ??
		titledSeason ??
		(seasons.size === 1 ? [...seasons][0] : null) ??
		releaseSeason(release) ??
		(regular.length === 1 || !seasons.size ? 1 : null);
	if (!season) return null;
	const listed = (await show.episodes(season)) ?? [];
	const ofSeason = held.filter((found) => found.season === season);
	const last = ofSeason.length
		? Math.max(...ofSeason.map((found) => found.episodeEnd ?? found.episode))
		: listed.at(-1)?.episode;
	const ended = listed.find((row) => row.episode === last)?.airDate;
	if (!ended) return null;
	const next = show.seasons.find((row) => row.season === season + 1)?.airDate ?? null;
	const between = ((await show.episodes(0)) ?? [])
		.filter((row) => row.airDate && row.airDate > ended && (!next || row.airDate < next))
		.sort((a, b) => a.airDate!.localeCompare(b.airDate!) || a.episode - b.episode);
	const seconds = file.duration;
	// as long as the file by TMDB's runtime: Haikyuu's four-minute picture dramas are no OAD
	const fits = seconds
		? between.filter(
				(row) =>
					row.runtime &&
					Math.abs(row.runtime * 60 - seconds) <= Math.max(300, seconds / 4)
			)
		: between.length === 1 && !number
			? between
			: [];
	// a numbered one is that one of them: Asobi Asobase's five-minute `OVA1` and `OVA2` are S0E1 and
	// S0E2, its 13-minute `OAD` S0E3
	const at = (number ?? 1) - 1;
	const found = fits[at];
	if (
		!found ||
		fits[at + 1]?.airDate === found.airDate ||
		fits[at - 1]?.airDate === found.airDate
	)
		return null;
	return { season: 0, episode: found.episode, episodeEnd: null, how: 'tmdb' };
}

/**
 * The episode TMDB lists as aired on the day a daily show's file names, in the last season to
 * start by then or the one before it: `WWE.RAW.2026.10.05.NF.DEF.1080p.WEB.h265-HEEL` is Raw's
 * S34E40 (rex#12). Only one episode that day, of one of the days the name may mean.
 */
export async function airDated(show: PlacementShow, path: string): Promise<Placement | null> {
	const days = airDates((path.split('/').pop() ?? path).replace(EXTENSION, ''));
	const found: [number, number][] = [];
	for (const day of days) {
		const started = show.seasons
			.filter((row) => row.season > 0 && row.airDate !== null && row.airDate <= day)
			.sort((a, b) => b.airDate!.localeCompare(a.airDate!))
			.slice(0, 2);
		for (const row of started) {
			for (const item of (await show.episodes(row.season)) ?? []) {
				if (item.airDate === day) found.push([row.season, item.episode]);
			}
		}
	}
	return found.length === 1
		? {
				season: found[0][0],
				episode: found[0][1],
				episodeEnd: null,
				how: 'airdate',
				titled: true,
			}
		: null;
}

/**
 * A release's placements with every file its title did not place taken off an episode a
 * file's title did: Friends' `S06E17.The.One.with.Unagi` is TMDB's S6E16, so the pack's
 * `S06E16.The.One.That.Could.Have.Been.Part.2` is not, and its numbers place it nowhere.
 */
export function yieldToTitles(placements: (Placement | null)[]): (Placement | null)[] {
	// a part of an episode yields only to a file titled onto that same part
	const key = (p: Placement) => `${p.season}|${p.episode}|${p.part ?? ''}`;
	// and to every episode of a titled run: SpongeBob's `S08E12.Barnacle.Face.&.Pet.Sitter.Pat` holds
	// S8E13-E14, so `S08E14.Bubble.Trouble.&.The.Way.of.the.Sponge`, its title placing it nowhere, is
	// no S8E14. Never a run its numbers alone stretch past the episode its title names: The Office's
	// `S06E04-E05.Niagara` is TMDB's S6E4 alone, and `S06E06.Mafia` its S6E5
	const run = (p: Placement) =>
		Array.from({ length: (p.episodeEnd ?? p.episode) - p.episode + 1 }, (_, n) =>
			key({ ...p, episode: p.episode + n })
		);
	const named = new Set(
		placements.flatMap((p) => (p?.titled ? (p.titledRun ? run(p) : [key(p)]) : []))
	);
	const kept = placements.map((p) => (p && !p.titled && named.has(key(p)) ? null : p));
	// and a titled file's own span, which its numbers alone stretch past the episode its title names,
	// ends before an episode another file holds: Miami Vice's `S01E01-E02 Brother's Keeper` is TMDB's
	// S1E1 alone, S1E2 "Heart of Darkness" the pack's `S01E03`
	const held = new Set(kept.flatMap((q) => (q ? (q.titledRun ? run(q) : [key(q)]) : [])));
	return kept.map((p) => {
		if (!p?.titled || p.titledRun || !p.episodeEnd) return p;
		const end = run(p).findIndex((k, n) => n > 0 && held.has(k));
		return end < 1 ? p : { ...p, episodeEnd: end > 1 ? p.episode + end - 1 : null };
	});
}

/**
 * A release's placements with a file titled as the two parts TMDB numbers "(1)" and "(2)" moved to
 * the first, where it lands on the second beside a file its own marker titles so: Ratched's
 * `S01E04.Angel.of.Mercy` and `S01E05.Angel.of.Mercy.Part.II` both landed on S1E4 "Angel of Mercy
 * (2)", and the first is S1E3 "Angel of Mercy (1)". Never onto an episode a file already holds.
 */
export async function unmarkedFirstParts(
	show: PlacementShow,
	titles: ({ whole: string } | null)[],
	placements: (Placement | null)[]
): Promise<(Placement | null)[]> {
	// every episode of a run
	const held = new Set(
		placements.flatMap((p) =>
			p
				? Array.from(
						{ length: (p.episodeEnd ?? p.episode) - p.episode + 1 },
						(_, n) => `${p.season}|${p.episode + n}`
					)
				: []
		)
	);
	const moved = [...placements];
	for (const [at, p] of placements.entries()) {
		const title = titles[at]?.whole;
		if (!p?.titled || p.episodeEnd !== null || p.part || !title || PART.test(title)) continue;
		const listed = (await show.episodes(p.season)) ?? [];
		const stem = (n: number) => (row: { name: string }) =>
			new RegExp(`\\(${n}\\)\\s*$`).test(row.name) &&
			words(row.name).join(' ') === `${title} ${n}`;
		const second = listed.find((row) => row.episode === p.episode);
		const marked = placements.some(
			(q, k) =>
				k !== at &&
				q?.titled &&
				q.season === p.season &&
				q.episode === p.episode &&
				new RegExp(`^${title} (?:part |pt )?2$`).test(titles[k]?.whole ?? '')
		);
		const first = listed.filter(stem(1));
		if (!second || !stem(2)(second) || !marked || first.length !== 1) continue;
		const key = `${p.season}|${first[0].episode}`;
		if (held.has(key)) continue;
		held.add(key);
		moved[at] = { ...p, episode: first[0].episode };
	}
	return moved;
}

/**
 * A release's placements with those the IMDb rule made taken back where they do not keep its
 * files' order. IMDb's order is not every release's: Firefly's DVD-ordered `S01E12`-`E14` (The
 * Message, Heart of Gold, Objects in Space) are IMDb's Heart of Gold, Trash and The Message,
 * which TMDB files as S0E3, S0E1 and S0E2; read by IMDb's numbers they come out scrambled.
 */
export function keepImdbOrder(
	numbers: (FileNumbers | null)[],
	placements: (Placement | null)[]
): (Placement | null)[] {
	const bySeason = new Map<number | null, number[]>();
	placements.forEach((p, at) => {
		if (p?.how !== 'imdb') return;
		const season = numbers[at]?.season ?? null;
		bySeason.set(season, [...(bySeason.get(season) ?? []), at]);
	});
	const refused = new Set<number>();
	for (const ats of bySeason.values()) {
		const ordered = [...ats].sort((a, b) => numbers[a]!.episode - numbers[b]!.episode);
		const keepsOrder = ordered.every((at, n) => {
			if (n === 0) return true;
			const [was, now] = [placements[ordered[n - 1]]!, placements[at]!];
			return (
				numbers[ordered[n - 1]]!.episode === numbers[at]!.episode ||
				now.season > was.season ||
				(now.season === was.season && now.episode > was.episode)
			);
		});
		if (!keepsOrder) ats.forEach((at) => refused.add(at));
	}
	return placements.map((p, at) => (refused.has(at) ? null : p));
}

/**
 * Files of a season folder numbered on from the season before it, as one run: [Anime Time]'s
 * `My Hero Academia Season 02/My Hero Academia - 14` is the season's first episode, the 14th
 * of the show. Read so only when the folder's lowest number is the first after every earlier
 * season's episodes; their season is then left to the absolute count.
 */
export function absoluteFolders(
	files: { folder: string | null; numbers: FileNumbers | null }[],
	seasons: TmdbSeason[]
): (FileNumbers | null)[] {
	const lowest = new Map<string, number>();
	const key = (f: { folder: string | null; numbers: FileNumbers | null }) =>
		f.numbers?.borrowed && f.numbers.season !== null && f.numbers.season > 1
			? `${f.folder}|${f.numbers.season}`
			: null;
	for (const file of files) {
		const at = key(file);
		if (at) lowest.set(at, Math.min(lowest.get(at) ?? Infinity, file.numbers!.episode));
	}
	const before = (season: number) =>
		seasons
			.filter((row) => row.season > 0 && row.season < season)
			.reduce((sum, row) => sum + row.episodes, 0);
	// the release's lowest number in each season it names, among files numbered alike: Clannad's
	// `S02E22` beside `S02E23` numbers season 2 from its start, so E23 is no 23rd episode of the
	// show; Monster Rancher's `Season 3/… - 53v2 - …` beside `s03e02` is counted through it
	const alike = (n: FileNumbers) => `${n.season}|${n.borrowed ? 'folder' : 'name'}`;
	const first = new Map<string, number>();
	for (const { numbers } of files) {
		if (numbers?.season) {
			first.set(
				alike(numbers),
				Math.min(first.get(alike(numbers)) ?? Infinity, numbers.episode)
			);
		}
	}
	return files.map((file) => {
		const numbers = file.numbers;
		if (!numbers || numbers.season === null) return numbers;
		const earlier = before(numbers.season);
		const at = key(file);
		if (at && earlier > 0 && lowest.get(at) === earlier + 1)
			return { ...numbers, season: null };
		return numbers.season > 1 && first.get(alike(numbers))! <= earlier
			? { ...numbers, fromStart: true }
			: numbers;
	});
}

/**
 * A number counted through TMDB's numbered seasons: one with no season, an anime's
 * `S01E1100`, or an anime's `S03E46` that is episode 46 of the show and the third season's
 * ninth. A western show's named season is never counted through: `Show - 101 - Title` in
 * `Season 1` is a code, not the 101st episode.
 */
async function absolute(
	show: PlacementShow,
	season: number | null,
	episode: number,
	anime: boolean,
	placed: (at: [number, number], how: PlacementRule) => Promise<Placement | null>
): Promise<Placement | null> {
	if (season !== null && !anime) return null;
	const numbered = show.seasons
		.filter((row) => row.season > 0)
		.sort((a, b) => a.season - b.season);
	// the season's nth episode as TMDB numbers it
	const nth = async (row: TmdbSeason, n: number): Promise<[number, number]> => [
		row.season,
		(await show.episodes(row.season))?.[n - 1]?.episode ?? n,
	];
	let before = 0;
	for (const row of numbered) {
		if (season !== null && season > 1 && row.season === season) {
			return episode > row.episodes && episode - before <= row.episodes
				? placed(await nth(row, episode - before), 'absolute')
				: null;
		}
		if ((season === null || season === 1) && episode <= before + row.episodes) {
			return placed(await nth(row, episode - before), 'absolute');
		}
		before += row.episodes;
	}
	return null;
}

/** An episode as TVDB's default order or TMDB's season lists give it, for `alignTvdb`. */
export interface ListedEpisode {
	season: number;
	episode: number;
	airDate: string | null;
	name: string;
	runtime: number | null;
}

/** TMDB's episode for one of TVDB's: the last of two TMDB episodes it holds, or its part of one. */
export interface AlignedEpisode {
	season: number;
	episode: number;
	episodeEnd: number | null;
	part: number | null;
}

const dayOf = (date: string | null) => {
	const time = date ? Date.parse(date) : NaN;
	return Number.isFinite(time) ? Math.round(time / 86_400_000) : null;
};
/** Aired within a day of each other: TVDB and TMDB give Lost's season 4 finale a day apart. */
const near = (a: ListedEpisode, b: ListedEpisode) => {
	const [x, y] = [dayOf(a.airDate), dayOf(b.airDate)];
	return x !== null && y !== null && Math.abs(x - y) <= 1;
};
/** One episode as long as two together: Lost's 85-minute S4E13 on TMDB is TVDB's 43 + 42. */
const holdsBoth = (whole: number | null, a: number | null, b: number | null) =>
	Boolean(whole && a && b) &&
	Math.abs(whole! - (a! + b!)) <= 0.2 * (a! + b!) &&
	whole! >= 1.5 * Math.max(a!, b!);

/**
 * TVDB's "X (1)" and "X (2)" in a row, and TMDB's one episode titled X: its two halves whatever the
 * runtimes say. TMDB gives My Name Is Earl's S3E6 "Our Other Cops is On!" 39 minutes, one too few for
 * `holdsBoth` on TVDB's 25 + 25.
 */
const titledHalves = (whole: ListedEpisode, first: ListedEpisode, second: ListedEpisode) => {
	const stem = /^(.*\S)\s*\(1\)$/.exec(first.name)?.[1];
	return (
		stem !== undefined &&
		fold(stem) !== '' &&
		fold(whole.name) === fold(stem) &&
		fold(second.name) === fold(`${stem} (2)`) &&
		second.season === first.season &&
		second.episode === first.episode + 1
	);
};

/** One episode as long as several together: Samurai Jack's 72-minute "The Trilogy" on TMDB is TVDB's 24 + 24 + 24. */
const holdsAll = (whole: number | null, parts: (number | null)[]) => {
	if (!whole || parts.some((part) => !part)) return false;
	const sum = (parts as number[]).reduce((x, y) => x + y, 0);
	return Math.abs(whole - sum) <= 0.2 * sum && whole >= 1.5 * Math.max(...(parts as number[]));
};

/**
 * TMDB's episode for each of TVDB's that TMDB numbers otherwise, keyed `season|episode` by
 * TVDB's numbers: release groups number as TVDB does, and TMDB lists some seasons otherwise
 * (Lost's season 4 finale is TVDB's E13 and E14, TMDB's one 85-minute E13).
 *
 * Both lists' regular episodes are read in their own order. An episode titled as one of the
 * other's alone, by letters, is that one, where the titles keep both orders: titles outrank air
 * dates, which TMDB gives Below Deck Mediterranean's season 6 a week after TVDB. Between two such
 * pairs, as many of each pair in order; otherwise they are read in runs of days a day or less
 * apart, where as many of each pair in order, two of TVDB's on one of TMDB's as long as both
 * (beside a titled pair too) are its two parts, as are TVDB's on one TMDB titles by as many segments, and one of TVDB's as long as two of TMDB's spans
 * them. An episode left over is a special on the other side when one is titled so within a day.
 * A season TVDB's mostly paired episodes do not cover maps nothing; where it is mapped, an
 * episode TMDB lacks is null if its number is another's on TMDB. Lists that agree map nothing.
 */
/**
 * Whether two titles of one episode differ only in their wording's small words or endings: every word of
 * the shorter begins a word of the longer, or shares its first five letters with one, or the longer's
 * letters begin with the shorter's ("Kangaroo" / "Kangaroo Race!", "Fruit & Vegetables" / "Fruit or
 * Vegetables", "Spiderweb" / "Spider Webs!", "Sneeze" / "Sneezing!"). Four letters at least.
 */
export function looselyTitled(x: string, y: string): boolean {
	const small = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'with']);
	const [p, q] = [x, y].map((name) => words(name).filter((word) => !small.has(word)));
	if (p.length === 0 || q.length === 0) return false;
	const [short, long] = p.join('').length <= q.join('').length ? [p, q] : [q, p];
	if (short.join('').length < 4 || fold(x) === fold(y)) return false;
	return (
		long.join('').startsWith(short.join('')) ||
		short.every((word) =>
			long.some(
				(other) =>
					other.startsWith(word) ||
					(word.length >= 5 && word.startsWith(other.slice(0, 5)))
			)
		)
	);
}

export function alignTvdb(tvdb: ListedEpisode[], tmdb: ListedEpisode[], alternate = false) {
	const order = (a: ListedEpisode, b: ListedEpisode) =>
		a.season - b.season || a.episode - b.episode;
	const [a, b] = [tvdb, tmdb].map((list) => list.filter((row) => row.season > 0).sort(order));
	// TVDB's index → TMDB's index, and the part or the last TMDB index it holds
	const pairs = new Map<number, { at: number; part?: number; end?: number }>();
	const taken = new Set<number>();
	// TVDB's episodes paired as the parts of one long episode of TMDB's (`holdsAll`), mapped in a
	// season whose other episodes pair not
	const parted = new Set<string>();
	const pair = (i: number, j: number, more: { part?: number; end?: number } = {}) => {
		pairs.set(i, { at: j, ...more });
		taken.add(j);
		if (more.end !== undefined) taken.add(more.end);
	};
	// titles as letters, where one names a single episode of its list
	const unique = (list: ListedEpisode[]) => {
		const seen = new Map<string, number>();
		list.forEach((row, n) => {
			const name = fold(row.name);
			if (name.length >= 4 && !GENERIC.test(words(row.name).join(' ')))
				seen.set(name, seen.has(name) ? -1 : n);
		});
		return seen;
	};
	const [namedA, namedB] = [unique(a), unique(b)];
	const titled = [...namedA].flatMap(([name, i]) =>
		i >= 0 && (namedB.get(name) ?? -1) >= 0 ? [[i, namedB.get(name)!]] : []
	);
	titled.sort((x, y) => x[0] - y[0]);
	// the longest run of them in both orders bounds the stretches left to air dates
	const tails: number[] = [];
	const before: number[] = [];
	titled.forEach(([, j], n) => {
		let [lo, hi] = [0, tails.length];
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (titled[tails[mid]][1] < j) lo = mid + 1;
			else hi = mid;
		}
		before[n] = lo > 0 ? tails[lo - 1] : -1;
		tails[lo] = n;
	});
	const anchors: number[][] = [];
	for (let n = tails.at(-1) ?? -1; n >= 0; n = before[n]) anchors.unshift(titled[n]);
	// a title out of both orders where it is long or aired within two months: TVDB lists the
	// Berenstain Bears' segments in another order than TMDB, but LEGO Masters' "Finale" of 2020 is
	// not its 2021 one. Within one season both lists number, a title is that episode however far
	// apart they date it: TVDB keeps Buffy's "Earshot" as S3E18, dated before Columbine held it back
	// five months, TMDB as S3E22, dated as it aired
	const chained = new Set(anchors);
	// never TMDB's episode that TVDB lists at its own numbers, aired the same day and titled alike: MasterChef
	// Australia's S18E41 "Mystery Box Challenge: The Judge's Fridge" of 2026 is TVDB's S18E41 "Invention
	// Test: The Judge's Fridge", not its S17E9 of 2025 titled as TMDB's. Alike, the words of one begin the
	// other's ("Reunion", "Reunion, Part 1") or both end in the same three: Popeye's TMDB S2E36 "Seer-ring
	// Is Believer-ring" is TVDB's S1E35, TVDB's S2E36 of that day "The Wiffle Bird's Revenge" another
	const alike = (x: string, y: string) => {
		const [p, q] = [words(x), words(y)];
		const [short, long] = p.length <= q.length ? [p, q] : [q, p];
		let tail = 0;
		while (tail < short.length && p[p.length - 1 - tail] === q[q.length - 1 - tail]) tail++;
		return (
			(short.join('').length >= 4 && short.every((word, n) => long[n] === word)) || tail >= 3
		);
	};
	const twin = (j: number) =>
		a.some(
			(row) =>
				row.season === b[j].season &&
				row.episode === b[j].episode &&
				near(row, b[j]) &&
				alike(row.name, b[j].name)
		);
	for (const found of titled) {
		const [p, q] = [dayOf(a[found[0]].airDate), dayOf(b[found[1]].airDate)];
		const long = fold(a[found[0]].name).length >= 12 && !twin(found[1]);
		const season = a[found[0]].season === b[found[1]].season;
		if (
			chained.has(found) ||
			long ||
			season ||
			p === null ||
			q === null ||
			Math.abs(p - q) <= 60
		)
			pair(found[0], found[1]);
	}
	// in TVDB's alternate order, its "X (1)" and "X (2)" in a row, in one season, are the two parts of
	// the one regular episode TMDB titles X, however TVDB dates them: it dates The Office's "Goodbye,
	// Michael (1)" seven months after its "(2)", TMDB's S7E21 "Goodbye, Michael". Not in its others:
	// TVDB's aired "Imaginationland (2)" is South Park's S11E11 "Imaginationland, Episode II" on TMDB
	if (alternate)
		a.forEach((row, i) => {
			const stem = /^(.*\S)\s*\(1\)$/.exec(row.name)?.[1];
			const next = a[i + 1];
			const j = stem ? (namedB.get(fold(stem)) ?? -1) : -1;
			if (
				j < 0 ||
				pairs.has(i) ||
				pairs.has(i + 1) ||
				taken.has(j) ||
				next?.season !== row.season ||
				fold(next.name) !== fold(`${stem} (2)`)
			)
				return;
			pair(i, j, { part: 1 });
			pair(i + 1, j, { part: 2 });
		});
	// an episode of two is long for its own season: TMDB gives every LEGO Masters episode 90 minutes
	const usual = new Map<string, number>();
	const long = (row: ListedEpisode, side: 0 | 1) => {
		const at = `${side}|${row.season}`;
		if (!usual.has(at)) {
			const times = (side ? b : a)
				.flatMap((other) =>
					other.season === row.season && other.runtime ? [other.runtime] : []
				)
				.sort((x, y) => x - y);
			usual.set(at, times[times.length >> 1] ?? Infinity);
		}
		return (row.runtime ?? 0) >= 1.5 * usual.get(at)!;
	};
	const runs = (is: number[], js: number[]) => {
		// as many of each: in order, where their air dates do not disagree (TMDB dates My Brilliant
		// Friend as it aired in the US, TVDB as in Italy, a week sooner)
		if (is.length === js.length) {
			is.forEach((i, n) => {
				const [x, y] = [dayOf(a[i].airDate), dayOf(b[js[n]].airDate)];
				if (x === null || y === null || Math.abs(x - y) <= 1) pair(i, js[n]);
			});
			return;
		}
		const day = (row: ListedEpisode) => dayOf(row.airDate);
		const all = [
			...is
				.filter((i) => day(a[i]) !== null)
				.map((i) => ({ side: 0, n: i, day: day(a[i])! })),
			...js
				.filter((j) => day(b[j]) !== null)
				.map((j) => ({ side: 1, n: j, day: day(b[j])! })),
		].sort((x, y) => x.day - y.day || x.side - y.side || x.n - y.n);
		const found: [number, number, { part?: number; end?: number }][] = [];
		// the parts of one long episode, which their runtimes and day pair however the rest are dated
		const whole: [number, number, { part?: number; end?: number }][] = [];
		for (let start = 0; start < all.length;) {
			let end = start + 1;
			while (end < all.length && all[end].day - all[end - 1].day <= 1) end++;
			const run = all.slice(start, end);
			start = end;
			const t = run.filter((row) => row.side === 0).map((row) => row.n);
			const m = run.filter((row) => row.side === 1).map((row) => row.n);
			if (t.length === m.length) t.forEach((i, n) => found.push([i, m[n], {}]));
			else if (
				t.length === 2 &&
				m.length === 1 &&
				(titledHalves(b[m[0]], a[t[0]], a[t[1]]) ||
					(long(b[m[0]], 1) &&
						holdsBoth(b[m[0]].runtime, a[t[0]].runtime, a[t[1]].runtime)))
			)
				found.push([t[0], m[0], { part: 1 }], [t[1], m[0], { part: 2 }]);
			// three of TVDB's or more on one of TMDB's as long as all of them together, in order, are its
			// parts: Samurai Jack's TMDB S1E1 "The Trilogy" (72 minutes) is TVDB's S1E1 "I: The
			// Beginning", S1E2 "II: The Samurai Called Jack" and S1E3 "III: The First Fight", one day
			else if (
				t.length >= 3 &&
				m.length === 1 &&
				long(b[m[0]], 1) &&
				holdsAll(
					b[m[0]].runtime,
					t.map((i) => a[i].runtime)
				)
			)
				t.forEach((i, n) => whole.push([i, m[0], { part: n + 1 }]));
			// TMDB's one episode titled by as many segments as TVDB lists that day: Freakazoid's S1E1 "Five
			// Day Forecast / Dance of Doom / Hand Man" is TVDB's S1E1-E3, one part each
			else if (
				m.length === 1 &&
				t.length > 1 &&
				b[m[0]].name.split(' / ').length === t.length
			)
				t.forEach((i, n) => found.push([i, m[0], { part: n + 1 }]));
			else if (
				t.length === 1 &&
				m.length === 2 &&
				order(b[m[1]], { ...b[m[0]], episode: b[m[0]].episode + 1 }) === 0 &&
				long(a[t[0]], 0) &&
				holdsBoth(a[t[0]].runtime, b[m[0]].runtime, b[m[1]].runtime)
			)
				found.push([t[0], m[0], { end: m[1] }]);
			// one more on one side, aired on a day the other airs none, each other day one of each: that
			// day's alone pair. TMDB lists Mister Rogers' Neighborhood's "Mister Rogers Talks to Parents
			// About Discipline" (S12E1, 1982-02-28) the day before the week TVDB's S12E1-E5 and TMDB's
			// S12E2-E6 air, one a day
			else if (Math.abs(t.length - m.length) === 1) {
				const days = new Map<number, { t: number[]; m: number[] }>();
				for (const row of run) {
					const at = days.get(row.day) ?? { t: [], m: [] };
					(row.side === 0 ? at.t : at.m).push(row.n);
					days.set(row.day, at);
				}
				const both = [...days.values()].filter((at) => at.t.length && at.m.length);
				if (
					[...days.values()].every((at) => at.t.length <= 1 && at.m.length <= 1) &&
					both.length === Math.min(t.length, m.length)
				)
					for (const at of both) found.push([at.t[0], at.m[0], {}]);
			}
		}
		// air dates in another order than both lists' pair nothing: TVDB dates Monster Rancher's
		// E11 after its E13
		const sorted = [...found].sort((x, y) => x[0] - y[0]);
		if (sorted.every((x, n) => n === 0 || x[1] >= sorted[n - 1][1]))
			for (const [i, j, more] of found) pair(i, j, more);
		// (Samurai Jack's TVDB dates its season 1 in another order than it numbers it)
		for (const [i, j, more] of whole) {
			pair(i, j, more);
			parted.add(`${a[i].season}|${a[i].episode}`);
		}
	};
	// and, between two of them, a title one list words a little otherwise than the other, alone in that
	// stretch on both sides: TVDB titles Blippi Wonders' S2E2-E6 as Max does, "Fruit & Vegetables",
	// "Kangaroo", "Spiderweb", "Sneeze", "Ducks", TMDB its S1E15-E19 "Fruit or Vegetables", "Kangaroo
	// Race!", "Spider Webs!", "Sneezing!", "Sink or Float With Ducks!", dated months apart (fun,
	// 2026-12-19)
	const bounds = [[-1, -1], ...anchors, [a.length, b.length]];
	const loose: number[][] = [];
	for (let n = 1; n < bounds.length; n++) {
		const [[i0, j0], [i1, j1]] = [bounds[n - 1], bounds[n]];
		const found: number[][] = [];
		// never an episode the other list airs one of the same day: dates that agree say more than words
		// that nearly do. TVDB titles Sailor Moon in English as its Japanese titles read and TMDB as its
		// dub, and TVDB's S1E35 "Returning Memories: Usagi and Mamoru's Past" is TMDB's S1E35 of that day,
		// not its S1E44 "The Past Returns"
		// each side's days in the stretch, and its titles' words by their first four letters, so that only
		// titles sharing a word are compared: a show of a thousand episodes and no anchor is one stretch
		const days = (list: ListedEpisode[], from: number, to: number) => {
			const out = new Set<number>();
			for (let k = from + 1; k < to; k++) {
				const day = dayOf(list[k].airDate);
				if (day !== null) out.add(day);
			}
			return out;
		};
		const [daysA, daysB] = [days(a, i0, i1), days(b, j0, j1)];
		const airedNear = (row: ListedEpisode, other: Set<number>) => {
			const day = dayOf(row.airDate);
			return day !== null && (other.has(day) || other.has(day - 1) || other.has(day + 1));
		};
		const stems = (name: string) =>
			new Set(words(name).flatMap((word) => (word.length >= 4 ? [word.slice(0, 4)] : [])));
		const byStem = new Map<string, number[]>();
		for (let j = j0 + 1; j < j1; j++) {
			// (and titles each list gives one episode alone: TMDB titles four of Mister Rogers' S14 "Work",
			// TVDB each its own way, "Work: How People Design and Make Postage Stamps")
			if (taken.has(j) || airedNear(b[j], daysA) || (namedB.get(fold(b[j].name)) ?? -1) < 0)
				continue;
			for (const stem of stems(b[j].name)) byStem.set(stem, [...(byStem.get(stem) ?? []), j]);
		}
		for (let i = i0 + 1; i < i1; i++) {
			if (pairs.has(i) || airedNear(a[i], daysB) || (namedA.get(fold(a[i].name)) ?? -1) < 0)
				continue;
			const candidates = new Set(
				[...stems(a[i].name)].flatMap((stem) => byStem.get(stem) ?? [])
			);
			for (const j of [...candidates].sort((x, y) => x - y))
				if (looselyTitled(a[i].name, b[j].name)) found.push([i, j]);
		}
		const once = found.filter(
			([i, j]) =>
				found.filter((x) => x[0] === i).length === 1 &&
				found.filter((x) => x[1] === j).length === 1
		);
		// the most of them in both orders: TMDB lists Blippi Wonders' "Squirrels" before "Volcano", TVDB
		// after it
		const best: number[][][] = [];
		for (const x of once) {
			const before = best.filter((run) => run.at(-1)![1] < x[1]);
			const longest = before.reduce<number[][]>(
				(top, run) => (run.length > top.length ? run : top),
				[]
			);
			best.push([...longest, x]);
		}
		loose.push(
			...best.reduce<number[][]>((top, run) => (run.length > top.length ? run : top), [])
		);
	}
	for (const [i, j] of loose) pair(i, j);
	// the TVDB episodes a title paired, exactly or loosely
	const byTitle = new Set(
		[...titled.filter(([i, j]) => pairs.get(i)?.at === j), ...loose].map(([i]) => i)
	);
	const ends = [
		[-1, -1],
		...[...anchors, ...loose].sort((x, y) => x[0] - y[0]),
		[a.length, b.length],
	];
	for (let n = 1; n < ends.length; n++) {
		const [[i0, j0], [i1, j1]] = [ends[n - 1], ends[n]];
		const span = (from: number, to: number, used: (k: number) => boolean) =>
			Array.from({ length: to - from - 1 }, (_, k) => from + 1 + k).filter((k) => !used(k));
		const [is, js] = [span(i0, i1, (i) => pairs.has(i)), span(j0, j1, (j) => taken.has(j))];
		// one episode alone between two that pair by title on both sides is the other's, however the
		// two lists date it: Blippi Wonders' TVDB S3E4 "Biggest Dino", between "Whiskers" and "Soggy
		// Cereal", is TMDB's S2E4 "Biggest Dinosaur", aired seven months sooner
		if (
			is.length === 1 &&
			js.length === 1 &&
			n > 1 &&
			n < ends.length - 1 &&
			a[is[0]].season === a[i0].season &&
			a[is[0]].season === a[i1].season &&
			b[js[0]].season === b[j0].season &&
			b[js[0]].season === b[j1].season
		) {
			pair(is[0], js[0]);
			continue;
		}
		runs(is, js);
	}
	// a titled pair's TMDB episode as long as it and the TVDB episode beside it, aired within a day
	for (const [i, j] of anchors) {
		for (const [first, second] of [
			[i, i + 1],
			[i - 1, i],
		]) {
			const other = first === i ? second : first;
			if (other < 0 || other >= a.length || pairs.has(other) || pairs.get(i)?.part) continue;
			if (
				!near(a[other], b[j]) ||
				!holdsBoth(b[j].runtime, a[first].runtime, a[second].runtime)
			)
				continue;
			pair(first, j, { part: 1 });
			pair(second, j, { part: 2 });
			break;
		}
	}
	// TMDB's episode titled by its segments, "A / B", each of them one of TVDB's titled so alone and aired
	// within a day of it, every segment so: Stillwater's S1E7 "Loud Colors / Tied up in Knots" is TVDB's
	// S1E13 and S1E14, its parts
	const segments = new Map<string, { j: number; part: number }[]>();
	b.forEach((row, j) => {
		const parts = row.name.split(' / ');
		if (parts.length > 1 && !taken.has(j))
			parts.forEach((part, n) =>
				segments.set(fold(part), [...(segments.get(fold(part)) ?? []), { j, part: n + 1 }])
			);
	});
	const held = new Map<number, [number, number][]>();
	a.forEach((row, i) => {
		const found =
			pairs.has(i) || namedA.get(fold(row.name)) !== i ? [] : segments.get(fold(row.name));
		if (found?.length === 1 && near(row, b[found[0].j]))
			held.set(found[0].j, [...(held.get(found[0].j) ?? []), [i, found[0].part]]);
	});
	for (const [j, rows] of held)
		if (rows.length === b[j].name.split(' / ').length)
			for (const [i, part] of rows) pair(i, j, { part });
	// an episode between two pairs is the one between theirs, aired within days of it: TVDB dates
	// Bleach's S2E13 two days before TMDB's S1E33, which the pairs before and after them hold between
	// them (Diners, Drive-Ins and Dives' S11E1 "From Pork to Tofu" is two weeks off TMDB's, another)
	a.forEach((row, i) => {
		const [before, after] = [pairs.get(i - 1), pairs.get(i + 1)];
		if (pairs.has(i) || !before || !after || before.part || after.part) return;
		if (before.end !== undefined || after.end !== undefined) return;
		const at = before.at + 1;
		const [x, y] = [dayOf(row.airDate), dayOf(b[at]?.airDate ?? null)];
		if (
			after.at === at + 1 &&
			!taken.has(at) &&
			x !== null &&
			y !== null &&
			Math.abs(x - y) <= 3
		)
			pair(i, at);
	});
	const key = (row: { season: number; episode: number }) => `${row.season}|${row.episode}`;
	const one = (
		row: ListedEpisode,
		more: { part?: number; end?: number } = {}
	): AlignedEpisode => ({
		season: row.season,
		episode: row.episode,
		episodeEnd: more.end === undefined ? null : b[more.end].episode,
		part: more.part ?? null,
	});
	const to = new Map<string, AlignedEpisode>();
	for (const [i, found] of pairs) to.set(key(a[i]), one(b[found.at], found));
	// a leftover regular episode the other side lists as a special, titled so within a day
	const specials = (list: ListedEpisode[]) => {
		const byName = new Map<string, ListedEpisode[]>();
		for (const row of list)
			if (row.season === 0)
				byName.set(fold(row.name), [...(byName.get(fold(row.name)) ?? []), row]);
		return (row: ListedEpisode) =>
			fold(row.name).length >= 3
				? byName.get(fold(row.name))?.find((other) => near(other, row))
				: undefined;
	};
	const [onTmdb, onTvdb] = [specials(tmdb), specials(tvdb)];
	a.forEach((row, i) => {
		const other = !pairs.has(i) && onTmdb(row);
		if (other) to.set(key(row), one(other));
	});
	// leftover episodes TVDB numbers "(1)" and "(2)" of a special TMDB lists whole, titled so within a
	// day, are its parts: TVDB's DVD order opens Star Wars Rebels with "Spark of Rebellion (1)" and
	// "(2)", TMDB's S0E5 "Spark of Rebellion"
	const halves = new Map<string, { row: ListedEpisode; part: number }[]>();
	for (const [i, row] of a.entries()) {
		const marked = /^(.*\S)\s*\((\d)\)$/.exec(row.name);
		if (!marked || pairs.has(i) || to.has(key(row))) continue;
		halves.set(fold(marked[1]), [
			...(halves.get(fold(marked[1])) ?? []),
			{ row, part: Number(marked[2]) },
		]);
	}
	for (const rows of halves.values()) {
		const whole = rows.map(({ row }) =>
			onTmdb({ ...row, name: row.name.replace(/\s*\(\d\)$/, '') })
		);
		if (rows.length < 2 || !whole[0] || whole.some((other) => other !== whole[0])) continue;
		rows.forEach(({ row, part }) => to.set(key(row), one(whole[0]!, { part })));
	}
	b.forEach((row, j) => {
		const other = !taken.has(j) && onTvdb(row);
		if (other && !to.has(key(other))) to.set(key(other), one(row));
	});
	// a season is mapped only where most of TVDB's dated or paired episodes paired
	// (or half of them by title: TVDB's Blippi Wonders S3 lists four TMDB never does and TMDB misspells
	// a fifth, and its other ten pair by title but one)
	const seasons = new Map<number, [number, number, number]>();
	for (const [i, row] of a.entries()) {
		const paired = to.has(key(row));
		if (!paired && dayOf(row.airDate) === null) continue;
		const [count, listed, titles] = seasons.get(row.season) ?? [0, 0, 0];
		seasons.set(row.season, [
			count + (paired ? 1 : 0),
			listed + 1,
			titles + (byTitle.has(i) ? 1 : 0),
		]);
	}
	const mapped = (season: number) => {
		const [count, listed, titles] = seasons.get(season) ?? [0, 0, 0];
		return season === 0 || count * 4 >= listed * 3 || titles * 2 >= listed;
	};
	const out = new Map<string, AlignedEpisode | null>();
	const targets = new Set<string>();
	for (const [at, aligned] of to) {
		if (!mapped(Number(at.split('|')[0])) && !parted.has(at)) continue;
		targets.add(key(aligned));
		if (at !== key(aligned) || aligned.part !== null || aligned.episodeEnd !== null)
			out.set(at, aligned);
	}
	// TVDB's episode TMDB lacks, whose number names another TVDB episode's on TMDB: no episode
	for (const row of a) {
		if (mapped(row.season) && !to.has(key(row)) && targets.has(key(row)))
			out.set(key(row), null);
	}
	return out;
}

/**
 * TMDB's episode for each of TVDB's that is a part of it, keyed `season|episode` by TVDB's numbers,
 * for a season a release numbers past TMDB's list (`alignedLookup`): TVDB's episode titled, by
 * letters and once on each side, as one segment of TMDB's "A / B" is that segment's part. Coven
 * Academy's S1E12 "Between Worlds" is part 1 of TMDB's S1E6 "Between Worlds / What She Saw",
 * though TVDB dates all 21 segments one day; Richie Rich's S2E39 "No Substitute for a Watch Dog
 * [Treasure Chest]" part 2 of S2E8, where TVDB lists two more short [Gems] each day than TMDB names.
 */
export function alignParts(tvdb: ListedEpisode[], tmdb: ListedEpisode[]) {
	const named = (name: string) => {
		const text = fold(name);
		return text.length >= 4 && !GENERIC.test(words(name).join(' ')) ? text : null;
	};
	// a title twice on a side, or a whole TMDB title, names no one segment
	const segments = new Map<string, { row: ListedEpisode; part: number } | null>();
	for (const row of tmdb.filter((row) => row.season > 0)) {
		const parts = row.name.split(' / ');
		parts.forEach((part, n) => {
			const text = named(part);
			if (text)
				segments.set(
					text,
					segments.has(text) || parts.length < 2 ? null : { row, part: n + 1 }
				);
		});
	}
	const own = new Map<string, ListedEpisode | null>();
	for (const row of tvdb.filter((row) => row.season > 0)) {
		const text = named(row.name.replace(/\s*\[[^\]]*\]\s*$/, ''));
		if (text) own.set(text, own.has(text) ? null : row);
	}
	const out = new Map<string, AlignedEpisode>();
	const set = (row: ListedEpisode, whole: ListedEpisode, part: number) =>
		out.set(`${row.season}|${row.episode}`, {
			season: whole.season,
			episode: whole.episode,
			episodeEnd: null,
			part,
		});
	for (const [text, row] of own) {
		const hit = segments.get(text);
		if (row && hit) set(row, hit.row, hit.part);
	}
	// TVDB's "X" and "X Ⅱ" of one day, the two halves Korean broadcasters air of the one episode TMDB
	// lists that day: Doctor John's S1E29 "떠나는 사람의 마음" and S1E30 "… Ⅱ" (2019-09-06) are TMDB's
	// S1E15, whose runtime need not say so (Distorted's halves of 60 and 35 minutes, TMDB's 30)
	const listed = tvdb.filter((row) => row.season > 0);
	for (const first of listed) {
		const second = listed.find(
			(row) => row.season === first.season && row.episode === first.episode + 1
		);
		const marked = second && /^(.*\S)\s*Ⅱ$/.exec(second.name);
		const day = dayOf(first.airDate);
		if (!marked || !fold(first.name) || fold(marked[1]) !== fold(first.name)) continue;
		if (day === null || dayOf(second.airDate) !== day) continue;
		const that = tmdb.filter((row) => row.season > 0 && dayOf(row.airDate) === day);
		if (that.length !== 1) continue;
		set(first, that[0], 1);
		set(second, that[0], 2);
	}
	return out;
}
