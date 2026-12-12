// Usenet results for a media page, and the hand-off to nzb2rd.
//
// Two kinds of external service sit behind this file, and neither may be
// reached from the browser:
//
//   * The Newznab indexers (DrunkenSlug and altHUB). Their API keys are
//     secrets, and — the part that is easy to miss — every `link`/`enclosure`
//     URL in a search response has the key embedded in its `&r=` parameter.
//     Shipping a raw item to the client leaks the key, so `searchUsenet`
//     returns a whitelist of fields and the caller downloads NZBs by opaque id
//     through `fetchNzb`.
//   * nzb2rd itself, which speaks plain HTTP with no CORS and no auth. Its
//     public vhost forwards only /webseed/*, so the management API answers on
//     the Tailscale address alone — same arrangement as the debrid uploader.

import { EASYNEWS_NZB_PREFIX } from '@/services/easynews';
import { loadIndexerRows } from '@/services/newznab/indexerTable';
import { searchOutput, upstreamHeaders } from '@/services/newznab/requests';
import { getStoredNzb } from '@/services/newznab/store';
import { isVideo } from '@/utils/selectable';
import { addHashAsMagnet, getTorrentInfo, selectFiles } from './realDebrid';

const DEFAULT_NZB2RD_URL = 'http://localhost:3200';
const DEFAULT_NEWZNAB_URL = 'https://drunkenslug.com/api';
const DEFAULT_ALTHUB_URL = 'https://api.althub.co.za/api';

export function getNzb2rdUrl(): string {
	return (process.env.NZB2RD_URL || DEFAULT_NZB2RD_URL).replace(/\/+$/, '');
}

export function getNewznabUrl(): string {
	return (process.env.NEWZNAB_URL || DEFAULT_NEWZNAB_URL).replace(/\/+$/, '');
}

export function getNewznabApiKey(): string {
	return process.env.NEWZNAB_API_KEY || '';
}

/**
 * One Newznab server. `prefix` is embedded in every release id this indexer
 * produces, so it is a stored value — changing one orphans the transfer records
 * and cache entries written under it.
 */
export interface Indexer {
	prefix: string;
	name: string;
	url: string;
	apiKey: string;
}

export const DRUNKENSLUG_PREFIX = 'ds';

/**
 * Every configured indexer, in priority order. An indexer with no API key is
 * left out entirely, so althub stays dormant until its key is set and DMM keeps
 * working exactly as before.
 *
 * DrunkenSlug is first deliberately: on a title collision its id is the one
 * kept, which keeps already-stored transfer records matching (they hold bare
 * DrunkenSlug ids, and `parseReleaseId` reads those as DrunkenSlug).
 */
export function getIndexers(): Indexer[] {
	return fromTable ?? envIndexers();
}

// The title-page indexers last read from the NewznabIndexer table (`mediaPage` rows);
// null while the table is empty, when the environment's pair applies.
let fromTable: Indexer[] | null = null;

/**
 * The title-page indexers, re-read from the table at most every 30 s. Every async
 * path that searches or fetches calls this first, so the synchronous `getIndexers()`
 * and `parseReleaseId` behind it see the current list.
 */
export async function loadIndexers(): Promise<Indexer[]> {
	const rows = await loadIndexerRows();
	fromTable =
		rows.length === 0
			? null
			: rows
					.filter((row) => row.mediaPage && row.apiKey)
					.map(({ prefix, name, url, apiKey }) => ({ prefix, name, url, apiKey }));
	return getIndexers();
}

function envIndexers(): Indexer[] {
	return [
		{
			prefix: DRUNKENSLUG_PREFIX,
			name: 'DrunkenSlug',
			url: getNewznabUrl(),
			apiKey: getNewznabApiKey(),
		},
		{
			prefix: 'ah',
			name: 'altHUB',
			url: (process.env.ALTHUB_URL || DEFAULT_ALTHUB_URL).replace(/\/+$/, ''),
			apiKey: process.env.ALTHUB_API_KEY || '',
		},
	].filter((indexer) => indexer.apiKey);
}

/**
 * Release ids are indexer-qualified (`ds:abc123`), because the id is the handle
 * for a later `t=get` and two indexers number their releases independently.
 *
 * An unqualified id is read as DrunkenSlug: ids were bare before althub existed
 * and are already stored that way in transfer records and users' localStorage.
 */
export function qualifyReleaseId(prefix: string, nativeId: string): string {
	return `${prefix}:${nativeId}`;
}

export function parseReleaseId(id: string): { indexer: Indexer; nativeId: string } | null {
	const split = id.indexOf(':');
	const prefix = split === -1 ? DRUNKENSLUG_PREFIX : id.slice(0, split);
	const nativeId = split === -1 ? id : id.slice(split + 1);
	if (!nativeId) return null;
	const indexer = getIndexers().find((candidate) => candidate.prefix === prefix);
	return indexer ? { indexer, nativeId } : null;
}

/** The only fields that reach the browser. Deliberately excludes `link`. */
export interface UsenetResult {
	/** Indexer-qualified id (`ds:abc123`), the handle for a later `t=get`. */
	id: string;
	title: string;
	/** Bytes. 0 when the indexer reported no size. */
	size: number;
	/** A whole-season release rather than a single episode. Shows only. */
	isPack?: boolean;
	/**
	 * Which indexer supplied it. Kept for parsing and diagnostics only —
	 * the results table deliberately shows no indexer name.
	 */
	indexer?: string;
	/**
	 * The item's `<pubDate>`, verbatim (`Mon, 17 Nov 2025 22:08:02 +0000`).
	 *
	 * A plain item-level string on both indexers — measured 2026-09-03 against
	 * both live APIs rather than inferred from the dialect split below, which
	 * only ever touches attributes and the enclosure.
	 *
	 * Safe to ship: it is the posting's own date and says nothing about the
	 * account that asked for it.
	 */
	pubDate?: string;
	/**
	 * Newznab category ids from the item's `category` attrs, e.g. `['2000',
	 * '2040']`. Several per item is normal — altHUB sends the parent and the
	 * child both — which is why this is a list and not `attrValue`'s first hit.
	 *
	 * Deliberately not the human `<category>` element (`Movies > HD`): the ids
	 * are what a Newznab client filters on.
	 */
	category?: string[];
	/**
	 * The IMDb id the item names (`imdb` or `imdbid` attr), as a plain number in
	 * a string (`0076033` -> `76033`), when the indexer sent one. A post naming
	 * it is how DMM learns a film has a new post without searching for it (see
	 * sweepFreshPosts in newznab/search).
	 */
	imdb?: string;
	/**
	 * The ids of other postings of the same release (same `releaseDedupKey`), in
	 * indexer priority order, at most MAX_ALTERNATES. Recorded per posting by
	 * services/usenetCopies, for nzb2rd to fetch next when this one's articles
	 * are gone.
	 */
	alternates?: string[];
}

/** How many other postings of one release nzb2rd accepts. */
const MAX_ALTERNATES = 8;

// Episode markers as they actually appear on the indexer: S02E09, S02 E09,
// S02.EP09, 2x09, "Episode 9". The EP and spaced forms matter — without them
// "Game of Thrones S02 EP09.mkv" reads as a season pack.
const EPISODE_RE = /(S\d{1,2}\s*[._-]?\s*E(?:P)?\s*\d{1,3})|(\b\d{1,2}x\d{2}\b)|(\bEpisode\s*\d+)/i;

export function looksLikeEpisode(title: string): boolean {
	return EPISODE_RE.test(title);
}

/** Names the season without naming an episode in it. */
export function isSeasonPack(title: string, seasonNum: number): boolean {
	if (looksLikeEpisode(title)) return false;
	const season = new RegExp(`(S0?${seasonNum}\\b)|(Season[\\s._-]*0?${seasonNum}\\b)`, 'i');
	return season.test(title);
}

const IMDB_RE = /^tt\d{7,9}$/;

export function isValidImdbId(value: unknown): value is string {
	return typeof value === 'string' && IMDB_RE.test(value);
}

/**
 * The two indexers serialise Newznab JSON differently, and nothing in the spec
 * settles it:
 *
 *   DrunkenSlug (nZEDb)  "newznab:attr": [{ _name: "size", _value: "123" }]
 *                        enclosure:      { _length: "123" }
 *   altHUB               "attr":         [{ "@attributes": { name, value } }]
 *                        enclosure:      { "@attributes": { length: "123" } }
 *
 * Both forms are read here so the rest of the file never has to care which
 * indexer an item came from.
 */
type NewznabAttr =
	{ _name?: string; _value?: string } | { '@attributes'?: { name?: string; value?: string } };

function asArray<T>(value: T | T[] | undefined | null): T[] {
	if (Array.isArray(value)) return value;
	return value ? [value] : [];
}

function attrValue(attrs: NewznabAttr[], name: string): string | undefined {
	for (const attr of attrs) {
		const underscore = attr as { _name?: string; _value?: string };
		if (underscore._name === name) return underscore._value;
		const wrapped = (attr as { '@attributes'?: { name?: string; value?: string } })[
			'@attributes'
		];
		if (wrapped?.name === name) return wrapped.value;
	}
	return undefined;
}

/**
 * Every value under `name`, not just the first: `category` legitimately repeats
 * (one altHUB movie carries `2000` and `2040`, the parent and the child).
 *
 * Kept beside `attrValue` rather than folded into it: that one stops at the
 * first entry whose name matches and hands back whatever it held, `undefined`
 * included, where this one skips a valueless entry and reads on. Expressing one
 * in terms of the other would change which value a half-written attr yields.
 */
function attrValues(attrs: NewznabAttr[], name: string): string[] {
	const values: string[] = [];
	for (const attr of attrs) {
		const underscore = attr as { _name?: string; _value?: string };
		if (underscore._name === name && underscore._value !== undefined) {
			values.push(underscore._value);
		}
		const wrapped = (attr as { '@attributes'?: { name?: string; value?: string } })[
			'@attributes'
		];
		if (wrapped?.name === name && wrapped.value !== undefined) values.push(wrapped.value);
	}
	return values;
}

function enclosureLength(enclosure: unknown): string | undefined {
	const entry = enclosure as
		{ _length?: string; '@attributes'?: { length?: string } } | null | undefined;
	return entry?._length ?? entry?.['@attributes']?.length;
}

/**
 * The guid arrives as a details URL (`https://…/details/<id>`); `t=get` wants
 * only the last segment. Some indexers already send the bare id, so the split
 * has to be tolerant of both.
 *
 * NZBgeek's is `https://nzbgeek.info/geekseek.php?guid=<id>`, and its `t=get`
 * answers `300 No such file` to anything but the bare id. Until 2026-11-01 the
 * split kept `geekseek.php?guid=<id>`, and cached answers and tokens already
 * handed out still carry that, so a grab runs its id back through here too.
 */
export function nativeReleaseId(guid: unknown): string {
	const raw = typeof guid === 'string' ? guid : ((guid as { text?: string } | null)?.text ?? '');
	const query = raw.match(/[?&]guid=([^&#]+)/);
	if (query) return query[1];
	// Some indexers send the `t=get` URL itself as the guid, API key and all
	// (`…/api?t=get&id=177872480&apikey=…`). Its last path segment would carry
	// the key into a release id, so take `id` out of the query instead.
	const get = /[?&]t=get(&|$)/.test(raw) ? raw.match(/[?&]id=([^&#]+)/) : null;
	if (get) return get[1];
	return raw.split('/').filter(Boolean).pop() ?? '';
}

/**
 * Normalise one Newznab `item`. Size prefers the `size` attribute and falls
 * back to the enclosure length, because indexers are inconsistent about which
 * of the two they populate.
 *
 * `pubDate` and `category` are attached only when the indexer sent them. These
 * results are cached as JSON per title, so an always-present empty field is
 * paid for on every row of every cached search — and a caller can then tell
 * "the indexer said nothing" apart from "the indexer said nothing useful".
 */
export function parseNewznabItem(item: unknown): UsenetResult | null {
	const entry = item as {
		title?: unknown;
		guid?: unknown;
		pubDate?: unknown;
		'newznab:attr'?: NewznabAttr | NewznabAttr[];
		attr?: NewznabAttr | NewznabAttr[];
		enclosure?: unknown;
	} | null;
	if (!entry) return null;

	const title = typeof entry.title === 'string' ? entry.title.trim() : '';
	const id = nativeReleaseId(entry.guid);
	if (!title || !id) return null;

	const attrs = asArray(entry['newznab:attr'] ?? entry.attr);
	const size = Number(attrValue(attrs, 'size') ?? enclosureLength(entry.enclosure) ?? 0);

	const result: UsenetResult = { id, title, size: Number.isFinite(size) && size > 0 ? size : 0 };

	const pubDate = typeof entry.pubDate === 'string' ? entry.pubDate.trim() : '';
	if (pubDate) result.pubDate = pubDate;
	const category = attrValues(attrs, 'category');
	if (category.length > 0) result.category = category;
	const imdb = plainId(attrValue(attrs, 'imdb') ?? attrValue(attrs, 'imdbid'));
	if (imdb) result.imdb = imdb;

	return result;
}

/** `tt0076033`, `0076033` and `76033` are one id; `0` and junk are none. */
function plainId(value: string | undefined): string | undefined {
	const digits = value?.trim().replace(/^tt/i, '');
	if (!digits || !/^\d+$/.test(digits)) return undefined;
	const id = String(Number(digits));
	return id === '0' ? undefined : id;
}

/**
 * DrunkenSlug flattens the RSS channel away and puts `item` at the top level;
 * altHUB and other Newznab servers keep the `channel` wrapper. Accept both, and
 * treat a single-result response (an object, not an array) as a one-item list.
 *
 * Ids come back native (unqualified) — `fetchResults` attaches the indexer,
 * since that is the layer that knows which server answered.
 */
export function parseNewznabResponse(body: unknown): UsenetResult[] {
	const doc = body as { item?: unknown; channel?: { item?: unknown } } | null;
	const raw = doc?.item ?? doc?.channel?.item;
	return asArray(raw as unknown[]).flatMap((item) => {
		const parsed = parseNewznabItem(item);
		return parsed ? [parsed] : [];
	});
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function xmlText(raw: string): string {
	const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
	if (cdata) return cdata[1];
	return raw.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
		if (entity[0] === '#') {
			const code =
				entity[1].toLowerCase() === 'x'
					? parseInt(entity.slice(2), 16)
					: Number(entity.slice(1));
			return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
		}
		return XML_ENTITIES[entity.toLowerCase()] ?? whole;
	});
}

function xmlAttributes(tag: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
		out[m[1]] = xmlText(m[2] ?? m[3] ?? '');
	}
	return out;
}

/**
 * A Newznab RSS body, in the shape `parseNewznabResponse` reads from the JSON
 * dialects (`channel.item[]`, attributes under `@attributes`). For servers that
 * ignore `o=json`. Only the fields `parseNewznabItem` uses are lifted; anything
 * that is not an RSS document returns null.
 */
export function parseNewznabXml(xml: string): { channel: { item: unknown[] } } | null {
	if (!/<rss[\s>]|<channel[\s>]/i.test(xml.slice(0, 2000))) return null;
	const item: unknown[] = [];
	for (const [, body] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
		const text = (name: string) => {
			const m = body.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
			return m ? xmlText(m[1]).trim() : undefined;
		};
		const enclosure = body.match(/<enclosure\b([^>]*?)\/?>/i);
		item.push({
			title: text('title'),
			guid: text('guid'),
			pubDate: text('pubDate'),
			'newznab:attr': [...body.matchAll(/<newznab:attr\b([^>]*?)\/?>/gi)].map((a) => ({
				'@attributes': xmlAttributes(a[1]),
			})),
			...(enclosure ? { enclosure: { '@attributes': xmlAttributes(enclosure[1]) } } : {}),
		});
	}
	return { channel: { item } };
}

/**
 * Dedup key for the same release seen on two indexers.
 *
 * Title only — measured, not assumed. Adding an exact-size match on top caught
 * essentially nothing extra (49→49 and 82→82 on two sampled seasons) and did
 * produce false merges: a `S02` pack and a `S02E01` episode both reporting
 * 66.52 GB would collapse into one. A ±0.5% size window is worse still, folding
 * 82 distinct releases down to 73, because separate encodes of the same content
 * routinely land within half a percent of each other. So size is for sorting and
 * display, never for deciding two rows are the same release.
 *
 * The normalisation has to be aggressive because the indexers format titles
 * differently — `The.Matrix.1999.1080p.BluRay.x264` against
 * `The Matrix (1999) (1080p BluRay x264)`.
 */
export function releaseDedupKey(title: string): string {
	return title
		.toLowerCase()
		.replace(/\.(mkv|mp4|avi|nzb)$/, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();
}

export interface SearchUsenetParams {
	imdbId: string;
	/** Present for a show season, absent for a movie. */
	seasonNum?: number;
	/** Show title. Only used to look for season packs, which are found by name. */
	title?: string;
	/** TVDB series id, when one could be resolved. Shows only — see below. */
	tvdbId?: number;
	limit?: number;
}

/**
 * The indexer wants the bare digits, unlike everywhere else in this codebase.
 *
 * A season goes out keyed on the TVDB id whenever one is known, because the
 * indexer matches TV releases against TVDB: every item comes back carrying a
 * `tvdbid` attribute and no imdb one, and the imdb↔tvdb mapping lags for weeks
 * on a newly premiered show. Measured over the 14 most popular shows that
 * premiered in the three months to 2026-08-08, all of them mid-season: `imdbid`
 * returned nothing for every single one, while `tvdbid` returned 49–100 results
 * for the same seasons. Long-running shows return identical counts either way,
 * so TVDB is never the worse key.
 *
 * Only ever one id — sending both was not measured across enough titles to know
 * whether the indexer ORs or ANDs them. Movies stay on IMDb: `t=movie` takes no
 * other id (`caps` lists `q,imdbid`), and their mapping is not affected.
 */
export function buildSearchUrl(
	{ imdbId, seasonNum, tvdbId, limit = 100 }: SearchUsenetParams,
	indexer: Indexer = getIndexers()[0]
): string {
	const params = new URLSearchParams({
		apikey: indexer.apiKey,
		o: searchOutput(indexer.url),
		extended: '1',
		limit: String(limit),
	});
	if (seasonNum !== undefined) {
		params.set('t', 'tvsearch');
		params.set('season', String(seasonNum));
	} else {
		params.set('t', 'movie');
	}
	if (seasonNum !== undefined && tvdbId !== undefined) {
		params.set('tvdbid', String(tvdbId));
	} else {
		params.set('imdbid', imdbId.replace(/^tt/, ''));
	}
	return `${indexer.url}?${params}`;
}

/**
 * `t=tvsearch` returns episodes and nothing else — 400 results scanned for one
 * season yielded zero whole-season releases, because every item it returns
 * carries an episode number. Packs are indexed, they just have to be asked for
 * by name.
 *
 * Three phrasings, because each finds packs the others miss (measured on two
 * shows: 1 + 5 + 11 hits with no overlap at all, and 1 + 3 + 10 likewise).
 * `Season N` yields the most, `COMPLETE` is the most precise, and the bare
 * `S0N` form still turns up large releases the other two never show.
 */
export function buildPackQueries(title: string, seasonNum: number): string[] {
	const padded = `S${String(seasonNum).padStart(2, '0')}`;
	return [`${title} ${padded}`, `${title} ${padded} COMPLETE`, `${title} Season ${seasonNum}`];
}

export function buildTextSearchUrl(
	query: string,
	limit = 100,
	indexer: Indexer = getIndexers()[0]
): string {
	const params = new URLSearchParams({
		apikey: indexer.apiKey,
		o: searchOutput(indexer.url),
		extended: '1',
		limit: String(limit),
		t: 'search',
		cat: '5000', // TV
		q: query,
	});
	return `${indexer.url}?${params}`;
}

async function fetchResults(url: string, indexer: Indexer): Promise<UsenetResult[]> {
	const response = await fetch(url, {
		headers: {
			...upstreamHeaders(indexer.url),
			Accept: `application/${searchOutput(indexer.url)}`,
		},
		signal: AbortSignal.timeout(20000),
	});
	if (!response.ok) throw new Error(`${indexer.name} returned ${response.status}`);

	// altHUB answers a bad key with `<error code="100" …/>` and HTTP 200, ignoring
	// `o=json` entirely. The raw parse failure reads as an unexpected `<`, which
	// looks like a transport fault rather than a credential problem — so say what
	// it actually means, since a wrong key would otherwise present as this
	// indexer being permanently unreachable.
	let payload: unknown;
	if (/xml/i.test(response.headers?.get?.('content-type') ?? '')) {
		// Some servers answer RSS XML whatever `o` says; read that the same way.
		const body = await response.text();
		const error = newznabError(body);
		if (error) throw new Error(`${indexer.name} answered ${error}`);
		payload = parseNewznabXml(body);
		if (!payload) throw new Error(`${indexer.name} returned XML that is not a Newznab feed`);
	} else {
		try {
			payload = await response.json();
		} catch {
			throw new Error(
				`${indexer.name} returned a non-JSON body — usually a Newznab <error> envelope, so check its API key`
			);
		}
	}

	// Qualify here: this is the only layer that knows which server answered.
	return parseNewznabResponse(payload).map((result) => ({
		...result,
		id: qualifyReleaseId(indexer.prefix, result.id),
		indexer: indexer.name,
	}));
}

/**
 * Merge results from several indexers, keeping the first of each release.
 * Callers pass lists in indexer priority order, so "first" means "from the
 * preferred indexer" and the choice is deterministic across requests — the same
 * release always shows the same id, which is what the transfer dedup keys on.
 *
 * The other postings are not thrown away: their ids ride on the kept row as
 * `alternates`, so a send can name a next copy for when the kept one is dead.
 */
export function dedupeResults(lists: UsenetResult[][]): UsenetResult[] {
	const byRelease = new Map<string, UsenetResult>();
	for (const result of lists.flat()) {
		const key = releaseDedupKey(result.title);
		const kept = byRelease.get(key);
		if (!kept) {
			byRelease.set(key, result);
			continue;
		}
		// A row re-merged from a cached set already carries alternates of its own.
		const ids = [...(kept.alternates ?? []), result.id, ...(result.alternates ?? [])];
		const alternates = [...new Set(ids)]
			.filter((id) => id !== kept.id)
			.slice(0, MAX_ALTERNATES);
		if (alternates.length > 0) byRelease.set(key, { ...kept, alternates });
	}
	return [...byRelease.values()];
}

/**
 * Run one query shape against every indexer at once. Best-effort per indexer:
 * one being down degrades coverage instead of emptying the page. `ok` reports
 * whether *any* indexer answered, so a total outage can still be told apart
 * from a genuine no-results; `answered` says it per indexer, in input order.
 *
 * `indexers` defaults to the whole configured set, which is what the media
 * pages want. Passing an explicit list is how a caller narrows the fan-out to
 * one server — a request that names its indexer must not spend a grab on the
 * others, and must not silently answer from an indexer it did not ask for.
 */
export async function fanOut(
	toUrl: (indexer: Indexer) => string,
	label: string,
	indexers?: Indexer[]
): Promise<{ ok: boolean; lists: UsenetResult[][]; answered: boolean[] }> {
	indexers ??= await loadIndexers();
	const settled = await Promise.all(
		indexers.map((indexer) =>
			fetchResults(toUrl(indexer), indexer)
				.then((results) => ({ ok: true, results }))
				.catch((error) => {
					console.error(`Usenet ${label} failed on ${indexer.name}:`, error);
					return { ok: false, results: [] as UsenetResult[] };
				})
		)
	);
	const answered = settled.map((s) => s.ok);
	return { ok: answered.some(Boolean), lists: settled.map((s) => s.results), answered };
}

/**
 * Whole-season releases for one season, across every indexer. Best-effort: a
 * failing phrasing is skipped rather than failing the whole search, since the
 * episode list is the part users cannot do without.
 */
export async function searchSeasonPacks(title: string, seasonNum: number): Promise<UsenetResult[]> {
	const perQuery = await Promise.all(
		buildPackQueries(title, seasonNum).map((query) =>
			fanOut((indexer) => buildTextSearchUrl(query, 100, indexer), `pack query (${query})`)
		)
	);
	const packs = perQuery
		.flatMap((result) => result.lists)
		.map((list) => list.filter((r) => isSeasonPack(r.title, seasonNum)));
	return dedupeResults(packs).map((pack) => ({ ...pack, isPack: true }));
}

export async function searchUsenet(params: SearchUsenetParams): Promise<UsenetResult[]> {
	const { ok, lists } = await fanOut((indexer) => buildSearchUrl(params, indexer), 'search');
	// Every indexer failing is an outage, not an empty result — throw so the
	// caller can fall back to its cached copy rather than storing "nothing".
	if (!ok) throw new Error('no indexer could be reached');
	const episodes = dedupeResults(lists);

	// Movies have no pack concept, and without a title there is nothing to ask by.
	if (params.seasonNum === undefined || !params.title) return episodes;

	const packs = await searchSeasonPacks(params.title, params.seasonNum);
	const seen = new Set(episodes.map((e) => releaseDedupKey(e.title)));
	return [...packs.filter((p) => !seen.has(releaseDedupKey(p.title))), ...episodes];
}

/**
 * Newznab's error envelope, which altHUB returns with **HTTP 200** — a bad key
 * is `<error code="100" description="Incorrect user credentials"/>` and a dead
 * release id is `<error code="300" description="No such item"/>`, both 200.
 *
 * So status alone cannot be trusted here. Without this check `fetchNzb` returns
 * the error document as if it were an NZB, and the caller cheerfully posts it to
 * nzb2rd: the submission fails there instead, reported as a broken NZB rather
 * than "the indexer no longer has this release".
 */
export function newznabError(body: string): string | null {
	const match = body.slice(0, 400).match(/<error\s[^>]*code="(\d+)"[^>]*description="([^"]*)"/);
	return match ? `${match[2]} (code ${match[1]})` : null;
}

export class MissingNzbError extends Error {}

function nzbDownloadUrl(indexer: Indexer, nativeId: string): string {
	// AnimeTosho's Newznab endpoint returns error 203 for t=get. Rebuild the
	// advertised NZB path from the numeric GUID, never follow an arbitrary feed URL.
	if (indexer.url === 'https://feed.animetosho.net/api/newznab') {
		if (!/^\d+$/.test(nativeId)) throw new Error('Invalid AnimeTosho release id');
		return `https://feed.animetosho.net/nzb/${nativeId}`;
	}
	const params = new URLSearchParams({
		t: 'get',
		id: nativeId,
		apikey: indexer.apiKey,
	});
	return `${indexer.url}?${params}`;
}

/**
 * Download one NZB from a named indexer, by that indexer's own release id.
 * Returns the raw XML.
 *
 * altHUB answers `t=get` with a 302 to its own `/getnzb` path; `fetch` follows
 * redirects by default, so both indexers work through the same call.
 *
 * Split out from `fetchNzb` for the caller that already knows which indexer it
 * is talking to and holds a native id — going back through a qualified id would
 * mean re-deriving the indexer from a prefix it just took apart, and would
 * refuse ids for indexers `getIndexers()` does not list.
 */
export async function fetchNzbFrom(indexer: Indexer, nativeId: string): Promise<string> {
	const response = await fetch(nzbDownloadUrl(indexer, nativeId), {
		headers: upstreamHeaders(indexer.url),
		signal: AbortSignal.timeout(30000),
	});
	if (!response.ok) throw new Error(`${indexer.name} NZB download returned ${response.status}`);
	const body = await response.text();
	const failed = newznabError(body);
	if (failed) {
		const message = `${indexer.name} refused the NZB: ${failed}`;
		if (failed.endsWith('(code 300)')) throw new MissingNzbError(message);
		throw new Error(message);
	}
	return body;
}

/** An Easynews release a visitor sent to zurg (`en:<hash>`), which the NZB store serves. */
export const EASYNEWS_ID = new RegExp(`^${EASYNEWS_NZB_PREFIX}:([0-9a-f]{20,80})$`);

/**
 * Download one NZB by qualified release id (`ds:abc123`). Returns the raw XML.
 * `en:<hash>` is an Easynews release a visitor sent to zurg: no indexer has it, the
 * NZB store holds it, already cleaned.
 */
export async function fetchNzb(id: string): Promise<string> {
	const easynews = EASYNEWS_ID.exec(id);
	if (easynews) {
		const xml = await getStoredNzb(EASYNEWS_NZB_PREFIX, easynews[1]);
		if (!xml) throw new Error(`stored Easynews NZB ${id} is missing`);
		return xml;
	}
	await loadIndexers();
	const target = parseReleaseId(id);
	if (!target) throw new Error(`unknown indexer for release id ${id}`);
	return fetchNzbFrom(target.indexer, target.nativeId);
}

export interface Nzb2rdJob {
	id: string;
	status: string;
	name?: string | null;
	error?: string | null;
}

/** How a job nzb2rd still has a record of ended, or `live` while it has not. */
export type Nzb2rdJobOutcome = 'completed' | 'failed' | 'gone' | 'live';

/**
 * How a job ended, from nzb2rd's own record of it (`GET /jobs/:id`).
 *
 * `deleted` decides as much as `status` does. A cancel, whether the owner's, an
 * *arr's through the SABnzbd API or the operator dashboard's, sets `deleted = 1`
 * and leaves `status` at whatever stage the job had reached, and boot resume
 * never takes a deleted job back. So a job deleted mid-flight reads `hashing` or
 * `pending` for good, while `GET /jobs/:id` keeps serving it (only the listings
 * leave it out). Reading the status alone took it for a job still in line:
 * measured 2026-10-07, 8 `pending` markers sat behind deleted jobs, two of them
 * holding a waiting account's Real-Debrid credentials since 2026-09-22.
 *
 * A finished status outranks the flag. Clearing a finished row deletes its job
 * too, and the torrent a completed job built is in Real-Debrid regardless.
 */
export function nzb2rdJobOutcome(job: unknown): Nzb2rdJobOutcome {
	const record = job as { status?: unknown; deleted?: unknown } | null | undefined;
	if (record?.status === 'completed') return 'completed';
	if (record?.status === 'failed') return 'failed';
	if (record?.deleted === 1 || record?.deleted === true) return 'gone';
	return 'live';
}

/**
 * Put an already-built torrent into someone's Real-Debrid account by hash.
 *
 * Only worth calling once the job that produced it has finished: at that point
 * RD holds the content, so the add resolves out of its cache instead of looking
 * for seeders — which matters, because an nzb2rd torrent is webseed-only and has
 * no announce or DHT presence to fall back on.
 *
 * `bare` throughout: this runs server-side, so it talks to RD directly rather
 * than through the browser's CORS proxy.
 */
export async function addHashToRdAccount(rdKey: string, hash: string): Promise<string> {
	const id = await addHashAsMagnet(rdKey, hash, true);
	const info = await getTorrentInfo(rdKey, id, true);

	// Mirrors handleSelectFilesInRd: videos if there are any, otherwise everything.
	let selected = info.files.filter(isVideo).map((file: { id: number }) => `${file.id}`);
	if (selected.length === 0) {
		selected = info.files.map((file: { id: number }) => `${file.id}`);
	}
	if (selected.length > 0) await selectFiles(rdKey, id, selected, true);

	return id;
}

/** Long-lived Real-Debrid OAuth credentials, as `rdTokenStorage` holds them. */
export interface RdOAuthCredentials {
	clientId: string;
	clientSecret: string;
	refreshToken: string;
}

/** All three present? A partial triple cannot mint anything, so it is not sent. */
export function isCompleteOAuth(value: unknown): value is RdOAuthCredentials {
	const creds = value as Partial<RdOAuthCredentials> | null | undefined;
	return [creds?.clientId, creds?.clientSecret, creds?.refreshToken].every(
		(part) => typeof part === 'string' && part.length > 0
	);
}

/**
 * Hand an NZB to nzb2rd. `rdKey` is per-job, so the release lands in the
 * submitter's own Real-Debrid account rather than the operator's.
 *
 * **`rdKey` alone is not enough, and this was the top cause of failed Usenet
 * transfers.** It is an OAuth access token, which Real-Debrid expires 24 hours
 * after it is minted, while nzb2rd queues jobs for days — so it was alive here
 * and dead at the hand-off, which surfaced on the Transfers page as
 * `RD addTorrent failed: 401 bad_token` (measured 2026-08-17: 1298 of 1952
 * failures, none of them under an hour of queue wait).
 *
 * The OAuth triple does not expire, so nzb2rd refreshes the token itself when it
 * finally runs. Optional: omitting it leaves the service on the stored token,
 * which is the old behaviour rather than a new failure.
 */
export async function submitNzb(args: {
	nzbText: string;
	nzbName: string;
	/** Absent for an NZB the user uploaded: nzb2rd names it by its filename. */
	imdbId?: string;
	rdKey: string;
	oauth?: RdOAuthCredentials | null;
	/**
	 * The Sponsorship ID to admit the job to nzb2rd's priority tier for — the
	 * sponsor perk, which also carries the larger daily Usenet allowance.
	 *
	 * Only ever set from `sponsorIdOfRequest`, which checks the HMAC on a token
	 * this app minted and then re-reads the sponsorship behind it. Never from
	 * anything the browser supplies directly: nzb2rd trusts what it is sent, so
	 * dmm vouching for it is the whole verification. nzb2rd asks
	 * `/api/nzb2rd/sponsor` about the id again as the job is about to start, so
	 * the tier ends with the sponsorship rather than lasting as long as the job
	 * queues. An nzb2rd that predates that ignores the id and keeps the flag.
	 *
	 * It reorders the wait; it buys no extra concurrency on that host.
	 */
	sponsor?: string | null;
	/**
	 * Other postings of the release (`UsenetResult.alternates`), which nzb2rd
	 * fetches from `/api/nzb2rd/download` in turn when this NZB's articles are
	 * missing. Taken from what DMM's own searches recorded, never from the browser.
	 */
	alternates?: string[];
	/**
	 * The posting `nzbText` is (`ds:abc123`), which may be a copy of the one clicked:
	 * what nzb2rd names when it reports the posting dead (/api/usenet/dead).
	 */
	releaseId?: string;
}): Promise<{ status: number; data: any }> {
	const form = new FormData();
	form.append('nzb', new Blob([args.nzbText], { type: 'application/x-nzb' }), args.nzbName);
	if (args.imdbId) form.append('imdb_id', args.imdbId);
	form.append('rd_api_key', args.rdKey);
	if (args.sponsor) {
		form.append('priority', '1');
		form.append('sponsor', args.sponsor);
	}
	if (args.alternates?.length) form.append('alternates', JSON.stringify(args.alternates));
	if (args.releaseId) form.append('release_id', args.releaseId);
	if (isCompleteOAuth(args.oauth)) {
		form.append('rd_client_id', args.oauth.clientId);
		form.append('rd_client_secret', args.oauth.clientSecret);
		form.append('rd_refresh_token', args.oauth.refreshToken);
	}

	const response = await fetch(`${getNzb2rdUrl()}/jobs`, {
		method: 'POST',
		body: form,
		signal: AbortSignal.timeout(30000),
	});
	const data = await response.json().catch(() => ({}));
	return { status: response.status, data };
}

/**
 * Ask nzb2rd to move a job already in its queue into the priority tier.
 *
 * The perk is granted at submit, and a sponsor asking for a release somebody
 * else already queued never reaches a submit: the dedup in
 * `pages/api/nzb2rd/jobs.ts` attaches them to the existing job instead of
 * fetching the same bytes twice, so the flag their own submission would have
 * carried is never set. This grants it after the fact.
 *
 * Best effort by design. The promotion is a nicety on top of a request that has
 * already succeeded — the caller is on the job either way — so a failure is
 * logged and swallowed rather than turned into an error the user sees. Returns
 * whether the tier actually changed, which is false for a job that had already
 * been promoted by an earlier sponsor.
 *
 * `sponsor` is the Sponsorship ID the promotion is for, so nzb2rd can end the
 * tier with that sponsorship, as it does for one granted at submit.
 */
/**
 * The ids of the jobs nzb2rd counts as the caller's own, or null when it would
 * not say. nzb2rd matches by RD account as well as by key, so an OAuth caller
 * whose token has refreshed since submitting still owns the job.
 */
export async function ownNzb2rdJobIds(rdKey: string): Promise<Set<string> | null> {
	try {
		// ponytail: newest 500 only (nzb2rd's page cap); an older own job reads as not-own.
		const response = await fetch(`${getNzb2rdUrl()}/jobs/mine?limit=500`, {
			headers: { Accept: 'application/json', 'x-rd-api-key': rdKey },
			signal: AbortSignal.timeout(5000),
		});
		if (!response.ok) return null;
		const data = await response.json();
		if (!Array.isArray(data)) return null;
		return new Set(data.map((job) => job?.id).filter((id) => typeof id === 'string'));
	} catch (error) {
		console.error('Listing the caller’s nzb2rd jobs failed:', error);
		return null;
	}
}

export async function promoteJob(jobId: string, sponsor: string): Promise<boolean> {
	try {
		const response = await fetch(
			`${getNzb2rdUrl()}/jobs/${encodeURIComponent(jobId)}/priority`,
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ sponsor }),
				signal: AbortSignal.timeout(10000),
			}
		);
		if (!response.ok) return false;
		const data = await response.json().catch(() => ({}));
		return data?.promoted === true;
	} catch (error) {
		console.error('Promoting an nzb2rd job failed:', error);
		return false;
	}
}
