import { ImdbSearchService } from '@/services/database/imdbSearch';
import { getBlocklist, isHashBlocked } from '@/services/takedown/blocklist';
import { prisma } from '@/utils/prisma';
import { Prisma } from '@prisma/client';
import { BookProvider, ENABLED_PROVIDERS } from './providers';

/**
 * Search over the books catalog (`Book` joined to `BookTorrent`).
 *
 * Title and author go through the fulltext index; a query with no word it can
 * use (under three letters, or only stopwords) is refused rather than scanned,
 * because a LIKE over two million titles is not a search box's job.
 *
 * The fulltext score counts repeats, so on its own it puts an omnibus that says
 * "Dune" six times above the novel Dune. The best CANDIDATES matches by score are
 * therefore ranked again by how much of each title the query's words make up: the
 * title "Dune" is all of "Dune Herbert"'s title words, the omnibus a fraction. Ties
 * keep the fulltext order, then the shorter title. Pages are slices of that ranking,
 * so a search shows at most CANDIDATES books.
 */

export const SEARCH_PAGE_SIZE = 50;
const CANDIDATES = 500;
export const MAX_SEARCH_PAGE = CANDIDATES / SEARCH_PAGE_SIZE - 1;

/** Words for comparing a title with a query: case and accents folded, as MySQL's collation does. */
const words = (s: string) =>
	s
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);

/** The share of a title's words that the query asks for (a query word matches as a prefix, like the index's `word*`). */
export function titleCoverage(title: string, query: string): number {
	const asked = words(query);
	const titled = words(title);
	if (!titled.length) return 0;
	return titled.filter((w) => asked.some((q) => w.startsWith(q))).length / titled.length;
}

export type BookResult = {
	id: number;
	title: string;
	author: string;
	year: string;
	ext: string;
	language: string;
	size: number;
	collection: string;
	providers: BookProvider[];
};

export type BookRecord = {
	id: number;
	btih: string;
	path: string;
	member: 'tar' | 'zip' | null;
	memberOffset: number | null;
	size: number;
	title: string;
	author: string;
	ext: string;
	providers: BookProvider[];
};

type Row = {
	id: number;
	btih: string;
	path: string;
	member: string | null;
	memberOffset: bigint | null;
	size: bigint;
	title: string;
	author: string;
	year: string;
	ext: string;
	language: string;
	collection: string;
	cachedTb: number | boolean;
	cachedPm: number | boolean;
	cachedAd: number | boolean;
};

const providersOf = (r: Pick<Row, 'cachedTb' | 'cachedPm' | 'cachedAd'>): BookProvider[] =>
	(
		[
			['tb', r.cachedTb],
			['pm', r.cachedPm],
			['ad', r.cachedAd],
		] as const
	)
		.filter(([p, cached]) => Boolean(Number(cached)) && ENABLED_PROVIDERS.includes(p))
		.map(([p]) => p);

/** The fulltext keyword for a query, or null when the index holds none of its words. */
export function bookKeyword(query: string): string | null {
	// The index splits on punctuation, so the query has to as well: a pasted DOI
	// ("10.1177/0734371x20985105") is otherwise one word that no indexed token matches.
	const words = query.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
	return /[\p{L}\p{N}]{3}/u.test(words) ? ImdbSearchService.fulltextKeyword(words) : null;
}

export async function searchBooks(
	query: string,
	page = 0
): Promise<{ results: BookResult[]; hasMore: boolean } | null> {
	const keyword = bookKeyword(query);
	if (!keyword) return null;
	const blocked = [...(await getBlocklist()).hashes];
	const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT b.id, b.btih, b.path, b.member, b.memberOffset, b.size, b.title, b.author, b.year, b.ext,
			b.language, b.collection, t.cachedTb, t.cachedPm, t.cachedAd
		FROM Book b
		JOIN BookTorrent t ON t.btih = b.btih
		WHERE MATCH(b.title, b.author) AGAINST (${keyword} IN BOOLEAN MODE)
			AND (t.cachedTb OR t.cachedPm)
			${blocked.length ? Prisma.sql`AND b.btih NOT IN (${Prisma.join(blocked)})` : Prisma.empty}
		ORDER BY MATCH(b.title, b.author) AGAINST (${keyword} IN BOOLEAN MODE) DESC, CHAR_LENGTH(b.title), b.id
		LIMIT ${CANDIDATES}`);
	const ranked = rows
		.map((r, order) => ({ r, order, coverage: titleCoverage(r.title, query) }))
		.sort((a, b) => b.coverage - a.coverage || a.order - b.order)
		.map(({ r }) => r);
	const start = Math.min(page, MAX_SEARCH_PAGE) * SEARCH_PAGE_SIZE;
	return {
		hasMore: page < MAX_SEARCH_PAGE && ranked.length > start + SEARCH_PAGE_SIZE,
		results: ranked.slice(start, start + SEARCH_PAGE_SIZE).map((r) => ({
			id: Number(r.id),
			title: r.title,
			author: r.author,
			year: r.year,
			ext: r.ext,
			language: r.language,
			size: Number(r.size),
			collection: r.collection,
			providers: providersOf(r),
		})),
	};
}

/** One book by id, or null when it is unknown or its torrent was taken down. */
export async function getBook(id: number): Promise<BookRecord | null> {
	const [r] = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT b.id, b.btih, b.path, b.member, b.memberOffset, b.size, b.title, b.author, b.year, b.ext,
			b.language, b.collection, t.cachedTb, t.cachedPm, t.cachedAd
		FROM Book b JOIN BookTorrent t ON t.btih = b.btih
		WHERE b.id = ${id}`);
	if (!r || (await isHashBlocked(r.btih))) return null;
	return {
		id: Number(r.id),
		btih: r.btih,
		path: r.path,
		member: r.member === 'tar' || r.member === 'zip' ? r.member : null,
		memberOffset: r.memberOffset === null ? null : Number(r.memberOffset),
		size: Number(r.size),
		title: r.title,
		author: r.author,
		ext: r.ext,
		providers: providersOf(r),
	};
}
