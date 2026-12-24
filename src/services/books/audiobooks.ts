import { sharedAnswer } from '@/services/sharedAnswers';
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
 * makes up, then cached before uncached, then fulltext order. The Torznab feed
 * ranks the same candidates by the cache its path names.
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

/**
 * Where a feed counts a book as cached: TorBox and Premiumize from the scraper's
 * daily check (`cachedTb`, `cachedPm`), Real-Debrid, AllDebrid and Debrid-Link
 * from the records DMM keeps of what each one held whole (`Available`,
 * `AvailableAd`, `AvailableDl`, with the conditions the Torznab feed's own
 * lookups use).
 */
export type AudioBookCacheSource = 'tb' | 'pm' | 'rd' | 'ad' | 'dl';

export type AudioBookFilter = {
	/** Only books one of these sources holds; none at all matches nothing. */
	cachedIn?: AudioBookCacheSource[];
};

/**
 * TorBox's and Premiumize's flags for the torrent rather than the post: some
 * torrents were posted twice (1,589 hashes on 2026-12-21), and a repost synced
 * after the daily check has no flags until the next one, while the post it
 * repeats does. The most recently checked post of the hash speaks for it, so an
 * older positive check never outlasts a newer negative one on another post (a
 * sync that stopped between their batches); a hash no check has reached keeps
 * its own (unset) flags. `checkedAt` is the torrent's too, so a repost is not
 * shown as never checked beside flags the check set. Indexed lookups on btih.
 */
const latestCheck = (column: 'cachedTb' | 'cachedPm') =>
	Prisma.sql`COALESCE((SELECT h.${Prisma.raw(column)} FROM AudioBook h WHERE h.btih = a.btih
		ORDER BY h.checkedAt IS NULL, h.checkedAt DESC, h.id DESC LIMIT 1), FALSE)`;
const HELD_TB = latestCheck('cachedTb');
const HELD_PM = latestCheck('cachedPm');

const CACHED_IN: Record<AudioBookCacheSource, Prisma.Sql> = {
	tb: HELD_TB,
	pm: HELD_PM,
	rd: Prisma.sql`EXISTS (SELECT 1 FROM Available v WHERE v.hash = a.btih AND v.status = 'downloaded')`,
	ad: Prisma.sql`EXISTS (SELECT 1 FROM AvailableAd v WHERE v.hash = a.btih AND v.status = 'Ready' AND v.statusCode = 4)`,
	dl: Prisma.sql`EXISTS (SELECT 1 FROM AvailableDl v WHERE v.hash = a.btih)`,
};

// In the query rather than after it, so the LIMIT counts held books: Real-Debrid
// held 158 of 175,680 posts on 2026-12-21, and filtering the newest hundred
// afterwards would leave a `/rd/cached` feed all but empty. Both btih and the
// availability hashes are lowercase utf8mb4_unicode_ci, so each EXISTS is one
// primary-key lookup (0.36 s for the newest hundred Real-Debrid holds, 2026-12-21).
function cachedWhere({ cachedIn }: AudioBookFilter): Prisma.Sql {
	if (!cachedIn) return Prisma.empty;
	if (cachedIn.length === 0) return Prisma.sql`AND FALSE`;
	return Prisma.sql`AND (${Prisma.join(
		cachedIn.map((source) => CACHED_IN[source]),
		' OR '
	)})`;
}

/** The takedown list's hashes, refusing while it has not been loaded yet. */
async function blockedHashes(): Promise<string[]> {
	const blocklist = await getBlocklist();
	if (!hasLoadedBlocklist())
		throw new BlocklistUnavailableError('The takedown list is not loaded');
	return [...blocklist.hashes];
}

const COLUMNS = Prisma.sql`a.id, a.btih, a.title, a.authors, a.narrators, a.format, a.bitrate,
	a.language, a.published, a.size, a.fileCount, a.trackers, ${HELD_TB} AS cachedTb,
	${HELD_PM} AS cachedPm,
	(SELECT MAX(h.checkedAt) FROM AudioBook h WHERE h.btih = a.btih) AS checkedAt`;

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

export type RankedAudioBook = AudioBookResult & {
	/** How much of the title the query makes up. */
	coverage: number;
};

/**
 * Every candidate for a query, best first: the CANDIDATES best fulltext matches,
 * ranked by how much of the title `coverageQuery` (the query itself unless given)
 * makes up, then fulltext order. `cachedFirst` then puts held books ahead within
 * each coverage, by whichever cache its caller reads. Null when the query has no
 * word the index can use.
 */
export async function rankAudioBooks(
	query: string,
	filter: AudioBookFilter = {},
	coverageQuery = query
): Promise<RankedAudioBook[] | null> {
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
	return rows
		.map((r, order) => ({
			order,
			book: { ...toResult(r), coverage: titleCoverage(r.title, coverageQuery) },
		}))
		.sort((a, b) => b.book.coverage - a.book.coverage || a.order - b.order)
		.map(({ book }) => book);
}

/**
 * Held books ahead of the rest within each coverage, every group keeping its
 * order (the sort is stable). Books with no coverage, the newest posts, are one
 * group.
 */
export function cachedFirst<T extends { coverage?: number }>(
	books: T[],
	isCached: (book: T) => boolean
): T[] {
	return [...books].sort(
		(a, b) => (b.coverage ?? 0) - (a.coverage ?? 0) || Number(isCached(b)) - Number(isCached(a))
	);
}

/** Posts come in once a day; the newest a service holds take up to 0.9 s to find. */
const NEWEST_KEPT_SECONDS = 10 * 60;

/** The newest posts (by post id), for a feed asked for nothing in particular. */
export async function newestAudioBooks(
	limit: number,
	filter: AudioBookFilter = {}
): Promise<AudioBookResult[]> {
	const sources = filter.cachedIn ? [...filter.cachedIn].sort().join() : 'any';
	const books = await sharedAnswer(
		`audiobooks:newest:v1:${limit}:${sources}`,
		NEWEST_KEPT_SECONDS,
		() => readNewestAudioBooks(limit, filter)
	);
	// a takedown since then counts at once
	const blocked = new Set((await blockedHashes()).map((hash) => hash.toLowerCase()));
	return books.filter((book) => !blocked.has(book.btih));
}

async function readNewestAudioBooks(
	limit: number,
	filter: AudioBookFilter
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
	const found = await rankAudioBooks(query);
	if (!found) return null;
	const ranked = cachedFirst(found, (book) => book.cached.length > 0);
	const start = Math.min(page, MAX_SEARCH_PAGE) * SEARCH_PAGE_SIZE;
	return {
		hasMore: page < MAX_SEARCH_PAGE && ranked.length > start + SEARCH_PAGE_SIZE,
		results: ranked
			.slice(start, start + SEARCH_PAGE_SIZE)
			.map(({ coverage: _, ...book }) => book),
	};
}
