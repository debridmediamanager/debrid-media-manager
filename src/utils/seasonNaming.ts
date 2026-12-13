/**
 * What a release title *itself* says about seasons and episodes.
 *
 * `ptt` is the parser everything else here leans on, and for an automated add
 * it is not enough on its own. Measured over 4,498 real titles pulled from the
 * live index on 2026-09-12 (18 shows, three seasons each), it invents an
 * episode number out of parts of the name that have nothing to do with
 * episodes:
 *
 *   The.Wire.S02.720p.WEB-DL.2xRus.Eng.HDCLUB        -> episode 2   (from `2xRus`)
 *   Breaking.Bad.S01.2160p.WEB-DL.5xRus.Ukr.Eng...   -> episode 5   (from `5xRus`)
 *   Breaking.Bad.S01.1080p.3D.FULL-SBS.HEVC...       -> episode 3   (from `3D`)
 *   The Wire - Temporada 1 Completa [Cap. 101_113]   -> episode 101 (from `Cap. 101`)
 *
 * 131 of the 310 rows it called single episodes - 42% - were whole season
 * packs. Left unchecked that is wrong in both directions at once: the pack is
 * dropped from the pack list because it "has an episode", and it is offered as
 * one episode, so a run adds a whole season believing it got episode two and
 * then adds eleven more releases for the episodes it thinks are still missing.
 *
 * So these functions read the notations release groups actually write, and an
 * automated add requires them to agree with `ptt` before it spends a slot. Over
 * that same corpus the season reader confirmed all but three of the 3,630 packs
 * `ptt` accepted, and contradicted none of them - the residue is malformed
 * (`Black.Mirror.S011080p`) or mojibake (`3Âª Temporada`), and refusing those is
 * the right answer for an unattended add.
 */

// `[Erai-raws] …`, `[SubsPlease] …`, `… [8FAE9300].mkv`: what fansubs name and scene releases do not.
const SHAPED = /^\s*\[[^\]]+\]|[[(][0-9A-F]{8}[\])]/i;
export const fansubShaped = (name: string) => SHAPED.test(name);

// Spanish scene's chapter, its season before its episode: `The Boys [4k 2160p][Cap.507]` is S5E7, `Los
// Simpson - Temporada 23 [HDTV][Cap 2302]` S23E2; never a pack's range (`[Cap. 101_113]`)
export const SPANISH_CHAPTER = /\[cap[.\s]?(\d{1,2})(\d{2})\]/i;

/**
 * Separators release names put between tokens. `_` is in here because
 * `The Wire_S02` is a real shape and a plain word boundary does not see the
 * gap between `e` and `_`; brackets are here for `All Seasons (1-8)`.
 */
// with the no-break space of `Saison\u00a05`
const SEP = '[ \\u00a0._\\-_()\\[\\]]*';

/**
 * Words that introduce a season number. English plus the ones real release
 * groups ship - measured in the corpus: `Temporada` (Spanish/Portuguese),
 * `saison` (French), `Sezon`/`sezona` (Slavic), `Сезон` (Russian), and
 * `Staffel`/`stagione` for good measure. DMM's shared hashlists add British
 * `Series 1`, Czech `Série 1`, `4. serie`, Dutch `Seizoen`, Hungarian `1. Évad` and Polish `Sezony 1-3`
 * (`hashlist-names-2026-11-11.json`). `series` leads `s[ée]rie`, so `Series 1` is not
 * read as `serie` and an `s`.
 */
const SEASON_WORDS =
	'seasons?|temporadas?|saisons?|stagioni|stagione|staffel|series|s[ée]rie|seizoen|[ée]vad|sez[óo]n[ay]?|sezon|сезон[а-я]*';

/**
 * `S03`, `S03E04`, `S01v2`, `S02SP2`; never a group's tag (`-S4LVE`, `-S0NiC`) or Joy's
 * `10bit S99 Joy`, 199 of 3,141 season changes over the first 596k hashlist hashes re-read.
 */
const S_TOKEN = new RegExp(
	`(?:^|[^A-Za-z0-9])s(\\d{1,2})(?![0-9]|(?![epsv])[a-z]|\\s+joy\\b)`,
	'gi'
);
const S_RANGE = new RegExp(
	`(?:^|[^A-Za-z0-9])s(\\d{1,2})${SEP}(?:-|–|—|~|to|thru|through)${SEP}s?(\\d{1,2})(?![0-9])`,
	'gi'
);
/** `[S1S2S3]`: tokens written back to back, where only the first follows a separator. */
const S_CHAIN = /(?:^|[^A-Za-z0-9])((?:s\d{1,2}){2,})(?![0-9])/gi;
// a word of its own: `ZZSeries.25.12.09` is a site and a date
const SEASON_WORD = new RegExp(`(?:^|[^a-z])(?:${SEASON_WORDS})`, 'gi');
/**
 * `3ª Temporada`, `2nd Season` - the number leads the word instead of following it. Never
 * a year's last digits: `Grimm 2011 Season 1` and `(2016) Season 1-6` name no season 11 or 16.
 */
// a number standing alone, the word right after it: never `Sense8.Season`, `S02E01 Season of`,
// `[MP4].[Season.1]`, `1977-81 Season 4` or `(Kaiju No. 8) (Season 2)`
const LEADING_NUMBER = new RegExp(
	`(?:^|[\\s._(\\[])(\\d{1,2})(?:st|nd|rd|th|ª|°)?[ \\u00a0._-]*(?:${SEASON_WORDS})`,
	'gi'
);

// `Season #23`: a number sign may lead the number; `Series.1.2of5` is its second of five
// episodes and `Complete Series [ 4K ]` its resolution
const NUMBER_RUN = new RegExp(
	`^${SEP}#?(\\d{1,2})(?:st|nd|rd|th|ª|°)?(?![0-9]|of\\d|k(?![a-z]))`,
	'i'
);
/**
 * What may join two numbers in a list. A bare space or dot counts, because
 * `Seasons 1.2.3.4.5` and `Season 1 2 3 4 5 6 7 8 9 10` are both real - and a
 * resolution cannot be mistaken for a season here, since `1080p` fails the
 * two-digit-then-non-digit test above.
 */
// a word links only as a word: `Season 19 E19-48` is season 19's episodes, not seasons 19 `e` 19-48
const NUMBER_LINK = new RegExp(
	`^(?:${SEP}(?:,|&|\\+|(?:and|y|e|to|thru|through)(?![a-z0-9])|·|-|–|—|~)${SEP}|[ .]+)`,
	'i'
);
const RANGE_LINK = new RegExp(`^${SEP}(?:-|–|—|~|to|thru|through)${SEP}$`, 'i');

/** A cap on how many seasons a single range may span, so junk cannot claim forty. */
const MAX_RANGE = 40;

const addRange = (into: Set<number>, from: number, to: number) => {
	if (from < 1 || to < from || to - from > MAX_RANGE) return;
	for (let n = from; n <= to; n++) into.add(n);
};

/**
 * Every season the title names, by any notation. An empty set means the title
 * says nothing about seasons - not that it names none.
 */
export function namedSeasons(title: string): Set<number> {
	const found = new Set<number>();
	if (!title) return found;

	// Ranges first (`S01-S05`, `S1~3`); the single-token pass below then adds
	// the endpoints again harmlessly.
	for (const match of title.matchAll(S_RANGE)) {
		addRange(found, Number(match[1]), Number(match[2]));
	}
	for (const match of title.matchAll(S_TOKEN)) {
		found.add(Number(match[1]));
	}
	for (const match of title.matchAll(S_CHAIN)) {
		for (const season of match[1].split(/s/i).slice(1)) found.add(Number(season));
	}
	for (const match of title.matchAll(LEADING_NUMBER)) {
		found.add(Number(match[1]));
	}
	// `6x23`, `2X21`, `[01x01-04 из 08]`; `7.1x265` is the audio and the codec
	for (const match of title.matchAll(NXM)) {
		if (!/^26[45]$/.test(match[2])) found.add(Number(match[1]));
	}

	// The word form, followed by a run of numbers that may be a list, a range,
	// or a single value: `Season 3`, `Seasons 1-5`, `Season 1, 2, 3, 4 & 5`.
	for (const match of title.matchAll(SEASON_WORD)) {
		let rest = title.slice(match.index! + match[0].length);
		let previous: number | null = null;
		let joinWasRange = false;

		for (;;) {
			const number = NUMBER_RUN.exec(rest);
			if (!number) break;
			const value = Number(number[1]);
			if (joinWasRange && previous !== null) addRange(found, previous, value);
			else found.add(value);
			previous = value;
			rest = rest.slice(number[0].length);

			const link = NUMBER_LINK.exec(rest);
			if (!link) break;
			joinWasRange = RANGE_LINK.test(link[0]);
			rest = rest.slice(link[0].length);
		}
	}

	return found;
}

/**
 * `S03E04` and friends, which is the only notation that proves a season *and*
 * an episode at once. `3x04` counts too; `2xRus` and `x265` do not, because the
 * digits have to sit on the left of the `x` and more digits on the right.
 */
const SXXEYY = new RegExp(`(?:^|[^A-Za-z0-9])s(\\d{1,2})${SEP}e(\\d{1,3})(?![0-9])`, 'gi');
const NXM = new RegExp(`(?:^|[^A-Za-z0-9])(\\d{1,2})x(\\d{1,3})(?![0-9])`, 'gi');
/** A further episode hanging off one `SxxEyy`: `E05`, `-E06`. */
const EPISODE_RUN = new RegExp(`^(${SEP})e?(\\d{1,3})(?![0-9])`, 'i');
const EPISODE_RANGE_LINK = new RegExp(`^${SEP}(?:-|–|—|~|to)${SEP}e?$`, 'i');
/** A two-parter spans a couple of episodes; anything wider is a mis-read. */
const MAX_EPISODE_RANGE = 60;

const pairKey = (season: number, episode: number) => `${season}:${episode}`;

/**
 * Every `season`/`episode` pair the title names, as `"<season>:<episode>"`
 * keys. An empty set means the title names no episode at all, which is what a
 * season pack looks like.
 */
export function namedEpisodes(title: string): Set<string> {
	const found = new Set<string>();
	if (!title) return found;

	for (const match of title.matchAll(NXM)) {
		found.add(pairKey(Number(match[1]), Number(match[2])));
	}

	for (const match of title.matchAll(SXXEYY)) {
		const season = Number(match[1]);
		let previous = Number(match[2]);
		found.add(pairKey(season, previous));

		let rest = title.slice(match.index! + match[0].length);
		for (;;) {
			const run = EPISODE_RUN.exec(rest);
			if (!run) break;
			const join = run[1];
			const isRange = EPISODE_RANGE_LINK.test(`${join}e`) || EPISODE_RANGE_LINK.test(join);
			// Continue a run only across an episode marker or a dash. A bare
			// separator would read `S01E01 1080p` as episode 1080.
			if (!isRange && !/e/i.test(run[0].slice(join.length))) break;
			const value = Number(run[2]);
			if (isRange && previous <= value && value - previous <= MAX_EPISODE_RANGE) {
				for (let episode = previous; episode <= value; episode++) {
					found.add(pairKey(season, episode));
				}
			} else {
				found.add(pairKey(season, value));
			}
			previous = value;
			rest = rest.slice(run[0].length);
		}
	}

	return found;
}

/** Whether the title itself names this season. */
export function titleNamesSeason(title: string, season: number): boolean {
	return namedSeasons(title).has(season);
}

/** The episodes of one season that the title names, in ascending order. */
export function episodesNamedForSeason(title: string, season: number): number[] {
	const prefix = `${season}:`;
	const episodes: number[] = [];
	for (const key of namedEpisodes(title)) {
		if (!key.startsWith(prefix)) continue;
		episodes.push(Number(key.slice(prefix.length)));
	}
	return episodes.sort((a, b) => a - b);
}

/** Whether the title names no episode whatsoever, which is what a pack looks like. */
export function titleNamesNoEpisode(title: string): boolean {
	return namedEpisodes(title).size === 0;
}
