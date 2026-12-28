import { yearsIn } from '@/services/scrapedVerdicts/rules';
import { isMovieTitleType } from '@/utils/imdbTitleTypes';
import type { PrismaClient } from '@prisma/client';
import {
	namesTitle,
	refusalOf,
	wrongYear,
	type RecordRefusal,
	type TitleFacts,
} from './releaseTitleCheck';

/**
 * Releases recorded under a title they do not belong to.
 *
 * A cached release (`Available`, `AvailableAd`, `AvailableDl`) keeps the first title it was
 * recorded under, on purpose: a re-add from another page must not move it for everybody. So
 * when a title's scraped list once held another film's releases and a member added one from
 * that page, the release stayed filed there after the junk cleaner removed it from the list.
 * Shawshank (tt0111161) held Twelve Monkeys, Heat, Se7en and a dozen more 1995 remuxes, and
 * DMM Cast offered them on Shawshank (2026-12-07).
 *
 * The cleaner's verdicts say where a release belongs. A release is misfiled under a title
 * only when all three hold: the cleaner trashed it from that title, never kept it there (a
 * release can be judged under several filenames), and kept it under another title. The
 * last condition matters: a trash verdict alone also covers releases filed correctly but
 * trashed by a rule for something other than the title (Phantom Menace's 1080p DDP release
 * under tt0120915).
 */

export type VerdictRow = { hash: string; imdbId: string; verdict: string };

/** The title part of a cast id: `tt0903747:1:1` is filed under `tt0903747`. */
const baseOf = (imdbId: string) => imdbId.split(':')[0];

/**
 * For each hash misfiled under `imdbId`, the titles the cleaner kept it under instead.
 * Hashes that are not misfiled are absent.
 */
export function misfiledUnder(imdbId: string, rows: VerdictRow[]): Map<string, string[]> {
	const title = baseOf(imdbId);
	const byHash = new Map<string, VerdictRow[]>();
	for (const row of rows) {
		const hash = row.hash.toLowerCase();
		byHash.set(hash, [...(byHash.get(hash) ?? []), row]);
	}
	const misfiled = new Map<string, string[]>();
	for (const [hash, verdicts] of byHash) {
		const here = verdicts.filter((v) => v.imdbId === title);
		if (!here.some((v) => v.verdict === 'trash')) continue;
		if (here.some((v) => v.verdict === 'keep')) continue;
		const elsewhere = [
			...new Set(
				verdicts
					.filter((v) => v.imdbId !== title && v.verdict === 'keep')
					.map((v) => v.imdbId)
			),
		].sort();
		if (elsewhere.length > 0) misfiled.set(hash, elsewhere);
	}
	return misfiled;
}

type VerdictReader = Pick<PrismaClient, 'scrapedVerdict'>;

/** `misfiledUnder` for `hashes`, read from `ScrapedVerdict` by hash. */
export async function findMisfiled(
	prisma: VerdictReader,
	imdbId: string,
	hashes: string[]
): Promise<Map<string, string[]>> {
	// a row without a hash cannot be judged, so it is never misfiled
	const wanted = [...new Set(hashes.filter(Boolean).map((hash) => hash.toLowerCase()))];
	if (wanted.length === 0) return new Map();
	const rows = await prisma.scrapedVerdict.findMany({
		where: { hash: { in: wanted } },
		select: { hash: true, imdbId: true, verdict: true },
	});
	return misfiledUnder(imdbId, rows);
}

/** `items` without the ones misfiled under `imdbId`, in their order. */
export async function withoutMisfiled<T extends { hash: string }>(
	prisma: VerdictReader,
	imdbId: string,
	items: T[]
): Promise<T[]> {
	const misfiled = await findMisfiled(
		prisma,
		imdbId,
		items.map((item) => item.hash)
	);
	return misfiled.size === 0
		? items
		: items.filter((item) => !item.hash || !misfiled.has(item.hash.toLowerCase()));
}

type YearFacts = Pick<TitleFacts, 'titleType' | 'year'>;
/** IMDb type and year by title, held for the process: they do not change between requests. */
const yearFactsCache = new Map<string, YearFacts | null>();

/** Empties the per-process IMDb year cache; tests that vary a title's facts call it. */
export const forgetYearFacts = () => {
	yearFactsCache.clear();
	titleNamesCache.clear();
};

async function yearFactsOf(
	prisma: Pick<PrismaClient, 'imdbTitleBasics'>,
	imdbId: string
): Promise<YearFacts | null> {
	if (yearFactsCache.has(imdbId)) return yearFactsCache.get(imdbId)!;
	const basics = await prisma.imdbTitleBasics.findUnique({
		where: { tconst: imdbId },
		select: { titleType: true, startYear: true },
	});
	const facts = basics ? { titleType: basics.titleType, year: basics.startYear ?? null } : null;
	if (yearFactsCache.size >= 20_000) yearFactsCache.clear();
	yearFactsCache.set(imdbId, facts);
	return facts;
}

/**
 * `items` a film's Cast list may offer: not misfiled under it (`withoutMisfiled`), and no file
 * dated as another film. A pack filed under one film holds the others: the "500 top movies"
 * collection under Shawshank put Marnie (1964) and The Sting (1973) on Shawshank's list, and a
 * Godfather pack offers Part II (1974) and III (1990) on The Godfather (1972). `wrongYear` on
 * the file's own name drops those and keeps files without a year (`00000.m2ts`). Measured on
 * 4,001 files of releases the cleaner kept on their film (2026-12-07): it drops 112, all a
 * pack's other films or extras, and leaves 3 of 3,616 releases with nothing to offer.
 */
export async function offerable<T extends { hash: string }>(
	prisma: Pick<PrismaClient, 'scrapedVerdict' | 'imdbTitleBasics' | 'imdbTitleAkas'>,
	imdbId: string,
	items: T[],
	fileName: (item: T) => string
): Promise<T[]> {
	if (items.length === 0) return items;
	const filed = await withoutMisfiled(prisma, imdbId, items);
	const title = baseOf(imdbId);
	const facts = await yearFactsOf(prisma, title);
	if (!facts) return filed;
	const film = { ...facts, titles: [] };
	const base = (item: T) => fileName(item).split('/').pop() ?? '';
	const dated = filed.filter((item) => !wrongYear(film, [base(item)]));
	if (!isMovieTitleType(facts.titleType)) return dated;
	// A pack's other films from the same years: In the Line of Fire (1993) and Disclosure
	// (1994) rode the "500 top movies" pack onto Shawshank (1994). In a pack, a file named
	// with a year must also name the film. Of 4,001 files of releases the cleaner kept, this
	// drops 10: featurettes, a Ghibli collection's other films, The Last Jedi in a Solo pack,
	// and one transliterated X-Men ("Ludi X"). Outside packs a film named in a language IMDb
	// has no alias for keeps its place.
	const perRelease = new Map<string, number>();
	// counted before the year rule thins it: a pack stays a pack
	for (const item of filed) perRelease.set(item.hash, (perRelease.get(item.hash) ?? 0) + 1);
	if (![...perRelease.values()].some((n) => n >= PACK_FILES)) return dated;
	const names = await titleNamesOf(prisma, title);
	return dated.filter(
		(item) =>
			(perRelease.get(item.hash) ?? 0) < PACK_FILES ||
			yearsIn(base(item)).length === 0 ||
			namesTitle({ ...film, titles: names }, [base(item)])
	);
}

/** Files of one release in a film's list that make it a pack rather than one film. */
const PACK_FILES = 3;

const titleNamesCache = new Map<string, string[]>();

/** Every name IMDb knows a title by, held for the process. */
async function titleNamesOf(
	prisma: Pick<PrismaClient, 'imdbTitleBasics' | 'imdbTitleAkas'>,
	imdbId: string
): Promise<string[]> {
	const cached = titleNamesCache.get(imdbId);
	if (cached) return cached;
	const [basics, akas] = await Promise.all([
		prisma.imdbTitleBasics.findUnique({
			where: { tconst: imdbId },
			select: { primaryTitle: true, originalTitle: true },
		}),
		prisma.imdbTitleAkas.findMany({ where: { titleId: imdbId }, select: { title: true } }),
	]);
	const names = [
		...new Set(
			[basics?.primaryTitle, basics?.originalTitle, ...akas.map((a) => a.title)].filter(
				(t): t is string => !!t && t.trim().length > 0
			)
		),
	];
	if (titleNamesCache.size >= 5_000) titleNamesCache.clear();
	titleNamesCache.set(imdbId, names);
	return names;
}

/** Where a reported release is recorded, or why it is not recorded at all. */
export type RecordDecision =
	| { imdbId: string }
	| {
			/**
			 * `collection`: the cleaner kept it under several titles, so no one page holds it.
			 * The rest are `releaseTitleCheck`'s.
			 */
			refused: 'collection' | RecordRefusal;
	  };

type RecordReader = Pick<
	PrismaClient,
	'scrapedVerdict' | 'imdbTitleBasics' | 'imdbTitleAkas' | 'hashIdentification'
>;

/** IMDb's type, year and every name of a title; null when IMDb has no record of it. */
export async function titleFacts(
	prisma: Pick<PrismaClient, 'imdbTitleBasics' | 'imdbTitleAkas'>,
	imdbId: string
): Promise<TitleFacts | null> {
	const [basics, akas] = await Promise.all([
		prisma.imdbTitleBasics.findUnique({
			where: { tconst: imdbId },
			select: { titleType: true, startYear: true, primaryTitle: true, originalTitle: true },
		}),
		prisma.imdbTitleAkas.findMany({ where: { titleId: imdbId }, select: { title: true } }),
	]);
	if (!basics) return null;
	const titles = [basics.primaryTitle, basics.originalTitle, ...akas.map((a) => a.title)];
	return {
		titleType: basics.titleType,
		year: basics.startYear ?? null,
		titles: [...new Set(titles.filter((t): t is string => !!t && t.trim().length > 0))],
	};
}

/**
 * Where to record a cached release a page reports under `imdbId`. A release the cleaner moved
 * off that page goes to the one title it kept it under (`misfiledUnder`); one it kept under
 * several is refused. Otherwise `releaseTitleCheck` decides from the release's own names
 * (`releaseNames`: the provider's filename and original filename; `fileNames`: its biggest
 * files) and content-identifier's confident answers for the hash.
 */
export async function titleToRecord(
	prisma: RecordReader,
	imdbId: string,
	hash: string,
	releaseNames: string[],
	fileNames: string[]
): Promise<RecordDecision> {
	const key = hash.toLowerCase();
	const elsewhere = (await findMisfiled(prisma, imdbId, [key])).get(key);
	if (elsewhere) {
		return elsewhere.length === 1 ? { imdbId: elsewhere[0] } : { refused: 'collection' };
	}
	const [facts, identified] = await Promise.all([
		titleFacts(prisma, imdbId),
		prisma.hashIdentification.findMany({
			where: { hash: key, confident: true, imdbId: { not: null } },
			select: { imdbId: true },
		}),
	]);
	const refused = refusalOf(
		imdbId,
		facts,
		releaseNames,
		fileNames,
		identified.map((row) => row.imdbId!)
	);
	return refused ? { refused } : { imdbId };
}

/**
 * The rows of a bulk availability import (Debridio's ⚡ markers) that may be filed under
 * `imdbId`: none misfiled there and none `releaseTitleCheck` refuses. A marker becomes the
 * hash's first title, which every later real record keeps, so a wrong one is dropped rather
 * than moved.
 */
export async function fittingReleases<T extends { hash: string; filename: string }>(
	prisma: RecordReader,
	imdbId: string,
	rows: T[]
): Promise<T[]> {
	if (rows.length === 0) return rows;
	const filed = await withoutMisfiled(prisma, imdbId, rows);
	if (filed.length === 0) return filed;
	const [facts, identified] = await Promise.all([
		titleFacts(prisma, imdbId),
		prisma.hashIdentification.findMany({
			where: {
				hash: { in: [...new Set(filed.map((row) => row.hash.toLowerCase()))] },
				confident: true,
				imdbId: { not: null },
			},
			select: { hash: true, imdbId: true },
		}),
	]);
	const byHash = new Map<string, string[]>();
	for (const row of identified) {
		byHash.set(row.hash, [...(byHash.get(row.hash) ?? []), row.imdbId!]);
	}
	return filed.filter(
		(row) =>
			refusalOf(
				imdbId,
				facts,
				[row.filename],
				[],
				byHash.get(row.hash.toLowerCase()) ?? []
			) === null
	);
}
