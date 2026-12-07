import type { PrismaClient } from '@prisma/client';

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

/**
 * The title to record a cached release under when a page reports it under `imdbId`: that
 * title, or the one the cleaner kept it under if it is misfiled there. Null when it is
 * misfiled and kept under several titles (a collection), which no single page should hold.
 */
export async function titleToRecord(
	prisma: VerdictReader,
	imdbId: string,
	hash: string
): Promise<string | null> {
	const elsewhere = (await findMisfiled(prisma, imdbId, [hash])).get(hash.toLowerCase());
	if (!elsewhere) return imdbId;
	return elsewhere.length === 1 ? elsewhere[0] : null;
}
