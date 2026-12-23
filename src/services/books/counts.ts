import { getBlocklist } from '@/services/takedown/blocklist';
import { prisma } from '@/utils/prisma';
import { Prisma } from '@prisma/client';
import type { BookProvider } from './providers';

/**
 * How many books the page lists and how many each service was last seen holding, for
 * the page before a search. Real-Debrid and AllDebrid are counted although the page has no
 * button for them.
 *
 * Counting reads the whole btih index (2.5 s over 4.1M rows on 2026-12-23), so each
 * replica counts at most once an hour and answers with the last counts while it does.
 */
export type BookHolder = BookProvider | 'rd';
export type KindCounts = { total: number; cached: Partial<Record<BookHolder, number>> };
export type BookCounts = { ebook: KindCounts; audio: KindCounts };

const TTL_MS = 60 * 60_000;
/** After a failed count, how long to wait before trying again. */
const RETRY_MS = 60_000;

let current: BookCounts | null = null;
let nextLoadAt = 0;
let inflight: Promise<BookCounts | null> | null = null;

type Row = Record<'total' | BookHolder, bigint | number | string | null>;

async function count(): Promise<BookCounts> {
	const blocked = [...(await getBlocklist()).hashes];
	const allowed = blocked.length
		? Prisma.sql`WHERE x.btih NOT IN (${Prisma.join(blocked)})`
		: Prisma.empty;
	const [ebook] = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT COUNT(*) AS total, SUM(t.cachedTb) AS tb, SUM(t.cachedPm) AS pm, SUM(t.cachedAd) AS ad,
			SUM(t.cachedRd) AS rd
		FROM Book x JOIN BookTorrent t ON t.btih = x.btih ${allowed}`);
	const [audio] = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT COUNT(*) AS total, SUM(x.cachedTb) AS tb, SUM(x.cachedPm) AS pm, 0 AS ad, 0 AS rd
		FROM AudioBook x ${allowed}`);
	const n = (v: Row['total']) => Number(v ?? 0);
	return {
		ebook: {
			total: n(ebook.total),
			cached: { tb: n(ebook.tb), pm: n(ebook.pm), ad: n(ebook.ad), rd: n(ebook.rd) },
		},
		audio: { total: n(audio.total), cached: { tb: n(audio.tb), pm: n(audio.pm) } },
	};
}

/** The counts, or null when there have never been any. Only the first caller waits for a count. */
export async function bookCounts(): Promise<BookCounts | null> {
	if (Date.now() >= nextLoadAt && !inflight) {
		inflight = count()
			.then((counts) => {
				nextLoadAt = Date.now() + TTL_MS;
				return (current = counts);
			})
			.catch((error) => {
				nextLoadAt = Date.now() + RETRY_MS;
				console.warn(
					'Counting books failed:',
					error instanceof Error ? error.message : error
				);
				return current;
			})
			.finally(() => {
				inflight = null;
			});
	}
	return current ?? inflight;
}
