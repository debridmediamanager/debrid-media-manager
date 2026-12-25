// Spots as one more source of DMM's Newznab search, read from DMM's own table rather than asked
// of an upstream. Served only while a spot's NZB can be fetched (SPOTNET_NZB_URL set): a result
// that cannot be grabbed is worse than none.

import type { CachedUsenetResult } from '@/services/database/newznabApiCache';
import type { ListedSpot, UsenetSpotService } from '@/services/database/usenetSpots';
import { resolveImdbIdFromTvdbId } from '@/services/tvdbLookup';
import { categoryWithParent, newznabCategory, type SpotKind } from './spots';

export const SPOT_PREFIX = 'sp';

export function spotsEnabled(): boolean {
	return Boolean(process.env.SPOTNET_NZB_URL && process.env.SPOTNET_NZB_KEY);
}

/** The indexer behind `sp:` ids: the spot reader's `t=get` on sorrel. */
export function spotIndexer() {
	if (!spotsEnabled()) return null;
	return {
		prefix: SPOT_PREFIX,
		name: 'Spotnet',
		url: process.env.SPOTNET_NZB_URL!,
		apiKey: process.env.SPOTNET_NZB_KEY!,
		// sorrel's own allowance, shared by every sponsor; a store hit never reaches it
		grabLimit: { rateLimit: 60, windowSeconds: 60 },
	};
}

export function toResult(spot: ListedSpot): CachedUsenetResult {
	return {
		id: `${SPOT_PREFIX}:${spot.messageId}`,
		title: spot.title,
		size: Number(spot.size),
		pubDate: spot.postedAt.toUTCString(),
		// Read off the title again, so a better rule reaches the spots already stored.
		category: categoryWithParent(newznabCategory(spot.kind as SpotKind, spot.title)),
		...(spot.imdbId ? { imdb: String(Number(spot.imdbId.slice(2))) } : {}),
	};
}

/** Whether a result in one of these categories was asked for; no `cat` asks for all. */
function inCategories(result: CachedUsenetResult, cat: string | undefined): boolean {
	if (!cat) return true;
	const asked = cat.split(',');
	return (result.category ?? []).some((c) => asked.includes(c));
}

/** `cat=2000,2040` asks for films only; `5030` for shows only; no `cat`, or both, for all. */
function kindsAsked(cat: string | undefined): string[] | null {
	if (!cat) return null;
	const kinds = new Set<string>();
	for (const c of cat.split(',')) {
		if (c.startsWith('2')) kinds.add('movie');
		if (c.startsWith('5')) kinds.add('show');
	}
	return [...kinds];
}

const tvdbToImdb = new Map<string, Promise<string | undefined>>();

/**
 * The spots answering one normalized Newznab search (`params` as normalizeSearchQuery made
 * them: `imdbid` bare digits). Text search (`q`) is not served from spots yet.
 */
export async function spotResults(
	t: string,
	params: Record<string, string>,
	service: Pick<UsenetSpotService, 'films' | 'episodes' | 'newest'>
): Promise<CachedUsenetResult[]> {
	if (!spotsEnabled()) return [];
	const imdb = params.imdbid ? `tt${params.imdbid.padStart(7, '0')}` : undefined;
	let spots: ListedSpot[];
	if (t === 'movie' && imdb) {
		spots = await service.films(imdb);
	} else if (t === 'tvsearch' && (imdb || params.tvdbid)) {
		let show = imdb;
		if (!show) {
			const tvdb = params.tvdbid;
			if (!tvdbToImdb.has(tvdb)) tvdbToImdb.set(tvdb, resolveImdbIdFromTvdbId(Number(tvdb)));
			show = await tvdbToImdb.get(tvdb);
			if (!show) tvdbToImdb.delete(tvdb);
		}
		if (!show) return [];
		const season = params.season !== undefined ? Number(params.season) : undefined;
		const episode = params.ep !== undefined ? Number(params.ep) : undefined;
		spots = await service.episodes(show, season, episode);
	} else if (!params.q && !imdb && !params.tvdbid) {
		const kinds = kindsAsked(params.cat);
		if (kinds && kinds.length === 0) return [];
		spots = await service.newest(
			t === 'movie' ? ['movie'] : t === 'tvsearch' ? ['show'] : kinds
		);
	} else {
		return [];
	}
	return spots.map(toResult).filter((result) => inCategories(result, params.cat));
}

/**
 * Upstream results and spots as one list. A spot whose title an upstream already lists is left
 * out (same release, and the upstream copy needs no sorrel). An RSS sync reads the newest first,
 * so there the two are interleaved by date; a targeted search is reordered later anyway.
 */
export function withSpots(
	upstream: CachedUsenetResult[],
	spots: CachedUsenetResult[],
	targeted: boolean
): CachedUsenetResult[] {
	if (spots.length === 0) return upstream;
	const titles = new Set(upstream.map((r) => r.title.toLowerCase()));
	const fresh = spots.filter((spot) => !titles.has(spot.title.toLowerCase()));
	if (targeted) return [...upstream, ...fresh];
	// Merged in by date without reordering the upstream list: each spot (newest first) goes
	// before the first dated upstream result older than it.
	const at = (r: CachedUsenetResult) => (r.pubDate ? Date.parse(r.pubDate) : Number.NaN);
	const merged: CachedUsenetResult[] = [];
	let next = 0;
	for (const result of upstream) {
		const time = at(result);
		while (next < fresh.length && Number.isFinite(time) && at(fresh[next]) > time) {
			merged.push(fresh[next++]);
		}
		merged.push(result);
	}
	return merged.concat(fresh.slice(next));
}
