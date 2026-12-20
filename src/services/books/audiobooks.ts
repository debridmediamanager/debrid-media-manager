import { getBlocklist } from '@/services/takedown/blocklist';
import { prisma } from '@/utils/prisma';
import { Prisma } from '@prisma/client';
import { bookKeyword, MAX_SEARCH_PAGE, SEARCH_PAGE_SIZE, titleCoverage } from './catalog';
import { BookProvider } from './providers';

/**
 * Search over the audiobooks from AudiobookBay (`AudioBook`, kept current by
 * abb-scraper's sync). Every post is listed whether or not a service holds it:
 * `cached` names the services its last daily check found holding it, and the
 * page adds any of them to the user's own TorBox or Premiumize as a magnet.
 *
 * Ranking follows the ebook search: the best CANDIDATES fulltext matches over
 * title, authors and narrators, ranked again by how much of the title the query
 * makes up, then cached before uncached, then fulltext order.
 */

const CANDIDATES = 500;

export type AudioBookResult = {
	id: number;
	btih: string;
	title: string;
	authors: string;
	narrators: string;
	format: string;
	bitrate: string;
	language: string;
	published: string;
	size: number;
	fileCount: number;
	cached: BookProvider[];
	trackers: string[];
};

type Row = Omit<AudioBookResult, 'size' | 'cached' | 'trackers' | 'id' | 'fileCount'> & {
	id: number | bigint;
	size: bigint | number;
	fileCount: number | bigint;
	trackers: string;
	cachedTb: number | boolean;
	cachedPm: number | boolean;
};

const cachedOf = (r: Pick<Row, 'cachedTb' | 'cachedPm'>): BookProvider[] =>
	(
		[
			['tb', r.cachedTb],
			['pm', r.cachedPm],
		] as const
	)
		.filter(([, cached]) => Boolean(Number(cached)))
		.map(([p]) => p);

export async function searchAudioBooks(
	query: string,
	page = 0
): Promise<{ results: AudioBookResult[]; hasMore: boolean } | null> {
	const keyword = bookKeyword(query);
	if (!keyword) return null;
	const match = Prisma.sql`MATCH(a.title, a.authors, a.narrators) AGAINST (${keyword} IN BOOLEAN MODE)`;
	const blocked = [...(await getBlocklist()).hashes];
	const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT a.id, a.btih, a.title, a.authors, a.narrators, a.format, a.bitrate, a.language,
			a.published, a.size, a.fileCount, a.trackers, a.cachedTb, a.cachedPm
		FROM AudioBook a
		WHERE ${match}
			${blocked.length ? Prisma.sql`AND a.btih NOT IN (${Prisma.join(blocked)})` : Prisma.empty}
		ORDER BY ${match} DESC, CHAR_LENGTH(a.title), a.id DESC
		LIMIT ${CANDIDATES}`);
	const ranked = rows
		.map((r, order) => ({
			r,
			order,
			coverage: titleCoverage(r.title, query),
			cached: cachedOf(r).length > 0 ? 1 : 0,
		}))
		.sort((a, b) => b.coverage - a.coverage || b.cached - a.cached || a.order - b.order)
		.map(({ r }) => r);
	const start = Math.min(page, MAX_SEARCH_PAGE) * SEARCH_PAGE_SIZE;
	return {
		hasMore: page < MAX_SEARCH_PAGE && ranked.length > start + SEARCH_PAGE_SIZE,
		results: ranked.slice(start, start + SEARCH_PAGE_SIZE).map((r) => ({
			id: Number(r.id),
			btih: r.btih.toLowerCase(),
			title: r.title,
			authors: r.authors,
			narrators: r.narrators,
			format: r.format,
			bitrate: r.bitrate,
			language: r.language,
			published: r.published,
			size: Number(r.size),
			fileCount: Number(r.fileCount),
			cached: cachedOf(r),
			trackers: r.trackers ? r.trackers.split('\n').filter(Boolean) : [],
		})),
	};
}
