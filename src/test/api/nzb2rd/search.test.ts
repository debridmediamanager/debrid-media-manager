import handler from '@/pages/api/nzb2rd/search';
import { splitEasynewsPath, toResults } from '@/services/easynews';
import { searchUsenet } from '@/services/nzb2rd';
import { repository } from '@/services/repository';
import { resolveTvdbId } from '@/services/tvdbLookup';
import bearUsenetTab from '@/test/fixtures/easynews/nzb2rd-search-cocaine-bear-2023-2026-11-08.json';
import bearEasynews from '@/test/fixtures/easynews/search-cocaine-bear-2023-2026-10-25.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/tvdbLookup', () => ({ resolveTvdbId: vi.fn() }));
vi.mock('@/services/nzb2rd', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/nzb2rd')>();
	return {
		...actual,
		searchUsenet: vi.fn(),
		loadIndexers: async () => [
			{
				prefix: 'ds',
				name: 'Indexer 1',
				url: 'https://indexer.test/api',
				apiKey: 'test-key',
			},
		],
	};
});

const mockRepository = vi.mocked(repository);
const mockSearch = vi.mocked(searchUsenet);
const mockResolveTvdbId = vi.mocked(resolveTvdbId);

const RESULTS = [{ id: 'a', title: 'Some.Release.1080p', size: 100 }];
const CACHED = [{ id: 'b', title: 'Cached.Release.1080p', size: 200 }];

const run = async (query: Record<string, string>) => {
	const req = createMockRequest({ method: 'GET', query });
	const res = createMockResponse();
	await handler(req as any, res as any);
	return res;
};

beforeEach(() => {
	vi.clearAllMocks();
	mockRepository.getCachedNzbSearch = vi.fn().mockResolvedValue(null);
	mockRepository.setCachedNzbSearch = vi.fn().mockResolvedValue(undefined);
	mockRepository.getEasynewsNzbs = vi.fn().mockResolvedValue([]);
	mockResolveTvdbId.mockResolvedValue(undefined);
});

// What DMM's searches recorded is how a send finds a release's other postings.
describe('GET /api/nzb2rd/search other postings', () => {
	const title = 'Some.Release.1080p';
	const FOLDED = [{ id: 'ds:a', title, size: 100, alternates: ['ah:b'] }];

	beforeEach(() => {
		vi.stubEnv('NEWZNAB_URL', 'https://indexer1.example/api');
		vi.stubEnv('NEWZNAB_URL_2', 'https://api.indexer2.example/api');
		vi.stubEnv('NEWZNAB_API_KEY', 'ds-key');
		vi.stubEnv('NEWZNAB_API_KEY_2', 'ah-key');
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it('records them from a fresh answer', async () => {
		mockSearch.mockResolvedValue(FOLDED);

		await run({ imdbId: 'tt1418646' });

		expect(mockRepository.recordUsenetCopies).toHaveBeenCalledWith(
			new Map([
				['ds:a', ['ah:b']],
				['ah:b', ['ds:a']],
			])
		);
	});

	// Cocaine Bear (2023): the Usenet tab's live answer on 2026-11-08, and every
	// result of the Easynews search of 2026-10-25 listed the way a Send to zurg lists
	// it (services/easynewsNzbLibrary). Most Easynews files carry the exact name of an
	// indexer release, so either is the other's copy.
	describe('with the Easynews releases sent to zurg for the title', () => {
		const sent = toResults(bearEasynews.data as never, {
			title: 'Cocaine Bear',
			year: '2023',
		}).map((result) => {
			const { hash, name } = splitEasynewsPath(result.path);
			return { id: `en:${hash}`, title: name, size: result.size };
		});
		const KNIVES = [
			'ds:15e6a3b4afa1ce7f0865d6e2e141b525a42ada1f',
			'ds:bd4fdc79361acb5445d224efdf03d3a9a8cfd745',
		];
		const KNIVES_EN = 'en:89ff287df86f44f6eb11b991b2a8666c07bd3d560568b';

		const recorded = async () => {
			mockSearch.mockResolvedValue(bearUsenetTab.results);
			mockRepository.getEasynewsNzbs = vi.fn().mockResolvedValue(sent);
			await run({ imdbId: 'tt14209916' });
			return vi.mocked(mockRepository.recordUsenetCopies).mock.calls[0][0];
		};

		it('records each as a copy of the indexer postings of its name, and the other way round', async () => {
			const copies = await recorded();

			expect(copies.get(KNIVES[0])).toEqual([KNIVES[1], KNIVES_EN]);
			expect(copies.get(KNIVES[1])).toEqual([KNIVES[0], KNIVES_EN]);
			expect(copies.get(KNIVES_EN)).toEqual(KNIVES);
			// Named "Cocaine Bear 2023 720p BluRay x264 DTS-FGT" on Easynews and with
			// dots on the indexer: one release.
			expect(copies.get('ds:8ff81669d55dccdfa08d66e3a697ff1019fc1824')).toEqual([
				'en:d414aeacbab4b4ef284483210e71cdb107d52c25ff940',
			]);
			// No indexer lists this file's name, so it has no copy to fall back to.
			const loner = 'en:7c7de95aedfae247eace80c51699bade043d9febb7823';
			expect(sent.map((r) => r.id)).toContain(loner);
			expect(copies.has(loner)).toBe(false);
		});
	});

	it('records nothing from a cached one', async () => {
		mockRepository.getCachedNzbSearch = vi
			.fn()
			.mockResolvedValue({ results: FOLDED, isFresh: true, updatedAt: new Date() });

		await run({ imdbId: 'tt1418646' });

		expect(mockSearch).not.toHaveBeenCalled();
		expect(mockRepository.recordUsenetCopies).not.toHaveBeenCalled();
	});
});

describe('GET /api/nzb2rd/search caching', () => {
	it('calls the indexer on a cold cache and stores the result', async () => {
		mockSearch.mockResolvedValue(RESULTS);

		const res = await run({ imdbId: 'tt1418646' });

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ results: RESULTS, cached: false });
		expect(mockSearch).toHaveBeenCalledTimes(1);
		expect(mockRepository.setCachedNzbSearch).toHaveBeenCalledWith(
			'tt1418646',
			undefined,
			RESULTS
		);
	});

	// The whole point: the indexer meters API calls against one shared account.
	it('serves a fresh entry without touching the indexer', async () => {
		mockRepository.getCachedNzbSearch = vi
			.fn()
			.mockResolvedValue({ results: CACHED, updatedAt: new Date(), isFresh: true });

		const res = await run({ imdbId: 'tt1418646' });

		expect(res.json).toHaveBeenCalledWith({ results: CACHED, cached: true });
		expect(mockSearch).not.toHaveBeenCalled();
		expect(mockRepository.setCachedNzbSearch).not.toHaveBeenCalled();
	});

	it('refetches once the entry is past its TTL', async () => {
		mockRepository.getCachedNzbSearch = vi
			.fn()
			.mockResolvedValue({ results: CACHED, updatedAt: new Date(0), isFresh: false });
		mockSearch.mockResolvedValue(RESULTS);

		const res = await run({ imdbId: 'tt1418646' });

		expect(mockSearch).toHaveBeenCalledTimes(1);
		expect(res.json).toHaveBeenCalledWith({ results: RESULTS, cached: false });
	});

	it('falls back to a stale entry when the indexer is down', async () => {
		mockRepository.getCachedNzbSearch = vi
			.fn()
			.mockResolvedValue({ results: CACHED, updatedAt: new Date(0), isFresh: false });
		mockSearch.mockRejectedValue(new Error('indexer returned 429'));

		const res = await run({ imdbId: 'tt1418646' });

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ results: CACHED, cached: true, stale: true });
	});

	it('still fails when the indexer is down and nothing was ever cached', async () => {
		mockSearch.mockRejectedValue(new Error('indexer returned 429'));

		const res = await run({ imdbId: 'tt1418646' });

		expect(res.status).toHaveBeenCalledWith(502);
	});

	it('caches a show season under its own key', async () => {
		mockSearch.mockResolvedValue(RESULTS);

		await run({ imdbId: 'tt0944947', seasonNum: '2' });

		expect(mockRepository.getCachedNzbSearch).toHaveBeenCalledWith('tt0944947', 2);
		expect(mockRepository.setCachedNzbSearch).toHaveBeenCalledWith('tt0944947', 2, RESULTS);
	});

	it('survives a cache read failure by going to the indexer', async () => {
		mockRepository.getCachedNzbSearch = vi.fn().mockRejectedValue(new Error('db down'));
		mockSearch.mockResolvedValue(RESULTS);

		const res = await run({ imdbId: 'tt1418646' });

		expect(res.json).toHaveBeenCalledWith({ results: RESULTS, cached: false });
	});

	it('rejects a bad imdb id before spending anything', async () => {
		const res = await run({ imdbId: 'nope' });

		expect(res.status).toHaveBeenCalledWith(400);
		expect(mockSearch).not.toHaveBeenCalled();
		expect(mockRepository.getCachedNzbSearch).not.toHaveBeenCalled();
	});
});

describe('GET /api/nzb2rd/search TVDB keying', () => {
	// Without this the episode query goes out on the IMDb id, which the indexer
	// cannot match for a show that premiered recently — the season comes back
	// empty even though the releases are there.
	it('resolves a TVDB id for a season and hands it to the search', async () => {
		mockResolveTvdbId.mockResolvedValue(465664);
		mockSearch.mockResolvedValue(RESULTS);

		await run({ imdbId: 'tt27497393', seasonNum: '1', title: 'Stuart Fails' });

		expect(mockResolveTvdbId).toHaveBeenCalledWith('tt27497393');
		expect(mockSearch).toHaveBeenCalledWith({
			imdbId: 'tt27497393',
			seasonNum: 1,
			title: 'Stuart Fails',
			tvdbId: 465664,
		});
	});

	it('does not look one up for a movie', async () => {
		mockSearch.mockResolvedValue(RESULTS);

		await run({ imdbId: 'tt1418646' });

		expect(mockResolveTvdbId).not.toHaveBeenCalled();
		expect(mockSearch).toHaveBeenCalledWith({
			imdbId: 'tt1418646',
			seasonNum: undefined,
			title: undefined,
			tvdbId: undefined,
		});
	});

	it('searches on the imdb id anyway when no TVDB id can be resolved', async () => {
		mockResolveTvdbId.mockResolvedValue(undefined);
		mockSearch.mockResolvedValue(RESULTS);

		const res = await run({ imdbId: 'tt0944947', seasonNum: '2', title: 'Show' });

		expect(mockSearch).toHaveBeenCalledWith(
			expect.objectContaining({ imdbId: 'tt0944947', tvdbId: undefined })
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('serves a fresh cache entry without paying for the lookup', async () => {
		mockRepository.getCachedNzbSearch = vi
			.fn()
			.mockResolvedValue({ results: CACHED, updatedAt: new Date(), isFresh: true });

		await run({ imdbId: 'tt27497393', seasonNum: '1', title: 'Stuart Fails' });

		expect(mockResolveTvdbId).not.toHaveBeenCalled();
		expect(mockSearch).not.toHaveBeenCalled();
	});
});

describe('GET /api/nzb2rd/search with Easynews releases visitors sent to zurg', () => {
	const EN = {
		id: 'en:087f6a3ae880ec5d81efc65e065067ec084adc52df8a5',
		title: 'severance.s02e04.1080p.web.h264-successfulcrab',
		size: 4118243999,
	};

	it('lists them after the indexers, for that season only, and caches only the indexers', async () => {
		mockSearch.mockResolvedValue(RESULTS);
		mockRepository.getEasynewsNzbs = vi.fn().mockResolvedValue([EN]);

		const res = await run({ imdbId: 'tt11280740', seasonNum: '2' });

		expect(mockRepository.getEasynewsNzbs).toHaveBeenCalledWith('tt11280740', 2);
		expect(res.json).toHaveBeenCalledWith({ results: [...RESULTS, EN], cached: false });
		expect(mockRepository.setCachedNzbSearch).toHaveBeenCalledWith('tt11280740', 2, RESULTS);
	});

	it('adds them to a cached answer too, minus one an indexer lists by the same name', async () => {
		mockRepository.getCachedNzbSearch = vi.fn().mockResolvedValue({
			results: [
				{ id: 'ds:1', title: 'Severance.S02E04.1080p.WEB.H264-SuccessfulCrab', size: 1 },
			],
			isFresh: true,
		});
		mockRepository.getEasynewsNzbs = vi.fn().mockResolvedValue([EN]);

		const res = await run({ imdbId: 'tt11280740', seasonNum: '2' });

		expect(
			vi.mocked(res.json).mock.calls[0][0].results.map((r: { id: string }) => r.id)
		).toEqual(['ds:1']);
		expect(mockSearch).not.toHaveBeenCalled();
	});
});
