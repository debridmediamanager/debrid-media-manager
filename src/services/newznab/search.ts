// The search half of the Newznab aggregation endpoint: one client query fanned
// out to every configured upstream, merged, cached, and rewritten so nothing in
// the answer names an upstream.
//
// Three things are load-bearing here and none of them are obvious:
//
//   * The cache holds the FULL merged set for a query, before paging. An *arr
//     walks a result set with `offset`, so caching per page would spend an
//     upstream fan-out on every page of every sync; caching the whole set makes
//     paging free and keeps `total` honest across pages.
//   * Every item is rewritten. The upstream's own id becomes an opaque token and
//     the enclosure points back at this app, because an upstream `link` carries
//     the operator's API key in its `&r=` parameter and even a bare qualified id
//     (`ds:abc123`) names which paid accounts DMM fans out to.
//   * Outbound pacing is checked before an indexer is included, not after it
//     answers. Indexer 4 refuses roughly six rapid calls with its own
//     `Request limit reached`, and Sonarr turns a refusal into a 24h backoff —
//     so an indexer over budget is skipped for this query rather than asked.

import {
	type CachedNewznabApiSearch,
	type CachedUsenetResult,
	newestPubDate,
} from '@/services/database/newznabApiCache';
import { UsenetSpotService } from '@/services/database/usenetSpots';
import { fanOut, Indexer, nativeReleaseId, type UsenetResult } from '@/services/nzb2rd';
import { repository as db } from '@/services/repository';
import { spotResults, withSpots } from '@/services/spotnet/search';
import { withoutBlockedReleases } from '@/services/takedown/blocklist';
import { recordCopies } from '@/services/usenetCopies';
import { resolutionTier } from '@/utils/resolutionTokens';
import type { NextApiRequest } from 'next';
import { rememberCopies } from './grabRecovery';
import { withoutIgnoredIds } from './ignoredIds';
import { loadUpstreamIndexers, UpstreamIndexer } from './indexers';
import { encryptReleaseId } from './opaqueId';
import { cleanNamesFirst } from './order';
import { refiled } from './refile';
import { searchOutput } from './requests';
import { getUpstreamLimiter } from './upstreamLimiter';
import { upstreamPlan } from './upstreamQuery';
import { MAX_LIMIT, NewznabRssItem } from './xml';

export { _resetUpstreamLimiterForTest } from './upstreamLimiter';

/** The `t` values that reach this module. `caps` and `get` are handled elsewhere. */
export const SEARCH_TYPES = ['search', 'tvsearch', 'movie'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export function isSearchType(value: string): value is SearchType {
	return (SEARCH_TYPES as readonly string[]).includes(value);
}

/** Freshness ceiling for untargeted (RSS-sync) queries — see runSearch. */
export const RSS_TTL_MS = 15 * 60 * 1000;

/** How often a cached set's missing upstreams are asked again — see completed. */
export const REFILL_AFTER_MS = 60 * 60 * 1000;

/**
 * What every upstream is asked for, regardless of what the client asked for.
 *
 * The client's `limit` pages the merged set; the upstreams are always asked for
 * a full page, so a client asking for 10 does not poison the cache with a set
 * the next client cannot page past.
 */
const UPSTREAM_LIMIT = 100;

const DIGITS = /^\d+$/;
/** `cat` is a comma-separated id list — forwarded verbatim once it validates. */
const CATEGORY_LIST = /^\d+(?:,\d+)*$/;

export type NewznabQuery = NextApiRequest['query'] & { apikey?: string | string[] };

export interface NormalizedSearch {
	/** Exactly what is forwarded upstream and hashed into the cache key. */
	params: Record<string, string>;
	limit: number;
	offset: number;
}

export interface SearchPage {
	items: NewznabRssItem[];
	offset: number;
	/** The whole merged set, not this page — a client pages until it reaches it. */
	total: number;
}

function firstValue(value: string | string[] | undefined): string {
	const raw = Array.isArray(value) ? value[0] : value;
	return typeof raw === 'string' ? raw.trim() : '';
}

function integer(raw: string, min: number, max: number, fallback: number | null): number | null {
	if (!DIGITS.test(raw)) return fallback;
	const value = Number.parseInt(raw, 10);
	if (!Number.isFinite(value)) return fallback;
	return Math.min(Math.max(value, min), max);
}

/**
 * The public origin this app's own grab URLs are built against.
 *
 * Never `req.headers.host`: the enclosure URL is stored by the *arr and replayed
 * for days, so a request that arrived on an internal hostname would mint links
 * only reachable from inside the tailnet — and a spoofed Host header would mint
 * links pointing at someone else's server.
 */
export function getPublicBase(): string {
	return (process.env.NEWZNAB_PUBLIC_BASE || 'https://debridmediamanager.com').replace(
		/\/+$/,
		''
	);
}

/**
 * This app's own grab route for one release, carrying the caller's own key.
 *
 * `title` rides along only to name the file the grab answers with, as
 * `/api/nzb2rd/download` does: the token names nothing, and an NZB saved from
 * the link and dropped into a watch folder is otherwise called by it. It is
 * appended after the key, which stays exactly where clients already read it,
 * and a link without it still grabs.
 */
export function grabUrl(token: string, apiKey: string, title?: string): string {
	const params = new URLSearchParams({ t: 'get', id: token, apikey: apiKey });
	if (title) params.set('title', title);
	return `${getPublicBase()}/api/newznab/api?${params}`;
}

/**
 * Reads the client's query into the small set of parameters this endpoint
 * forwards, dropping anything malformed rather than passing it on.
 *
 * `imdbid` loses its `tt` prefix: Indexer 7 and Indexer 8 both return
 * zero results for `tt0111161` and the right ones for `0111161`, which reads as
 * a broken indexer rather than as a malformed query. Every upstream accepts the
 * bare form, so it is sent unconditionally.
 */
export function normalizeSearchQuery(query: NewznabQuery): NormalizedSearch {
	const params: Record<string, string> = {};

	const q = firstValue(query.q);
	if (q) params.q = q;

	const cat = firstValue(query.cat);
	if (CATEGORY_LIST.test(cat)) params.cat = cat;

	for (const name of ['season', 'ep'] as const) {
		const value = integer(firstValue(query[name]), 0, Number.MAX_SAFE_INTEGER, null);
		if (value !== null) params[name] = String(value);
	}

	const imdbid = firstValue(query.imdbid).replace(/^tt/i, '');
	if (DIGITS.test(imdbid)) params.imdbid = imdbid;

	const tvdbid = firstValue(query.tvdbid);
	if (DIGITS.test(tvdbid)) params.tvdbid = tvdbid;

	return {
		params,
		limit: integer(firstValue(query.limit), 1, MAX_LIMIT, MAX_LIMIT) ?? MAX_LIMIT,
		offset: integer(firstValue(query.offset), 0, Number.MAX_SAFE_INTEGER, 0) ?? 0,
	};
}

/**
 * The cache key for a query.
 *
 * Sorted, so `?q=x&cat=5000` and `?cat=5000&q=x` share an entry. `limit` and
 * `offset` are deliberately absent: the entry holds the full merged set, so
 * every page of a result set is served from the one entry the first page wrote.
 */
export function searchCacheKey(t: string, params: Record<string, string>): string {
	const parts = Object.keys(params)
		.sort()
		.map((name) => `${name}=${params[name]}`);
	return `${t}:${parts.join('&')}`;
}

function buildUpstreamUrl(
	indexer: UpstreamIndexer,
	t: string,
	params: Record<string, string>
): string {
	const search = new URLSearchParams({
		t,
		o: searchOutput(indexer.url),
		extended: '1',
		limit: String(UPSTREAM_LIMIT),
	});
	// A keyless entry (AnimeTosho) has an empty apiKey, and sending
	// `apikey=` is not the same as sending nothing on every server.
	if (!indexer.keyless) search.set('apikey', indexer.apiKey);
	for (const [name, value] of Object.entries(params)) search.set(name, value);
	return `${indexer.url}?${search}`;
}

/**
 * The indexers this query may actually be sent to.
 *
 * An indexer with no measured quota has no `pacing` and is always included — a
 * guessed cap is worse than none. One over its budget is skipped for this query,
 * which costs coverage on one search rather than the day-long backoff an *arr
 * applies when an indexer answers `Request limit reached`. A skip takes no
 * slot: one that did kept the window full whenever demand outran the budget,
 * and the upstream went unasked for weeks.
 */
async function pacedIndexers(indexers: UpstreamIndexer[]): Promise<UpstreamIndexer[]> {
	const verdicts = await Promise.all(
		indexers.map(async (indexer) => {
			if (!indexer.pacing) return true;
			const { success } = await getUpstreamLimiter().check(`upstream:${indexer.prefix}`, {
				name: `upstream-${indexer.prefix}`,
				rateLimit: indexer.pacing.rateLimit,
				windowSeconds: indexer.pacing.windowSeconds,
				countRefused: false,
			});
			if (!success) {
				console.warn(`Newznab: skipping ${indexer.name}, over its configured pacing`);
			}
			return success;
		})
	);
	return indexers.filter((_, index) => verdicts[index]);
}

/** `indexers` asked, each with what the plan sends it (see upstreamQuery). */
function askUpstreams(
	t: string,
	plan: Map<UpstreamIndexer, Record<string, string>>,
	indexers: UpstreamIndexer[]
) {
	return fanOut(
		// `fanOut` types its callback on the narrower Indexer; every element it
		// passes back is one of the UpstreamIndexers handed in.
		(indexer: Indexer) =>
			buildUpstreamUrl(indexer as UpstreamIndexer, t, plan.get(indexer as UpstreamIndexer)!),
		`newznab ${t}`,
		indexers
	);
}

/**
 * Every posting once, the first seen of an id kept: a cached set before what its
 * missing upstreams answered, and upstreams in priority order.
 *
 * Never folded by name, unlike the Usenet tab. Sonarr and Radarr blocklist a
 * failed grab only for the same indexer and the exact same publish date
 * (`ReleaseComparer.SameNzb`), so each posting listed with its own guid and
 * pubDate is one an *arr can fall back to when another's articles are gone.
 */
function everyPosting(lists: CachedUsenetResult[][]): CachedUsenetResult[] {
	const byId = new Map<string, CachedUsenetResult>();
	for (const result of lists.flat()) if (!byId.has(result.id)) byId.set(result.id, result);
	return [...byId.values()];
}

/**
 * The prefixes of `wanted` with no answer in a fan-out over `asked`: skipped
 * for pacing, or failed. Zero results is an answer.
 */
function unanswered(
	wanted: UpstreamIndexer[],
	asked: UpstreamIndexer[],
	answered: boolean[]
): string[] {
	return wanted.filter((indexer) => !answered[asked.indexOf(indexer)]).map((i) => i.prefix);
}

/**
 * A cached set with the upstreams it is missing asked again, at most once per
 * REFILL_AFTER_MS, and what they answer merged in.
 *
 * Only the missing ones are asked: the rest answered within the entry's TTL,
 * and re-running the whole fan-out would spend their daily allowances again
 * for the one that was skipped. Pacing still applies. An upstream since removed
 * from the config is no longer waited for. The merge keeps the entry's own
 * cache time, so its TTL and the fresh-post watch still date from the fan-out.
 */
async function completed(
	t: string,
	params: Record<string, string>,
	key: string,
	cached: CachedNewznabApiSearch
): Promise<CachedUsenetResult[]> {
	const { missing } = cached;
	if (!missing || Date.now() - missing.askedAt.getTime() < REFILL_AFTER_MS) {
		return cached.results;
	}
	const plan = await upstreamPlan(
		t as SearchType,
		params,
		(await loadUpstreamIndexers()).filter((i) => missing.prefixes.includes(i.prefix))
	);
	const wanted = [...plan.keys()];
	if (wanted.length === 0) return cached.results;

	const asked = await pacedIndexers(wanted);
	const { lists, answered } = await askUpstreams(t, plan, asked);
	const results = everyPosting([cached.results, ...lists]);
	if (answered.some(Boolean)) await recordCopies(results);
	// Written even when nothing answered: the write dates the next try.
	await db.setCachedNewznabApiSearch(
		key,
		results,
		unanswered(wanted, asked, answered),
		cached.updatedAt
	);
	return results;
}

/**
 * One merged result as an RSS item, or null when its id cannot be routed back
 * to an indexer (which would make the guid ungrabbable).
 *
 * The id arrives indexer-qualified from `fanOut` (`ds:abc123`); the prefix and
 * the native id go into the opaque token and neither survives into the feed.
 */
function toRssItem(result: CachedUsenetResult, apiKey: string): NewznabRssItem | null {
	const split = result.id.indexOf(':');
	if (split <= 0) return null;

	const prefix = result.id.slice(0, split);
	// Old cached Indexer 3 rows hold `details.php?guid=<id>`; mint the token a fresh answer gets.
	const nativeId = nativeReleaseId(result.id.slice(split + 1));
	if (!nativeId) return null;

	const token = encryptReleaseId(prefix, nativeId);
	const item: NewznabRssItem = {
		title: result.title,
		// The guid IS the grab token. Deterministic encryption keeps it stable
		// across syncs, which is what stops an *arr re-grabbing every release.
		guid: token,
		size: result.size,
		enclosureUrl: grabUrl(token, apiKey, result.title),
	};
	if (result.pubDate) item.pubDate = result.pubDate;
	if (result.category?.length) item.category = result.category;
	return item;
}

async function toPage(
	results: CachedUsenetResult[],
	apiKey: string,
	{ limit, offset, targeted }: { limit: number; offset: number; targeted: boolean }
): Promise<SearchPage> {
	// An RSS sync is read as "what is new", so only a targeted search is reordered.
	const page = (targeted ? cleanNamesFirst(results) : results).slice(offset, offset + limit);
	await rememberCopies(results, page);
	const items = page.flatMap((result) => toRssItem(result, apiKey) ?? []);
	return { items, offset, total: results.length };
}

let spotServiceInstance: UsenetSpotService | null = null;
function spotService(): UsenetSpotService {
	spotServiceInstance ??= new UsenetSpotService();
	return spotServiceInstance;
}

/** What the upstreams answer one search, from the cache while it stands; empty when none can. */
async function upstreamResults(
	t: string,
	params: Record<string, string>,
	targeted: boolean
): Promise<CachedUsenetResult[]> {
	const key = searchCacheKey(t, params);
	const cached = await db.getCachedNewznabApiSearch(key, targeted ? undefined : RSS_TTL_MS);
	if (cached?.isFresh && (await outdatedByPost(key, cached))) cached.isFresh = false;
	// A set that still stands is first completed with the upstreams it lacks.
	if (cached?.isFresh || (cached && targeted && (await noNewPostSince(key, cached.updatedAt)))) {
		return completed(t, params, key, cached);
	}

	const plan = await upstreamPlan(t as SearchType, params, await loadUpstreamIndexers());
	const configured = [...plan.keys()];
	const indexers = await pacedIndexers(configured);
	const { ok, lists, answered } = await askUpstreams(t, plan, indexers);

	// Nothing answered — including the case where every indexer was over its
	// pacing budget. Whatever is cached, however old, beats an empty feed.
	if (!ok) return cached?.results ?? [];

	const merged = everyPosting(lists);
	await recordCopies(merged);
	// An *arr's RSS sync is a look at what is new: the ids in it are the same
	// news the sweep collects, at no extra cost upstream.
	if (!targeted) await db.recordNewznabFreshPosts(postsById(merged));
	// Written even when empty: an hour of "nothing found" (ten minutes for an
	// episode, see NEWZNAB_API_EPISODE_EMPTY_TTL_MS) is the whole point of
	// the empty TTL, and it is what caps upstream calls for a query nobody can
	// satisfy. `set` swallows its own failures. What it lacks is recorded, so
	// a later read can ask just those upstreams (see completed).
	await db.setCachedNewznabApiSearch(key, merged, unanswered(configured, indexers, answered));
	return merged;
}

/**
 * HD films that indexers filed under UHD, for a search that asks for HD alone and so is never
 * sent them: 8 of 603 cached film searches held one no indexer also listed under HD, and none
 * of 661 TV searches did (2026-12-25). Asked as a UHD search of its own, which other clients
 * share: with 2045 added to the HD search, UHD took about 12 places of each full upstream page.
 */
async function hdMoviesFiledUhd(
	t: string,
	params: Record<string, string>
): Promise<CachedUsenetResult[]> {
	const asked = params.cat?.split(',') ?? [];
	if (!asked.includes('2040') || asked.includes('2045') || asked.includes('2000')) return [];
	try {
		const uhd = await upstreamResults(t, { ...params, cat: '2045' }, true);
		return refiled(
			uhd.filter((r) => resolutionTier(r.title) === 'hd'),
			undefined
		);
	} catch (error) {
		console.error('Newznab: reading HD films filed under UHD failed:', error);
		return [];
	}
}

/**
 * Runs one client search across every upstream indexer.
 *
 * `query` is the request's own query object with `apikey` guaranteed present —
 * the caller resolves it (a client may have authenticated by header), and it
 * goes into the enclosure URLs so the *arr's later grab arrives authenticated.
 * It is not part of the cache key: one sponsor's search serves every sponsor's.
 *
 * A total upstream outage falls back to a stale cache entry rather than
 * answering empty: an *arr reads an empty feed as "this release is gone".
 */
export async function runSearch(t: string, query: NewznabQuery): Promise<SearchPage> {
	const { params, limit, offset } = normalizeSearchQuery(query);
	const apiKey = firstValue(query.apikey);

	// A query naming no title or id is an *arr RSS sync — "what's new" — whose
	// results are always freshly posted, so the age-scaled tiers would hold it
	// for 12h and every sponsor would see new releases half a day late. Cap it.
	const targeted =
		params.q !== undefined || params.imdbid !== undefined || params.tvdbid !== undefined;
	const byShowId =
		t === 'tvsearch' && (params.imdbid !== undefined || params.tvdbid !== undefined);
	const upstream = await upstreamResults(t, params, targeted);
	// After the search itself, never beside it: an upstream's last allowed request is for that.
	const misfiled = targeted ? await hdMoviesFiledUhd(t, params) : [];
	// DMM's own spots, read from its table on every search rather than cached with the
	// upstream set: a local read, and a withdrawn spot must leave at once.
	const spots = await spotResults(t, params, spotService()).catch((error) => {
		console.error('Newznab: reading spots failed:', error);
		return [];
	});
	// Filtered on the way out rather than before caching, so an approval or a
	// reversal applies to entries already cached.
	const results = withSpots(
		everyPosting([refiled(upstream, params.cat), misfiled]),
		spots,
		targeted
	);
	return toPage(
		await withoutBlockedReleases(byShowId ? withoutIgnoredIds(results) : results),
		apiKey,
		{ limit, offset, targeted }
	);
}

/**
 * Searches for a film by id are asked again and again: every sponsor's zurg
 * retries what it could not find, a week apart, for good, and *arr clients
 * re-search on their own timers. On 2026-10-31 DMM sent about 6,800 searches a
 * day upstream, 3,234 of them for films by IMDb id and 928 of those answered
 * with nothing, and the five accounts it searches with are the ones fun's own
 * Prowlarr uses, so the daily caps of Indexer 2 and Indexer 5 ran out every day.
 *
 * So DMM reads what is new on every upstream (the sweep, every quarter hour) and
 * remembers when a post last named each IMDb id. A cached answer to a film search
 * by IMDb id is then good for FRESH_ID_TTL_MS, nothing found included, for as
 * long as no post naming that film has appeared: a newer post is the only thing
 * that could change the answer. Measured on 2026-10-31, the newest 100 movie
 * posts named an IMDb id on every upstream (Indexer 1 89, Indexer 3 91, Indexer 2,
 * Indexer 5 and Indexer 4 100) and spanned two to six hours. Shows are left to
 * their TTLs: Indexer 2 and Indexer 5 name no TheTVDB id on their TV posts, so a new
 * episode there would go unseen. A film post naming no id is the one thing the
 * sweep cannot see, which FRESH_ID_TTL_MS bounds.
 */
export const FRESH_ID_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** A quarter hour, run from the five-minute cron. */
export const FRESH_SWEEP_EVERY_MS = 14 * 60 * 1000;
/** A sweep this late means the watch broke, and answers fall back to their TTLs. */
export const FRESH_WATCH_STALE_MS = 60 * 60 * 1000;
/**
 * A post's pubDate can come before the moment it could be found, so one dated
 * this long before an answer was cached still counts as newer than it.
 */
const FRESH_POST_SLACK_MS = 2 * 60 * 60 * 1000;
/** Pages read per indexer and feed at most, when a page does not reach the last sweep. */
const FRESH_SWEEP_PAGES = 3;

/** The film a search names by IMDb id, as the posts record it (`imdb:76033`), if any. */
export function idsOfSearch(key: string): string[] {
	if (!key.startsWith('movie:')) return [];
	const imdb = Number(new URLSearchParams(key.slice(key.indexOf(':') + 1)).get('imdbid') ?? '');
	return imdb > 0 ? [`imdb:${imdb}`] : [];
}

/** The newest post per IMDb id among `results`. */
export function postsById(results: CachedUsenetResult[]): Map<string, Date> {
	const posts = new Map<string, Date>();
	for (const result of results) {
		const at = Date.parse(result.pubDate ?? '');
		if (!result.imdb || !Number.isFinite(at)) continue;
		const id = `imdb:${result.imdb}`;
		const before = posts.get(id);
		if (!before || before.getTime() < at) posts.set(id, new Date(at));
	}
	return posts;
}

/**
 * Whether an answer cached at `cachedAt` to the search `key` still stands: it
 * is a film search by IMDb id, the answer is younger than FRESH_ID_TTL_MS, the sweep has
 * watched without a break since before it was cached, and no post naming the id
 * has appeared since.
 */
export async function noNewPostSince(
	key: string,
	cachedAt: Date,
	now: number = Date.now()
): Promise<boolean> {
	const ids = idsOfSearch(key);
	if (ids.length === 0 || now - cachedAt.getTime() > FRESH_ID_TTL_MS) return false;
	const watch = await db.newznabSweptAt();
	if (!watch || now - watch.at.getTime() > FRESH_WATCH_STALE_MS) return false;
	if (watch.since > cachedAt) return false;
	const posts = await db.newznabFreshPosts(ids);
	return ids.every((id) => {
		const at = posts.get(id);
		return !at || at.getTime() < cachedAt.getTime() - FRESH_POST_SLACK_MS;
	});
}

/**
 * Whether a post naming the film a search names by IMDb id appeared since its
 * answer was cached, and is not in it. A tier holds an answer about an old film
 * for weeks, and such a post is what a zurg searching for the film waits for.
 * One read, and a second only when there is such a post; with the sweep late,
 * answers keep to their tiers as before.
 */
async function outdatedByPost(key: string, cached: CachedNewznabApiSearch): Promise<boolean> {
	const ids = idsOfSearch(key);
	if (ids.length === 0) return false;
	const since = cached.updatedAt.getTime() - FRESH_POST_SLACK_MS;
	const held = newestPubDate(cached.results)?.getTime() ?? -Infinity;
	const posts = await db.newznabFreshPosts(ids);
	if (![...posts.values()].some((at) => at.getTime() >= since && at.getTime() > held)) {
		return false;
	}
	const watch = await db.newznabSweptAt();
	return !!watch && Date.now() - watch.at.getTime() <= FRESH_WATCH_STALE_MS;
}

function oldestPost(results: UsenetResult[]): number {
	let oldest = Infinity;
	for (const result of results) {
		const at = Date.parse(result.pubDate ?? '');
		if (Number.isFinite(at) && at < oldest) oldest = at;
	}
	return oldest;
}

/**
 * Reads the newest film posts on every upstream and records the IMDb ids they
 * name. Runs at most every FRESH_SWEEP_EVERY_MS; a page that does not
 * reach back to the previous sweep is followed by the next. Nothing answering
 * leaves the watch unmarked, so answers fall back to their TTLs once it is late.
 */
export async function sweepFreshPosts(
	now: number = Date.now()
): Promise<{ swept: boolean; ids: number }> {
	const last = await db.newznabSweptAt();
	if (last && now - last.at.getTime() < FRESH_SWEEP_EVERY_MS) return { swept: false, ids: 0 };
	const since = last ? last.at.getTime() : now - FRESH_WATCH_STALE_MS;
	// An upstream with no film search (Indexer 9) is not asked for films.
	const filmIndexers = await upstreamPlan('movie', { cat: '2000' }, await loadUpstreamIndexers());
	const indexers = await pacedIndexers([...filmIndexers.keys()]);
	const found: UsenetResult[] = [];
	let answered = false;
	for (const [t, cat] of [['movie', '2000']]) {
		let pending = indexers;
		for (let pageNo = 0; pageNo < FRESH_SWEEP_PAGES && pending.length > 0; pageNo++) {
			const params = {
				cat,
				...(pageNo > 0 ? { offset: String(pageNo * UPSTREAM_LIMIT) } : {}),
			};
			const { ok, lists } = await fanOut(
				(indexer: Indexer) => buildUpstreamUrl(indexer as UpstreamIndexer, t, params),
				`newznab sweep ${t}`,
				pending
			);
			answered ||= ok;
			lists.forEach((list) => found.push(...list));
			pending = pending.filter(
				(_, i) => lists[i].length >= UPSTREAM_LIMIT && oldestPost(lists[i]) > since
			);
		}
	}
	if (!answered) return { swept: false, ids: 0 };
	const posts = postsById(found as CachedUsenetResult[]);
	await db.recordNewznabFreshPosts(posts);
	const unbroken = last && now - last.at.getTime() <= FRESH_WATCH_STALE_MS;
	await db.markNewznabSwept(new Date(now), unbroken ? last.since : new Date(now));
	return { swept: true, ids: posts.size };
}
