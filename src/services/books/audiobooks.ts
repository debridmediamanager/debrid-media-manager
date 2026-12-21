import { getBlocklist, hasLoadedBlocklist } from '@/services/takedown/blocklist';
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
 * `checked` is false until that check has run, so a result is only marked
 * uncached when a service was actually asked. The page hands the magnet straight
 * to the service, so with no takedown list loaded yet the search refuses rather
 * than risk listing a taken-down torrent.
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
	/** Whether the daily cache check has run for it yet. */
	checked: boolean;
	trackers: string[];
};

export class BlocklistUnavailableError extends Error {}

type Row = Omit<
	AudioBookResult,
	'size' | 'cached' | 'checked' | 'trackers' | 'id' | 'fileCount'
> & {
	checkedAt: Date | string | null;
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

/** Which service's cache a caller ranks and filters by: either of them, or one. */
export type AudioBookScope = 'any' | 'tb' | 'pm';

export type AudioBookFilter = {
	scope?: AudioBookScope;
	/** Only books the scope's daily check found cached. */
	cachedOnly?: boolean;
};

const inScope = (cached: BookProvider[], scope: AudioBookScope) =>
	scope === 'any' ? cached.length > 0 : cached.includes(scope);

function cachedWhere({ scope = 'any', cachedOnly = false }: AudioBookFilter): Prisma.Sql {
	if (!cachedOnly) return Prisma.empty;
	if (scope === 'tb') return Prisma.sql`AND a.cachedTb`;
	if (scope === 'pm') return Prisma.sql`AND a.cachedPm`;
	return Prisma.sql`AND (a.cachedTb OR a.cachedPm)`;
}

/** The takedown list's hashes, refusing while it has not been loaded yet. */
async function blockedHashes(): Promise<string[]> {
	const blocklist = await getBlocklist();
	if (!hasLoadedBlocklist())
		throw new BlocklistUnavailableError('The takedown list is not loaded');
	return [...blocklist.hashes];
}

const COLUMNS = Prisma.sql`a.id, a.btih, a.title, a.authors, a.narrators, a.format, a.bitrate,
	a.language, a.published, a.size, a.fileCount, a.trackers, a.cachedTb, a.cachedPm, a.checkedAt`;

function toResult(r: Row): AudioBookResult {
	return {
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
		checked: r.checkedAt !== null,
		trackers: r.trackers ? r.trackers.split('\n').filter(Boolean) : [],
	};
}

/**
 * Every candidate for a query, best first: the CANDIDATES best fulltext matches,
 * ranked by how much of the title `coverageQuery` (the query itself unless given)
 * makes up, then cached in the filter's scope before not, then fulltext order.
 * Null when the query has no word the index can use.
 */
export async function rankAudioBooks(
	query: string,
	filter: AudioBookFilter = {},
	coverageQuery = query
): Promise<AudioBookResult[] | null> {
	const keyword = bookKeyword(query);
	if (!keyword) return null;
	const match = Prisma.sql`MATCH(a.title, a.authors, a.narrators) AGAINST (${keyword} IN BOOLEAN MODE)`;
	const blocked = await blockedHashes();
	const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT ${COLUMNS}
		FROM AudioBook a
		WHERE ${match}
			${blocked.length ? Prisma.sql`AND a.btih NOT IN (${Prisma.join(blocked)})` : Prisma.empty}
			${cachedWhere(filter)}
		ORDER BY ${match} DESC, CHAR_LENGTH(a.title), a.id DESC
		LIMIT ${CANDIDATES}`);
	const scope = filter.scope ?? 'any';
	return rows
		.map((r, order) => ({
			r,
			order,
			coverage: titleCoverage(r.title, coverageQuery),
			cached: inScope(cachedOf(r), scope) ? 1 : 0,
		}))
		.sort((a, b) => b.coverage - a.coverage || b.cached - a.cached || a.order - b.order)
		.map(({ r }) => toResult(r));
}

/** The newest posts (by post id), for a feed asked for nothing in particular. */
export async function newestAudioBooks(
	limit: number,
	filter: AudioBookFilter = {}
): Promise<AudioBookResult[]> {
	const blocked = await blockedHashes();
	const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT ${COLUMNS}
		FROM AudioBook a
		WHERE TRUE
			${blocked.length ? Prisma.sql`AND a.btih NOT IN (${Prisma.join(blocked)})` : Prisma.empty}
			${cachedWhere(filter)}
		ORDER BY a.id DESC
		LIMIT ${limit}`);
	return rows.map(toResult);
}

export async function searchAudioBooks(
	query: string,
	page = 0
): Promise<{ results: AudioBookResult[]; hasMore: boolean } | null> {
	const ranked = await rankAudioBooks(query);
	if (!ranked) return null;
	const start = Math.min(page, MAX_SEARCH_PAGE) * SEARCH_PAGE_SIZE;
	return {
		hasMore: page < MAX_SEARCH_PAGE && ranked.length > start + SEARCH_PAGE_SIZE,
		results: ranked.slice(start, start + SEARCH_PAGE_SIZE),
	};
}
