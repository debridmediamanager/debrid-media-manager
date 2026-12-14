import handler from '@/pages/api/torrents/tv';
import type * as MediaSearch from '@/services/mediasearch';
import recorded from '@/test/fixtures/scraped/cyrillic-led-pages-2026-10-07.json';
import grandTourNullTitle from '@/test/fixtures/scraped/grand-tour-null-title-2026-10-22.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { TRAP_POOL } from '@/utils/canary';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
	mockValidateProblemToken,
	mockGetScrapedTrueResults,
	mockGetScrapedResults,
	mockGetReportedHashes,
	mockKeyExists,
	mockSaveScrapedResults,
	mockRecordCanary,
	mockFlatten,
	mockSort,
	mockBackfillDebridio,
	mockRefreshDebridio,
	mockWithoutTrashed,
	mockCleanInBackground,
} = vi.hoisted(() => ({
	mockValidateProblemToken: vi.fn(),
	mockGetScrapedTrueResults: vi.fn(),
	mockGetScrapedResults: vi.fn(),
	mockGetReportedHashes: vi.fn(),
	mockKeyExists: vi.fn(),
	mockSaveScrapedResults: vi.fn(),
	mockRecordCanary: vi.fn(),
	mockFlatten: vi.fn((items: any[]) => items),
	mockSort: vi.fn((items: any[]) => items),
	mockBackfillDebridio: vi.fn().mockResolvedValue([]),
	mockRefreshDebridio: vi.fn().mockResolvedValue(undefined),
	mockWithoutTrashed: vi.fn(async (_imdbId: string, items: any[]) => items),
	mockCleanInBackground: vi.fn().mockResolvedValue(undefined),
}));

const { mockIsSponsorRequest } = vi.hoisted(() => ({ mockIsSponsorRequest: vi.fn() }));
vi.mock('@/utils/requireSponsor', () => ({ isSponsorRequest: mockIsSponsorRequest }));

vi.mock('@/utils/problemToken', () => ({
	validateProblemToken: mockValidateProblemToken,
}));

vi.mock('@/services/repository', () => ({
	repository: {
		getScrapedTrueResults: mockGetScrapedTrueResults,
		getScrapedResults: mockGetScrapedResults,
		getReportedHashes: mockGetReportedHashes,
		keyExists: mockKeyExists,
		saveScrapedResults: mockSaveScrapedResults,
	},
}));

vi.mock('@/services/mediasearch', () => ({
	flattenAndRemoveDuplicates: mockFlatten,
	sortByFileSize: mockSort,
}));

vi.mock('@/services/canary/canaryStore', () => ({
	getCanaryStore: () => ({ record: mockRecordCanary }),
}));

vi.mock('@/utils/debridioBackfill', () => ({
	backfillFromDebridioNow: mockBackfillDebridio,
	refreshDebridioAvailabilityInBackground: mockRefreshDebridio,
}));

vi.mock('@/services/scrapedVerdicts/job', () => ({
	withoutTrashedResults: mockWithoutTrashed,
	cleanShowResultsInBackground: mockCleanInBackground,
}));

describe('/api/torrents/tv', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockValidateProblemToken.mockReturnValue(true);
		mockGetScrapedTrueResults.mockResolvedValue([{ title: 'Season Pack', hash: 'hash-1' }]);
		mockGetScrapedResults.mockResolvedValue([{ title: 'Reported', hash: 'hash-2' }]);
		mockGetReportedHashes.mockResolvedValue(['hash-2']);
		mockIsSponsorRequest.mockResolvedValue(true);
	});

	const baseQuery = {
		imdbId: 'tt7654321',
		seasonNum: '2',
		dmmProblemKey: 'key',
		solution: 'solution',
	};

	it('validates authentication parameters', async () => {
		const req = createMockRequest({ query: { imdbId: 'tt', seasonNum: '1' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('rejects invalid tokens', async () => {
		mockValidateProblemToken.mockReturnValue(false);
		const req = createMockRequest({ query: baseQuery });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(403);
	});

	it('requires imdbId and season number', async () => {
		const req = createMockRequest({ query: { ...baseQuery, imdbId: undefined } });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(400);

		const req2 = createMockRequest({ query: { ...baseQuery, seasonNum: undefined } });
		const res2 = createMockResponse();

		await handler(req2, res2);

		expect(res2.status).toHaveBeenCalledWith(400);
	});

	it('returns filtered tv torrents', async () => {
		const req = createMockRequest({ query: baseQuery });
		const res = createMockResponse();

		await handler(req, res);

		expect(mockGetScrapedTrueResults).toHaveBeenCalledWith('tv:tt7654321:2', 0, 0, {
			showCyrillicLed: true,
			season: undefined,
		});
		expect(mockGetScrapedResults).toHaveBeenCalledWith('tv:tt7654321:2', 0, 0, {
			season: undefined,
		});
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			results: [{ title: 'Season Pack', hash: 'hash-1' }],
		});
	});

	it("pages both tables by the season page's episode chip and context", async () => {
		const req = createMockRequest({
			query: { ...baseQuery, page: '1', counts: '1:13,2:20', seasonCount: '2', episode: '9' },
		});
		const res = createMockResponse();

		await handler(req, res);

		const season = {
			ctx: { season: 2, episodeCounts: { 1: 13, 2: 20 }, seasonCount: 2, anime: false },
			filter: 9,
		};
		expect(mockGetScrapedTrueResults).toHaveBeenCalledWith('tv:tt7654321:2', 0, 1, {
			showCyrillicLed: true,
			season,
		});
		expect(mockGetScrapedResults).toHaveBeenCalledWith('tv:tt7654321:2', 0, 1, { season });
	});

	it("pages a non-sponsor's read by size even when it sends episode context", async () => {
		mockIsSponsorRequest.mockResolvedValue(false);
		const req = createMockRequest({
			query: { ...baseQuery, counts: '1:13,2:20', seasonCount: '2', episode: '9' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockIsSponsorRequest).toHaveBeenCalledWith(req, 'season-paging');
		expect(mockGetScrapedTrueResults).toHaveBeenCalledWith('tv:tt7654321:2', 0, 0, {
			showCyrillicLed: true,
			season: undefined,
		});
		expect(mockGetScrapedResults).toHaveBeenCalledWith('tv:tt7654321:2', 0, 0, {
			season: undefined,
		});
	});

	it('does not look up a sponsorship for a read without episode context', async () => {
		const req = createMockRequest({ query: baseQuery });
		await handler(req, createMockResponse());
		expect(mockIsSponsorRequest).not.toHaveBeenCalled();
	});

	it('does not queue a scrape when an episode chip has no releases yet', async () => {
		mockGetScrapedTrueResults.mockResolvedValue([]);
		mockGetScrapedResults.mockResolvedValue([]);
		const req = createMockRequest({
			query: { ...baseQuery, counts: '1:13,2:20', seasonCount: '2', episode: '20' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockSaveScrapedResults).not.toHaveBeenCalled();
		expect(mockBackfillDebridio).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ results: [] });
	});

	it('serves renderable releases from the captured Grand Tour response with a null title', async () => {
		// The original console reports "e.title is null". This later real response
		// still carries that shape; its complete 83 rows are preserved in the fixture.
		const mediaSearch = await vi.importActual<typeof MediaSearch>('@/services/mediasearch');
		mockFlatten.mockImplementationOnce(mediaSearch.flattenAndRemoveDuplicates);
		mockSort.mockImplementationOnce(mediaSearch.sortByFileSize);
		mockGetScrapedTrueResults.mockResolvedValue(grandTourNullTitle.response.results);
		mockGetScrapedResults.mockResolvedValue([]);
		mockGetReportedHashes.mockResolvedValue([]);
		const res = createMockResponse();

		await handler(
			createMockRequest({ query: { ...baseQuery, imdbId: 'tt5712554', seasonNum: '3' } }),
			res
		);

		expect(res.status).toHaveBeenCalledWith(200);
		const rows = vi.mocked(res.json).mock.calls[0][0].results;
		// Exercise the title operation that crashed the page, not a source-text check.
		const renderedTitles = rows.map((row: { title: string }) => row.title.toLowerCase());
		expect(renderedTitles).toHaveLength(82);
		expect(renderedTitles).toContain(
			'the.grand.tour.2016.s03e01.motown.funk.2160p.amzn.web-dl.ddp.5.1.hdr10plus.hevc-gnome.mkv'
		);
		expect(
			rows.some(
				(row: { hash: string }) => row.hash === '710759f188c8e5b38e4525909f633e3126444572'
			)
		).toBe(false);
	});

	it('hides results already judged to be another title', async () => {
		mockGetReportedHashes.mockResolvedValue([]);
		mockGetScrapedResults.mockResolvedValue([{ title: 'Other.Show.S02', hash: 'hash-2' }]);
		mockWithoutTrashed.mockImplementationOnce(async (_imdbId: string, items: any[]) =>
			items.filter((item) => item.hash !== 'hash-2')
		);
		const res = createMockResponse();

		await handler(createMockRequest({ query: baseQuery }), res);

		expect(mockWithoutTrashed).toHaveBeenCalledWith('tt7654321', [
			{ title: 'Season Pack', hash: 'hash-1' },
			{ title: 'Other.Show.S02', hash: 'hash-2' },
		]);
		expect(res.json).toHaveBeenCalledWith({
			results: [{ title: 'Season Pack', hash: 'hash-1' }],
		});
	});

	it('judges the season page in the background on a served page', async () => {
		await handler(createMockRequest({ query: baseQuery }), createMockResponse());

		expect(mockCleanInBackground).toHaveBeenCalledWith('tt7654321', 2);
	});

	// Card 248: every trusted release of Mosgaz. Metronom season 10 is named in
	// Russian, so the season page read as never scraped and queued a request on
	// each view. The repository answers as MySQL does for the recorded page
	// (scrapedCyrillicLed.integration.test.ts).
	it("serves a Russian series' season its own Cyrillic-led releases", async () => {
		const stored = recorded.pages.find(
			(p) => p.table === 'ScrapedTrue' && p.key === 'tv:tt32059200:10'
		)!.value as { hash: string; title: string; fileSize: number }[];
		mockGetScrapedTrueResults.mockImplementation(
			async (
				_key: string,
				_max: number,
				_page: number,
				options?: { showCyrillicLed?: boolean }
			) =>
				options?.showCyrillicLed
					? stored
					: stored.filter((r) => !/^[А-Яа-яЁё]/.test(r.title))
		);
		mockGetScrapedResults.mockResolvedValue([]);
		mockGetReportedHashes.mockResolvedValue([]);
		mockKeyExists.mockResolvedValue(false);
		const res = createMockResponse();

		await handler(
			createMockRequest({ query: { ...baseQuery, imdbId: 'tt32059200', seasonNum: '10' } }),
			res
		);

		expect(mockSaveScrapedResults).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
		expect(vi.mocked(res.json).mock.calls[0][0].results).toEqual(stored);
	});

	it('handles filtering errors by falling back to unfiltered results', async () => {
		mockGetReportedHashes.mockRejectedValue(new Error('redis'));
		const req = createMockRequest({ query: baseQuery });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			results: [
				{ title: 'Season Pack', hash: 'hash-1' },
				{ title: 'Reported', hash: 'hash-2' },
			],
		});
	});

	it('marks the imdb id as requested when the season has never been scraped', async () => {
		mockGetScrapedTrueResults.mockResolvedValue([]);
		mockGetScrapedResults.mockResolvedValue([]);
		mockKeyExists.mockResolvedValue(false);
		const req = createMockRequest({ query: baseQuery });
		const res = createMockResponse();

		await handler(req, res);

		expect(mockSaveScrapedResults).toHaveBeenCalledWith('requested:tt7654321', []);
		expect(res.setHeader).toHaveBeenCalledWith('status', 'requested');
		expect(res.status).toHaveBeenCalledWith(204);
		expect(mockGetReportedHashes).not.toHaveBeenCalled();
	});

	it('reports processing instead of re-requesting an in-flight scrape', async () => {
		mockGetScrapedTrueResults.mockResolvedValue([]);
		mockGetScrapedResults.mockResolvedValue([]);
		mockKeyExists.mockResolvedValue(true);
		const req = createMockRequest({ query: baseQuery });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.setHeader).toHaveBeenCalledWith('status', 'processing');
		expect(res.status).toHaveBeenCalledWith(204);
		expect(mockSaveScrapedResults).not.toHaveBeenCalled();
	});

	it('does not queue a scrape when a later page simply runs out', async () => {
		mockGetScrapedTrueResults.mockResolvedValue([]);
		mockGetScrapedResults.mockResolvedValue([]);
		const req = createMockRequest({ query: { ...baseQuery, page: '3' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(mockSaveScrapedResults).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ results: [] });
	});

	it('does not queue a scrape when filters emptied the results', async () => {
		mockGetScrapedTrueResults.mockResolvedValue([]);
		mockGetScrapedResults.mockResolvedValue([]);
		const req = createMockRequest({ query: { ...baseQuery, maxSize: '5' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(mockSaveScrapedResults).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('returns 500 for unexpected repository errors', async () => {
		mockGetScrapedTrueResults.mockRejectedValue(new Error('db'));
		const req = createMockRequest({ query: baseQuery });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(500);
		expect(res.json).toHaveBeenCalledWith({ errorMessage: 'An internal error occurred' });
	});

	it('fills an unscraped season from debridio on the same request', async () => {
		mockGetScrapedTrueResults.mockResolvedValue([]);
		mockGetScrapedResults.mockResolvedValue([]);
		const debridioResults = [
			{ title: 'Show.S02.1080p.BluRay', fileSize: 4096, hash: 'b'.repeat(40) },
		];
		mockBackfillDebridio.mockResolvedValue(debridioResults);

		const req = createMockRequest({ query: baseQuery });
		const res = createMockResponse();

		await handler(req, res);

		expect(mockBackfillDebridio).toHaveBeenCalledWith({
			imdbId: 'tt7654321',
			key: 'tv:tt7654321:2',
			kind: 'series',
			season: 2,
		});
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ results: debridioResults });
		expect(mockSaveScrapedResults).toHaveBeenCalledWith('requested:tt7654321', []);
	});

	it('reports requested when debridio also has nothing', async () => {
		mockGetScrapedTrueResults.mockResolvedValue([]);
		mockGetScrapedResults.mockResolvedValue([]);
		mockBackfillDebridio.mockResolvedValue([]);
		mockKeyExists.mockResolvedValue(false);

		const req = createMockRequest({ query: baseQuery });
		const res = createMockResponse();

		await handler(req, res);

		expect(mockBackfillDebridio).toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(204);
	});

	it('refreshes debridio availability in the background on a served page', async () => {
		await handler(createMockRequest({ query: baseQuery }), createMockResponse());

		expect(mockRefreshDebridio).toHaveBeenCalledWith({
			imdbId: 'tt7654321',
			key: 'tv:tt7654321:2',
			kind: 'series',
			season: 2,
		});
	});

	describe('impossible titles', () => {
		const trap = TRAP_POOL[1];

		beforeEach(() => {
			vi.spyOn(console, 'warn').mockImplementation(() => {});
		});

		it('never queues a scrape for a canary id', async () => {
			const req = createMockRequest({ query: { ...baseQuery, imdbId: trap } });
			const res = createMockResponse();

			await handler(req, res);

			expect(mockSaveScrapedResults).not.toHaveBeenCalled();
			expect(mockGetScrapedTrueResults).not.toHaveBeenCalled();
			expect(res.setHeader).toHaveBeenCalledWith('status', 'requested');
			expect(res.status).toHaveBeenCalledWith(204);
		});

		it('records the hit against the caller', async () => {
			const req = createMockRequest({
				query: { ...baseQuery, imdbId: trap },
				headers: { 'cf-connecting-ip': '203.0.113.8' },
				url: '/api/torrents/tv',
			});

			await handler(req, createMockResponse());

			expect(mockRecordCanary).toHaveBeenCalledWith('203.0.113.8', {
				imdbId: trap,
				kind: 'trap',
				path: '/api/torrents/tv',
			});
		});

		it('leaves ordinary ids on the normal path', async () => {
			await handler(createMockRequest({ query: baseQuery }), createMockResponse());

			expect(mockRecordCanary).not.toHaveBeenCalled();
			expect(mockGetScrapedTrueResults).toHaveBeenCalled();
		});
	});
});
