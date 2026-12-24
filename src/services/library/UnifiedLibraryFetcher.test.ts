import { getMagnetStatus } from '@/services/allDebrid';
import { getUserTorrentsList } from '@/services/realDebrid';
import { getTorrentList, getWebDownloadList } from '@/services/torbox';
import mylistPlanRestricted from '@/test/fixtures/torbox/mylist-plan-restricted-2026-10-09.json';
import tbRateLimit from '@/test/fixtures/torbox/ratelimit-2026-11-02.json';
import {
	convertToAllDebridUserTorrent,
	convertToTbUserTorrent,
	convertToTbWebDownloadUserTorrent,
	convertToUserTorrent,
} from '@/utils/fetchTorrents';
import { FREE_TORBOX_PLAN_MESSAGE } from '@/utils/torboxPlan';
import { AxiosError, AxiosHeaders } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CacheManager } from '../cache/CacheManager';
import type { UnifiedRateLimiter } from '../rateLimit/UnifiedRateLimiter';
import { TORBOX_PAGE_SIZE, UnifiedLibraryFetcher } from './UnifiedLibraryFetcher';

const makeApiTorrent = (id: string) => ({
	id,
	filename: `${id}.mkv`,
	hash: `${id}-hash`,
	bytes: 1,
	host: 'rd',
	split: 0,
	progress: 100,
	speed: 0,
	status: 'downloaded',
	added: new Date(0).toISOString(),
	links: [],
	ended: new Date(0).toISOString(),
	seeders: 0,
});

vi.mock('@/services/realDebrid', () => ({
	getUserTorrentsList: vi.fn(),
}));

vi.mock('@/services/allDebrid', () => ({
	getMagnetStatus: vi.fn(),
}));

vi.mock('@/services/torbox', () => ({
	getTorrentList: vi.fn(),
	getWebDownloadList: vi.fn(),
}));

vi.mock('@/utils/fetchTorrents', () => ({
	convertToUserTorrent: vi.fn((data: any) => ({ id: `rd:${data.id ?? 'unknown'}` }) as any),
	convertToAllDebridUserTorrent: vi.fn(
		(data: any) => ({ id: `ad:${data.id ?? 'unknown'}` }) as any
	),
	convertToTbUserTorrent: vi.fn((data: any) => ({ id: `tb:${data.id ?? 'unknown'}` }) as any),
	convertToTbWebDownloadUserTorrent: vi.fn(
		(data: any) => ({ id: `tb:w${data.id ?? 'unknown'}` }) as any
	),
	withOriginalRdNames: vi.fn(async (_key: string, rows: any[]) => rows),
	convertToPutioUserTorrent: vi.fn((data: any) => ({ id: `pt:${data.id}` }) as any),
}));

const mockListPutioTransfers = vi.hoisted(() => vi.fn());
vi.mock('@/services/putio', () => ({ listPutioTransfers: mockListPutioTransfers }));

const mockGetUserTorrentsList = vi.mocked(getUserTorrentsList);
const mockGetMagnetStatus = vi.mocked(getMagnetStatus);
const mockGetTorrentList = vi.mocked(getTorrentList);
const mockGetWebDownloadList = vi.mocked(getWebDownloadList);
const mockConvertToUserTorrent = vi.mocked(convertToUserTorrent);
const mockConvertToAllDebridUserTorrent = vi.mocked(convertToAllDebridUserTorrent);
const mockConvertToTbUserTorrent = vi.mocked(convertToTbUserTorrent);
const mockConvertToTbWebDownloadUserTorrent = vi.mocked(convertToTbWebDownloadUserTorrent);

describe('UnifiedLibraryFetcher', () => {
	const createFetcher = () => {
		const cache = {
			get: vi.fn(),
			set: vi.fn(),
			clear: vi.fn(),
		};
		const limiter = {
			execute: vi.fn(async (_service: string, _key: string, action: () => Promise<any>) =>
				action()
			),
		};
		return {
			fetcher: new UnifiedLibraryFetcher(
				cache as unknown as CacheManager,
				limiter as unknown as UnifiedRateLimiter
			),
			cache,
			limiter,
		};
	};

	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('put.io', () => {
		it('lists every transfer and never caches under the token', async () => {
			const { fetcher, cache, limiter } = createFetcher();
			mockListPutioTransfers.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);

			const result = await fetcher.fetchLibrary('putio', 'pt-token');

			expect(result).toEqual([{ id: 'pt:1' }, { id: 'pt:2' }]);
			// The client stands down on a 429 by itself; a limiter budget here would
			// count one page walk as one request and pace nothing.
			expect(limiter.execute).not.toHaveBeenCalled();
			// CacheManager logs its keys, and a key would carry the token.
			expect(cache.get).not.toHaveBeenCalled();
			expect(cache.set).not.toHaveBeenCalled();
		});

		it('throws on a failed listing instead of returning an empty library', async () => {
			const { fetcher } = createFetcher();
			mockListPutioTransfers.mockRejectedValueOnce(new Error('put.io had a server error'));

			await expect(fetcher.fetchLibrary('putio', 'pt-token')).rejects.toThrow('server error');
		});
	});

	it('returns cached RealDebrid data when present', async () => {
		const { fetcher, cache } = createFetcher();
		const cached = [{ id: 'rd:cached' }];
		cache.get.mockResolvedValueOnce(cached);

		const result = await fetcher.fetchLibrary('realdebrid', 'token');

		expect(result).toEqual(cached);
		expect(cache.get).toHaveBeenCalledWith('rd:library:token');
		expect(mockGetUserTorrentsList).not.toHaveBeenCalled();
	});

	it('fetches RealDebrid data, converts it, and caches the result', async () => {
		const { fetcher, cache } = createFetcher();
		cache.get.mockResolvedValueOnce(null);
		mockGetUserTorrentsList
			.mockResolvedValueOnce({ data: [makeApiTorrent('seed')], totalCount: 1 })
			.mockResolvedValueOnce({ data: [makeApiTorrent('seed')], totalCount: 1 });

		const result = await fetcher.fetchLibrary('realdebrid', 'token', {
			maxItems: 1,
			concurrency: 1,
		});

		expect(mockGetUserTorrentsList).toHaveBeenCalledTimes(2);
		expect(mockConvertToUserTorrent).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'seed' })
		);
		expect(result).toEqual([{ id: 'rd:seed' }]);
		expect(cache.set).toHaveBeenCalledWith(
			'rd:library:token',
			result,
			undefined,
			5 * 60 * 1000
		);
	});

	it('reuses in-flight fetches for the same service/token pair', async () => {
		const { fetcher, cache } = createFetcher();
		cache.get.mockResolvedValue(null);
		mockGetUserTorrentsList
			.mockResolvedValueOnce({ data: [makeApiTorrent('seed')], totalCount: 1 })
			.mockResolvedValueOnce({ data: [makeApiTorrent('seed')], totalCount: 1 });

		const [first, second] = await Promise.all([
			fetcher.fetchLibrary('realdebrid', 'token', { maxItems: 1 }),
			fetcher.fetchLibrary('realdebrid', 'token', { maxItems: 1 }),
		]);

		expect(first).toEqual(second);
		expect(mockGetUserTorrentsList).toHaveBeenCalledTimes(2);
	});

	it('processes AllDebrid magnets and caches the output', async () => {
		const { fetcher, cache } = createFetcher();
		cache.get.mockResolvedValueOnce(null);
		mockGetMagnetStatus.mockResolvedValue({
			data: { magnets: [{ id: 'mag-1' }] },
		} as any);

		const result = await fetcher.fetchLibrary('alldebrid', 'ad-token');

		expect(mockGetMagnetStatus).toHaveBeenCalledWith('ad-token');
		expect(mockConvertToAllDebridUserTorrent).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'mag-1' })
		);
		expect(cache.set).toHaveBeenCalledWith(
			'ad:library:ad-token',
			result,
			undefined,
			5 * 60 * 1000
		);
		expect(result).toEqual([{ id: 'ad:mag-1' }]);
	});

	it('paginates Torbox results until an incomplete page is received', async () => {
		const { fetcher, cache } = createFetcher();
		cache.get.mockResolvedValueOnce(null);
		mockGetTorrentList
			.mockResolvedValueOnce({ success: true, data: [{ id: 'tb1' }] } as any)
			.mockResolvedValueOnce({ success: true, data: [] } as any);
		mockGetWebDownloadList.mockResolvedValue({ success: true, data: [] } as any);

		const result = await fetcher.fetchLibrary('torbox', 'tb-token', { maxItems: 150 });

		expect(mockGetTorrentList).toHaveBeenCalledTimes(1);
		expect(mockConvertToTbUserTorrent).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'tb1' })
		);
		expect(cache.set).toHaveBeenCalledWith(
			'tb:library:tb-token',
			result,
			undefined,
			5 * 60 * 1000
		);
		expect(result).toEqual([{ id: 'tb:tb1' }]);
	});

	it('rejects a failed TorBox page without caching a partial library and refetches on retry', async () => {
		const { fetcher, cache } = createFetcher();
		const cachedLibraries = new Map<string, unknown>();
		cache.get.mockImplementation(async (key: string) => cachedLibraries.get(key));
		cache.set.mockImplementation(async (key: string, value: unknown) => {
			cachedLibraries.set(key, value);
		});
		const fullPage = Array.from({ length: TORBOX_PAGE_SIZE }, (_, id) => ({
			id,
			hash: '0'.repeat(40),
			created_at: new Date(0).toISOString(),
			updated_at: new Date(0).toISOString(),
			magnet: '',
			size: 1,
			active: false,
			auth_id: 'synthetic-account',
			download_state: 'completed',
			seeds: 0,
			peers: 0,
			ratio: 0,
			progress: 1,
			download_speed: 0,
			upload_speed: 0,
			name: `video-${id}.mkv`,
			eta: 0,
			server: 1,
			torrent_file: false,
			expires_at: new Date(0).toISOString(),
			download_present: true,
			download_finished: true,
			files: [],
			inactive_check: 0,
			availability: 1,
		}));
		const successfulPage = {
			success: true,
			error: null,
			detail: 'Torrents retrieved successfully.',
			data: fullPage,
		};
		mockGetTorrentList
			.mockReset()
			.mockResolvedValueOnce(successfulPage)
			.mockResolvedValueOnce({
				success: false,
				error: 'DATABASE_ERROR',
				detail: 'Failed to retrieve torrents.',
				data: [],
			})
			.mockResolvedValueOnce(successfulPage)
			.mockResolvedValueOnce({
				...successfulPage,
				data: [{ ...fullPage[0], id: TORBOX_PAGE_SIZE }],
			});
		mockGetWebDownloadList.mockReset().mockResolvedValue({
			success: true,
			error: null,
			detail: 'Web downloads retrieved successfully.',
			data: [],
		});

		await expect(fetcher.fetchLibrary('torbox', 'tb-token')).rejects.toThrow(
			'TorBox torrent list failed'
		);
		expect(cache.set).not.toHaveBeenCalled();
		expect(cachedLibraries.has('tb:library:tb-token')).toBe(false);

		const result = await fetcher.fetchLibrary('torbox', 'tb-token');

		expect(mockGetTorrentList.mock.calls.map(([, params]) => params?.offset)).toEqual([
			0,
			TORBOX_PAGE_SIZE,
			0,
			TORBOX_PAGE_SIZE,
		]);
		expect(result).toHaveLength(TORBOX_PAGE_SIZE + 1);
		expect(result[0]).toEqual({ id: 'tb:0' });
		expect(result[TORBOX_PAGE_SIZE]).toEqual({ id: `tb:${TORBOX_PAGE_SIZE}` });
		expect(cache.set).toHaveBeenCalledTimes(1);
		expect(cache.set).toHaveBeenCalledWith(
			'tb:library:tb-token',
			result,
			undefined,
			5 * 60 * 1000
		);
		await expect(fetcher.fetchLibrary('torbox', 'tb-token')).resolves.toEqual(result);
		expect(mockGetTorrentList).toHaveBeenCalledTimes(4);
		mockGetTorrentList.mockReset();
		mockGetWebDownloadList.mockReset();
	});

	it("lists a 70,000-torrent TorBox library inside one minute's mylist budget", async () => {
		const { fetcher, cache } = createFetcher();
		cache.get.mockResolvedValueOnce(null);
		const library = Array.from({ length: 70_000 }, (_, i) => ({ id: i }));
		mockGetTorrentList.mockReset().mockImplementation(async (_key, params) => {
			const offset = params?.offset ?? 0;
			return {
				success: true,
				data: library.slice(offset, offset + (params?.limit ?? 1000)),
			} as any;
		});
		mockGetWebDownloadList.mockResolvedValue({ success: true, data: [] } as any);

		const result = await fetcher.fetchLibrary('torbox', 'tb-token');

		expect(result).toHaveLength(70_000);
		expect(mockGetTorrentList.mock.calls.length).toBeLessThan(
			Number(tbRateLimit.paidAccountMylist.mylist['x-ratelimit-limit'])
		);
		mockGetTorrentList.mockReset();
	});

	it('appends Torbox web downloads to the library', async () => {
		const { fetcher, cache } = createFetcher();
		mockGetTorrentList.mockReset();
		mockGetWebDownloadList.mockReset();
		cache.get.mockResolvedValueOnce(null);
		mockGetTorrentList.mockResolvedValueOnce({ success: true, data: [{ id: 'tb1' }] } as any);
		mockGetWebDownloadList.mockResolvedValueOnce({
			success: true,
			data: [{ id: 77 }],
		} as any);

		const result = await fetcher.fetchLibrary('torbox', 'tb-token', { maxItems: 150 });

		expect(mockConvertToTbWebDownloadUserTorrent).toHaveBeenCalledWith(
			expect.objectContaining({ id: 77 })
		);
		expect(result).toEqual([{ id: 'tb:tb1' }, { id: 'tb:w77' }]);
	});

	it('asks for web downloads without waiting for the torrents', async () => {
		const { fetcher, cache } = createFetcher();
		mockGetTorrentList.mockReset();
		mockGetWebDownloadList.mockReset();
		cache.get.mockResolvedValueOnce(null);
		let answerTorrents!: (value: any) => void;
		mockGetTorrentList.mockReturnValueOnce(new Promise((r) => (answerTorrents = r)));
		mockGetWebDownloadList.mockResolvedValueOnce({ success: true, data: [{ id: 77 }] } as any);

		const pending = fetcher.fetchLibrary('torbox', 'tb-token');
		await vi.waitFor(() => expect(mockGetWebDownloadList).toHaveBeenCalled());
		answerTorrents({ success: true, data: [{ id: 'tb1' }] });

		expect(await pending).toEqual([{ id: 'tb:tb1' }, { id: 'tb:w77' }]);
	});

	it('keeps Torbox torrents when the web download list fails', async () => {
		const { fetcher, cache } = createFetcher();
		mockGetTorrentList.mockReset();
		mockGetWebDownloadList.mockReset();
		cache.get.mockResolvedValueOnce(null);
		mockGetTorrentList.mockResolvedValueOnce({ success: true, data: [{ id: 'tb1' }] } as any);
		mockGetWebDownloadList.mockRejectedValueOnce(new Error('webdl down'));

		const result = await fetcher.fetchLibrary('torbox', 'tb-token', { maxItems: 150 });

		expect(result).toEqual([{ id: 'tb:tb1' }]);
	});

	it('stops listing web downloads once the torrent list has failed', async () => {
		const { fetcher, cache } = createFetcher();
		mockGetTorrentList.mockReset();
		mockGetWebDownloadList.mockReset();
		cache.get.mockResolvedValueOnce(null);
		mockGetTorrentList.mockRejectedValueOnce(new Error('torrents down'));
		let answerWeb!: (value: any) => void;
		mockGetWebDownloadList
			.mockReturnValueOnce(new Promise((r) => (answerWeb = r)))
			.mockResolvedValue({ success: true, data: [{ id: 1001 }] } as any);
		const onBatchComplete = vi.fn();

		await expect(
			fetcher.fetchLibrary('torbox', 'tb-token', { onBatchComplete })
		).rejects.toThrow('torrents down');
		answerWeb({ success: true, data: Array.from({ length: 1000 }, (_, id) => ({ id })) });
		await new Promise((r) => setTimeout(r, 20));

		expect(mockGetWebDownloadList.mock.calls.length).toBeLessThanOrEqual(1);
		expect(onBatchComplete).not.toHaveBeenCalled();
		mockGetWebDownloadList.mockReset();
	});

	it('never caches a library whose web downloads were cancelled', async () => {
		const { fetcher, cache } = createFetcher();
		mockGetTorrentList.mockReset();
		mockGetWebDownloadList.mockReset();
		cache.get.mockResolvedValueOnce(null);
		const cancel = new AbortController();
		mockGetTorrentList.mockResolvedValueOnce({ success: true, data: [{ id: 'tb1' }] } as any);
		mockGetWebDownloadList.mockImplementationOnce(async () => {
			await new Promise((r) => setTimeout(r, 10));
			cancel.abort();
			return { success: true, data: [{ id: 77 }] } as any;
		});

		await expect(
			fetcher.fetchLibrary('torbox', 'tb-token', { signal: cancel.signal })
		).rejects.toThrow('Fetch aborted');
		expect(cache.set).not.toHaveBeenCalled();
	});

	it('does not fetch web downloads once maxItems is already reached', async () => {
		const { fetcher, cache } = createFetcher();
		mockGetTorrentList.mockReset();
		mockGetWebDownloadList.mockReset();
		cache.get.mockResolvedValueOnce(null);
		mockGetTorrentList.mockResolvedValueOnce({ success: true, data: [{ id: 'tb1' }] } as any);

		await fetcher.fetchLibrary('torbox', 'tb-token', { maxItems: 1 });

		expect(mockGetWebDownloadList).not.toHaveBeenCalled();
	});

	// A free (or lapsed) TorBox plan logs in fine, then every list endpoint
	// refuses. The refresh toast used to read "Request failed with status code 403".
	it('says a free TorBox plan has no API access when the library is refused', async () => {
		const { fetcher, cache } = createFetcher();
		mockGetTorrentList.mockReset();
		cache.get.mockResolvedValueOnce(null);
		mockGetTorrentList.mockRejectedValueOnce(
			new AxiosError(
				'Request failed with status code 403',
				AxiosError.ERR_BAD_REQUEST,
				undefined,
				undefined,
				{
					status: mylistPlanRestricted.status,
					statusText: '',
					headers: {},
					config: { headers: new AxiosHeaders() },
					data: mylistPlanRestricted.body,
				}
			)
		);

		await expect(fetcher.fetchLibrary('torbox', 'tb-token')).rejects.toThrow(
			FREE_TORBOX_PLAN_MESSAGE
		);
	});

	it('clears cache for a specific service key when provided', async () => {
		const { fetcher, cache } = createFetcher();
		cache.clear.mockResolvedValue(undefined);

		await fetcher.clearCache('rd', 'token');

		expect(cache.clear).toHaveBeenCalledWith(['rd:library:token']);
	});

	it('clears all caches when no arguments are provided', async () => {
		const { fetcher, cache } = createFetcher();
		cache.clear.mockResolvedValue(undefined);

		await fetcher.clearCache();

		expect(cache.clear).toHaveBeenCalledWith();
	});
});
