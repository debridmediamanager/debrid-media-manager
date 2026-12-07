import { foundTitles, yearsIn } from '@/services/scrapedVerdicts/rules';
import { isMovieTitleType } from '@/utils/imdbTitleTypes';

/**
 * Whether a cached release a page reports may be recorded under that page's title.
 *
 * A recorded release keeps its first title, and DMM Cast offers it on that title to everyone,
 * so one filed from the wrong page stays wrong (Twelve Monkeys on Shawshank, 2026-12-07). The
 * junk cleaner's verdicts catch releases it has judged (`misfiledReleases`); these two checks
 * catch the rest from what the release itself says. Both refuse only on clear evidence and
 * never ask for the title in the name on its own: a release is often named in a language
 * IMDb has no alias for ("Posesion Infernal" for Evil Dead, "Robo Selvagem" for The Wild
 * Robot), and 2.5% of releases the cleaner kept on their page lack every listed title.
 *
 * Calibrated 2026-12-07 on 13,266 real `Available` rows: of 7,957 the cleaner kept on their
 * title these refuse 9 (0.11%), four of them misfiled after all (Laputa: Castle in the Sky kept
 * on SKY Castle, Kill Bill: The Whole Bloody Affair on Yuki's Revenge); the rest are names
 * IMDb has no alias for ("PoC.At.World's.End", an Italian Pokemon title, a Russian
 * transliteration) and an Asterix pack. A refusal only leaves one cache record unwritten. Of
 * 2,309 never judged they refuse 102 (4.4%), nearly all misfiled (Sinister 2 on Sinister,
 * Bad Boys for Life on the 1983 Bad Boys, Gold Rush on ER); of 3,000 the repair moved, 47%.
 */

/** What IMDb says about the title a release is reported under. */
export type TitleFacts = {
	titleType: string;
	/** Start year; null when IMDb has none. */
	year: number | null;
	/** Every name IMDb knows the title by, in any language. */
	titles: string[];
};

export type RecordRefusal =
	/** A film's release whose years are all two or more from the film's. */
	| 'year'
	/** content-identifier named another title, and nothing names this one. */
	| 'identified-elsewhere';

const YEAR_RANGE = /((?:19|20)\d\d)\s*[-–]\s*((?:19|20)\d\d)/g;

/**
 * A film's release dated two or more years from the film, as Sinister 2 (2015) is from
 * Sinister (2012). One year off is normal: release years differ by country. A range that
 * spans the film ("Collection (1974-2017)") is a set holding it, and a show is exempt because
 * its seasons carry their own years.
 */
export function wrongYear(facts: TitleFacts, releaseNames: string[]): boolean {
	if (!isMovieTitleType(facts.titleType) || !facts.year) return false;
	const year = facts.year;
	const years = releaseNames.flatMap((name) => yearsIn(name));
	if (years.length === 0 || years.some((y) => Math.abs(y - year) <= 1)) return false;
	return !spansYear(facts, releaseNames);
}

/** A set dated by a range that holds the title's year: "Quadrilogie 1975-1987" holds Jaws 3-D. */
function spansYear(facts: TitleFacts, releaseNames: string[]): boolean {
	const year = facts.year;
	if (!year) return false;
	return releaseNames.some((name) =>
		[...name.matchAll(YEAR_RANGE)].some(([, from, to]) => +from <= year && year <= +to)
	);
}

/** Whether any of the title's names appears in the release's name or its files' names. */
export function namesTitle(facts: TitleFacts, names: string[]): boolean {
	return names.some((name) => foundTitles(name, facts.titles).length > 0);
}

/**
 * Why a release reported under `imdbId` must not be recorded there, or null when nothing
 * says it is another title's. `releaseNames` are the release's own names (the provider's
 * filename and original filename), which carry its year; `fileNames` its biggest files.
 * `identifiedAs` holds the titles content-identifier confidently named for the release.
 */
export function refusalOf(
	imdbId: string,
	facts: TitleFacts | null,
	releaseNames: string[],
	fileNames: string[],
	identifiedAs: string[]
): RecordRefusal | null {
	if (!facts) return null;
	const names = releaseNames.filter(Boolean);
	if (wrongYear(facts, names)) return 'year';
	const others = [...new Set(identifiedAs)];
	// content-identifier names a set by one of its films; a range holding this title wins
	if (
		others.length === 1 &&
		!spansYear(facts, names) &&
		others[0] !== imdbId &&
		!namesTitle(facts, [...names, ...fileNames.filter(Boolean)])
	) {
		return 'identified-elsewhere';
	}
	return null;
}

/** The names of a release's biggest files, the ones a title would be read from. */
export function biggestFileNames(files: { path: string; bytes: number }[], count = 3): string[] {
	return [...files]
		.sort((a, b) => b.bytes - a.bytes)
		.slice(0, count)
		.map((file) => file.path);
}

/** What an availability route answers when it refuses to record a release. */
export const REFUSAL_MESSAGES: Record<'collection' | RecordRefusal, string> = {
	collection: 'This release belongs to several other titles',
	year: "This release's year is not this film's",
	'identified-elsewhere': 'This release is another title',
};
