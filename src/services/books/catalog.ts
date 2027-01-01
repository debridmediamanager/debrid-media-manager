import { ImdbSearchService } from '@/services/database/imdbSearch';
import { getBlocklist, isHashBlocked } from '@/services/takedown/blocklist';
import { prisma } from '@/utils/prisma';
import { Prisma } from '@prisma/client';
import { doiTitles, parseDoi } from './doi';
import { bookLanguageLabel } from './language';
import { BookProvider, ENABLED_PROVIDERS } from './providers';

/**
 * Search over the books catalog (`Book` joined to `BookTorrent`).
 *
 * A DOI matches the complete title using the title prefix index, including
 * any punctuation escaped in the ZIP filename. Other title and author queries
 * go through the fulltext index; a query with no word it can
 * use (under three letters, or only stopwords) is refused rather than scanned,
 * because a LIKE over two million titles is not a search box's job.
 *
 * The fulltext score counts repeats, so on its own it puts an omnibus that says
 * "Dune" six times above the novel Dune. The best CANDIDATES matches by score are
 * therefore ranked again by how much of each title the query's words make up: the
 * title "Dune" is all of "Dune Herbert"'s title words, the omnibus a fraction. Ties
 * keep the fulltext order, then the shorter title. Pages are slices of that ranking,
 * so a search shows at most CANDIDATES books.
 *
 * Books no enabled service was seen holding are listed too, with no providers, so
 * the page can mark them. They fill the candidates only after every cached match,
 * so they never push a downloadable copy out of the 500, and at equal coverage
 * the cached ones come first.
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
	md5: string | null;
	id: number;
	title: string;
	author: string;
	year: string;
	ext: string;
	/** Ready to show, e.g. `English, French`; empty when the catalog does not know. */
	language: string;
	size: number;
	collection: string;
	providers: BookProvider[];
};

export type BookRecord = {
	rdHeaderOffset?: number;
	md5: string | null;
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
	md5: string | null;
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
	cachedRd: number | boolean;
	rdHeaderOffset: bigint | null;
};

const providersOf = (
	r: Pick<Row, 'cachedTb' | 'cachedPm' | 'cachedAd' | 'cachedRd'>
): BookProvider[] =>
	(
		[
			['tb', r.cachedTb],
			['pm', r.cachedPm],
			['ad', r.cachedAd],
			['rd', r.cachedRd],
		] as const
	)
		.filter(([p, cached]) => Boolean(Number(cached)) && ENABLED_PROVIDERS.includes(p))
		.map(([p]) => p);

/**
 * Some LibGen rows carry the uploader's Windows path as their title
 * (`L:\\comics4\\0day\\Comics\\100 Balas\\100 Balas 072`, 84,306 rows on 2026-12-20).
 * Show the file's own name; the path stays searchable.
 */
export function displayTitle(title: string): string {
	// Only a drive-letter path (84,306 of the 84,894 titles with a backslash on 2026-12-20):
	// the others escape punctuation ("The Hunger Games \\( PDFDrive.com \\)") or use it
	// as a separator inside a real title ("HTML\\CSS\\JavaScript").
	if (!/^[A-Za-z]:\\/.test(title)) return title;
	const leaf = title.slice(title.lastIndexOf('\\') + 1).trim();
	return leaf || title;
}

/** The fulltext keyword for a query, or null when the index holds none of its words. */
export function bookKeyword(query: string): string | null {
	// Match the way the index splits words on punctuation.
	const words = query.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
	return /[\p{L}\p{N}]{3}/u.test(words) ? ImdbSearchService.fulltextKeyword(words) : null;
}

export async function searchBooks(
	query: string,
	page = 0
): Promise<{ results: BookResult[]; hasMore: boolean } | null> {
	const doi = parseDoi(query);
	const keyword = doi ? null : bookKeyword(query);
	if (!doi && !keyword) return null;
	const match = doi
		? Prisma.sql`b.title IN (${Prisma.join(doiTitles(doi))})`
		: Prisma.sql`MATCH(b.title, b.author) AGAINST (${keyword} IN BOOLEAN MODE)`;
	const blocked = [...(await getBlocklist()).hashes];
	const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT b.id, b.md5, b.btih, b.path, b.member, b.memberOffset, b.size, b.title, b.author, b.year, b.ext,
			b.language, b.collection, t.cachedTb, t.cachedPm, t.cachedAd, (t.cachedRd AND rd.btih IS NOT NULL) AS cachedRd, rd.headerOffset AS rdHeaderOffset
		FROM Book b
		JOIN BookTorrent t ON t.btih = b.btih
		LEFT JOIN BookRdFile rd ON t.cachedRd AND rd.btih = b.btih AND rd.path = CAST(b.path AS BINARY)
		WHERE ${match}
			${blocked.length ? Prisma.sql`AND b.btih NOT IN (${Prisma.join(blocked)})` : Prisma.empty}
		ORDER BY ${doi ? Prisma.empty : Prisma.sql`(t.cachedTb OR t.cachedPm OR t.cachedAd OR (t.cachedRd AND rd.btih IS NOT NULL)) DESC, ${match} DESC, CHAR_LENGTH(b.title),`} b.id
		LIMIT ${CANDIDATES}`);
	const ranked = doi
		? rows
		: rows
				.map((r, order) => ({
					r,
					order,
					coverage: titleCoverage(displayTitle(r.title), query),
					cached: providersOf(r).length > 0 ? 1 : 0,
				}))
				.sort((a, b) => b.coverage - a.coverage || b.cached - a.cached || a.order - b.order)
				.map(({ r }) => r);
	const start = Math.min(page, MAX_SEARCH_PAGE) * SEARCH_PAGE_SIZE;
	return {
		hasMore: page < MAX_SEARCH_PAGE && ranked.length > start + SEARCH_PAGE_SIZE,
		results: ranked.slice(start, start + SEARCH_PAGE_SIZE).map((r) => ({
			id: Number(r.id),
			md5: r.md5?.toLowerCase() ?? null,
			title: displayTitle(r.title),
			author: r.author,
			year: r.year,
			ext: r.ext,
			language: bookLanguageLabel(r.language),
			size: Number(r.size),
			collection: r.collection,
			providers: providersOf(r),
		})),
	};
}

/** One book by id, or null when it is unknown or its torrent was taken down. */
export async function getBook(id: number): Promise<BookRecord | null> {
	const [r] = await prisma.$queryRaw<Row[]>(Prisma.sql`
		SELECT b.id, b.md5, b.btih, b.path, b.member, b.memberOffset, b.size, b.title, b.author, b.year, b.ext,
			b.language, b.collection, t.cachedTb, t.cachedPm, t.cachedAd, (t.cachedRd AND rd.btih IS NOT NULL) AS cachedRd, rd.headerOffset AS rdHeaderOffset
		FROM Book b JOIN BookTorrent t ON t.btih = b.btih
		LEFT JOIN BookRdFile rd ON t.cachedRd AND rd.btih = b.btih AND rd.path = CAST(b.path AS BINARY)
		WHERE b.id = ${id}`);
	if (!r || (await isHashBlocked(r.btih))) return null;
	return {
		id: Number(r.id),
		md5: r.md5?.toLowerCase() ?? null,
		btih: r.btih,
		path: r.path,
		rdHeaderOffset: r.rdHeaderOffset == null ? undefined : Number(r.rdHeaderOffset),
		member: r.member === 'tar' || r.member === 'zip' ? r.member : null,
		memberOffset: r.memberOffset === null ? null : Number(r.memberOffset),
		size: Number(r.size),
		title: displayTitle(r.title),
		author: r.author,
		ext: r.ext,
		providers: providersOf(r),
	};
}
