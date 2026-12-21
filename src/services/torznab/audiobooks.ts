// The audiobook feed: `/api/torznab/audiobooks[/tb|/pm][/cached]/api`.
//
// The AudiobookBay posts in `AudioBook` as a Torznab indexer, for Prowlarr and
// the book clients behind it (LazyLibrarian, Readarr and its forks, Shelfmark).
// Each post is one torrent of one book, so an item's download is the post's own
// magnet, trackers included: unlike a library release, an audiobook no service
// has cached yet has to be fetched from its swarm.
//
// Its own path and caps rather than more categories on the main feed: that feed
// resolves `q` through the IMDb index and its caps are static, so a book search
// there would answer with films.
//
// Ebooks are not here. Every one of them is a file inside a collection torrent
// (none of the 925 holds a single book, 2026-12-21), and a magnet would hand the
// client the whole collection.
//
// What clients send (Prowlarr 2.5.2 captured on zen, LazyLibrarian read from its
// source, 2026-12-21; fixture `audiobook-clients-2026-12-21.json`): Prowlarr's
// Test is `t=search&extended=1` with nothing else, a search is
// `t=search&q=…&cat=3030`, a book search `t=book&author=…&title=…&cat=3030,3000`;
// LazyLibrarian puts author and title in `q`.

import { audioBookMagnet } from '@/services/books/audiobookMagnet';
import type { AudioBookFilter, AudioBookResult, AudioBookScope } from '@/services/books/audiobooks';
import { newestAudioBooks, rankAudioBooks } from '@/services/books/audiobooks';
import type { NextApiRequest } from 'next';
import { matchesCategoryFilter } from './categories';
import { CACHED_SEEDERS, normalizeSearchQuery, UNCACHED_SEEDERS } from './search';
import { MAX_LIMIT, type TorznabRssItem } from './xml';

/** The first path segment that selects this feed. */
export const AUDIOBOOK_FEED = 'audiobooks';

export const AUDIOBOOK_SEARCH_TYPES = ['search', 'book'] as const;
export type AudiobookSearchType = (typeof AUDIOBOOK_SEARCH_TYPES)[number];

export function isAudiobookSearchType(value: string): value is AudiobookSearchType {
	return (AUDIOBOOK_SEARCH_TYPES as readonly string[]).includes(value);
}

/** Newznab's Audio parent and its Audio/Audiobook subcategory, always emitted together. */
export const AUDIOBOOK_CATEGORIES = [3000, 3030];

/**
 * How many of the newest posts a request naming nothing (Prowlarr's Test, an RSS
 * sync) can page through: a fixed cost whatever the table holds.
 */
export const NEWEST_POSTS = MAX_LIMIT;

export type AudiobookFeedOptions = Required<AudioBookFilter>;

/**
 * The segments after `audiobooks`: none, `tb`, `pm` or both (either service), then
 * an optional `cached` last. The cache flags are the scraper's daily TorBox and
 * Premiumize checks, so no other service can be named; an unknown, repeated or
 * misplaced segment is refused rather than served the plain feed, as on the main
 * feed.
 */
export function parseAudiobookFeedOptions(segments: string[]): AudiobookFeedOptions | null {
	const named: Exclude<AudioBookScope, 'any'>[] = [];
	let cachedOnly = false;
	for (const [index, segment] of segments.entries()) {
		if (segment === 'cached' && index === segments.length - 1) cachedOnly = true;
		else if ((segment === 'tb' || segment === 'pm') && !named.includes(segment))
			named.push(segment);
		else return null;
	}
	return { scope: named.length === 1 ? named[0] : 'any', cachedOnly };
}

/**
 * The capabilities document. LazyLibrarian takes its audiobook category from the
 * first category whose name starts with "Audio" and the subcategories whose name
 * holds "audiobook"; Prowlarr maps the ids. `book-search` names both `author` and
 * `title`, which LazyLibrarian requires before it uses `t=book`.
 */
export function audiobookCapsXml(): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<caps>
	<server title="DMM Audiobooks"/>
	<limits max="${MAX_LIMIT}" default="${MAX_LIMIT}"/>
	<searching>
		<search available="yes" supportedParams="q"/>
		<tv-search available="no" supportedParams=""/>
		<movie-search available="no" supportedParams=""/>
		<audio-search available="no" supportedParams=""/>
		<book-search available="yes" supportedParams="q,title,author"/>
	</searching>
	<categories>
		<category id="3000" name="Audio">
			<subcat id="3030" name="Audio/Audiobook"/>
		</category>
	</categories>
</caps>`;
}

function firstValue(value: string | string[] | undefined): string {
	const raw = Array.isArray(value) ? value[0] : value;
	return typeof raw === 'string' ? raw.trim() : '';
}

/** The fulltext query and the part of it a title should be compared with. */
export function audiobookQuery(
	t: AudiobookSearchType,
	query: NextApiRequest['query']
): { text: string; titleText: string } | null {
	const q = firstValue(query.q);
	if (t === 'search') return q ? { text: q, titleText: q } : null;
	const title = firstValue(query.title);
	const author = firstValue(query.author);
	const text = [q, title, author].filter(Boolean).join(' ');
	if (!text) return null;
	// The author is in the title too ("Project Hail Mary - Andy Weir"), so it
	// counts towards coverage, as it does when LazyLibrarian puts both in `q`.
	return { text, titleText: text };
}

/** RFC 822 for a `YYYY-MM-DD` post date; the epoch for anything else, which no row has. */
export function postDate(published: string): string {
	const time = /^\d{4}-\d{2}-\d{2}$/.test(published)
		? Date.parse(`${published}T00:00:00Z`)
		: Number.NaN;
	return new Date(Number.isNaN(time) ? 0 : time).toUTCString();
}

/**
 * The post's title with its format and bitrate after it (`Project Hail Mary - Andy
 * Weir [M4B 128 Kbps]`): Readarr reads the audio quality off the release name, and
 * without them three posts of one book carry the same name.
 */
export function releaseTitle(book: Pick<AudioBookResult, 'title' | 'format' | 'bitrate'>): string {
	const quality = [book.format, book.bitrate].map((v) => v.trim()).filter(Boolean);
	return quality.length ? `${book.title} [${quality.join(' ')}]` : book.title;
}

function toItem(book: AudioBookResult, scope: AudioBookScope): TorznabRssItem {
	const held = scope === 'any' ? book.cached.length > 0 : book.cached.includes(scope);
	const seeders = held ? CACHED_SEEDERS : UNCACHED_SEEDERS;
	return {
		...(book.cached.length > 0 && { cachedOn: book.cached }),
		title: releaseTitle(book),
		infoHash: book.btih,
		magnetUrl: audioBookMagnet(book),
		pubDate: postDate(book.published),
		size: book.size,
		categories: AUDIOBOOK_CATEGORIES,
		seeders,
		peers: seeders,
	};
}

/** One post per hash: reposts of the same torrent would share a guid. */
function uniqueByHash(books: AudioBookResult[]): AudioBookResult[] {
	const seen = new Set<string>();
	return books.filter((book) => {
		if (seen.has(book.btih)) return false;
		seen.add(book.btih);
		return true;
	});
}

export async function runAudiobookSearch(
	t: AudiobookSearchType,
	query: NextApiRequest['query'],
	options: AudiobookFeedOptions
): Promise<{ items: TorznabRssItem[]; offset: number; total: number }> {
	// Prowlarr sends no `limit` and reads one page, so a client that names none gets
	// the largest page rather than the main feed's ten: a day brings 30 to 60 new
	// posts (2026-12-16 to 2026-12-20), and ten would drop most of them from a sync.
	const params = {
		...normalizeSearchQuery(query),
		...(firstValue(query.limit) ? {} : { limit: MAX_LIMIT }),
	};
	const empty = { items: [], offset: params.offset, total: 0 };
	if (!matchesCategoryFilter(AUDIOBOOK_CATEGORIES, params.categories)) return empty;

	const asked = audiobookQuery(t, query);
	let books: AudioBookResult[];
	if (asked) {
		const ranked = await rankAudioBooks(asked.text, options, asked.titleText);
		// A query with no word the index can use matches nothing, rather than
		// falling back to the newest posts as if nothing had been asked.
		if (!ranked) return empty;
		books = ranked;
	} else {
		books = await newestAudioBooks(NEWEST_POSTS, options);
	}

	const unique = uniqueByHash(books);
	return {
		items: unique
			.slice(params.offset, params.offset + params.limit)
			.map((book) => toItem(book, options.scope)),
		offset: params.offset,
		total: unique.length,
	};
}
