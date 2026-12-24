import handler from '@/pages/api/torznab/[...route]';
import { repository } from '@/services/repository';
import { _resetSharedAnswersForTest } from '@/services/sharedAnswers';
import { resetBlocklistForTests, setBlocklistForTests } from '@/services/takedown/blocklist';
import {
	audiobookCapsXml,
	audiobookQuery,
	isAudiobookRequest,
	postDate,
	releaseTitle,
} from '@/services/torznab/audiobooks';
import { CACHED_SEEDERS, UNCACHED_SEEDERS } from '@/services/torznab/search';
import apps from '@/test/fixtures/torznab/arr-apps-merged-caps-2026-12-21.json';
import clients from '@/test/fixtures/torznab/audiobook-clients-2026-12-21.json';
import { createMockRequest, createMockResponse, MockResponse } from '@/test/utils/api';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// As in the main Torznab suite: the real `checkRateLimitFor`, the IP wrapper stubbed.
vi.mock('@/services/rateLimit/withRateLimit', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/rateLimit/withRateLimit')>();
	return { ...actual, withIpRateLimit: (wrapped: unknown) => wrapped };
});
vi.mock('@/services/repository');
vi.mock('ioredis', async () => ({
	default: (await import('@/test/utils/fakeIoredis')).FakeIoredis,
}));

const queryRaw = vi.fn();
vi.mock('@/utils/prisma', () => ({ prisma: { $queryRaw: (...a: unknown[]) => queryRaw(...a) } }));
const getBlocked = vi.fn();
vi.mock('@/services/database/takedown', () => ({
	TakedownService: class {
		getBlocked = getBlocked;
	},
}));

const mockRepo = vi.mocked(repository);
const SPONSOR_KEY = 'b'.repeat(64);
const TRACKER = 'udp://tracker.opentrackr.org:1337/announce';

/** The real Project Hail Mary posts' columns, as the search query returns them. */
const row = (
	id: number,
	btih: string,
	{
		cachedTb = 0,
		cachedPm = 0,
		published = '2021-05-04',
		title = 'Project Hail Mary - Andy Weir',
	} = {}
) => ({
	id,
	btih,
	title,
	authors: 'Andy Weir',
	narrators: 'Ray Porter',
	format: 'MP3',
	bitrate: '128 Kbps',
	language: 'English',
	published,
	size: BigInt(926374953),
	fileCount: 31,
	trackers: TRACKER,
	cachedTb,
	cachedPm,
	checkedAt: new Date('2026-12-20T15:32:52Z'),
});

let testIp: string;

async function run(
	query: Record<string, string>,
	route: string[] = ['audiobooks', 'api']
): Promise<MockResponse> {
	const req = createMockRequest({
		method: 'GET',
		query: { route, ...query },
		headers: { 'x-real-ip': testIp },
		url: `/api/torznab/${route.join('/')}`,
	});
	const res = createMockResponse();
	await handler(req as never, res as never);
	return res;
}

const body = (res: MockResponse) => String(res._getData());
const attr = (xml: string, name: string) =>
	[...xml.matchAll(new RegExp(`<torznab:attr name="${name}" value="([^"]*)"/>`, 'g'))].map(
		(m) => m[1]
	);
const sql = (call: unknown[]) => {
	const q = call[0] as { strings: string[]; values: unknown[] };
	return { text: q.strings.join('?'), values: q.values };
};

beforeAll(() => {
	delete process.env.REDIS_URL;
	delete process.env.RATE_LIMIT_WHITELIST_IPS;
});

beforeEach(() => {
	_resetSharedAnswersForTest();
	vi.clearAllMocks();
	queryRaw.mockReset();
	setBlocklistForTests([]);
	testIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
	mockRepo.getCachedRdNames = vi.fn().mockResolvedValue(new Map());
	mockRepo.filterCachedHashesAd = vi.fn().mockResolvedValue(new Set());
	mockRepo.filterCachedHashesDl = vi.fn().mockResolvedValue(new Set());
	mockRepo.getSponsorProviderKey = vi.fn().mockResolvedValue(null);
	mockRepo.getSponsorByDmmApiKey = vi.fn().mockResolvedValue({
		isSponsor: true,
		sources: ['github'],
		shortId: `A${Math.random().toString(36).slice(2, 8)}`,
		githubUsername: 'someone',
		keyVersion: 1,
	});
});

describe('the audiobook feed answers what its clients send', () => {
	const sent = clients.requests.map((r) => r.query as unknown as Record<string, string>);

	it('serves its own caps, without a key', async () => {
		const res = await run(sent.find((q) => q.t === 'caps')!);
		expect(body(res)).toBe(audiobookCapsXml());
		expect(body(res)).toContain('<subcat id="3030" name="Audio/Audiobook"/>');
		expect(body(res)).toContain(
			'<book-search available="yes" supportedParams="q,title,author"/>'
		);
		expect(mockRepo.getSponsorByDmmApiKey).not.toHaveBeenCalled();
	});

	it("answers Prowlarr's Test, which names nothing, with the newest posts", async () => {
		queryRaw.mockResolvedValue([row(207271, 'f'.repeat(40), { cachedPm: 1 })]);
		const test = sent.find((q) => q.t === 'search' && !q.q)!;
		const res = await run({ ...test, apikey: SPONSOR_KEY });
		expect(body(res)).toContain('<item>');
		expect(sql(queryRaw.mock.calls[0]).text).toContain('ORDER BY a.id DESC');
	});

	it('searches by q, and by author and title for a book search', async () => {
		for (const query of sent.filter((q) => q.q || q.title)) {
			queryRaw.mockReset();
			queryRaw.mockResolvedValue([row(106629, 'a'.repeat(40), { cachedTb: 1 })]);
			const res = await run({ ...query, apikey: SPONSOR_KEY });
			expect(body(res), JSON.stringify(query)).toContain(
				'<title>Project Hail Mary - Andy Weir [MP3 128 Kbps]</title>'
			);
			const keyword = sql(queryRaw.mock.calls[0]).values[0] as string;
			for (const word of ['+Project*', '+Hail*', '+Mary*']) expect(keyword).toContain(word);
			if (query.author) expect(keyword).toContain('+Weir*');
		}
	});

	it('hands out the magnet with its trackers, the audiobook categories and the post date', async () => {
		queryRaw.mockResolvedValue([row(106629, 'a'.repeat(40), { cachedTb: 1 })]);
		const xml = body(await run({ t: 'search', q: 'Project Hail Mary', apikey: SPONSOR_KEY }));
		expect(attr(xml, 'magneturl')[0]).toContain(`&amp;tr=${encodeURIComponent(TRACKER)}`);
		expect(attr(xml, 'category')).toEqual(['3000', '3030']);
		expect(xml).toContain('<pubDate>Tue, 04 May 2021 00:00:00 GMT</pubDate>');
		expect(xml).toContain('<size>926374953</size>');
		expect(attr(xml, 'cachedon')).toEqual(['tb']);
	});
});

describe('the cache signal', () => {
	it('reports a book cached on either service as seeded, and one on neither as barely', async () => {
		queryRaw.mockResolvedValue([
			row(1, '1'.repeat(40), { cachedPm: 1 }),
			row(2, '2'.repeat(40)),
		]);
		const xml = body(await run({ t: 'search', q: 'Project Hail Mary', apikey: SPONSOR_KEY }));
		expect(attr(xml, 'seeders')).toEqual([String(CACHED_SEEDERS), String(UNCACHED_SEEDERS)]);
	});

	it('scopes it to the service the path names', async () => {
		queryRaw.mockResolvedValue([row(1, '1'.repeat(40), { cachedPm: 1 })]);
		const tb = body(
			await run({ t: 'search', q: 'Project Hail Mary', apikey: SPONSOR_KEY }, [
				'audiobooks',
				'tb',
				'api',
			])
		);
		expect(attr(tb, 'seeders')).toEqual([String(UNCACHED_SEEDERS)]);
	});

	it('reads the TorBox and Premiumize flags of the torrent, not only of the post', async () => {
		queryRaw.mockResolvedValue([]);
		await run({ t: 'search', q: 'Project Hail Mary', apikey: SPONSOR_KEY }, [
			'audiobooks',
			'pm',
			'cached',
			'api',
		]);
		const text = sql(queryRaw.mock.calls[0]).text.replace(/\s+/g, ' ');
		const latest =
			'COALESCE((SELECT h.cachedPm FROM AudioBook h WHERE h.btih = a.btih ORDER BY h.checkedAt IS NULL, h.checkedAt DESC, h.id DESC LIMIT 1), FALSE)';
		expect(text).toContain(`${latest} AS cachedPm`);
		expect(text).toContain(`AND (${latest})`);
	});

	it('asks the database for cached books only on a cached path', async () => {
		queryRaw.mockResolvedValue([]);
		await run({ t: 'search', q: 'Project Hail Mary', apikey: SPONSOR_KEY }, [
			'audiobooks',
			'pm',
			'cached',
			'api',
		]);
		expect(sql(queryRaw.mock.calls[0]).text).toContain('AND (COALESCE');
		queryRaw.mockClear();
		await run({ t: 'search', q: 'Project Hail Mary', apikey: SPONSOR_KEY });
		expect(sql(queryRaw.mock.calls[0]).text).not.toContain('AND (COALESCE');
	});

	it("reads Real-Debrid's holdings from DMM's record, in the query on a cached path", async () => {
		queryRaw.mockResolvedValue([row(1, '1'.repeat(40)), row(2, '2'.repeat(40))]);
		mockRepo.getCachedRdNames = vi
			.fn()
			.mockResolvedValue(
				new Map([['2'.repeat(40), { filename: 'x.m4b', originalFilename: 'x.m4b' }]])
			);
		const xml = body(
			await run({ t: 'search', cat: '3030', apikey: SPONSOR_KEY }, ['rd', 'cached', 'api'])
		);
		expect(sql(queryRaw.mock.calls[0]).text).toContain(
			'FROM Available v WHERE v.hash = a.btih'
		);
		expect(attr(xml, 'infohash')).toEqual(['2'.repeat(40)]);
		expect(attr(xml, 'cachedon')).toEqual(['rd']);
		expect(attr(xml, 'seeders')).toEqual([String(CACHED_SEEDERS)]);
	});
});

describe('paging and filtering', () => {
	it("keeps a repost's cached flag when the post listed first has not been checked yet", async () => {
		// 207271 was synced after the daily check reached 207270, the same torrent.
		queryRaw.mockResolvedValue([
			row(207271, 'b'.repeat(40), { title: 'Disbelief - Will Gervais' }),
			row(207270, 'b'.repeat(40), { title: 'Disbelief - Will Gervais', cachedTb: 1 }),
		]);
		const xml = body(
			await run({ t: 'search', apikey: SPONSOR_KEY }, ['audiobooks', 'tb', 'api'])
		);
		expect(attr(xml, 'seeders')).toEqual([String(CACHED_SEEDERS)]);
		expect(attr(xml, 'cachedon')).toEqual(['tb']);
	});

	it('lists a torrent once when two posts share it', async () => {
		// 207270 and 207271 are one torrent posted twice (real rows, 2026-12-21).
		queryRaw.mockResolvedValue([
			row(207271, 'b'.repeat(40), { title: 'Disbelief - Will Gervais' }),
			row(207270, 'b'.repeat(40), { title: 'Disbelief - Will Gervais' }),
			row(106629, 'a'.repeat(40)),
		]);
		const xml = body(await run({ t: 'search', apikey: SPONSOR_KEY }));
		expect(attr(xml, 'infohash')).toEqual(['b'.repeat(40), 'a'.repeat(40)]);
		expect(xml).toContain('<torznab:response offset="0" total="2"/>');
	});

	it('serves a full page to a client that names no limit, as Prowlarr does', async () => {
		queryRaw.mockResolvedValue(
			Array.from({ length: 25 }, (_, i) => row(1000 - i, i.toString(16).padStart(40, '0')))
		);
		const xml = body(await run({ t: 'search', extended: '1', apikey: SPONSOR_KEY }));
		expect(attr(xml, 'infohash')).toHaveLength(25);
		expect(audiobookCapsXml()).toContain('default="100"');
	});

	it('pages by offset and limit over the whole ranked set', async () => {
		queryRaw.mockResolvedValue(
			Array.from({ length: 25 }, (_, i) => row(1000 - i, i.toString(16).padStart(40, '0')))
		);
		const xml = body(
			await run({
				t: 'search',
				q: 'Hail Mary',
				limit: '10',
				offset: '20',
				apikey: SPONSOR_KEY,
			})
		);
		expect(attr(xml, 'infohash')).toHaveLength(5);
		expect(xml).toContain('<torznab:response offset="20" total="25"/>');
	});

	it('answers a category it does not carry with nothing, without a query', async () => {
		const xml = body(await run({ t: 'search', q: 'Dune', cat: '2000', apikey: SPONSOR_KEY }));
		expect(xml).not.toContain('<item>');
		expect(queryRaw).not.toHaveBeenCalled();
	});

	it('matches nothing for a title asked for by an id, rather than the newest posts', async () => {
		const ids: Record<string, string>[] = [
			{ imdbid: '0111161' },
			{ tvdbid: '81189' },
			{ isbn: '9780593135211' },
		];
		for (const id of ids) {
			const xml = body(
				await run({ t: 'search', cat: '3030', ...id, apikey: SPONSOR_KEY }, ['api'])
			);
			expect(xml, JSON.stringify(id)).not.toContain('<item>');
		}
		expect(queryRaw).not.toHaveBeenCalled();
	});

	it('matches nothing for a query the index holds no word of, rather than the newest posts', async () => {
		const xml = body(await run({ t: 'search', q: 'ab', apikey: SPONSOR_KEY }));
		expect(xml).not.toContain('<item>');
		expect(queryRaw).not.toHaveBeenCalled();
	});
});

describe('refusals', () => {
	it('refuses an unknown, misplaced or repeated segment', async () => {
		for (const route of [
			['audiobooks', 'realdebrid', 'api'],
			['audiobooks', 'cached', 'tb', 'api'],
			['audiobooks', 'tb', 'tb', 'api'],
		]) {
			expect(body(await run({ t: 'caps' }, route)), route.join('/')).toContain('code="202"');
		}
	});

	it('refuses the film and TV searches it has no answer for', async () => {
		for (const t of ['movie', 'tvsearch', 'music']) {
			expect(body(await run({ t, q: 'Dune', apikey: SPONSOR_KEY }))).toContain('code="202"');
		}
	});

	it('still needs a live sponsorship', async () => {
		mockRepo.getSponsorByDmmApiKey = vi.fn().mockResolvedValue(null);
		expect(body(await run({ t: 'search', q: 'Dune', apikey: SPONSOR_KEY }))).toContain(
			'code="100"'
		);
		expect(queryRaw).not.toHaveBeenCalled();
	});

	it('says why it answers nothing while a cold replica has no takedown list', async () => {
		resetBlocklistForTests();
		getBlocked.mockRejectedValue(new Error("Can't reach database server"));
		const res = await run({ t: 'search', apikey: SPONSOR_KEY });
		expect(res._getStatusCode()).toBe(200);
		expect(body(res)).toContain('code="900"');
		expect(body(res)).toContain('takedown list');
		expect(queryRaw).not.toHaveBeenCalled();
	});
});

describe('on the main feed', () => {
	it('advertises book search and the audiobook categories beside films and TV', async () => {
		const xml = body(await run({ t: 'caps' }, ['tb', 'api']));
		expect(xml).toContain('<category id="2000" name="Movies">');
		expect(xml).toContain('<category id="5000" name="TV">');
		expect(xml).toContain('<subcat id="3030" name="Audio/Audiobook"/>');
		expect(xml).toContain('<book-search available="yes" supportedParams="q,title,author"/>');
	});

	it('answers what book clients send there with audiobooks', async () => {
		const sent = clients.requests.map((r) => r.query as unknown as Record<string, string>);
		for (const query of sent.filter((q) => q.cat)) {
			queryRaw.mockReset();
			queryRaw.mockResolvedValue([row(106629, 'a'.repeat(40), { cachedTb: 1 })]);
			const xml = body(await run({ ...query, apikey: SPONSOR_KEY }, ['tb', 'api']));
			expect(xml, JSON.stringify(query)).toContain(
				'<title>Project Hail Mary - Andy Weir [MP3 128 Kbps]</title>'
			);
			expect(attr(xml, 'seeders'), JSON.stringify(query)).toEqual([String(CACHED_SEEDERS)]);
		}
		// TorBox's mark is the scraper's, so no TorBox key is needed for it.
		expect(mockRepo.getSponsorProviderKey).not.toHaveBeenCalled();
	});

	it('serves a full page of the newest audiobooks to an audiobook sync', async () => {
		queryRaw.mockResolvedValue(
			Array.from({ length: 25 }, (_, i) => row(1000 - i, i.toString(16).padStart(40, '0')))
		);
		const xml = body(await run({ t: 'search', cat: '3030', apikey: SPONSOR_KEY }, ['api']));
		expect(attr(xml, 'infohash')).toHaveLength(25);
		expect(sql(queryRaw.mock.calls[0]).text).toContain('ORDER BY a.id DESC');
	});

	it('counts only Real-Debrid and AllDebrid on the plain feed, as for films and TV', async () => {
		queryRaw.mockResolvedValue([row(1, '1'.repeat(40), { cachedTb: 1, cachedPm: 1 })]);
		const xml = body(await run({ t: 'search', cat: '3030', apikey: SPONSOR_KEY }, ['api']));
		expect(attr(xml, 'seeders')).toEqual([String(UNCACHED_SEEDERS)]);
		queryRaw.mockClear();
		await run({ t: 'search', cat: '3030', apikey: SPONSOR_KEY }, ['cached', 'api']);
		const text = sql(queryRaw.mock.calls[0]).text;
		expect(text).toContain('FROM Available v');
		expect(text).toContain('FROM AvailableAd v');
		expect(text).not.toMatch(/(\(| OR )COALESCE\(\(SELECT h\.cached/);
	});

	it('marks nothing cached on Offcloud, which no record covers', async () => {
		queryRaw.mockResolvedValue([row(1, '1'.repeat(40), { cachedTb: 1, cachedPm: 1 })]);
		const xml = body(
			await run({ t: 'book', title: 'Project Hail Mary', apikey: SPONSOR_KEY }, ['oc', 'api'])
		);
		expect(attr(xml, 'seeders')).toEqual([String(UNCACHED_SEEDERS)]);
		queryRaw.mockClear();
		const cached = body(
			await run({ t: 'book', title: 'Project Hail Mary', apikey: SPONSOR_KEY }, [
				'oc',
				'cached',
				'api',
			])
		);
		expect(cached).not.toContain('<item>');
		expect(sql(queryRaw.mock.calls[0]).text).toContain('AND FALSE');
	});
});

describe('helpers', () => {
	it('routes what Prowlarr sent for each app it syncs to where it belongs', () => {
		// Lidarr's album searches arrive as audiobook searches: Prowlarr syncs the
		// indexer to it for Audio/Audiobook and sends `cat=3030,3000` either way.
		for (const { client, routedTo, query } of apps.requests) {
			const asked = query as unknown as Record<string, string>;
			expect(isAudiobookRequest(asked.t, asked), client).toBe(routedTo === 'audiobooks');
		}
	});

	it('tells an audiobook request on the main feed from a film or TV one', () => {
		expect(isAudiobookRequest('book', {})).toBe(true);
		expect(isAudiobookRequest('search', { cat: '3030' })).toBe(true);
		expect(isAudiobookRequest('search', { cat: '3030,3000' })).toBe(true);
		expect(isAudiobookRequest('search', { cat: '3000' })).toBe(true);
		// Prowlarr's Test and an *arr sync that names no category stay the main feed's.
		expect(isAudiobookRequest('search', { extended: '1' })).toBe(false);
		expect(isAudiobookRequest('search', { cat: '2000,3030' })).toBe(false);
		expect(isAudiobookRequest('search', { cat: '3030,5040' })).toBe(false);
		expect(isAudiobookRequest('search', { cat: '3010' })).toBe(false);
		expect(isAudiobookRequest('search', { cat: '7020' })).toBe(false);
		// Readarr and Lidarr added without Prowlarr send their own category lists.
		expect(isAudiobookRequest('search', { cat: '3030,7000,7020' })).toBe(true);
		expect(isAudiobookRequest('search', { cat: '3000,3010,3030,3040' })).toBe(true);
		expect(isAudiobookRequest('movie', { cat: '3030' })).toBe(false);
		expect(isAudiobookRequest('tvsearch', { cat: '5000' })).toBe(false);
	});

	it('names the format and bitrate, which Readarr reads the quality from', () => {
		const book = { title: 'Project Hail Mary - Andy Weir', format: 'M4B', bitrate: '' };
		expect(releaseTitle(book)).toBe('Project Hail Mary - Andy Weir [M4B]');
		expect(releaseTitle({ ...book, bitrate: '128 Kbps' })).toBe(
			'Project Hail Mary - Andy Weir [M4B 128 Kbps]'
		);
		expect(releaseTitle({ ...book, format: '' })).toBe('Project Hail Mary - Andy Weir');
	});

	it('dates a post from its day, with the weekday Prowlarr checks', () => {
		// Prowlarr drops an item whose weekday does not match its date.
		expect(postDate('2026-12-20')).toBe('Sun, 20 Dec 2026 00:00:00 GMT');
		expect(postDate('')).toBe('Thu, 01 Jan 1970 00:00:00 GMT');
	});

	it('joins a book search into one query', () => {
		expect(audiobookQuery('book', { author: 'Andy Weir', title: 'Project Hail Mary' })).toEqual(
			{
				text: 'Project Hail Mary Andy Weir',
				titleText: 'Project Hail Mary Andy Weir',
			}
		);
		expect(audiobookQuery('search', { title: 'ignored' })).toBeNull();
	});
});
