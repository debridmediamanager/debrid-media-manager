import handler from '@/pages/api/newznab/api';
import usageHandler from '@/pages/api/newznab/usage';
import {
	type CachedUsenetResult,
	isFresh,
	ttlForResults,
} from '@/services/database/newznabApiCache';
import { _resetGrabRecoveryForTest } from '@/services/newznab/grabRecovery';
import { _resetUpstreamIndexersForTest } from '@/services/newznab/indexers';
import { _resetTokenSecretForTest, encryptReleaseId } from '@/services/newznab/opaqueId';
import {
	_resetUpstreamLimiterForTest,
	postsById,
	REFILL_AFTER_MS,
	RSS_TTL_MS,
	sweepFreshPosts,
} from '@/services/newznab/search';
import { getStoredNzb, putStoredNzb } from '@/services/newznab/store';
import { getUpstreamLimiter } from '@/services/newznab/upstreamLimiter';
import { _resetUpstreamCapsForTest } from '@/services/newznab/upstreamQuery';
import { parseNewznabResponse } from '@/services/nzb2rd';
import { RATE_LIMIT_CONFIGS, RedisRateLimiter } from '@/services/rateLimit/middlewareRateLimiter';
import { peekRateLimitFor } from '@/services/rateLimit/withRateLimit';
import { repository } from '@/services/repository';
import spotFixture from '@/services/spotnet/__fixtures__/spots-2026-12-16.json';
import { prepareSpots } from '@/services/spotnet/ingest';
import type { SpotIn } from '@/services/spotnet/spots';
import { setBlocklistForTests } from '@/services/takedown/blocklist';
import { WANTED_NZB_PREFIX } from '@/services/wantedHistory';
import cocaineBear from '@/test/fixtures/easynews/nzb2rd-search-cocaine-bear-2023-2026-11-08.json';
import indexer1Movie from '@/test/fixtures/newznab-fresh/indexer1-movie-2026-10-31.json';
import indexer2Movie from '@/test/fixtures/newznab-fresh/indexer2-movie-2026-10-31.json';
import failedRetries from '@/test/fixtures/newznab/failed-grab-retries-2026-12-14.json';
import recovery from '@/test/fixtures/newznab/grab-recovery-2026-12-12.json';
import indexer3Movie from '@/test/fixtures/newznab/indexer3-movie-2026-11-01.json';
import tvIdAnswers from '@/test/fixtures/newznab/tv-id-search-answers-2026-11-15.json';
import upstreamCapsCorpus from '@/test/fixtures/newznab/upstream-caps-2026-11-16.json';
import finderMovie from '@/test/fixtures/newznab/xml-only-indexer-movie-2026-12-12.json';
import recordedMarkers from '@/test/fixtures/transfers/failed-marker-polls-2026-10-07.json';
import { createMockRequest, createMockResponse, MockResponse } from '@/test/utils/api';
import { spyOnLapsedKeyHits } from '@/test/utils/lapsedKeyHits';
import { escapeText, sanitizeNzb, withAlternatesMeta } from '@/utils/nzbSanitize';
import { cleanUploadedNzb } from '@/utils/nzbUpload';
import { signSponsorToken } from '@/utils/sponsorToken';
import { readFileSync } from 'fs';
import path from 'path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// setup.ts stubs the whole rate limit module out, which would take
// `checkRateLimitFor` with it. The real limiter is what the 429 path is made of,
// so only the outer IP wrapper is stubbed here — otherwise every test in this
// file would share one 5-per-second budget under the identifier `unknown`.
// An empty indexer table, so the NEWZNAB_INDEXERS each test sets is the list in use,
// and a DATABASE_URL in the environment can never make these tests read a real one.
vi.mock('@/services/database/newznabIndexers', () => ({
	NewznabIndexerService: class {
		async listIndexers() {
			return [];
		}
	},
}));

vi.mock('@/services/rateLimit/withRateLimit', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/rateLimit/withRateLimit')>();
	return { ...actual, withIpRateLimit: (wrapped: unknown) => wrapped };
});

vi.mock('@/services/repository');

/** DMM's own Spotnet spots: what the UsenetSpot table holds, per test. */
const spotTable = vi.hoisted(() => ({
	rows: [] as import('@/services/database/usenetSpots').ListedSpot[],
}));
vi.mock('@/services/database/usenetSpots', () => ({
	SPOT_SEARCH_LIMIT: 100,
	UsenetSpotService: class {
		async films(imdbId: string) {
			return spotTable.rows.filter((r) => r.kind === 'movie' && r.imdbId === imdbId);
		}
		async episodes(imdbId: string, season?: number, episode?: number) {
			return spotTable.rows.filter(
				(r) =>
					r.kind === 'show' &&
					r.imdbId === imdbId &&
					(season === undefined || r.season === season) &&
					(episode === undefined ||
						r.episode === episode ||
						(r.episode !== null &&
							r.episodeEnd !== null &&
							r.episode <= episode &&
							episode <= r.episodeEnd))
			);
		}
		async newest(kinds: string[] | null) {
			return spotTable.rows
				.filter((r) => !kinds || kinds.includes(r.kind))
				.sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());
		}
	},
}));

/** TMDB's TVDB id per IMDb id, for the TV searches that send one; empty = TMDB knows none. */
const tvdbByImdb = new Map<string, number>();
vi.mock('@/services/metadataCache', () => ({
	getMetadataCache: () => ({
		searchTmdbByImdb: async (imdb: string) =>
			tvdbByImdb.has(imdb) ? { tv_results: [{ id: tvdbByImdb.get(imdb)! + 1e9 }] } : {},
		getTmdbTvInfo: async (tmdbId: number) => ({ external_ids: { tvdb_id: tmdbId - 1e9 } }),
	}),
}));

/** Just the sorted-set commands RedisRateLimiter uses, held in memory. */
function fakeRedis() {
	const sets = new Map<string, Map<string, number>>();
	const zset = (key: string) => sets.get(key) ?? sets.set(key, new Map()).get(key)!;
	return {
		pipeline() {
			const ops: (() => unknown)[] = [];
			const pipe = {
				zremrangebyscore(key: string, min: number, max: number) {
					ops.push(() => {
						for (const [member, score] of zset(key)) {
							if (score >= min && score <= max) zset(key).delete(member);
						}
					});
					return pipe;
				},
				zadd(key: string, score: number, member: string) {
					ops.push(() => zset(key).set(member, score));
					return pipe;
				},
				zcard(key: string) {
					ops.push(() => zset(key).size);
					return pipe;
				},
				expire() {
					return pipe;
				},
				async exec() {
					return ops.map((op) => [null, op()]);
				},
			};
			return pipe;
		},
		async zrem(key: string, member: string) {
			return zset(key).delete(member) ? 1 : 0;
		},
	};
}
vi.mock('@/services/newznab/store', () => ({
	getStoredNzb: vi.fn(),
	putStoredNzb: vi.fn(),
	isStoreConfigured: vi.fn(() => true),
}));

const mockRepo = vi.mocked(repository);
const mockGetStored = vi.mocked(getStoredNzb);
const mockPutStored = vi.mocked(putStoredNzb);

const SECRET = 'a'.repeat(64);
const SPONSOR_KEY = 'b'.repeat(64);

// Two upstreams whose hostnames and keys are distinctive strings, so a leak of
// either into a response is a substring search away.
const FIRST_HOST = 'https://first-upstream.invalid/api';
const FIRST_KEY = 'keyofthefirstupstream';
const SECOND_HOST = 'https://second-upstream.invalid/api';
const SECOND_KEY = 'keyofthesecondupstream';

const INDEXERS = [
	{ prefix: 'ds', name: 'First Upstream', url: FIRST_HOST, apiKey: FIRST_KEY },
	{ prefix: 'ah', name: 'Second Upstream', url: SECOND_HOST, apiKey: SECOND_KEY },
];

/**
 * The nZEDb dialect: `item` at the top level, `newznab:attr` with `_name`, an
 * enclosure carrying `_length`, and a guid that is a details URL.
 */
const FIRST_RESPONSE = {
	item: [
		{
			title: 'Some.Release.2160p.WEB',
			guid: 'https://first-upstream.invalid/details/first-native-id',
			pubDate: 'Mon, 17 Nov 2025 22:08:02 +0000',
			'newznab:attr': [
				{ _name: 'size', _value: '1234567' },
				{ _name: 'category', _value: '2000' },
				{ _name: 'category', _value: '2040' },
			],
			enclosure: { _length: '1234567' },
		},
	],
};

/** The Indexer 2 dialect: a `channel` wrapper, `attr`/`@attributes`, one item. */
const SECOND_RESPONSE = {
	channel: {
		item: {
			title: 'Another.Release.1080p',
			guid: 'second-native-id',
			pubDate: 'Tue, 18 Nov 2025 10:00:00 +0000',
			attr: [
				{ '@attributes': { name: 'size', value: '7654321' } },
				{ '@attributes': { name: 'category', value: '5000' } },
			],
			enclosure: { '@attributes': { length: '7654321' } },
		},
	},
};

/** Carries a Indexer 1-style per-download watermark and a branded poster. */
const RAW_NZB = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE nzb PUBLIC "-//newzBin//DTD NZB 1.1//EN" "http://www.newzbin.com/DTD/nzb/nzb-1.1.dtd">
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
	<head>
		<meta type="name">Some.Release.2160p.WEB</meta>
		<meta type="tag">0a624180.27889905291</meta>
	</head>
	<file poster="releases@first-upstream.invalid" date="1700000000" subject="[1/1] &quot;Some.Release.2160p.WEB.part01.rar&quot; yEnc (1/2)">
		<groups><group>alt.binaries.test</group></groups>
		<segments>
			<segment bytes="500000" number="1">first-article@news</segment>
			<segment bytes="500000" number="2">second-article@news</segment>
		</segments>
	</file>
</nzb>`;

/**
 * What the store holds for a release grabbed before the per-download stamp fix:
 * the rebuild of that day, which took the head, posters and dates off but kept
 * the upstream's own newsgroups. Generated by running the sanitizer as it stood
 * in `5a77de9d` over `RAW_NZB`, which is how these objects were actually
 * written — more than half the live store is still in this shape.
 */
const STALE_STORED_NZB = `<?xml version="1.0" encoding="UTF-8"?>
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
	<head>
		<meta type="name">Some.Release.2160p.WEB</meta>
	</head>
	<file subject="[1/1] &quot;Some.Release.2160p.WEB.part01.rar&quot; yEnc (1/2)">
		<groups>
			<group>alt.binaries.test</group>
		</groups>
		<segments>
			<segment bytes="500000" number="1">first-article@news</segment>
			<segment bytes="500000" number="2">second-article@news</segment>
		</segments>
	</file>
</nzb>
`;

/** A stored copy already cleaned by today's rules — the common case. */
const CURRENT_STORED_NZB = sanitizeNzb(RAW_NZB).xml;

const ERROR_ENVELOPE =
	'<?xml version="1.0" encoding="UTF-8"?>\n<error code="300" description="No such item"/>';

let fetchMock: ReturnType<typeof vi.fn>;
let shortId: string;
let cacheStore: Map<string, CachedUsenetResult[]>;
/** Every `t=get` answers with this until a test says otherwise. */
let nzbBody: string;

function jsonResponse(body: unknown) {
	return {
		ok: true,
		status: 200,
		json: async () => body,
		text: async () => JSON.stringify(body),
	};
}

function textResponse(body: string) {
	return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
}

function setIndexers(indexers: unknown[]): void {
	process.env.NEWZNAB_INDEXERS = JSON.stringify(indexers);
	_resetUpstreamIndexersForTest();
}

// Every request in a test shares this IP and every test gets a fresh one:
// the handler's pre-auth reject buckets on the client IP, and without this the
// whole file drains one 'unknown' bucket and unrelated tests answer 429.
let testIp = '10.0.0.1';

async function run(
	query: Record<string, string>,
	headers: Record<string, string> = {}
): Promise<MockResponse> {
	const req = createMockRequest({
		method: 'GET',
		query,
		headers: { 'x-real-ip': testIp, ...headers },
		url: '/api/newznab/api',
	});
	const res = createMockResponse();
	await handler(req as never, res as never);
	return res;
}

function body(res: MockResponse): string {
	return String(res._getData());
}

/** Every item `<title>` in a feed, in order, minus the channel's own. */
function itemTitles(res: MockResponse): string[] {
	return [...body(res).matchAll(/<title>([^<]*)<\/title>/g)]
		.map((match) => match[1])
		.filter((title) => title !== 'DMM');
}

/** Every URL global fetch was called with, in order, less the upstreams' caps reads. */
function fetchedUrls(): string[] {
	return fetchMock.mock.calls
		.map(([input]) => String(input))
		.filter((u) => !u.includes('t=caps'));
}

beforeAll(() => {
	// No Redis means the hybrid limiter counts in memory, and no whitelist means
	// the sponsor identifiers below are actually counted.
	delete process.env.REDIS_URL;
	delete process.env.RATE_LIMIT_WHITELIST_IPS;
});

beforeEach(() => {
	vi.unstubAllEnvs();
	vi.clearAllMocks();

	process.env.NEWZNAB_TOKEN_SECRET = SECRET;
	_resetTokenSecretForTest();
	delete process.env.NEWZNAB_PUBLIC_BASE;
	setIndexers(INDEXERS);
	_resetUpstreamLimiterForTest();
	_resetGrabRecoveryForTest();
	_resetUpstreamCapsForTest();
	tvdbByImdb.clear();

	// A fresh sponsorship per test: the in-memory limiter is a module singleton
	// and its buckets are keyed on this.
	shortId = `Z${Math.random().toString(36).slice(2, 8)}`;
	testIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
	mockRepo.getSponsorByDmmApiKey = vi.fn().mockResolvedValue({
		isSponsor: true,
		sources: ['github'],
		shortId,
		githubUsername: 'someone',
		keyVersion: 1,
	});

	cacheStore = new Map();
	mockRepo.getCachedNewznabApiSearch = vi.fn(async (key: string) => {
		const results = cacheStore.get(key);
		return results ? { results, updatedAt: new Date(), isFresh: true } : null;
	});
	mockRepo.setCachedNewznabApiSearch = vi.fn(async (key: string, results) => {
		cacheStore.set(key, results as CachedUsenetResult[]);
	});
	// No post has named any film since its answer was cached.
	mockRepo.newznabFreshPosts = vi.fn().mockResolvedValue(new Map());

	mockGetStored.mockResolvedValue(null);
	mockPutStored.mockResolvedValue(true);
	// No release has other postings recorded, and no posting is known dead.
	mockRepo.getUsenetCopies = vi.fn().mockResolvedValue([]);
	mockRepo.getNzb2rdTransfers = vi.fn().mockResolvedValue([]);
	mockRepo.getUsenetDead = vi.fn().mockResolvedValue([]);

	nzbBody = RAW_NZB;
	fetchMock = vi.fn(async (input: unknown) => {
		const url = String(input);
		if (url.includes('t=get')) return textResponse(nzbBody);
		return jsonResponse(url.startsWith(FIRST_HOST) ? FIRST_RESPONSE : SECOND_RESPONSE);
	});
	global.fetch = fetchMock as never;
});

const lapsedHits = spyOnLapsedKeyHits();

describe('GET /api/newznab/api caps', () => {
	it('answers without a key, because Prowlarr tests caps before it has one', async () => {
		const res = await run({ t: 'caps' });

		expect(res._getStatusCode()).toBe(200);
		expect(body(res)).toContain('<caps>');
		expect(mockRepo.getSponsorByDmmApiKey).not.toHaveBeenCalled();
		expect(res._getHeaders()['Cache-Control']).toBe('public, s-maxage=3600');
	});

	it('still answers when the token secret is missing', async () => {
		delete process.env.NEWZNAB_TOKEN_SECRET;
		_resetTokenSecretForTest();

		expect(body(await run({ t: 'caps' }))).toContain('<caps>');
	});

	it('advertises the same limit the search handler caps at', async () => {
		expect(body(await run({ t: 'caps' }))).toContain('<limits max="100" default="100"/>');
	});
});

describe('GET /api/newznab/api authentication', () => {
	it('answers 100 when no key is presented', async () => {
		const res = await run({ t: 'search', q: 'anything' });

		expect(res._getStatusCode()).toBe(200);
		expect(body(res)).toContain('<error code="100"');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('answers 100 for a key no sponsorship owns', async () => {
		mockRepo.getSponsorByDmmApiKey = vi.fn().mockResolvedValue(null);

		expect(body(await run({ t: 'search', apikey: SPONSOR_KEY }))).toContain(
			'<error code="100"'
		);
		expect(lapsedHits).not.toHaveBeenCalled();
	});

	// Split from "incorrect credentials" on purpose: a lapsed sponsor otherwise
	// re-copies the same working key forever.
	it('answers 101 once the sponsorship has lapsed', async () => {
		mockRepo.getSponsorByDmmApiKey = vi.fn().mockResolvedValue({
			isSponsor: false,
			sources: [],
			shortId,
			githubUsername: 'someone',
			keyVersion: 1,
		});

		const res = await run({ t: 'search', apikey: SPONSOR_KEY });

		expect(body(res)).toContain('<error code="101"');
		expect(fetchMock).not.toHaveBeenCalled();
		expect(lapsedHits).toHaveBeenCalledWith(
			expect.objectContaining({ shortId, githubUsername: 'someone' }),
			'newznab'
		);
	});

	// Recording rides on the refusal; a Redis that is down must not change it.
	it('answers the same 101 when recording the lapsed key fails', async () => {
		lapsedHits.mockRejectedValueOnce(new Error('Connection is closed.'));
		const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
		mockRepo.getSponsorByDmmApiKey = vi.fn().mockResolvedValue({
			isSponsor: false,
			sources: [],
			shortId,
			githubUsername: 'someone',
			keyVersion: 1,
		});

		const res = await run({ t: 'search', apikey: SPONSOR_KEY });
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(res._getStatusCode()).toBe(200);
		expect(body(res)).toContain('<error code="101"');
		expect(lapsedHits).toHaveBeenCalled();
		debug.mockRestore();
	});

	it('accepts the key from the x-api-key header too', async () => {
		const res = await run({ t: 'search', q: 'thing' }, { 'x-api-key': SPONSOR_KEY });

		expect(mockRepo.getSponsorByDmmApiKey).toHaveBeenCalledWith(SPONSOR_KEY);
		expect(body(res)).toContain('<rss');
	});

	it('refuses everything but caps when the token secret is missing', async () => {
		delete process.env.NEWZNAB_TOKEN_SECRET;
		_resetTokenSecretForTest();

		for (const t of ['search', 'tvsearch', 'movie', 'get']) {
			expect(body(await run({ t, apikey: SPONSOR_KEY }))).toContain('<error code="910"');
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('answers 202 for a function it does not have', async () => {
		expect(body(await run({ t: 'music', apikey: SPONSOR_KEY }))).toContain('<error code="202"');
		expect(body(await run({ apikey: SPONSOR_KEY }))).toContain('<error code="202"');
	});

	it('refuses a non-GET', async () => {
		const req = createMockRequest({ method: 'POST', query: { t: 'caps' } });
		const res = createMockResponse();
		await handler(req as never, res as never);

		expect(res._getStatusCode()).toBe(405);
	});
});

describe('GET /api/newznab/api search', () => {
	it('requests XML from a host set to need it on the first attempt and keeps JSON for other servers', async () => {
		// 2026-12-12: the same movie query in both formats. The RSS capture is
		// trimmed to the first result and its release id is replaced.
		vi.stubEnv('NEWZNAB_XML_HOSTS', 'other.example, xml-only.example');
		vi.stubEnv('NEWZNAB_IDENTIFY_HOSTS', 'xml-only.example');
		const finder = { ...INDEXERS[0], url: 'https://xml-only.example/api', prefix: 'nf' };
		setIndexers([finder, INDEXERS[1]]);
		fetchMock.mockImplementation(async (input: string) => {
			const params = new URL(input).searchParams;
			if (params.get('t') === 'caps') return textResponse('<caps/>');
			if (!input.startsWith(finder.url)) return jsonResponse(SECOND_RESPONSE);
			const response = params.get('o') === 'xml' ? finderMovie.xml : finderMovie.json;
			return new Response(response.body, {
				status: response.status,
				headers: { 'Content-Type': 'text/xml; charset=utf-8' },
			});
		});

		const res = await run({ t: 'movie', imdbid: finderMovie.imdbid, apikey: SPONSOR_KEY });
		expect(itemTitles(res)).toHaveLength(2);
		expect(body(res)).toContain('4804885425');
		expect(body(res)).not.toContain('xml-only.example');
		expect(body(res)).not.toContain(FIRST_KEY);
		expect(fetchedUrls().map((url) => new URL(url).searchParams.get('o'))).toEqual([
			'xml',
			'json',
		]);
		for (const [url, init] of fetchMock.mock.calls) {
			if (!url.startsWith(finder.url)) continue;
			const headers = new Headers(init.headers);
			expect(headers.get('user-agent')).toContain('DebridMediaManager');
			if (url.includes('t=movie')) expect(headers.get('accept')).toContain('xml');
		}
	});

	it('names no upstream anywhere in the response', async () => {
		const res = await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY });
		const xml = body(res);

		// The whole reason this endpoint rewrites every item: a hostname, a key or
		// a qualified id each names the paid accounts DMM fans out to.
		expect(xml).not.toContain('first-upstream.invalid');
		expect(xml).not.toContain('second-upstream.invalid');
		expect(xml).not.toContain(FIRST_KEY);
		expect(xml).not.toContain(SECOND_KEY);
		expect(xml).not.toContain('ds:');
		expect(xml).not.toContain('ah:');
		// And it did reach both of them, so this is not passing on an empty feed.
		expect(fetchedUrls()).toHaveLength(2);
	});

	it('gives every item a guid that is also its enclosure id', async () => {
		const xml = body(await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY }));

		const guids = [...xml.matchAll(/<guid isPermaLink="false">([^<]+)<\/guid>/g)].map(
			(match) => match[1]
		);
		const enclosures = [...xml.matchAll(/<enclosure url="([^"]+)"/g)].map((match) =>
			match[1].replace(/&amp;/g, '&')
		);

		expect(guids).toHaveLength(2);
		guids.forEach((guid, index) => {
			const url = new URL(enclosures[index]);
			expect(url.pathname).toBe('/api/newznab/api');
			expect(url.searchParams.get('t')).toBe('get');
			expect(url.searchParams.get('id')).toBe(guid);
			// The caller's own key, so the grab that follows arrives authenticated.
			expect(url.searchParams.get('apikey')).toBe(SPONSOR_KEY);
			expect(url.origin).toBe('https://debridmediamanager.com');
		});
	});

	it('builds enclosure URLs against NEWZNAB_PUBLIC_BASE, never the request host', async () => {
		process.env.NEWZNAB_PUBLIC_BASE = 'https://dmm.example.test/';

		const xml = body(
			await run(
				{ t: 'search', q: 'some release', apikey: SPONSOR_KEY },
				{ host: 'internal.tailnet' }
			)
		);

		expect(xml).toContain('https://dmm.example.test/api/newznab/api?t=get');
		expect(xml).not.toContain('internal.tailnet');
	});

	it('reads size, pubDate and categories out of both upstream dialects', async () => {
		const xml = body(await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY }));

		expect(xml).toContain('<title>Some.Release.2160p.WEB</title>');
		expect(xml).toContain('<pubDate>Mon, 17 Nov 2025 22:08:02 +0000</pubDate>');
		expect(xml).toContain('<newznab:attr name="size" value="1234567"/>');
		// labelled 2040 by the indexer, and 2160p by its title
		expect(xml).toContain('<newznab:attr name="category" value="2045"/>');

		expect(xml).toContain('<title>Another.Release.1080p</title>');
		expect(xml).toContain('<pubDate>Tue, 18 Nov 2025 10:00:00 +0000</pubDate>');
		expect(xml).toContain('<newznab:attr name="size" value="7654321"/>');
		expect(xml).toContain('<newznab:attr name="category" value="5000"/>');
	});

	it('forwards the normalised query upstream, imdb id stripped of its tt', async () => {
		await run({ t: 'movie', imdbid: 'tt0111161', apikey: SPONSOR_KEY });
		// Bare digits: Indexer 7 and Indexer 8 return nothing for `tt…`.
		expect(new URL(fetchedUrls()[0]).searchParams.get('imdbid')).toBe('0111161');

		await run({
			t: 'tvsearch',
			imdbid: 'tt0111161',
			tvdbid: '121361',
			season: '2',
			ep: '9',
			cat: '5000,5040',
			apikey: SPONSOR_KEY,
		});

		const url = new URL(
			fetchedUrls().find((u) => u.includes('t=tvsearch') && u.startsWith(FIRST_HOST))!
		);
		expect(url.searchParams.get('t')).toBe('tvsearch');
		// One id per TV search, the TVDB one: see upstreamQuery.
		expect(url.searchParams.has('imdbid')).toBe(false);
		expect(url.searchParams.get('tvdbid')).toBe('121361');
		expect(url.searchParams.get('season')).toBe('2');
		expect(url.searchParams.get('ep')).toBe('9');
		expect(url.searchParams.get('cat')).toBe('5000,5040');
		expect(url.searchParams.get('apikey')).toBe(FIRST_KEY);
		expect(url.searchParams.get('o')).toBe('json');
		// A client asking for ten must not poison the cache with a set of ten.
		expect(url.searchParams.get('limit')).toBe('100');
	});

	// Recorded 2026-11-16 on DMM's eight upstreams: their caps, and how many of a show's
	// posts each finds by IMDb id, by TVDB id and by both. Whatever DMM sends an upstream
	// must find as many as the best of those; an upstream it skips must have none to find.
	describe('asks each upstream by the id it finds most with', () => {
		const corpus = upstreamCapsCorpus as {
			shows: { imdb: string; tvdb: string; season: number; ep: number }[];
			upstreams: {
				name: string;
				searching: string;
				found: Record<string, Record<'imdbid' | 'tvdbid' | 'both', number | string>>;
			}[];
		};
		const hosts = corpus.upstreams.map((_, i) => `https://upstream-${i}.invalid/api`);

		beforeEach(() => {
			setIndexers(
				corpus.upstreams.map((u, i) => ({
					prefix: `u${i}`,
					name: u.name,
					url: hosts[i],
					apiKey: `key-of-upstream-${i}`,
				}))
			);
			for (const show of corpus.shows) tvdbByImdb.set(show.imdb, Number(show.tvdb));
			fetchMock.mockImplementation(async (input: unknown) => {
				const url = String(input);
				const i = hosts.findIndex((host) => url.startsWith(host));
				if (url.includes('t=caps')) {
					return textResponse(`<caps>${corpus.upstreams[i].searching}</caps>`);
				}
				return jsonResponse({ channel: {} });
			});
		});

		for (const [client, ids] of [
			['zurg (IMDb id only)', (s: { imdb: string }) => ({ imdbid: s.imdb })],
			[
				'Sonarr (both ids)',
				(s: { imdb: string; tvdb: string }) => ({ imdbid: s.imdb, tvdbid: s.tvdb }),
			],
		] as const) {
			it(client, async () => {
				for (const show of corpus.shows) {
					fetchMock.mockClear();
					await run({
						t: 'tvsearch',
						...ids(show),
						season: String(show.season),
						ep: String(show.ep),
						apikey: SPONSOR_KEY,
					});
					const sent = fetchedUrls();
					corpus.upstreams.forEach((upstream, i) => {
						const found = upstream.found[show.imdb];
						const counts = Object.values(found).map((n) =>
							typeof n === 'number' ? n : 0
						);
						const url = sent.find((u) => u.startsWith(hosts[i]));
						const where = `${upstream.name} for ${show.imdb}`;
						if (!url) {
							expect(Math.max(...counts), `${where}: skipped`).toBe(0);
							return;
						}
						const params = new URL(url).searchParams;
						const choice =
							params.has('imdbid') && params.has('tvdbid')
								? 'both'
								: params.has('tvdbid')
									? 'tvdbid'
									: 'imdbid';
						const got = found[choice];
						expect(typeof got === 'number' ? got : 0, `${where}: by ${choice}`).toBe(
							Math.max(...counts)
						);
					});
				}
			});
		}

		it('leaves out an upstream with no film search', async () => {
			await run({ t: 'movie', imdbid: 'tt0111161', apikey: SPONSOR_KEY });
			const asked = fetchedUrls().map((u) => hosts.findIndex((host) => u.startsWith(host)));
			const noFilms = corpus.upstreams.findIndex((u) =>
				/<movie-search available="no"/.test(u.searching)
			);
			expect(asked).not.toContain(noFilms);
			expect(asked).toHaveLength(corpus.upstreams.length - 1);
		});
	});

	it('drops a malformed parameter rather than forwarding it', async () => {
		await run({
			t: 'search',
			q: 'thing',
			cat: 'movies; drop table',
			imdbid: 'not-an-id',
			season: 'S02',
			apikey: SPONSOR_KEY,
		});

		const url = new URL(fetchedUrls()[0]);
		expect(url.searchParams.get('q')).toBe('thing');
		expect(url.searchParams.has('cat')).toBe(false);
		expect(url.searchParams.has('imdbid')).toBe(false);
		expect(url.searchParams.has('season')).toBe(false);
	});

	// The whole point of the cache: an *arr polls the same searches on a timer,
	// and every miss spends a call against one shared upstream account.
	it('leaves out an upstream that ignored the show id it was asked for', async () => {
		const cached = (results: { id: string; title: string }[]) =>
			results.map((result) => ({ ...result, size: 1 })) as CachedUsenetResult[];
		const ignored = cached(tvIdAnswers.ignoredId.results);
		const peaky = cached(tvIdAnswers.kept['peaky-blinders'].results);
		cacheStore.set('tvsearch:ep=26&imdbid=42132738&season=1', [...ignored, ...peaky]);
		cacheStore.set('search:q=must date the playboy', ignored);

		const byId = itemTitles(
			await run({
				t: 'tvsearch',
				imdbid: 'tt42132738',
				season: '1',
				ep: '26',
				apikey: SPONSOR_KEY,
			})
		);
		expect(byId).not.toContain('Lets.Go.S01E26.2160p.TX.WEB-DL.AAC2.0.HDR.HFR.H.265-MWeb');
		expect([...byId].sort()).toEqual(peaky.map((r) => r.title).sort());

		// A search by name asked for every show it matches.
		const byName = itemTitles(
			await run({ t: 'search', q: 'must date the playboy', apikey: SPONSOR_KEY })
		);
		expect(byName).toHaveLength(ignored.length);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('serves an identical second search without touching an upstream', async () => {
		await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY });
		expect(fetchedUrls()).toHaveLength(2);

		fetchMock.mockClear();
		const res = await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY });

		expect(fetchMock).not.toHaveBeenCalled();
		expect(body(res)).toContain('<title>Some.Release.2160p.WEB</title>');
	});

	it('caps a page at what the caps document promises, and pages past it', async () => {
		// One upstream answering with more than a page's worth. The cap is a
		// slice of the merged set, so the set itself has to exceed it before a
		// cap can be observed at all.
		const many = {
			item: Array.from({ length: 125 }, (_, index) => ({
				title: `Bulk.Release.${String(index).padStart(3, '0')}`,
				guid: `https://first-upstream.invalid/details/bulk-${index}`,
				pubDate: 'Mon, 17 Nov 2025 22:08:02 +0000',
				'newznab:attr': [{ _name: 'size', _value: '1000' }],
				enclosure: { _length: '1000' },
			})),
		};
		fetchMock.mockImplementation(async (input: unknown) =>
			jsonResponse(String(input).startsWith(FIRST_HOST) ? many : { item: [] })
		);

		const first = await run({ t: 'search', q: 'bulk', apikey: SPONSOR_KEY });
		expect(itemTitles(first)).toHaveLength(100);
		expect(body(first)).toContain('<newznab:response offset="0" total="125"/>');

		// Still a full upstream page, so the cap cannot poison the cached set.
		const upstream = new URL(fetchedUrls()[0]);
		expect(upstream.searchParams.get('limit')).toBe('100');

		fetchMock.mockClear();
		const last = await run({ t: 'search', q: 'bulk', apikey: SPONSOR_KEY, offset: '120' });

		expect(fetchMock).not.toHaveBeenCalled();
		expect(itemTitles(last)).toHaveLength(5);
	});

	it('pages out of the one cached set, so a second page costs nothing', async () => {
		await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY, limit: '1' });
		fetchMock.mockClear();

		const res = await run({
			t: 'search',
			q: 'some release',
			apikey: SPONSOR_KEY,
			limit: '1',
			offset: '1',
		});

		expect(fetchMock).not.toHaveBeenCalled();
		const xml = body(res);
		expect(xml).toContain('<newznab:response offset="1" total="2"/>');
		expect(xml).toContain('Another.Release.1080p');
		expect(xml).not.toContain('Some.Release.2160p.WEB');
	});

	it('falls back to a stale entry when every upstream is down', async () => {
		await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY });

		mockRepo.getCachedNewznabApiSearch = vi.fn(async (key: string) => {
			const results = cacheStore.get(key);
			return results ? { results, updatedAt: new Date(0), isFresh: false } : null;
		});
		fetchMock.mockRejectedValue(new Error('upstream is down'));

		const res = await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY });

		// An empty feed reads to an *arr as "this release is gone".
		expect(body(res)).toContain('<title>Some.Release.2160p.WEB</title>');
		expect(mockRepo.setCachedNewznabApiSearch).toHaveBeenCalledTimes(1);
	});

	it('answers an empty feed when everything is down and nothing was cached', async () => {
		fetchMock.mockRejectedValue(new Error('upstream is down'));

		const res = await run({ t: 'search', q: 'nothing here', apikey: SPONSOR_KEY });

		expect(res._getStatusCode()).toBe(200);
		expect(body(res)).toContain('<newznab:response offset="0" total="0"/>');
		expect(mockRepo.setCachedNewznabApiSearch).not.toHaveBeenCalled();
	});

	it('skips an upstream that is over its configured pacing', async () => {
		setIndexers([INDEXERS[0], { ...INDEXERS[1], pacing: { rateLimit: 1, windowSeconds: 60 } }]);

		await run({ t: 'search', q: 'first query', apikey: SPONSOR_KEY });
		expect(fetchedUrls().filter((url) => url.startsWith(SECOND_HOST))).toHaveLength(1);

		fetchMock.mockClear();
		await run({ t: 'search', q: 'second query', apikey: SPONSOR_KEY });

		// Asked and refused would cost an *arr-side backoff; skipped costs one
		// query's coverage.
		expect(fetchedUrls()).toHaveLength(1);
		expect(fetchedUrls()[0].startsWith(FIRST_HOST)).toBe(true);
	});

	// Skips used to take slots too, so with demand above the budget the window
	// never emptied and the paced upstream was never asked again.
	it('asks a paced upstream again once its admitted calls age out, skips or not', async () => {
		// The in-memory limiter never counts a refusal, so only the Redis path
		// can show what a skip costs.
		const redis = new RedisRateLimiter(fakeRedis() as never);
		vi.spyOn(getUpstreamLimiter(), 'check').mockImplementation((id, config) =>
			redis.check(id, config)
		);
		setIndexers([INDEXERS[0], { ...INDEXERS[1], pacing: { rateLimit: 2, windowSeconds: 60 } }]);
		vi.useFakeTimers({ toFake: ['Date'] });
		const start = Date.now();
		const askedSecond = async (q: string, atSeconds: number) => {
			vi.setSystemTime(start + atSeconds * 1000);
			testIp = `10.201.${atSeconds}.1`;
			fetchMock.mockClear();
			await run({ t: 'search', q, apikey: SPONSOR_KEY });
			return fetchedUrls().some((url) => url.startsWith(SECOND_HOST));
		};
		try {
			expect(await askedSecond('admitted one', 0)).toBe(true);
			expect(await askedSecond('admitted two', 0)).toBe(true);
			for (let at = 10; at <= 50; at += 10) {
				expect(await askedSecond(`skipped at ${at}`, at)).toBe(false);
			}
			expect(await askedSecond('admitted again', 61)).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it('answers 429 with a Newznab error document once the search budget is spent', async () => {
		// Read from the config so changing the limit cannot leave this asserting
		// one that no longer exists.
		const { rateLimit } = RATE_LIMIT_CONFIGS.newznabSearch;

		for (let i = 0; i < rateLimit; i++) {
			// Rotate the IP so only the per-key budget is being spent: a run of
			// calls from one address would trip the pre-auth IP reject first.
			testIp = `10.200.${i}.1`;
			expect(
				(
					await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY })
				)._getStatusCode()
			).toBe(200);
		}

		testIp = '10.200.99.1';
		const res = await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY });

		expect(res._getStatusCode()).toBe(429);
		// JSON here would read to several clients as an unreachable indexer.
		expect(body(res)).toContain('<error code="500"');
		expect(body(res)).toContain('Request limit reached');
		expect(Number(res._getHeaders()['Retry-After'])).toBeGreaterThan(0);
	});
});

// A set cached while an upstream was skipped for pacing or failing used to keep
// that hole for its whole TTL, days to weeks. Now the entry records what it
// lacks, and a later read asks only those upstreams and merges their answer.
describe('GET /api/newznab/api sets missing an upstream', () => {
	const HOUR = 60 * 60 * 1000;
	const query = { t: 'search', q: 'some release', apikey: SPONSOR_KEY };
	const fromFirst: CachedUsenetResult[] = [
		{ id: 'ds:first-native-id', title: 'Some.Release.2160p.WEB', size: 1234567 },
	];
	const cachedAt = new Date(Date.now() - 2 * HOUR);
	const cachedMissing = (prefixes: string[], askedAgoMs: number) => {
		mockRepo.getCachedNewznabApiSearch = vi.fn(async () => ({
			results: fromFirst,
			updatedAt: cachedAt,
			isFresh: true,
			missing: { prefixes, askedAt: new Date(Date.now() - askedAgoMs) },
		}));
	};
	const missingWritten = () => (mockRepo.setCachedNewznabApiSearch as any).mock.calls[0][2];

	it('records an upstream skipped for pacing as missing', async () => {
		setIndexers([INDEXERS[0], { ...INDEXERS[1], pacing: { rateLimit: 1, windowSeconds: 60 } }]);
		await run({ t: 'search', q: 'first query', apikey: SPONSOR_KEY });
		vi.mocked(mockRepo.setCachedNewznabApiSearch).mockClear();

		await run({ t: 'search', q: 'second query', apikey: SPONSOR_KEY });

		expect(missingWritten()).toEqual(['ah']);
	});

	it('records a failed upstream as missing, and one with no results as answered', async () => {
		fetchMock.mockImplementation(async (input: unknown) => {
			if (String(input).startsWith(SECOND_HOST)) throw new Error('429');
			return jsonResponse({ item: [] });
		});

		await run(query);

		expect(missingWritten()).toEqual(['ah']);
	});

	it('asks only the missing upstream and merges its answer into the set', async () => {
		cachedMissing(['ah'], 2 * HOUR);

		const res = await run(query);

		// The upstream that already answered is not asked again.
		expect(fetchedUrls()).toHaveLength(1);
		expect(fetchedUrls()[0].startsWith(SECOND_HOST)).toBe(true);
		expect(itemTitles(res)).toEqual(['Some.Release.2160p.WEB', 'Another.Release.1080p']);
		const [, results, missing, keptAt] = (mockRepo.setCachedNewznabApiSearch as any).mock
			.calls[0];
		expect(results).toHaveLength(2);
		expect(missing).toEqual([]);
		// The merge keeps the fan-out's time, so it extends neither the TTL nor
		// the fresh-post watch.
		expect(keptAt).toEqual(cachedAt);
	});

	it('waits REFILL_AFTER_MS between asks', async () => {
		cachedMissing(['ah'], REFILL_AFTER_MS - 60_000);

		expect(itemTitles(await run(query))).toEqual(['Some.Release.2160p.WEB']);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(mockRepo.setCachedNewznabApiSearch).not.toHaveBeenCalled();
	});

	it('still dates the try when the missing upstream fails again', async () => {
		cachedMissing(['ah'], 2 * HOUR);
		fetchMock.mockRejectedValue(new Error('429'));

		expect(itemTitles(await run(query))).toEqual(['Some.Release.2160p.WEB']);
		expect(missingWritten()).toEqual(['ah']);
	});

	it('still respects pacing for the missing upstream', async () => {
		setIndexers([INDEXERS[0], { ...INDEXERS[1], pacing: { rateLimit: 1, windowSeconds: 60 } }]);
		await run({ t: 'search', q: 'spends the budget', apikey: SPONSOR_KEY });
		fetchMock.mockClear();
		vi.mocked(mockRepo.setCachedNewznabApiSearch).mockClear();
		cachedMissing(['ah'], 2 * HOUR);

		await run(query);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(missingWritten()).toEqual(['ah']);
	});

	it('stops waiting for an upstream removed from the config', async () => {
		cachedMissing(['zz'], 2 * HOUR);

		expect(itemTitles(await run(query))).toEqual(['Some.Release.2160p.WEB']);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(mockRepo.setCachedNewznabApiSearch).not.toHaveBeenCalled();
	});
});

describe('Newznab grab recovery', () => {
	const [primary, rounded, exact] = recovery.postings;
	const token = (id: string) => encryptReleaseId(...(id.split(':') as [string, string]));
	const grab = (id: string) => run({ t: 'get', id: token(id), apikey: SPONSOR_KEY });
	const limit = { rateLimit: 1, windowSeconds: 86400 };
	const upstream = {
		...INDEXERS[0],
		prefix: 'tm',
		name: recovery.limit.split('from ')[1].split(',')[0],
		grabLimit: limit,
	};
	const copy = { ...INDEXERS[1], prefix: 'nl', grabLimit: limit };
	async function list(rows: CachedUsenetResult[]) {
		cacheStore.set('search:', rows);
		await run({ t: 'search', limit: '1', apikey: SPONSOR_KEY });
	}

	it('recovers a capped feed-only posting from the exact copy beyond the page, under its own cap', async () => {
		setIndexers([upstream, { ...INDEXERS[0], prefix: 'ng' }, copy]);
		await list(recovery.postings);
		await grab('tm:spend');
		fetchMock.mockClear();
		const res = await grab(primary.id);
		expect(body(res)).toContain('first-article@news');
		expect(body(res)).toContain('<meta type="x-dmm-id">' + token(exact.id) + '</meta>');
		expect(body(res)).not.toContain(SECOND_KEY);
		expect(mockPutStored).toHaveBeenLastCalledWith('nl', 'sample-2', expect.any(String));
		expect(body(await grab(primary.id))).toContain('code="300"');
		expect(fetchedUrls()).toHaveLength(1);
	});

	it('will not substitute a different size or an article set reported dead', async () => {
		setIndexers([upstream, { ...INDEXERS[0], prefix: 'ng' }, copy]);
		const id = 'tm:dead-copy';
		await list([{ ...primary, id }, rounded, exact]);
		mockRepo.getUsenetDead.mockResolvedValue([exact.id]);
		await grab('tm:spend');
		fetchMock.mockClear();
		expect(body(await grab(id))).toContain('code="300"');
		expect(fetchedUrls()).toEqual([]);
	});

	it('uses a stored copy on a missing GUID and remembers that refusal across grabs', async () => {
		const id = 'ds:missing-replay';
		await list([
			{ ...primary, id },
			{ ...exact, id: 'ah:stored' },
		]);
		mockGetStored.mockImplementation(async (prefix) =>
			prefix === 'ah' ? CURRENT_STORED_NZB : null
		);
		const [, description, code] = recovery.missing.match(
			/refused the NZB: (.*) \(code (\d+)\)/
		)!;
		nzbBody = '<error code="' + code + '" description="' + description + '"/>';
		for (let i = 0; i < 2; i++) {
			const res = await grab(id);
			expect(res._getHeaders()['X-DMM-Grab']).toBe('stored');
			expect(body(res)).toContain(token('ah:stored'));
		}
		expect(fetchedUrls()).toHaveLength(1);
		mockGetStored.mockResolvedValue(CURRENT_STORED_NZB);
		expect(body(await grab(id))).toContain(token(id));
	});

	it('expires the missing marker and tries only one replacement, even when both are missing', async () => {
		const id = 'ds:retry-later';
		await list([
			{ ...primary, id },
			{ ...exact, id: 'ah:second' },
			{ ...exact, id: 'ah:third' },
		]);
		nzbBody = ERROR_ENVELOPE;
		expect(body(await grab(id))).toContain('code="300"');
		expect(fetchedUrls()).toHaveLength(2);
		const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3601000);
		try {
			nzbBody = RAW_NZB;
			expect(body(await grab(id))).toContain(token(id));
			expect(fetchedUrls()).toHaveLength(3);
		} finally {
			clock.mockRestore();
		}
	});

	it('does not mark a transient upstream failure missing or fan it out, and holds a retry only briefly', async () => {
		const id = 'ds:timeout-replay';
		await list([
			{ ...primary, id },
			{ ...exact, id: 'ah:other' },
		]);
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-12T12:00:00Z') });
		fetchMock.mockRejectedValueOnce(new Error('timeout'));
		expect(body(await grab(id))).toContain('code="300"');
		// Held only briefly, then asked again of the same upstream.
		expect((await grab(id))._getHeaders()['X-DMM-Grab']).toBe('failed-recently');
		vi.setSystemTime(new Date('2026-12-12T12:00:31Z'));
		expect(body(await grab(id))).toContain('first-article@news');
		vi.useRealTimers();
		expect(fetchedUrls().every((url) => url.startsWith(FIRST_HOST))).toBe(true);
	});
});

describe('GET /api/newznab/api grab', () => {
	const token = () => encryptReleaseId('ds', 'first-native-id');

	it('fetches from the upstream the token names and serves a sanitized NZB', async () => {
		const id = token();
		const res = await run({ t: 'get', id, apikey: SPONSOR_KEY });

		const url = new URL(fetchedUrls()[0]);
		expect(url.origin + url.pathname).toBe(FIRST_HOST);
		expect(url.searchParams.get('t')).toBe('get');
		expect(url.searchParams.get('id')).toBe('first-native-id');
		expect(url.searchParams.get('apikey')).toBe(FIRST_KEY);

		const xml = body(res);
		// The per-download watermark is what traces a leaked NZB back to the
		// account that grabbed it.
		expect(xml).not.toContain('0a624180.27889905291');
		expect(xml).not.toContain('first-upstream.invalid');
		expect(xml).toContain('<meta type="name">Some.Release.2160p.WEB</meta>');
		expect(xml).toContain('first-article@news');

		expect(res._getHeaders()['Content-Type']).toBe('application/x-nzb; charset=utf-8');
		// No title in the link, so the file goes by the NZB's own name.
		expect(res._getHeaders()['Content-Disposition']).toContain(
			'filename="Some.Release.2160p.WEB.nzb"'
		);
		// Which metas, comments or DOCTYPE came off tells one server's NZBs from another's.
		expect(res._getHeaders()['X-Nzb-Removed']).toBe('identifying metadata');
	});

	it('stores what it served, so the next grab of it is free', async () => {
		const res = await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });

		const [prefix, nativeId, stored] = mockPutStored.mock.calls[0];
		expect([prefix, nativeId]).toEqual(['ds', 'first-native-id']);
		// All of it but the meta naming the posting, which is added on the way out.
		expect(body(res)).toBe(withAlternatesMeta(stored, [], token()));
	});

	it('serves a store hit without touching an upstream', async () => {
		mockGetStored.mockResolvedValue(CURRENT_STORED_NZB);

		const res = await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });

		expect(fetchMock).not.toHaveBeenCalled();
		// Byte-identical but for the posting's name, and not rewritten: the re-clean
		// of a current copy must be free of both an upstream call and a store write.
		expect(body(res)).toBe(withAlternatesMeta(CURRENT_STORED_NZB, [], token()));
		expect(res._getHeaders()['X-Nzb-Removed']).toBe('-');
		expect(mockPutStored).not.toHaveBeenCalled();
	});

	// "Send to zurg" stores an Easynews NZB under `en`, which no upstream indexer has:
	// the grab must serve it from the store, and say "No such item" without a copy.
	it('serves an Easynews pin from the store and answers 300 without a copy', async () => {
		const id = encryptReleaseId('en', '9e26b9f3327b7175604928437b0766cf04ea695054e26');
		mockGetStored.mockResolvedValue(CURRENT_STORED_NZB);
		const hit = await run({ t: 'get', id, apikey: SPONSOR_KEY });
		expect(mockGetStored).toHaveBeenCalledWith(
			'en',
			'9e26b9f3327b7175604928437b0766cf04ea695054e26'
		);
		expect(body(hit)).toBe(withAlternatesMeta(CURRENT_STORED_NZB, [], id));

		mockGetStored.mockResolvedValue(null);
		const miss = await run({ t: 'get', id, apikey: SPONSOR_KEY });
		expect(body(miss)).toContain('<error code="300"');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	// A zurg's upload is stored under `wanted:<sha>` (PUT /api/sponsor/wanted/nzb/<sha>) and
	// handed to other zurgs as a hint whose `nzb` is this grab. What the upload was cleaned
	// to must come back as it was stored, with no rewrite on every grab.
	it("serves another zurg's upload from the store, unchanged", async () => {
		const sha = 'a'.repeat(64);
		const stored = await cleanUploadedNzb(
			readFileSync(path.resolve(__dirname, '../fixtures/wantedNzb/hostile.nzb'), 'utf8')
		);
		const id = encryptReleaseId(WANTED_NZB_PREFIX, sha);
		mockGetStored.mockResolvedValue(stored);

		const hit = await run({ t: 'get', id, apikey: SPONSOR_KEY });

		expect(mockGetStored).toHaveBeenCalledWith('wanted', sha);
		expect(body(hit)).toBe(withAlternatesMeta(stored, [], id));
		expect(mockPutStored).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('cleans a stored copy written under older rules before serving it', async () => {
		mockGetStored.mockResolvedValue(
			STALE_STORED_NZB.replace(
				'</head>',
				'<meta type="private-field">private-value</meta></head>'
			)
		);

		const res = await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });

		const xml = body(res);
		expect(fetchMock).not.toHaveBeenCalled();
		// The newsgroup list is the channel one upstream stamps per download, so
		// an object stored before that rule existed cannot be served as it lies.
		expect(xml).not.toContain('alt.binaries.test');
		expect(xml).toContain('<group>alt.binaries.misc</group>');
		expect(xml).toContain('first-article@news');
		expect(xml).toContain('<meta type="name">Some.Release.2160p.WEB</meta>');
		expect(res._getHeaders()['X-Nzb-Removed']).toBe('identifying metadata');
		// And the stale object is replaced, so the next grab of it is current.
		expect(mockPutStored).toHaveBeenCalledWith('ds', 'first-native-id', sanitizeNzb(xml).xml);
		expect(xml).toBe(withAlternatesMeta(sanitizeNzb(xml).xml, [], token()));
	});

	it('falls back to the upstream when a stored copy cannot be cleaned at all', async () => {
		mockGetStored.mockResolvedValue('<nzb>nothing a downloader can use</nzb>');

		const res = await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });

		expect(fetchedUrls()[0]).toContain('t=get');
		expect(body(res)).toContain('first-article@news');
	});

	it('answers 300 for a tampered or foreign token', async () => {
		const valid = token();
		const tampered = `${valid.slice(0, -1)}${valid.endsWith('A') ? 'B' : 'A'}`;

		for (const id of [tampered, 'not-a-token', '']) {
			const res = await run({ t: 'get', id, apikey: SPONSOR_KEY });
			expect(res._getStatusCode()).toBe(200);
			expect(body(res)).toContain('<error code="300"');
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('answers 300 for a token naming an indexer no longer configured', async () => {
		const id = encryptReleaseId('gone', 'orphan-id');

		expect(body(await run({ t: 'get', id, apikey: SPONSOR_KEY }))).toContain(
			'<error code="300"'
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	// The upstreams answer a dead release with `<error/>` and HTTP 200, so status
	// alone cannot be trusted — without the envelope check the error document is
	// served as if it were the NZB.
	it('answers 300 when the upstream returns an error envelope with HTTP 200', async () => {
		nzbBody = ERROR_ENVELOPE;

		const res = await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });

		expect(res._getStatusCode()).toBe(200);
		expect(body(res)).toContain('<error code="300"');
		// And the failure message may not name the server that refused it.
		expect(body(res)).not.toContain('First Upstream');
		expect(mockPutStored).not.toHaveBeenCalled();
	});

	it('answers 300 when the NZB has nothing left to download', async () => {
		nzbBody = '<?xml version="1.0"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"></nzb>';

		const res = await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });

		expect(body(res)).toContain('<error code="300"');
		expect(body(res)).toContain('not an NZB');
	});

	it('requires a sponsorship', async () => {
		const res = await run({ t: 'get', id: token() });

		expect(body(res)).toContain('<error code="100"');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('spends both grab budgets and answers 429 once the burst one is gone', async () => {
		// Read from the config rather than written out: the budget is tuned off
		// measured load and has moved once already.
		const { rateLimit } = RATE_LIMIT_CONFIGS.newznabGrab;
		for (let i = 0; i < rateLimit; i++) {
			expect(
				(await run({ t: 'get', id: token(), apikey: SPONSOR_KEY }))._getStatusCode()
			).toBe(200);
		}

		const res = await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });

		expect(res._getHeaders()['X-DMM-Grab']).toBe('burst');
		expect(res._getStatusCode()).toBe(429);
		expect(body(res)).toContain('<error code="500"');
		expect(Number(res._getHeaders()['Retry-After'])).toBeGreaterThan(0);
	});

	// What the /newznab page's counter shows: the day budget these grabs spend,
	// read through the sponsor token the site holds rather than the API key.
	it('counts each grab where /api/newznab/usage reads it, and reading spends none', async () => {
		process.env.DMM_SPONSOR_SECRET = 'c'.repeat(64);
		mockRepo.getSponsorByShortId = vi.fn().mockResolvedValue({
			isSponsor: true,
			sources: ['github'],
			shortId,
			githubUsername: 'someone',
			keyVersion: 1,
		});
		const sponsorToken = signSponsorToken({
			shortId,
			githubUsername: 'someone',
			sources: ['github'],
			keyVersion: 1,
			exp: Date.now() + 60_000,
		});
		const usage = async () => {
			const res = createMockResponse();
			await usageHandler(
				createMockRequest({
					method: 'GET',
					headers: { 'x-real-ip': testIp, 'x-dmm-sponsor': sponsorToken },
					url: '/api/newznab/usage',
				}),
				res as any
			);
			expect(res._getStatusCode()).toBe(200);
			const { grabs, burst } = res._getData() as {
				grabs: Record<string, unknown>;
				burst: Record<string, unknown>;
			};
			expect(burst).toMatchObject({
				used: grabs.used,
				limit: RATE_LIMIT_CONFIGS.newznabGrab.rateLimit,
				windowSeconds: 60,
			});
			return grabs;
		};

		expect(await usage()).toMatchObject({ used: 0, limit: 250 });
		await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });
		await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });

		expect(await usage()).toEqual({
			used: 2,
			limit: RATE_LIMIT_CONFIGS.newznabGrabDay.rateLimit,
			windowSeconds: 86400,
			freesAt: null,
		});
		expect((await usage()).used).toBe(2);
	});

	it('answers the counter only to a sponsor token', async () => {
		const res = createMockResponse();
		await usageHandler(
			createMockRequest({
				method: 'GET',
				headers: { 'x-real-ip': testIp },
				url: '/api/newznab/usage',
			}),
			res as any
		);
		expect(res._getStatusCode()).toBe(401);
	});

	it('stops fetching from an upstream once its shared grab cap is spent', async () => {
		// A cap on the upstream account, shared by every sponsor: two sponsors
		// here, one grab each, and the third grab from anyone is refused.
		setIndexers([
			{ ...INDEXERS[0], grabLimit: { rateLimit: 2, windowSeconds: 86400 } },
			INDEXERS[1],
		]);
		const grab = (nativeId: string) =>
			run({ t: 'get', id: encryptReleaseId('ds', nativeId), apikey: SPONSOR_KEY });

		expect(body(await grab('one'))).toContain('first-article@news');
		shortId = 'Zother';
		expect(body(await grab('two'))).toContain('first-article@news');
		fetchMock.mockClear();

		const refused = await grab('three');

		expect(fetchMock).not.toHaveBeenCalled();
		// 300, not the 429 a spent sponsor budget gets: a Request limit reached
		// benches the whole of DMM in an *arr for a day, and only one upstream
		// is out. The client moves on to another release instead.
		expect(refused._getHeaders()['X-DMM-Grab']).toBe('upstream-limit');
		expect(refused._getStatusCode()).toBe(200);
		expect(body(refused)).toContain('<error code="300"');
		expect(body(refused)).not.toContain('First Upstream');

		// The other upstream is untouched by it.
		const other = await run({
			t: 'get',
			id: encryptReleaseId('ah', 'second-native-id'),
			apikey: SPONSOR_KEY,
		});
		expect(body(other)).toContain('first-article@news');
	});

	it('spends no grab cap on a release the store already holds', async () => {
		setIndexers([{ ...INDEXERS[0], grabLimit: { rateLimit: 1, windowSeconds: 86400 } }]);

		mockGetStored.mockResolvedValueOnce(CURRENT_STORED_NZB);
		const hit = await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });
		expect(hit._getHeaders()['X-DMM-Grab']).toBe('stored');
		expect(body(hit)).toBe(withAlternatesMeta(CURRENT_STORED_NZB, [], token()));

		await run({ t: 'get', id: token(), apikey: SPONSOR_KEY });
		expect(fetchedUrls().filter((url) => url.includes('t=get'))).toHaveLength(1);
	});
});

// A posting nzb2rd already found without its articles is dead for the *arr too.
// The marker is as production wrote it on 2026-10-07; the copy is the same release
// on the other upstream, as a search recorded it.
describe('GET /api/newznab/api grab of a posting known dead', () => {
	const DEAD = 'ds:first-native-id';
	const COPY = 'ah:second-native-id';
	const missing = recordedMarkers.markers[2];

	beforeEach(() => {
		mockRepo.getUsenetCopies = vi.fn().mockResolvedValue([COPY]);
		mockRepo.getNzb2rdTransfers = vi
			.fn()
			.mockResolvedValue([{ ...missing, releaseId: DEAD, title: 'Some.Release.2160p.WEB' }]);
	});

	it('serves a copy not known dead, under the requested token', async () => {
		const token = encryptReleaseId('ds', 'first-native-id');

		const res = await run({ t: 'get', id: token, apikey: SPONSOR_KEY });

		const url = new URL(fetchedUrls()[0]);
		expect(url.origin + url.pathname).toBe(SECOND_HOST);
		expect(url.searchParams.get('id')).toBe('second-native-id');
		expect(url.searchParams.get('apikey')).toBe(SECOND_KEY);
		expect(mockRepo.getNzb2rdTransfers).toHaveBeenCalledWith([DEAD, COPY]);
		// Stored as what it is, the copy's own NZB.
		expect(mockGetStored).toHaveBeenCalledWith('ah', 'second-native-id');
		expect(mockPutStored).toHaveBeenCalledWith('ah', 'second-native-id', expect.any(String));
		expect(body(res)).toContain('first-article@news');
		expect(res._getHeaders()['Content-Disposition']).toContain(
			'filename="Some.Release.2160p.WEB.nzb"'
		);
		// Named as what it is, so a report of it marks the copy, not the posting asked for.
		expect(body(res)).toContain(
			`<meta type="x-dmm-id">${encryptReleaseId('ah', 'second-native-id')}</meta>`
		);
	});

	it('spends the grab cap of the upstream the copy comes from', async () => {
		setIndexers([
			INDEXERS[0],
			{ ...INDEXERS[1], grabLimit: { rateLimit: 1, windowSeconds: 60 } },
		]);
		const grab = () =>
			run({ t: 'get', id: encryptReleaseId('ds', 'first-native-id'), apikey: SPONSOR_KEY });

		expect(body(await grab())).toContain('first-article@news');
		fetchMock.mockClear();

		expect(body(await grab())).toContain('<error code="300"');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('serves the posting asked for when no copy can be served from here', async () => {
		setIndexers([INDEXERS[0]]);

		await run({ t: 'get', id: encryptReleaseId('ds', 'first-native-id'), apikey: SPONSOR_KEY });

		expect(new URL(fetchedUrls()[0]).searchParams.get('id')).toBe('first-native-id');
	});

	it('serves the posting asked for when it failed for another reason', async () => {
		mockRepo.getNzb2rdTransfers = vi
			.fn()
			.mockResolvedValue([{ ...recordedMarkers.markers[0], releaseId: DEAD }]);

		await run({ t: 'get', id: encryptReleaseId('ds', 'first-native-id'), apikey: SPONSOR_KEY });

		expect(new URL(fetchedUrls()[0]).searchParams.get('id')).toBe('first-native-id');
	});
});

// nzb2rd's SABnzbd addfile reads a release's other postings out of the NZB an
// *arr hands it. They go in as grab tokens, after sanitizing, never into the store.
describe('GET /api/newznab/api grab naming the other postings', () => {
	const META = (tokens: string[]) => `<meta type="x-dmm-alternates">${tokens.join(',')}</meta>`;
	const COPY_TOKEN = () => encryptReleaseId('ah', 'second-native-id');

	beforeEach(() => {
		mockRepo.getUsenetCopies = vi.fn().mockResolvedValue(['ah:second-native-id']);
	});

	it('lists them as tokens in the served NZB and stores it without them', async () => {
		const res = await run({
			t: 'get',
			id: encryptReleaseId('ds', 'first-native-id'),
			apikey: SPONSOR_KEY,
		});

		const xml = body(res);
		expect(xml).toContain(
			`\t\t<meta type="x-dmm-id">${encryptReleaseId('ds', 'first-native-id')}</meta>\n\t\t${META([COPY_TOKEN()])}\n\t</head>`
		);
		// An *arr's download client may be the user's own: no upstream is named.
		expect(xml).not.toContain('ah:');
		expect(xml).not.toContain('second-native-id');
		const [, , stored] = mockPutStored.mock.calls[0];
		expect(stored).not.toContain('x-dmm-');
		expect(sanitizeNzb(xml).xml).toBe(stored);
	});

	it('lists them on a store hit too, and writes nothing back', async () => {
		mockGetStored.mockResolvedValue(CURRENT_STORED_NZB);

		const res = await run({
			t: 'get',
			id: encryptReleaseId('ds', 'first-native-id'),
			apikey: SPONSOR_KEY,
		});

		expect(body(res)).toContain(META([COPY_TOKEN()]));
		expect(mockPutStored).not.toHaveBeenCalled();
	});

	it('lists the posting asked for last when a copy was served in its place', async () => {
		mockRepo.getNzb2rdTransfers = vi
			.fn()
			.mockResolvedValue([
				{ ...recordedMarkers.markers[2], releaseId: 'ds:first-native-id' },
			]);

		const res = await run({
			t: 'get',
			id: encryptReleaseId('ds', 'first-native-id'),
			apikey: SPONSOR_KEY,
		});

		expect(body(res)).toContain(META([encryptReleaseId('ds', 'first-native-id')]));
	});
});

// Indexer 3's guid is `https://indexer3.example/details.php?guid=<id>`, and its t=get
// answers `300 No such file` to anything but the bare id. Ids were cut at the
// last `/` until 2026-11-01, so a week of cached answers and every token an *arr
// was handed hold `details.php?guid=<id>`. Driven by an answer captured on dmm-01.
describe('GET /api/newznab/api Indexer 3 guids', () => {
	const NATIVE = 'd665f62cde919a53dc86cfc5d4803986';
	const OLD_ID = `details.php?guid=${NATIVE}`;
	const TITLE = 'Practical.Magic.2.2026.1080p.MA.WEB-DL.DDP5.1.Atmos.H.264-ASTRiD';

	beforeEach(() => {
		setIndexers([{ prefix: 'ng', name: 'First Upstream', url: FIRST_HOST, apiKey: FIRST_KEY }]);
		fetchMock.mockImplementation(async (input: unknown) =>
			String(input).includes('t=get') ? textResponse(nzbBody) : jsonResponse(indexer3Movie)
		);
	});

	const feedGuid = (res: MockResponse) =>
		body(res).match(/<guid isPermaLink="false">([^<]+)<\/guid>/)?.[1] ?? '';
	const grabbedId = () =>
		new URL(
			fetchedUrls().find((url) => url.includes('t=get')) ?? 'http://none/'
		).searchParams.get('id');

	it('grabs a fresh answer by the bare id', async () => {
		const feed = await run({ t: 'search', q: 'practical magic 2', apikey: SPONSOR_KEY });
		expect(itemTitles(feed)).toEqual([TITLE]);

		const res = await run({ t: 'get', id: feedGuid(feed), apikey: SPONSOR_KEY });

		expect(grabbedId()).toBe(NATIVE);
		expect(mockPutStored).toHaveBeenCalledWith('ng', NATIVE, sanitizeNzb(body(res)).xml);
		expect(body(res)).toContain(
			`<meta type="x-dmm-id">${encryptReleaseId('ng', NATIVE)}</meta>`
		);
	});

	it('serves an answer cached with the old id under the token a fresh one gets', async () => {
		mockRepo.getCachedNewznabApiSearch = vi.fn(async () => ({
			results: [{ id: `ng:${OLD_ID}`, title: TITLE, size: 8950912000 }],
			updatedAt: new Date(),
			isFresh: true,
		}));

		const feed = await run({ t: 'search', q: 'practical magic 2', apikey: SPONSOR_KEY });
		expect(feedGuid(feed)).toBe(encryptReleaseId('ng', NATIVE));

		await run({ t: 'get', id: feedGuid(feed), apikey: SPONSOR_KEY });
		expect(grabbedId()).toBe(NATIVE);
	});

	it('grabs a token minted from the old id, as an *arr already holds', async () => {
		await run({ t: 'get', id: encryptReleaseId('ng', OLD_ID), apikey: SPONSOR_KEY });

		expect(mockGetStored).toHaveBeenCalledWith('ng', NATIVE);
		expect(grabbedId()).toBe(NATIVE);
		expect(mockPutStored).toHaveBeenCalledWith('ng', NATIVE, expect.any(String));
	});
});

describe('GET /api/newznab/api pre-auth IP reject', () => {
	// The outer guard used to be `withIpRateLimit`, whose 429 carries a JSON
	// body — which an *arr logs as a broken indexer rather than backing off.
	// This pins the replacement answering in the protocol, before any auth.
	it('answers 429 as a Newznab error document, without a sponsor lookup', async () => {
		let res: MockResponse | null = null;
		for (let i = 0; i < RATE_LIMIT_CONFIGS.newznabIp.rateLimit + 1; i++) {
			res = await run({ t: 'caps' });
		}

		expect(res?._getStatusCode()).toBe(429);
		expect(body(res as MockResponse)).toContain('<error code="500"');
		expect(Number((res as MockResponse)._getHeaders()['Retry-After'])).toBeGreaterThan(0);
		expect(mockRepo.getSponsorByDmmApiKey).not.toHaveBeenCalled();
	});
});

describe('RSS-shaped queries get the short cache cap', () => {
	// An untargeted t=search is an *arr RSS sync: its results are always brand
	// new, so the age tiers alone would hold it 12h and new releases would reach
	// sponsors half a day late. Targeted queries keep the age-scaled TTL.
	it('passes RSS_TTL_MS for a query naming no title or id', async () => {
		await run({ t: 'search', cat: '5000', apikey: SPONSOR_KEY });

		expect(mockRepo.getCachedNewznabApiSearch).toHaveBeenCalledWith(
			expect.any(String),
			RSS_TTL_MS
		);
	});

	it('leaves targeted queries uncapped', async () => {
		await run({ t: 'search', q: 'some show', apikey: SPONSOR_KEY });
		await run({ t: 'movie', imdbid: 'tt1418646', apikey: SPONSOR_KEY });

		for (const call of (mockRepo.getCachedNewznabApiSearch as any).mock.calls) {
			expect(call[1]).toBeUndefined();
		}
	});
});

describe('GET /api/newznab/api result order', () => {
	// In upstream order: a raw subject line, a repost, then the clean names.
	const UPSTREAM_ORDER = [
		'[01/48] - "Some.Movie.2026.1080p.BluRay.x265-GRP.mkv.par2"',
		'Some.Movie.2026.2160p.WEB-DL-GRP-AsRequested',
		'Some.Movie.2026.2160p.WEB-DL-GRP',
		'Some.Movie.2026.1080p.BluRay.x265-GRP',
		'Some.Movie.2026.720p.WEB-DL-OTHER',
	];

	beforeEach(() => {
		const items = UPSTREAM_ORDER.map((title, index) => ({
			title,
			guid: `https://first-upstream.invalid/details/order-${index}`,
			'newznab:attr': [{ _name: 'size', _value: '1000' }],
			enclosure: { _length: '1000' },
		}));
		fetchMock.mockImplementation(async (input: unknown) =>
			jsonResponse(String(input).startsWith(FIRST_HOST) ? { item: items } : { item: [] })
		);
	});

	it('pages a targeted search clean names first, each item exactly once', async () => {
		const seen: string[] = [];
		for (let offset = 0; offset < UPSTREAM_ORDER.length; offset += 2) {
			const res = await run({
				t: 'movie',
				imdbid: 'tt1418646',
				apikey: SPONSOR_KEY,
				limit: '2',
				offset: String(offset),
			});
			expect(body(res)).toContain(`total="${UPSTREAM_ORDER.length}"`);
			seen.push(...itemTitles(res).map((title) => title.replace(/&quot;/g, '"')));
		}

		expect(seen).toEqual([
			'Some.Movie.2026.2160p.WEB-DL-GRP',
			'Some.Movie.2026.1080p.BluRay.x265-GRP',
			'Some.Movie.2026.720p.WEB-DL-OTHER',
			'Some.Movie.2026.2160p.WEB-DL-GRP-AsRequested',
			'[01/48] - "Some.Movie.2026.1080p.BluRay.x265-GRP.mkv.par2"',
		]);
	});

	// An RSS sync is read as "what is new", so its order is the upstreams'.
	it('leaves an untargeted query in upstream order', async () => {
		const res = await run({ t: 'movie', cat: '2000', apikey: SPONSOR_KEY });

		expect(itemTitles(res).map((title) => title.replace(/&quot;/g, '"'))).toEqual(
			UPSTREAM_ORDER
		);
	});
});

// The newest film posts Indexer 1 and Indexer 2 answered on 2026-10-31. Both list
// The Big Lebowski's HDMaNiAcS and TERMiNAL releases, and Indexer 2 lists Hell House
// and True Romance twice each. Sonarr and Radarr blocklist a failed grab only for
// the same indexer and the exact same publish date (ReleaseComparer.SameNzb), so
// every posting listed with its own guid and pubDate is one they can fail over to.
describe('GET /api/newznab/api with one release posted on both upstreams', () => {
	const LIMITED = 'The.Big.Lebowski.1998.LIMITED.1080p.BluRay.DTS.x264-HDMaNiAcS';

	beforeEach(() => {
		fetchMock.mockImplementation(async (input: unknown) =>
			jsonResponse(String(input).startsWith(FIRST_HOST) ? indexer1Movie : indexer2Movie)
		);
		// The indexers /api/nzb2rd/download fetches from: copies are recorded for them.
		vi.stubEnv('NEWZNAB_URL', 'https://indexer1.example/api');
		vi.stubEnv('NEWZNAB_URL_2', 'https://api.indexer2.example/api');
		vi.stubEnv('NEWZNAB_API_KEY', 'ds-key');
		vi.stubEnv('NEWZNAB_API_KEY_2', 'ah-key');
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	/** Each `<item>` with the title `title`, as its guid and pubDate. */
	const postings = (xml: string, title: string) =>
		[...xml.matchAll(/<item>[\s\S]*?<\/item>/g)]
			.map(([item]) => item)
			.filter((item) => item.includes(`<title>${title}</title>`))
			.map((item) => ({
				guid: item.match(/<guid isPermaLink="false">([^<]+)<\/guid>/)?.[1],
				pubDate: item.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1],
			}));

	it('lists every posting with its own guid and pubDate', async () => {
		const res = await run({ t: 'movie', cat: '2000', apikey: SPONSOR_KEY });

		expect(postings(body(res), LIMITED)).toEqual([
			{
				guid: encryptReleaseId('ds', '6b6440fdc833ed29b90954956d7de0d729e17a35'),
				pubDate: 'Sat, 31 Oct 2026 09:39:06 +0000',
			},
			{
				guid: encryptReleaseId('ah', 'b12393c9fe8c7f1b109fa030215a5ca2'),
				pubDate: 'Sat, 31 Oct 2026 09:38:09 +0000',
			},
		]);
		expect(
			postings(body(res), 'The.Big.Lebowski.1998.COMPLETE.UHD.BLURAY-TERMiNAL')
		).toHaveLength(2);
		// 30 + 30: nothing folded, the two Lebowskis and Indexer 2's repeats included.
		expect(body(res)).toContain('total="60"');
	});

	it('keeps them apart on a targeted search and in the cached set', async () => {
		const res = await run({ t: 'movie', imdbid: 'tt0118715', apikey: SPONSOR_KEY });

		expect(postings(body(res), LIMITED).map((posting) => posting.pubDate)).toEqual([
			'Sat, 31 Oct 2026 09:39:06 +0000',
			'Sat, 31 Oct 2026 09:38:09 +0000',
		]);
		const [[, rows]] = [...cacheStore];
		expect(rows.filter((row) => row.title === LIMITED).map((row) => row.id)).toEqual([
			'ds:6b6440fdc833ed29b90954956d7de0d729e17a35',
			'ah:b12393c9fe8c7f1b109fa030215a5ca2',
		]);
	});

	it('records the copies of each posting on a fresh answer, never on a cached one', async () => {
		const query = { t: 'movie', cat: '2000', apikey: SPONSOR_KEY };

		await run(query);

		const [copies] = (mockRepo.recordUsenetCopies as any).mock.calls[0];
		expect(copies.get('ds:6b6440fdc833ed29b90954956d7de0d729e17a35')).toEqual([
			'ah:b12393c9fe8c7f1b109fa030215a5ca2',
		]);
		expect(copies.get('ah:d0b5b5d0478acd6eb6f96a243d001985')).toEqual([
			'ah:11a69cda89c294bc2242eb8f9819cd52',
		]);
		expect(copies.size).toBe(8);

		vi.mocked(mockRepo.recordUsenetCopies).mockClear();
		await run(query);
		expect(fetchedUrls()).toHaveLength(2);
		expect(mockRepo.recordUsenetCopies).not.toHaveBeenCalled();
	});

	// A set cached before every posting was listed holds folded rows carrying
	// `alternates`. The feed is built from a whitelist, so they never show.
	it('names no folded alternate from a set cached before', async () => {
		const query = { t: 'search', q: 'some release', apikey: SPONSOR_KEY };
		cacheStore.set('search:q=some release', [
			{
				id: 'ds:first-native-id',
				title: 'Some.Release.2160p.WEB',
				size: 1234567,
				alternates: ['ah:second-copy-id'],
			},
		]);

		const res = await run(query);

		expect(itemTitles(res)).toEqual(['Some.Release.2160p.WEB']);
		expect(body(res)).not.toContain(encryptReleaseId('ah', 'second-copy-id'));
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('merges a missing upstream in by id, never by name', async () => {
		const cachedAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
		const fromFirst = parseNewznabResponse(indexer1Movie).map((row) => ({
			...row,
			id: `ds:${row.id}`,
		}));
		mockRepo.getCachedNewznabApiSearch = vi.fn(async () => ({
			results: fromFirst,
			updatedAt: cachedAt,
			isFresh: true,
			missing: { prefixes: ['ah'], askedAt: cachedAt },
		}));

		const res = await run({ t: 'movie', cat: '2000', apikey: SPONSOR_KEY });

		expect(fetchedUrls()).toHaveLength(1);
		expect(postings(body(res), LIMITED)).toHaveLength(2);
		const [, merged] = (mockRepo.setCachedNewznabApiSearch as any).mock.calls[0];
		expect(merged).toHaveLength(60);
		// The cached Indexer 1 rows and the fresh Indexer 2 ones, grouped together.
		const [copies] = (mockRepo.recordUsenetCopies as any).mock.calls[0];
		expect(copies.get('ds:6b6440fdc833ed29b90954956d7de0d729e17a35')).toEqual([
			'ah:b12393c9fe8c7f1b109fa030215a5ca2',
		]);
	});
});

describe('GET /api/newznab/api takedown', () => {
	it('leaves a blocked release out of search results, cached ones included', async () => {
		setBlocklistForTests([], ['some.release.2160p.web']);
		const res = await run({ t: 'search', q: 'some release', apikey: SPONSOR_KEY });
		expect(itemTitles(res)).toEqual(['Another.Release.1080p']);
	});

	it('answers a grab of a blocked release as no such item', async () => {
		setBlocklistForTests([], ['some.release.2160p.web']);
		const xml = body(
			await run({
				t: 'get',
				id: encryptReleaseId('ds', 'first-native-id'),
				apikey: SPONSOR_KEY,
			})
		);
		expect(xml).toContain('code="300"');
		expect(xml).not.toContain('first-article@news');
	});
});

// A film search by IMDb id that found nothing used to keep for an hour, so a
// zurg retrying it a week later always went upstream. Now it stands for as long
// as the sweep has seen no post naming that film (see sweepFreshPosts).
describe('GET /api/newznab/api film searches kept until a new post', () => {
	const HOUR = 60 * 60 * 1000;
	const film = { t: 'movie', imdbid: 'tt29544868', apikey: SPONSOR_KEY };
	const cachedNothing = (updatedAt: Date) => {
		mockRepo.getCachedNewznabApiSearch = vi.fn(async () => ({
			results: [],
			updatedAt,
			isFresh: false,
		}));
	};
	const watching = (at: Date, since: Date) => {
		mockRepo.newznabSweptAt = vi.fn().mockResolvedValue({ at, since });
	};

	beforeEach(() => {
		mockRepo.newznabFreshPosts = vi.fn().mockResolvedValue(new Map());
	});

	it('answers from the cache, days on, while no post names the film', async () => {
		cachedNothing(new Date(Date.now() - 3 * 24 * HOUR));
		watching(new Date(Date.now() - 5 * 60 * 1000), new Date(Date.now() - 10 * 24 * HOUR));

		const res = await run(film);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(itemTitles(res)).toEqual([]);
		expect(mockRepo.newznabFreshPosts).toHaveBeenCalledWith(['imdb:29544868']);
	});

	it('asks upstream once a post names the film', async () => {
		cachedNothing(new Date(Date.now() - 3 * 24 * HOUR));
		watching(new Date(Date.now() - 5 * 60 * 1000), new Date(Date.now() - 10 * 24 * HOUR));
		mockRepo.newznabFreshPosts = vi
			.fn()
			.mockResolvedValue(new Map([['imdb:29544868', new Date(Date.now() - HOUR)]]));

		await run(film);

		expect(fetchMock).toHaveBeenCalled();
	});

	it('asks upstream when the sweep has not run for an hour, or began after the answer', async () => {
		cachedNothing(new Date(Date.now() - 3 * 24 * HOUR));
		watching(new Date(Date.now() - 2 * HOUR), new Date(Date.now() - 10 * 24 * HOUR));
		await run(film);
		expect(fetchMock).toHaveBeenCalled();

		fetchMock.mockClear();
		watching(new Date(Date.now() - 5 * 60 * 1000), new Date(Date.now() - 24 * HOUR));
		await run(film);
		expect(fetchMock).toHaveBeenCalled();
	});

	it('asks upstream after a week whatever the sweep saw', async () => {
		cachedNothing(new Date(Date.now() - 8 * 24 * HOUR));
		watching(new Date(Date.now() - 5 * 60 * 1000), new Date(Date.now() - 30 * 24 * HOUR));
		await run(film);
		expect(fetchMock).toHaveBeenCalled();
	});

	it('leaves show and title searches to their own TTLs', async () => {
		cachedNothing(new Date(Date.now() - 3 * 24 * HOUR));
		watching(new Date(Date.now() - 5 * 60 * 1000), new Date(Date.now() - 10 * 24 * HOUR));
		await run({ t: 'tvsearch', tvdbid: '81189', apikey: SPONSOR_KEY });
		expect(fetchMock).toHaveBeenCalled();
		fetchMock.mockClear();
		await run({ t: 'search', q: 'mallari', apikey: SPONSOR_KEY });
		expect(fetchMock).toHaveBeenCalled();
	});

	// An *arr's RSS sync is the same news the sweep reads, for free.
	it("records the films an RSS sync's posts name", async () => {
		mockRepo.recordNewznabFreshPosts = vi.fn().mockResolvedValue(undefined);
		fetchMock.mockImplementation(async () =>
			jsonResponse({
				item: [
					{
						title: 'Mallari.2023.1080p.NF.WEB-DL.DDP5.1.H.264-DUSKLiGHT',
						guid: 'https://first-upstream.invalid/details/m1',
						pubDate: 'Sat, 31 Oct 2026 07:22:05 +0000',
						'newznab:attr': [
							{ _name: 'size', _value: '5000000000' },
							{ _name: 'imdb', _value: '29544868' },
						],
					},
				],
			})
		);

		await run({ t: 'movie', apikey: SPONSOR_KEY });

		const recorded = vi.mocked(mockRepo.recordNewznabFreshPosts).mock.calls[0][0] as Map<
			string,
			Date
		>;
		expect([...recorded.keys()]).toEqual(['imdb:29544868']);
	});
});

// A tier holds an answer about an old film for weeks, and 14 wanted films had a
// post on 2026-11-10 that their tier-fresh answer hid. Cocaine Bear's real
// posts: the answer is its 2023 ones, as when they were all there was; the new
// post is its 2026-10-30 remux.
describe('GET /api/newznab/api film answers a new post outdates', () => {
	const MIN = 60 * 1000;
	const DAY = 24 * 60 * MIN;
	const posts = cocaineBear.results as CachedUsenetResult[];
	const old = posts.filter((r) => Date.parse(r.pubDate!) < Date.parse('2024-01-01'));
	const film = { t: 'movie', imdbid: 'tt14209916', apikey: SPONSOR_KEY };
	const cached = (results: CachedUsenetResult[], updatedAt: Date) => {
		mockRepo.getCachedNewznabApiSearch = vi.fn(async () => ({
			results,
			updatedAt,
			isFresh: isFresh(updatedAt, ttlForResults(results)),
		}));
	};
	const swept = (agoMs: number) => {
		mockRepo.newznabSweptAt = vi
			.fn()
			.mockResolvedValue({ at: new Date(Date.now() - agoMs), since: new Date(0) });
	};

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-08T12:00:00Z') });
		cached(old, new Date('2026-10-01T00:00:00Z'));
		swept(5 * MIN);
		mockRepo.newznabFreshPosts = vi.fn().mockResolvedValue(postsById(posts));
	});
	afterEach(() => vi.useRealTimers());

	it('asks upstream though the tier would hold the answer for weeks', async () => {
		expect(ttlForResults(old)).toBe(45 * DAY);

		await run(film);

		expect(fetchMock).toHaveBeenCalled();
		expect(mockRepo.newznabFreshPosts).toHaveBeenCalledWith(['imdb:14209916']);
	});

	it('serves the answer while no post is newer than it', async () => {
		mockRepo.newznabFreshPosts = vi.fn().mockResolvedValue(postsById(old));
		await run(film);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	// Else every search in the two hours of slack after the post would go upstream.
	it('serves an answer that already holds the post', async () => {
		vi.setSystemTime(new Date('2026-10-30T16:00:00Z'));
		swept(5 * MIN);
		cached(posts, new Date('2026-10-30T15:00:00Z'));
		await run(film);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('serves the answer as before when the sweep has stopped', async () => {
		swept(2 * 60 * MIN);
		await run(film);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('reads nothing more for show, title and RSS searches', async () => {
		cached(old, new Date());
		const queries: Record<string, string>[] = [
			{ t: 'tvsearch', tvdbid: '81189' },
			{ t: 'search', q: 'cocaine bear' },
			{ t: 'movie' },
		];
		for (const query of queries) {
			await run({ ...query, apikey: SPONSOR_KEY });
		}
		expect(mockRepo.newznabFreshPosts).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('sweepFreshPosts', () => {
	const MIN = 60 * 1000;
	const now = Date.parse('2026-10-31T08:00:00Z');

	beforeEach(() => {
		mockRepo.recordNewznabFreshPosts = vi.fn().mockResolvedValue(undefined);
		mockRepo.markNewznabSwept = vi.fn().mockResolvedValue(undefined);
		fetchMock.mockImplementation(async () => jsonResponse(indexer1Movie));
	});

	it("records the films every upstream's newest posts name, and keeps the watch's start", async () => {
		const since = new Date(now - 2 * 24 * 60 * MIN);
		mockRepo.newznabSweptAt = vi
			.fn()
			.mockResolvedValue({ at: new Date(now - 20 * MIN), since });

		expect(await sweepFreshPosts(now)).toMatchObject({ swept: true });

		expect(fetchedUrls()).toHaveLength(2);
		for (const url of fetchedUrls()) expect(url).toContain('t=movie');
		const recorded = vi.mocked(mockRepo.recordNewznabFreshPosts).mock.calls[0][0] as Map<
			string,
			Date
		>;
		expect(recorded.get('imdb:76033')).toBeInstanceOf(Date);
		expect(mockRepo.markNewznabSwept).toHaveBeenCalledWith(new Date(now), since);
	});

	it('waits a quarter hour between sweeps', async () => {
		mockRepo.newznabSweptAt = vi
			.fn()
			.mockResolvedValue({ at: new Date(now - 5 * MIN), since: new Date(now - 60 * MIN) });

		expect(await sweepFreshPosts(now)).toEqual({ swept: false, ids: 0 });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('starts the watch afresh after a break of over an hour', async () => {
		mockRepo.newznabSweptAt = vi.fn().mockResolvedValue({
			at: new Date(now - 3 * 60 * MIN),
			since: new Date(now - 9 * 60 * MIN),
		});

		await sweepFreshPosts(now);

		expect(mockRepo.markNewznabSwept).toHaveBeenCalledWith(new Date(now), new Date(now));
	});

	it('reads on while a full page does not reach back to the last sweep', async () => {
		mockRepo.newznabSweptAt = vi
			.fn()
			.mockResolvedValue({ at: new Date(now - 20 * MIN), since: new Date(now - 60 * MIN) });
		const page = (offset: number) => ({
			item: Array.from({ length: 100 }, (_, i) => ({
				title: `Film.${offset + i}.2026.1080p.WEB`,
				guid: `https://first-upstream.invalid/details/f${offset + i}`,
				pubDate: new Date(now - (offset + i) * 8 * 1000).toUTCString(),
				'newznab:attr': [{ _name: 'imdb', _value: String(1000000 + offset + i) }],
			})),
		});
		fetchMock.mockImplementation(async (url: string) =>
			jsonResponse(page(Number(new URL(url).searchParams.get('offset') ?? 0)))
		);

		await sweepFreshPosts(now);

		// A post every 8 s: the first page reaches back 13 minutes, the second 26,
		// past the sweep twenty minutes ago, so no third page is read.
		const offsets = fetchedUrls().map((url) => new URL(url).searchParams.get('offset'));
		expect(offsets.filter((o) => o === '100')).toHaveLength(2);
		expect(offsets).not.toContain('200');
	});

	it('leaves the watch unmarked when no upstream answers', async () => {
		mockRepo.newznabSweptAt = vi.fn().mockResolvedValue(null);
		fetchMock.mockRejectedValue(new Error('down'));

		expect(await sweepFreshPosts(now)).toEqual({ swept: false, ids: 0 });
		expect(mockRepo.markNewznabSwept).not.toHaveBeenCalled();
	});
});

// A grab answered with the token as its filename (`<token>.nzb`). Indexer 1's
// NZBs carry no name in their head, only its per-download tag, so a file saved
// from an enclosure link and dropped into zurg's NZB folder was named by the
// token: zurg takes the filename unless it looks like a hash, and then the
// head's name, and this one had neither (#882). The enclosure now carries the
// item's title, as /api/nzb2rd/download's link does, and the grab names the
// file by it, and the NZB too when its own head names nothing. The key and the
// token stay exactly as they were, and what is stored stays as cleaned.
describe('GET /api/newznab/api names the NZB it serves after the release', () => {
	const LIMITED = 'The.Big.Lebowski.1998.LIMITED.1080p.BluRay.DTS.x264-HDMaNiAcS';
	const DS_ID = () => encryptReleaseId('ds', '6b6440fdc833ed29b90954956d7de0d729e17a35');
	/** Indexer 1's head, as nzbSanitize documents it: a tag and no name. */
	const DS_NZB = RAW_NZB.replace('\t\t<meta type="name">Some.Release.2160p.WEB</meta>\n', '');
	/** A real Easynews dl-nzb answer: no `<head>` at all. */
	const HEADLESS_NZB = readFileSync(
		path.join(__dirname, '../fixtures/easynews/dl-nzb-oppenheimer-2023-head-2026-11-07.nzb'),
		'latin1'
	);
	/** Characters XML and a JS replacement string both treat specially. */
	const AWKWARD = `Tom & Jerry <Uncut> "Pilot" 'Ep' $& $' 50% </meta><meta type="x-dmm-id">forged</meta>`;

	beforeEach(() => {
		fetchMock.mockImplementation(async (input: unknown) => {
			const url = String(input);
			if (url.includes('t=get')) return textResponse(nzbBody);
			return jsonResponse(url.startsWith(FIRST_HOST) ? indexer1Movie : indexer2Movie);
		});
		nzbBody = DS_NZB;
	});

	const enclosureFor = (xml: string, title: string) => {
		const item = [...xml.matchAll(/<item>[\s\S]*?<\/item>/g)]
			.map(([match]) => match)
			.find((match) => match.includes(`<title>${title}</title>`));
		const href = item?.match(/<enclosure url="([^"]+)"/)?.[1];
		if (!href) throw new Error(`no enclosure for ${title}`);
		return new URL(href.replace(/&amp;/g, '&'));
	};

	const disposition = (res: MockResponse) => String(res._getHeaders()['Content-Disposition']);
	/** The `filename*` value, decoded, as a client reads it. */
	const filenameStar = (res: MockResponse) =>
		decodeURIComponent(disposition(res).match(/filename\*=UTF-8''(\S+)$/)?.[1] ?? '');
	/** What a downloader reads the NZB's name as: today's sanitizer over the body. */
	const nameInside = (res: MockResponse) =>
		sanitizeNzb(body(res)).xml.match(/<meta type="name">([^<]*)<\/meta>/)?.[1];
	const metas = (res: MockResponse, type: string) =>
		[...body(res).matchAll(new RegExp(`<meta type="${type}">([^<]*)</meta>`, 'g'))].map(
			(match) => match[1]
		);
	/** A strict XML parse, so a name that breaks the document fails here. */
	const parses = (xml: string) =>
		new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror')
			.length === 0;

	it('names the file and the NZB by the title the feed listed it under', async () => {
		const feed = body(await run({ t: 'movie', cat: '2000', apikey: SPONSOR_KEY }));
		const url = enclosureFor(feed, LIMITED);

		// Credentials and identity are untouched: the same key, the same guid.
		expect(url.searchParams.get('apikey')).toBe(SPONSOR_KEY);
		expect(url.searchParams.get('id')).toBe(DS_ID());

		const res = await run(Object.fromEntries(url.searchParams));
		expect(disposition(res)).toContain(`filename="${LIMITED}.nzb"`);
		expect(metas(res, 'name')).toEqual([LIMITED]);
		expect(metas(res, 'x-dmm-id')).toEqual([DS_ID()]);
		expect(parses(body(res))).toBe(true);
		// Stored as cleaned, with no name: the title came from a link.
		expect(mockPutStored).toHaveBeenCalledWith(
			'ds',
			expect.any(String),
			sanitizeNzb(DS_NZB).xml
		);
		expect(String(mockPutStored.mock.calls[0][2])).not.toContain('<meta type="name">');
	});

	it('names a stored copy on the way out and leaves the store as it was', async () => {
		const stored = sanitizeNzb(DS_NZB).xml;
		mockGetStored.mockResolvedValue(stored);
		mockRepo.getUsenetCopies = vi.fn().mockResolvedValue(['ah:another-native-id']);

		const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title: LIMITED });

		expect(fetchedUrls().some((u) => u.includes('t=get'))).toBe(false);
		expect(mockPutStored).not.toHaveBeenCalled();
		expect(metas(res, 'name')).toEqual([LIMITED]);
		expect(metas(res, 'x-dmm-id')).toEqual([DS_ID()]);
		expect(metas(res, 'x-dmm-alternates')).toEqual([
			encryptReleaseId('ah', 'another-native-id'),
		]);
		expect(parses(body(res))).toBe(true);
	});

	it("keeps the NZB's own name and never lets a link's title replace it", async () => {
		nzbBody = RAW_NZB;
		const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title: LIMITED });

		expect(metas(res, 'name')).toEqual(['Some.Release.2160p.WEB']);
		expect(disposition(res)).toContain(`filename="${LIMITED}.nzb"`);
	});

	it("names a link minted before titles rode along by the NZB's own name", async () => {
		nzbBody = RAW_NZB;
		const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY });

		expect(res._getHeaders()['Content-Type']).toBe('application/x-nzb; charset=utf-8');
		expect(disposition(res)).toContain('filename="Some.Release.2160p.WEB.nzb"');
		expect(metas(res, 'name')).toEqual(['Some.Release.2160p.WEB']);
	});

	it('still serves a link with neither a title nor a name, named by its token', async () => {
		const id = DS_ID();
		const res = await run({ t: 'get', id, apikey: SPONSOR_KEY });

		expect(res._getHeaders()['Content-Type']).toBe('application/x-nzb; charset=utf-8');
		expect(disposition(res)).toContain(`filename="${id}.nzb"`);
		// The token is not a release name, so the NZB stays without one.
		expect(metas(res, 'name')).toEqual([]);
	});

	it('names a headless NZB, making the head it goes in', async () => {
		nzbBody = HEADLESS_NZB;
		const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title: LIMITED });

		expect(parses(body(res))).toBe(true);
		expect(nameInside(res)).toBe(LIMITED);
		expect(metas(res, 'x-dmm-id')).toEqual([DS_ID()]);
		expect(body(res).match(/<head>/g)).toHaveLength(1);
	});

	it('adds the name ahead of the password the NZB kept, and serves no category', async () => {
		nzbBody = DS_NZB.replace(
			'\t\t<meta type="tag">',
			'\t\t<meta type="category">Movies &gt; HD</meta>\n\t\t<meta type="password">pw&amp;1</meta>\n\t\t<meta type="tag">'
		);
		const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title: LIMITED });

		expect(parses(body(res))).toBe(true);
		expect(body(res).match(/<head>/g)).toHaveLength(1);
		expect(metas(res, 'name')).toEqual([LIMITED]);
		expect(metas(res, 'category')).toEqual([]);
		expect(metas(res, 'password')).toEqual(['pw&amp;1']);
		// Today's sanitizer reads it back as it wrote it, name first.
		expect(sanitizeNzb(body(res)).xml).toContain(
			`<head>\n\t\t<meta type="name">${LIMITED}</meta>\n\t\t<meta type="password">`
		);
	});

	it('escapes a title XML or a replacement string would read as markup', async () => {
		mockRepo.getUsenetCopies = vi.fn().mockResolvedValue(['ah:another-native-id']);
		const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title: AWKWARD });

		expect(res._getStatusCode()).toBe(200);
		expect(parses(body(res))).toBe(true);
		// The downloader's reading and a strict parser's agree on every character.
		expect(nameInside(res)).toBe(escapeText(AWKWARD));
		expect(
			new DOMParser()
				.parseFromString(body(res), 'application/xml')
				.querySelector('meta[type="name"]')?.textContent
		).toBe(AWKWARD);
		// Exactly one id, the real one, and the alternates intact.
		expect(metas(res, 'x-dmm-id')).toEqual([DS_ID()]);
		expect(metas(res, 'x-dmm-alternates')).toEqual([
			encryptReleaseId('ah', 'another-native-id'),
		]);
	});

	it('keeps URLs, keys and tokens out of the name it writes', async () => {
		for (const title of [
			'https://example.invalid/getnzb?r=secret',
			'Some.Release from https://example.invalid/getnzb',
			`Some.Release ${SPONSOR_KEY}`,
			`Some.Release ${DS_ID()}`,
			'Ab1c2d3e4f5g6h7i8j9k0l1m2n3o4p5q6r7s8',
			'1234a1b2c3d4e5a6f7g8h9.mkv', // one indexer's per-download token
		]) {
			const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title });
			expect(res._getHeaders()['Content-Type']).toBe('application/x-nzb; charset=utf-8');
			expect(metas(res, 'name')).toEqual([]);
		}
	});

	it('keeps a hand-edited title from reaching outside the filename', async () => {
		const res = await run({
			t: 'get',
			id: DS_ID(),
			apikey: SPONSOR_KEY,
			title: '../../etc/"x"\r\nSet-Cookie: a=b',
		});

		expect(disposition(res)).not.toMatch(/[\r\n]/);
		expect(disposition(res)).not.toContain('/');
		expect(disposition(res)).toContain('filename="....etcxSet-Cookie a=b.nzb"');
		expect(parses(body(res))).toBe(true);
		expect(metas(res, 'name')).toEqual(['../../etc/"x"Set-Cookie: a=b']);
	});

	// Guards rather than regressions: both held before the name went inside. The
	// takedown check reads the NZB as cleaned, never the link's title.
	describe('takedown', () => {
		afterEach(() => setBlocklistForTests([], []));

		it('still refuses a blocked release whatever title the link gives it', async () => {
			setBlocklistForTests([], ['some.release.2160p.web']);
			nzbBody = RAW_NZB;
			const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title: LIMITED });

			expect(body(res)).toContain('code="300"');
			expect(body(res)).not.toContain(LIMITED);
		});

		it('judges nothing by the title it writes in', async () => {
			setBlocklistForTests([], [LIMITED.toLowerCase()]);
			const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title: LIMITED });

			expect(res._getHeaders()['Content-Type']).toBe('application/x-nzb; charset=utf-8');
			expect(metas(res, 'name')).toEqual([LIMITED]);
		});
	});

	it('serves a title cut through an emoji at the length limit', async () => {
		const title = `${'A'.repeat(199)}🎬 Remux`;
		const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title });

		expect(res._getStatusCode()).toBe(200);
		expect(res._getHeaders()['Content-Type']).toBe('application/x-nzb; charset=utf-8');
		expect(filenameStar(res)).toBe(`${'A'.repeat(199)}.nzb`);
		expect(disposition(res)).toContain(`filename="${'A'.repeat(199)}.nzb"`);
	});

	it('keeps an emoji that fits whole', async () => {
		const title = `${'A'.repeat(198)}🎬 Remux`;
		const res = await run({ t: 'get', id: DS_ID(), apikey: SPONSOR_KEY, title });

		expect(filenameStar(res)).toBe(`${'A'.repeat(198)}🎬.nzb`);
		expect(disposition(res)).toContain(`filename="${'A'.repeat(198)}__.nzb"`);
	});
});

// On 2026-12-14 one client asked for a release DMM could not serve 73 times in
// five minutes, and for another one 42 times while a copy of it had already been
// served. Most of those failed on an upstream's shared grab cap, and each failed
// ask spent one of the sponsor's 250 daily grabs. The replay below is that log's
// timing and order, with the upstream failing each way it can: its shared cap
// spent, a server error, or the release gone.
describe('GET /api/newznab/api repeated grabs of a release that failed', () => {
	const daily = () => peekRateLimitFor(`sponsor:${shortId}`, RATE_LIMIT_CONFIGS.newznabGrabDay);
	const upstreamGets = () => fetchedUrls().filter((url) => url.includes('t=get')).length;
	const start = Date.parse('2026-12-14T09:18:02Z');
	/** Answers as another sponsorship from here on; `daily()` follows it. */
	function asSponsor(id: string) {
		shortId = id;
		mockRepo.getSponsorByDmmApiKey = vi.fn().mockResolvedValue({
			isSponsor: true,
			sources: ['github'],
			shortId: id,
			githubUsername: 'someone',
			keyVersion: 1,
		});
	}

	afterEach(() => {
		vi.useRealTimers();
	});

	async function replay(requests: { second: number; posting: number }[], tokens: string[]) {
		vi.useFakeTimers({ toFake: ['Date'] });
		const answers: MockResponse[] = [];
		for (const { second, posting } of requests) {
			vi.setSystemTime(start + second * 1000);
			answers.push(await run({ t: 'get', id: tokens[posting], apikey: SPONSOR_KEY }));
		}
		return answers;
	}

	const finnish = failedRetries.bursts['retried-alone'];
	const murder = failedRetries.bursts['retried-beside-a-served-copy'];

	it.each([
		['an upstream server error', 4, () => ({ ok: false, status: 503, text: async () => '' })],
		['a release the upstream no longer has', 1, () => textResponse(ERROR_ENVELOPE)],
	])('backs off the upstream and charges no daily grab after %s', async (_, gets, failure) => {
		fetchMock.mockImplementation(async (input: unknown) => {
			const url = String(input);
			if (url.includes('t=get')) return failure();
			return jsonResponse(FIRST_RESPONSE);
		});

		const answers = await replay(finnish, [encryptReleaseId('ds', 'dead-posting')]);

		// Gone: asked once. An upstream error: asked again after 30 s, 1 min and
		// 2 min of backoff, against 65 asks in the recorded five minutes.
		expect(upstreamGets()).toBe(gets);
		expect((await daily()).used).toBe(0);
		// Every answer still says the release failed, so the client moves on.
		for (const answer of answers) {
			expect(body(answer)).toMatch(/<error code="(300|500)"/);
		}
		const retried = answers.find(
			(answer) => answer._getHeaders()['X-DMM-Grab'] === 'failed-recently'
		);
		expect(Number(retried?._getHeaders()['Retry-After'])).toBeGreaterThan(0);
	});

	it("charges nothing while the upstream's shared grab cap is spent, as on 2026-12-14", async () => {
		setIndexers([{ ...INDEXERS[0], grabLimit: { rateLimit: 1, windowSeconds: 86400 } }]);
		const failedBudget = () =>
			peekRateLimitFor(`sponsor:${shortId}`, RATE_LIMIT_CONFIGS.newznabGrabFailedDay);
		// Another sponsor spends the upstream's whole allowance first.
		const owner = shortId;
		asSponsor('Zfirst');
		expect(
			body(await run({ t: 'get', id: encryptReleaseId('ds', 'other'), apikey: SPONSOR_KEY }))
		).toContain('first-article@news');
		asSponsor(owner);
		fetchMock.mockClear();

		const answers = await replay(finnish, [encryptReleaseId('ds', 'capped-posting')]);

		expect(upstreamGets()).toBe(0);
		expect((await daily()).used).toBe(0);
		expect((await failedBudget()).used).toBe(0);
		const outcomes = answers.map((answer) => answer._getHeaders()['X-DMM-Grab']);
		expect(outcomes[0]).toBe('upstream-limit');
		expect(outcomes).toContain('failed-recently');
	});

	it('holds a failure for the sponsor who met it, not for another asking the same release', async () => {
		fetchMock.mockImplementation(async (input: unknown) =>
			String(input).includes('t=get')
				? { ok: false, status: 503, text: async () => '' }
				: jsonResponse(FIRST_RESPONSE)
		);
		const id = encryptReleaseId('ds', 'flaky-posting');
		await run({ t: 'get', id, apikey: SPONSOR_KEY });
		expect((await run({ t: 'get', id, apikey: SPONSOR_KEY }))._getHeaders()['X-DMM-Grab']).toBe(
			'failed-recently'
		);

		asSponsor('Zsomeone-else');
		fetchMock.mockImplementation(async (input: unknown) =>
			String(input).includes('t=get') ? textResponse(RAW_NZB) : jsonResponse(FIRST_RESPONSE)
		);
		const other = await run({ t: 'get', id, apikey: SPONSOR_KEY });
		expect(other._getHeaders()['X-DMM-Grab']).toBe('fetched');
	});

	it('reports the day budget, not the failed-grab one, in the headers of a delivered NZB', async () => {
		const res = await run({
			t: 'get',
			id: encryptReleaseId('ds', 'fine'),
			apikey: SPONSOR_KEY,
		});

		expect(res._getHeaders()['X-DMM-Grab']).toBe('fetched');
		expect(res._getHeaders()['X-RateLimit-Limit']).toBe(
			String(RATE_LIMIT_CONFIGS.newznabGrabDay.rateLimit)
		);
		expect((await daily()).used).toBe(1);
	});

	it('stops a client cycling through different failing releases at the failed-grab budget', async () => {
		fetchMock.mockImplementation(async (input: unknown) =>
			String(input).includes('t=get')
				? { ok: false, status: 503, text: async () => '' }
				: jsonResponse(FIRST_RESPONSE)
		);
		const cap = RATE_LIMIT_CONFIGS.newznabGrabFailedDay.rateLimit;
		vi.useFakeTimers({ toFake: ['Date'] });
		for (let i = 0; i < cap; i++) {
			// Spaced past the burst limit, so only the day budgets are in play.
			vi.setSystemTime(start + i * 5000);
			await run({ t: 'get', id: encryptReleaseId('ds', `dead-${i}`), apikey: SPONSOR_KEY });
		}
		expect(upstreamGets()).toBe(cap);

		vi.setSystemTime(start + cap * 5000);
		const refused = await run({
			t: 'get',
			id: encryptReleaseId('ds', 'one-more'),
			apikey: SPONSOR_KEY,
		});

		expect(upstreamGets()).toBe(cap);
		expect(refused._getStatusCode()).toBe(429);
		expect(refused._getHeaders()['X-DMM-Grab']).toBe('failed-daily');
		expect((await daily()).used).toBe(0);
	});

	it('charges the one grab that delivered an NZB, not the retries of the dead posting beside it', async () => {
		fetchMock.mockImplementation(async (input: unknown) => {
			const url = String(input);
			if (url.includes('t=get')) {
				return url.includes('id=dead-posting')
					? { ok: false, status: 503, text: async () => '' }
					: textResponse(RAW_NZB);
			}
			return jsonResponse(FIRST_RESPONSE);
		});

		const answers = await replay(murder, [
			encryptReleaseId('ds', 'dead-posting'),
			encryptReleaseId('ah', 'working-copy'),
		]);

		// The dead posting is asked at 0 s, then at 90 s (the client paused from 20 s
		// to 90 s) and at 152 s, each after its backoff ran out; the copy once.
		const upstream = murder.map((_, i) => answers[i]._getHeaders()['X-DMM-Grab']);
		expect(upstream.filter((grab) => grab === 'upstream-failed')).toHaveLength(3);
		expect(upstream.filter((grab) => grab === 'fetched')).toHaveLength(1);
		expect(upstreamGets()).toBe(3 + 1);
		expect((await daily()).used).toBe(1);
	});
});

describe('GET /api/newznab/api Spotnet spots', () => {
	const SORREL = 'http://sorrel.invalid:9871/api';
	const SORREL_KEY = 'keyofthespotreader';
	// Real spots of 2026-12-16 (services/spotnet/__fixtures__), made rows the way ingest makes them.
	const spotOf = (title: string) =>
		spotFixture.spots.find((s) => s.title.startsWith(title))! as SpotIn;
	const CHAMPS = spotOf('The.Champs.2026.HDR.2160p');
	const DEXTER = spotOf('Dexter Resurrection S2 Afl 6-7');

	beforeEach(async () => {
		process.env.SPOTNET_NZB_URL = SORREL;
		process.env.SPOTNET_NZB_KEY = SORREL_KEY;
		const dexter = { ...DEXTER, website: 'https://www.imdb.com/title/tt14492934/' };
		const { rows } = await prepareSpots([CHAMPS, dexter]);
		spotTable.rows = rows;
	});
	afterEach(() => {
		delete process.env.SPOTNET_NZB_URL;
		delete process.env.SPOTNET_NZB_KEY;
		spotTable.rows = [];
	});

	it('answers a film search by IMDb id with the spot, next to the upstream results', async () => {
		const res = await run({ t: 'movie', imdbid: 'tt39385923', apikey: SPONSOR_KEY });
		expect(itemTitles(res)).toContain(CHAMPS.title);
		expect(itemTitles(res)).toContain('Some.Release.2160p.WEB');
		expect(body(res)).not.toContain(CHAMPS.messageId);
		expect(body(res)).not.toContain('sorrel');
	});

	it('answers an episode inside a run of episodes, and not another one', async () => {
		const seven = await run({
			t: 'tvsearch',
			imdbid: 'tt14492934',
			season: '2',
			ep: '7',
			apikey: SPONSOR_KEY,
		});
		expect(itemTitles(seven)).toContain(DEXTER.title);
		const eight = await run({
			t: 'tvsearch',
			imdbid: 'tt14492934',
			season: '2',
			ep: '8',
			apikey: SPONSOR_KEY,
		});
		expect(itemTitles(eight)).not.toContain(DEXTER.title);
	});

	it('puts spots in an RSS sync, and leaves them out of a category not asked for', async () => {
		const all = await run({ t: 'search', apikey: SPONSOR_KEY });
		expect(itemTitles(all)).toEqual(expect.arrayContaining([CHAMPS.title, DEXTER.title]));
		const shows = await run({ t: 'search', cat: '5000', apikey: SPONSOR_KEY });
		expect(itemTitles(shows)).toContain(DEXTER.title);
		expect(itemTitles(shows)).not.toContain(CHAMPS.title);
	});

	it('serves no spot while their NZBs cannot be fetched', async () => {
		delete process.env.SPOTNET_NZB_URL;
		const res = await run({ t: 'movie', imdbid: 'tt39385923', apikey: SPONSOR_KEY });
		expect(itemTitles(res)).not.toContain(CHAMPS.title);
	});

	it('grabs a spot from the reader on sorrel by its message id, and stores it', async () => {
		const id = encryptReleaseId('sp', CHAMPS.messageId);
		const res = await run({ t: 'get', id, apikey: SPONSOR_KEY });

		const url = new URL(fetchedUrls()[0]);
		expect(url.origin + url.pathname).toBe(SORREL);
		expect(url.searchParams.get('t')).toBe('get');
		expect(url.searchParams.get('id')).toBe(CHAMPS.messageId);
		expect(url.searchParams.get('apikey')).toBe(SORREL_KEY);
		expect(body(res)).toContain('first-article@news');
		expect(body(res)).not.toContain('sorrel');
		const [prefix, nativeId] = mockPutStored.mock.calls[0];
		expect([prefix, nativeId]).toEqual(['sp', CHAMPS.messageId]);
	});

	it('answers 300 when the spot NZB is gone, and 300 without asking when spots are off', async () => {
		nzbBody = ERROR_ENVELOPE;
		const id = encryptReleaseId('sp', CHAMPS.messageId);
		const gone = await run({ t: 'get', id, apikey: SPONSOR_KEY });
		expect(body(gone)).toContain('<error code="300"');

		vi.clearAllMocks();
		delete process.env.SPOTNET_NZB_URL;
		const off = await run({ t: 'get', id, apikey: SPONSOR_KEY });
		expect(body(off)).toContain('<error code="300"');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

// Rows one indexer answered for Rocketman on 2026-12-15: it files a 1080p release under UHD
// and a 2160p one under HD. An indexer sends only what it files under the category asked for,
// so a client asking for HD alone never got the first.
describe('GET /api/newznab/api HD films an indexer files under UHD', () => {
	const ROCKETMAN: [title: string, categories: string[], size: number][] = [
		[
			'Rocketman.2019.UHD.BluRay.2160p.TrueHD.Atmos.7.1.DV.HEVC.REMUX-FraMeSToR',
			['2000', '2045'],
			69673260000,
		],
		[
			'Rocketman.2019.1080p.UHD.BluRay.DDP7.1.HDR.x265-TDD-AsRequested',
			['2000', '2045'],
			16400390000,
		],
		[
			'Rocketman.2019.2160p.BDRip.AAC.7.1.HDR10.x265.10bit-MarkII',
			['2000', '2045'],
			3277565000,
		],
		[
			'Rocketman.2019.REPACK.2160p.ATVP.PMTP.WEB-DL.DDPA.5.1.H.265-PiRaTeS',
			['2000', '2040'],
			20390404000,
		],
	];
	const MISFILED = 'Rocketman.2019.1080p.UHD.BluRay.DDP7.1.HDR.x265-TDD-AsRequested';
	const askedCats = () =>
		fetchedUrls()
			.filter((u) => u.startsWith(FIRST_HOST))
			.map((u) => new URL(u).searchParams.get('cat'))
			.sort();

	beforeEach(() => {
		fetchMock.mockImplementation(async (input: unknown) => {
			const url = String(input);
			if (!url.startsWith(FIRST_HOST)) return jsonResponse({ item: [] });
			const asked = new URL(url).searchParams.get('cat')?.split(',') ?? [];
			return jsonResponse({
				item: ROCKETMAN.filter(
					([, cats]) =>
						cats.some((c) => asked.includes(c)) ||
						(asked.includes('2045') && cats.join() === '2000')
				).map(([title, cats, size]) => ({
					title,
					guid: `https://first-upstream.invalid/details/${title}`,
					pubDate: 'Tue, 15 Dec 2026 21:57:37 +0000',
					'newznab:attr': [
						{ _name: 'size', _value: String(size) },
						...cats.map((c) => ({ _name: 'category', _value: c })),
					],
					enclosure: { _length: String(size) },
				})),
			});
		});
	});

	it.each(['2040', '2030,2040', '2040,5040'])('lists them for cat=%s, as HD', async (cat) => {
		const res = await run({ t: 'movie', imdbid: 'tt2066051', cat, apikey: SPONSOR_KEY });
		expect(itemTitles(res)).toEqual([MISFILED]);
		expect(body(res)).toContain('<newznab:attr name="category" value="2040"/>');
		expect(body(res)).not.toContain('value="2045"');
	});

	it('asks for them on their own, once, and shares the answer with a UHD search', async () => {
		const query = { t: 'movie', imdbid: 'tt2066051', apikey: SPONSOR_KEY };
		await run({ ...query, cat: '2040' });
		expect(askedCats()).toEqual(['2040', '2045']);
		await run({ ...query, cat: '2040' });
		await run({ ...query, cat: '2045' });
		// Never `2040,2045`: UHD rows would take the places of HD ones on a full page.
		expect(askedCats()).toEqual(['2040', '2045']);
	});

	it('still answers with the HD releases when the UHD search fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const read = mockRepo.getCachedNewznabApiSearch;
		mockRepo.getCachedNewznabApiSearch = vi.fn(async (key: string, ttl?: number) => {
			if (key.includes('cat=2045')) throw new Error('database gone');
			return read(key, ttl);
		});
		ROCKETMAN.push(['Rocketman.2019.1080p.UHD.BluRay.DD+7.1.HDR.x265-MGs', ['2040'], 1.5e10]);
		const res = await run({
			t: 'movie',
			imdbid: 'tt2066051',
			cat: '2040',
			apikey: SPONSOR_KEY,
		});
		ROCKETMAN.pop();
		expect(itemTitles(res)).toEqual(['Rocketman.2019.1080p.UHD.BluRay.DD+7.1.HDR.x265-MGs']);
		expect(mockRepo.getCachedNewznabApiSearch).toHaveBeenCalledWith(
			expect.stringContaining('cat=2045'),
			undefined
		);
	});

	it("leaves an upstream's last allowed request to the HD search", async () => {
		setIndexers([{ ...INDEXERS[0], pacing: { rateLimit: 1, windowSeconds: 3600 } }]);
		const read = mockRepo.getCachedNewznabApiSearch;
		mockRepo.getCachedNewznabApiSearch = vi.fn(async (key: string, ttl?: number) => {
			if (key.includes('cat=2040')) await new Promise((r) => setTimeout(r, 30));
			return read(key, ttl);
		});
		await run({ t: 'movie', imdbid: 'tt2066051', cat: '2040', apikey: SPONSOR_KEY });
		expect(askedCats()).toEqual(['2040']);
	});

	it('goes by the resolution in the title, not by the labels beside it', async () => {
		const extra: typeof ROCKETMAN = [
			['Rocketman.2019.720p.BluRay.x264-SPARKS', ['2000'], 7e9],
			['Rocketman.2019.1440p.WEB-DL.x265-GRP', ['2045'], 9e9],
			['Rocketman.2019.BluRay.x265-GRP', ['2045'], 9e9],
		];
		ROCKETMAN.push(...extra);
		const res = await run({
			t: 'movie',
			imdbid: 'tt2066051',
			cat: '2040',
			apikey: SPONSOR_KEY,
		});
		ROCKETMAN.splice(-extra.length);
		// 1440p is HD in both feeds, which have no category between HD and UHD.
		expect(itemTitles(res).sort()).toEqual([MISFILED, extra[0][0], extra[1][0]].sort());
	});

	it.each([
		['a client that takes UHD too', { t: 'movie', imdbid: 'tt2066051', cat: '2040,2045' }],
		['one asking for every film', { t: 'movie', imdbid: 'tt2066051', cat: '2000' }],
		['an RSS sync', { t: 'movie', cat: '2040' }],
		['shows, where no HD release was missing', { t: 'tvsearch', tvdbid: '81189', cat: '5040' }],
	])('makes no extra search for %s', async (_who, query) => {
		await run({ ...query, apikey: SPONSOR_KEY } as Record<string, string>);
		expect(askedCats()).toEqual([query.cat]);
	});
});
