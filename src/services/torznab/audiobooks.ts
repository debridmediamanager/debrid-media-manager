// Audiobooks on the main Torznab feed: `/api/torznab[/<provider>…][/cached]/api`.
//
// The AudiobookBay posts in `AudioBook`, for Prowlarr and the book clients behind
// it (LazyLibrarian, Readarr and its forks, Shelfmark). Each post is one torrent
// of one book, so an item's download is the post's own magnet, trackers included:
// unlike a library release, an audiobook no service has cached yet has to be
// fetched from its swarm.
//
// They share the main feed's URLs (Ben, 2026-12-21) rather than a feed of their
// own, so a sponsor adds DMM to Prowlarr once and the book apps get it with the
// rest. The main caps carry book-search and Audio 3000/3030, and a request is
// one or the other by what it asks for (`isAudiobookRequest`): the main search
// resolves `q` through the IMDb index and would answer a book with films.
// `/api/torznab/audiobooks[/…]/api`, the feed's first URL (live 2026-12-21 for a
// few hours), still answers with only audiobooks and its own caps.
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
import type {
	AudioBookCacheSource,
	AudioBookResult,
	RankedAudioBook,
} from '@/services/books/audiobooks';
import { cachedFirst, newestAudioBooks, rankAudioBooks } from '@/services/books/audiobooks';
import { repository as db } from '@/services/repository';
import { isRdBlockedName } from '@/utils/deInfringe';
import type { NextApiRequest } from 'next';
import { matchesCategoryFilter, parseCategoryFilter } from './categories';
import {
	CACHED_SEEDERS,
	normalizeSearchQuery,
	type TorznabFeedOptions,
	type TorznabProvider,
	UNCACHED_SEEDERS,
} from './search';
import { MAX_LIMIT, type TorznabRssItem } from './xml';

/** The first path segment of the feed's first URL, which serves only audiobooks. */
export const AUDIOBOOK_FEED = 'audiobooks';

export const AUDIOBOOK_SEARCH_TYPES = ['search', 'book'] as const;
export type AudiobookSearchType = (typeof AUDIOBOOK_SEARCH_TYPES)[number];

export function isAudiobookSearchType(value: string): value is AudiobookSearchType {
	return (AUDIOBOOK_SEARCH_TYPES as readonly string[]).includes(value);
}

/** Newznab's Audio parent and its Audio/Audiobook subcategory, always emitted together. */
export const AUDIOBOOK_CATEGORIES = [3000, 3030];

/** The main feed's Movies and TV parents (categories.ts). */
const MAIN_FEED_PARENTS = [2000, 5000];

/**
 * Whether a request on the main feed is for audiobooks: a book search, or a plain
 * search naming an audiobook category and no film or TV one. Other categories
 * beside it (Readarr's ebook 7000s, Lidarr's other audio ones) are ones DMM never
 * labels anything with, so they do not take the request away from audiobooks.
 * Everything else is the main feed's, as before: a search naming no category
 * (Prowlarr's Test, an *arr sync that sends none) and one naming film or TV
 * categories, which the main feed answers with what matches them.
 */
export function isAudiobookRequest(t: string, query: NextApiRequest['query']): boolean {
	if (t === 'book') return true;
	if (t !== 'search') return false;
	const raw = query.cat;
	const categories = parseCategoryFilter((Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '');
	// No category at all matches everything in `matchesCategoryFilter`, and is
	// the main feed's here.
	return (
		categories.length > 0 &&
		matchesCategoryFilter(AUDIOBOOK_CATEGORIES, categories) &&
		!categories.some((id) => MAIN_FEED_PARENTS.includes(Math.floor(id / 1000) * 1000))
	);
}

/** Newznab's id parameters: a request naming one asks for a title, not for what is new. */
const ID_PARAMS = ['imdbid', 'tmdbid', 'tvdbid', 'rid', 'tvmazeid', 'traktid', 'doubanid', 'isbn'];

/**
 * How many of the newest posts a request naming nothing (Prowlarr's Test, an RSS
 * sync) can page through: a fixed cost whatever the table holds.
 */
export const NEWEST_POSTS = MAX_LIMIT;

/** The providers a path names, or null for the plain feed, which names none. */
function namedProviders(options: TorznabFeedOptions): TorznabProvider[] | null {
	if (options.providers) return options.providers;
	return options.cache === 'any' ? null : [options.cache];
}

/**
 * The caches a path's cached mark is read from. The plain feed counts
 * Real-Debrid and AllDebrid, as it does for films and TV (the setup page's
 * "/cached: only what Real-Debrid or AllDebrid already holds"). Offcloud is in
 * none of them (the scraper does not check it and DMM keeps no record of it), so
 * an Offcloud path marks nothing cached.
 */
function cacheSources(options: TorznabFeedOptions): AudioBookCacheSource[] {
	const named = namedProviders(options);
	if (!named) return ['rd', 'ad'];
	return named.filter((provider): provider is AudioBookCacheSource => provider !== 'oc');
}

/**
 * The capabilities document of `/api/torznab/audiobooks`. LazyLibrarian takes its
 * audiobook category from the first category whose name starts with "Audio" and
 * the subcategories whose name holds "audiobook"; Prowlarr maps the ids.
 * `book-search` names both `author` and `title`, which LazyLibrarian requires
 * before it uses `t=book`.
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

/**
 * One post per hash: reposts of the same torrent would share a guid. The first in
 * order is kept, holding the TorBox and Premiumize flags of all of them: they are
 * one torrent, so whichever post the daily check reached speaks for the rest
 * (a repost synced since the last check has no flags yet).
 */
function uniqueByHash<T extends AudioBookResult>(books: T[]): T[] {
	const kept = new Map<string, T>();
	for (const book of books) {
		const first = kept.get(book.btih);
		if (!first) {
			kept.set(book.btih, book);
			continue;
		}
		const cached = [...new Set([...first.cached, ...book.cached])];
		kept.set(book.btih, { ...first, cached, checked: first.checked || book.checked });
	}
	return [...kept.values()];
}

interface CacheVerdict {
	/** The sources holding each book, in the order the path names them. */
	heldBy: Map<string, AudioBookCacheSource[]>;
	/** Books Real-Debrid refuses by name, so no RD account can be handed them. */
	refusedByRd: Set<string>;
}

/**
 * Which of the path's sources hold each book. TorBox and Premiumize are the flags
 * on the row; the rest are DMM's records, read the way the main feed reads them,
 * Real-Debrid's name rule included (see `isRefusedByRd` in search.ts): a book RD
 * holds under a name it refuses does not count as held on RD.
 */
async function cacheVerdict(
	books: AudioBookResult[],
	sources: AudioBookCacheSource[]
): Promise<CacheVerdict> {
	const hashes = books.map((book) => book.btih);
	const [rd, ad, dl] = await Promise.all([
		sources.includes('rd') ? db.getCachedRdNames(hashes) : null,
		sources.includes('ad') ? db.filterCachedHashesAd(hashes) : null,
		sources.includes('dl') ? db.filterCachedHashesDl(hashes) : null,
	]);
	const refusedByRd = new Set<string>();
	const heldBy = new Map<string, AudioBookCacheSource[]>();
	for (const book of books) {
		const rdNames = rd?.get(book.btih);
		const refused = isRdBlockedName(
			book.title,
			rdNames ? [rdNames.originalFilename, rdNames.filename] : []
		);
		if (refused) refusedByRd.add(book.btih);
		const held = sources.filter((source) => {
			if (source === 'tb' || source === 'pm') return book.cached.includes(source);
			if (source === 'rd') return Boolean(rdNames) && !refused;
			if (source === 'ad') return ad!.has(book.btih);
			return dl!.has(book.btih);
		});
		if (held.length) heldBy.set(book.btih, held);
	}
	return { heldBy, refusedByRd };
}

function toItem(book: AudioBookResult, heldBy: AudioBookCacheSource[] | undefined): TorznabRssItem {
	const seeders = heldBy ? CACHED_SEEDERS : UNCACHED_SEEDERS;
	return {
		...(heldBy && { cachedOn: heldBy }),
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

export async function runAudiobookSearch(
	t: AudiobookSearchType,
	query: NextApiRequest['query'],
	options: TorznabFeedOptions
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

	const sources = cacheSources(options);
	const filter = options.cachedOnly ? { cachedIn: sources } : {};
	const asked = audiobookQuery(t, query);
	let books: (AudioBookResult & { coverage?: number })[];
	if (asked) {
		const ranked: RankedAudioBook[] | null = await rankAudioBooks(
			asked.text,
			filter,
			asked.titleText
		);
		// A query with no word the index can use matches nothing, rather than
		// falling back to the newest posts as if nothing had been asked.
		if (!ranked) return empty;
		books = ranked;
	} else if (ID_PARAMS.some((name) => firstValue(query[name]))) {
		// Asked for a title by an id no audiobook carries: nothing matches, rather
		// than the newest posts as if nothing had been asked.
		return empty;
	} else {
		books = await newestAudioBooks(NEWEST_POSTS, filter);
	}

	const unique = uniqueByHash(books);
	const { heldBy, refusedByRd } = await cacheVerdict(unique, sources);
	// As on the main feed: a Real-Debrid path leaves out what RD refuses by name,
	// and a cached path what none of its sources holds after that rule.
	const kept = unique.filter(
		(book) =>
			!(options.cache === 'rd' && refusedByRd.has(book.btih)) &&
			(!options.cachedOnly || heldBy.has(book.btih))
	);
	const ordered = cachedFirst(kept, (book) => heldBy.has(book.btih));
	return {
		items: ordered
			.slice(params.offset, params.offset + params.limit)
			.map((book) => toItem(book, heldBy.get(book.btih))),
		offset: params.offset,
		total: ordered.length,
	};
}
