import handler from '@/pages/api/stremio-oc/[userid]/play/[hash]';
import {
	addOffcloudCloud,
	exploreOffcloudCloud,
	getOffcloudCacheInfo,
	getOffcloudCloudStatus,
	getOffcloudHistory,
	removeOffcloudCloud,
} from '@/services/offcloud';
import { repository } from '@/services/repository';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/offcloud', async () => {
	const actual =
		await vi.importActual<typeof import('@/services/offcloud')>('@/services/offcloud');
	return {
		...actual,
		addOffcloudCloud: vi.fn(),
		exploreOffcloudCloud: vi.fn(),
		getOffcloudCacheInfo: vi.fn(),
		getOffcloudCloudStatus: vi.fn(),
		getOffcloudHistory: vi.fn(),
		removeOffcloudCloud: vi.fn(),
	};
});

const mockRepository = vi.mocked(repository);
const mockAdd = vi.mocked(addOffcloudCloud);
const mockExplore = vi.mocked(exploreOffcloudCloud);
const mockCacheInfo = vi.mocked(getOffcloudCacheInfo);
const mockStatus = vi.mocked(getOffcloudCloudStatus);
const mockHistory = vi.mocked(getOffcloudHistory);
const mockRemove = vi.mocked(removeOffcloudCloud);

const HASH = 'dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c';
const CDN = 'https://1-cdn2-ovh-fra.energycdn.com/cdn3sto/n-sto/obj/100000001/1788380601/tok/sig';

const request = (query: Record<string, string> = {}) =>
	createMockRequest({ query: { userid: 'u', hash: HASH, ...query } });

/** Lets the fire-and-forget cleanup in the handler's `finally` settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('/api/stremio-oc/[userid]/play/[hash]', () => {
	let res: ReturnType<typeof createMockResponse>;

	beforeEach(() => {
		vi.clearAllMocks();
		res = createMockResponse();
		mockRepository.getOffcloudCastProfile = vi.fn().mockResolvedValue({ apiKey: 'viewer-key' });
		mockHistory.mockResolvedValue([]);
		mockAdd.mockResolvedValue({
			requestId: 'req1',
			fileName: 'Release',
			status: 'downloaded',
			originalLink: `magnet:?xt=urn:btih:${HASH}`,
		});
		mockExplore.mockResolvedValue([`${CDN}/Show.S01E01.mkv`, `${CDN}/Show.S01E02.mkv`]);
		mockCacheInfo.mockResolvedValue([
			{
				source: '',
				cached: true,
				files: [
					{ folder: 'Show.S01', filename: 'Show.S01E01.mkv', size: 500 },
					{ folder: 'Show.S01', filename: 'Show.S01E02.mkv', size: 100 },
				],
			},
		]);
		mockRemove.mockResolvedValue({ success: true });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('sends an install without a profile to the "set up again" video', async () => {
		mockRepository.getOffcloudCastProfile = vi.fn().mockResolvedValue(null);
		await handler(request(), res);
		expect(res.redirect).toHaveBeenCalledWith(
			307,
			expect.stringMatching(/cast-play\/set-up-again(-[a-z]+)?\.mp4$/)
		);
	});

	// The whole point of the design: nothing is redeemed, the link is minted here
	// with the *viewer's* key. A stored Offcloud URL would carry the caster's
	// account token to every viewer.
	it('mints the link with the viewer key rather than redeeming a stored one', async () => {
		await handler(request({ file: 'Show.S01/Show.S01E02.mkv' }), res);

		expect(mockAdd).toHaveBeenCalledWith('viewer-key', HASH);
		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Show.S01E02.mkv`);
	});

	it('falls back to the biggest file when no path was stored', async () => {
		await handler(request(), res);
		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Show.S01E01.mkv`);
	});

	// Removal was measured not to break links already minted, so the item this
	// route created for itself is cleaned up rather than left in the viewer's
	// cloud.
	it('removes the item it added, after the redirect', async () => {
		await handler(request(), res);
		await flush();

		expect(res.redirect).toHaveBeenCalled();
		expect(mockRemove).toHaveBeenCalledWith('viewer-key', 'req1');
	});

	// `POST /api/cloud` is idempotent while an item lives, so an add on a hash
	// the viewer already holds returns their own requestId. Removing it would
	// delete a library item they put there on purpose.
	it('never removes an item the viewer already had', async () => {
		mockHistory.mockResolvedValue([
			{
				requestId: 'existing',
				fileName: 'Release',
				status: 'downloaded',
				originalLink: `magnet:?xt=urn:btih:${HASH.toUpperCase()}&tr=x`,
			},
		]);

		await handler(request(), res);
		await flush();

		expect(mockAdd).not.toHaveBeenCalled();
		expect(mockExplore).toHaveBeenCalledWith('viewer-key', 'existing');
		expect(mockRemove).not.toHaveBeenCalled();
	});

	// Not knowing must never license a delete.
	it('does not remove when the history probe failed', async () => {
		mockHistory.mockRejectedValue(new Error('offcloud down'));

		await handler(request(), res);
		await flush();

		expect(mockAdd).toHaveBeenCalled();
		expect(res.redirect).toHaveBeenCalled();
		expect(mockRemove).not.toHaveBeenCalled();
	});

	// Offcloud accepts an unusable magnet with a 200 and parks it in `created`
	// with "Loading..." forever. It never finishes and never fails, so the only
	// escape is a bounded wait plus a removal.
	it('gives up on a zombie and cleans it up rather than hanging', async () => {
		vi.useFakeTimers();
		mockAdd.mockResolvedValue({
			requestId: 'zombie',
			fileName: 'Loading...',
			status: 'created',
			originalLink: `magnet:?xt=urn:btih:${HASH}`,
		});
		mockStatus.mockResolvedValue({
			requestId: 'zombie',
			status: 'created',
			fileName: 'Loading...',
			progress: null,
			message: 'Loading...',
		});

		const pending = handler(request(), res);
		await vi.advanceTimersByTimeAsync(20_000);
		await pending;
		await vi.advanceTimersByTimeAsync(0);

		expect(res.status).toHaveBeenCalledWith(504);
		expect(res.redirect).not.toHaveBeenCalled();
		expect(mockRemove).toHaveBeenCalledWith('viewer-key', 'zombie');
	});

	// A real transfer will finish on its own and the next attempt picks it out
	// of history - deleting it would throw away the download.
	it('leaves a genuinely downloading item alone', async () => {
		vi.useFakeTimers();
		mockAdd.mockResolvedValue({
			requestId: 'inflight',
			fileName: 'Release',
			status: 'downloading',
			originalLink: `magnet:?xt=urn:btih:${HASH}`,
		});
		mockStatus.mockResolvedValue({
			requestId: 'inflight',
			status: 'downloading',
			fileName: 'Release',
			progress: 12,
			message: null,
		});

		const pending = handler(request(), res);
		await vi.advanceTimersByTimeAsync(20_000);
		await pending;
		await vi.advanceTimersByTimeAsync(0);

		expect(res.status).toHaveBeenCalledWith(504);
		expect(mockRemove).not.toHaveBeenCalled();
	});

	// cache/info only supplies names and sizes; explore alone still yields the
	// decoded basename, which is all the file match needs.
	it('still plays when cache/info fails', async () => {
		mockCacheInfo.mockRejectedValue(new Error('down'));

		await handler(request({ file: 'Show.S01/Show.S01E02.mkv' }), res);

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Show.S01E02.mkv`);
	});

	it('sends a missing file to "file not available" rather than to another file', async () => {
		await handler(request({ file: 'Show.S09E99.mkv' }), res);
		expect(res.redirect).toHaveBeenCalledTimes(1);
		expect(res.redirect).toHaveBeenCalledWith(
			307,
			expect.stringMatching(/cast-play\/file-unavailable(-[a-z]+)?\.mp4$/)
		);
	});

	it('sends a release that holds no video at all to "file not available"', async () => {
		mockExplore.mockResolvedValue([`${CDN}/readme.txt`]);
		mockCacheInfo.mockResolvedValue([{ source: '', cached: true, files: [] }]);

		await handler(request(), res);

		expect(res.redirect).toHaveBeenCalledWith(
			307,
			expect.stringMatching(/cast-play\/file-unavailable(-[a-z]+)?\.mp4$/)
		);
	});

	it('never caches the redirect', async () => {
		await handler(request(), res);
		expect(res.setHeader).toHaveBeenCalledWith(
			'Cache-Control',
			'no-store, no-cache, must-revalidate'
		);
	});

	it('validates the query parameters', async () => {
		await handler(createMockRequest({ query: { userid: 'u' } }), res);
		expect(res.status).toHaveBeenCalledWith(400);
	});

	// History, add and poll each may take up to 30 s, and the proxy in front of
	// DMM cuts a request at 60 s. Before the play deadline a slow history and a
	// slow add followed by the poll answered at 54 s or never.
	it('answers 503 within 25 s when Offcloud is slow, and still removes its own zombie', async () => {
		vi.useFakeTimers();
		const later = <T>(ms: number, value: T) =>
			new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
		mockHistory.mockImplementation(() => later(21_000, []));
		mockAdd.mockImplementation(() =>
			later(21_000, {
				requestId: 'zombie',
				fileName: 'Loading...',
				status: 'created' as const,
				originalLink: `magnet:?xt=urn:btih:${HASH}`,
			})
		);
		mockStatus.mockResolvedValue({
			requestId: 'zombie',
			status: 'created',
			fileName: 'Loading...',
			progress: null,
			message: 'Loading...',
		});

		const pending = handler(request(), res);
		await vi.advanceTimersByTimeAsync(25_100);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();

		await pending;
		// It gets the whole 12 s poll behind the answer before it counts as a zombie.
		await vi.advanceTimersByTimeAsync(42_000 - 25_100 + 11_000);
		expect(mockRemove).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(2_000);
		expect(mockRemove).toHaveBeenCalledWith('viewer-key', 'zombie');
	});

	it('leaves an item that starts downloading after the answer alone', async () => {
		vi.useFakeTimers();
		const later = <T>(ms: number, value: T) =>
			new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
		mockHistory.mockImplementation(() => later(21_000, []));
		mockAdd.mockImplementation(() =>
			later(21_000, {
				requestId: 'fresh',
				fileName: 'Release',
				status: 'created' as const,
				originalLink: `magnet:?xt=urn:btih:${HASH}`,
			})
		);
		mockStatus.mockResolvedValue({
			requestId: 'fresh',
			status: 'downloading',
			fileName: 'Release',
			progress: 1,
			message: null,
		});

		const pending = handler(request(), res);
		await vi.advanceTimersByTimeAsync(25_100);
		expect(res.status).toHaveBeenCalledWith(503);
		await pending;
		await vi.advanceTimersByTimeAsync(30_000);

		expect(mockStatus).toHaveBeenCalled();
		expect(mockRemove).not.toHaveBeenCalled();
	});

	it('answers a downloaded release in time after a slow history read', async () => {
		vi.useFakeTimers();
		mockHistory.mockImplementation(
			() => new Promise((resolve) => setTimeout(() => resolve([]), 10_000))
		);

		const pending = handler(request({ file: 'Show.S01E02.mkv' }), res);
		await vi.advanceTimersByTimeAsync(10_100);
		await pending;

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Show.S01E02.mkv`);
		expect(res.status).not.toHaveBeenCalled();
	});

	// Names and sizes are optional: the file match works on the link's basename.
	it('plays a ready link without waiting on slow cache info', async () => {
		vi.useFakeTimers();
		mockCacheInfo.mockImplementation(
			() => new Promise((resolve) => setTimeout(() => resolve([]), 27_000))
		);

		const pending = handler(request({ file: 'Show.S01E02.mkv' }), res);
		await vi.advanceTimersByTimeAsync(5_100);

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Show.S01E02.mkv`);
		await vi.advanceTimersByTimeAsync(30_000);
		await pending;
	});

	// Without a file name the play takes the largest file, and only cache info
	// carries sizes. Cut short, every size read zero and an extra could play.
	it('waits for sizes to pick the feature of a release played without a file name', async () => {
		vi.useFakeTimers();
		mockExplore.mockResolvedValue([`${CDN}/Extras.mkv`, `${CDN}/Feature.mkv`]);
		mockCacheInfo.mockImplementation(
			() =>
				new Promise((resolve) =>
					setTimeout(
						() =>
							resolve([
								{
									source: '',
									cached: true,
									files: [
										{ folder: 'R', filename: 'Extras.mkv', size: 100 },
										{ folder: 'R', filename: 'Feature.mkv', size: 900 },
									],
								},
							]),
						6_000
					)
				)
		);

		const pending = handler(request(), res);
		await vi.advanceTimersByTimeAsync(6_100);
		await pending;

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Feature.mkv`);
	});

	it('plays the only video of a release played without a file name without waiting on sizes', async () => {
		vi.useFakeTimers();
		mockExplore.mockResolvedValue([`${CDN}/Feature.mkv`, `${CDN}/poster.jpg`]);
		mockCacheInfo.mockImplementation(
			() => new Promise((resolve) => setTimeout(() => resolve([]), 27_000))
		);

		const pending = handler(request(), res);
		await vi.advanceTimersByTimeAsync(5_100);

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Feature.mkv`);
		await vi.advanceTimersByTimeAsync(30_000);
		await pending;
	});

	it('answers a named play in time after a slow explore when sizes are slower still', async () => {
		vi.useFakeTimers();
		mockExplore.mockImplementation(
			() =>
				new Promise((resolve) =>
					setTimeout(
						() => resolve([`${CDN}/Show.S01E01.mkv`, `${CDN}/Show.S01E02.mkv`]),
						21_000
					)
				)
		);
		mockCacheInfo.mockImplementation(
			() => new Promise((resolve) => setTimeout(() => resolve([]), 27_000))
		);

		const pending = handler(request({ file: 'Show.S01E02.mkv' }), res);
		await vi.advanceTimersByTimeAsync(24_900);

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Show.S01E02.mkv`);
		await vi.advanceTimersByTimeAsync(10_000);
		await pending;
	});

	// Two discs of a Blu-ray share file names; only the folders tell them apart.
	it('waits for folders to play the right one of two same-named files', async () => {
		vi.useFakeTimers();
		mockExplore.mockResolvedValue([`${CDN}/a/00001.m2ts`, `${CDN}/b/00001.m2ts`]);
		mockCacheInfo.mockImplementation(
			() =>
				new Promise((resolve) =>
					setTimeout(
						() =>
							resolve([
								{
									source: '',
									cached: true,
									files: [
										{
											folder: 'Disc1/BDMV/STREAM',
											filename: '00001.m2ts',
											size: 900,
										},
										{
											folder: 'Disc2/BDMV/STREAM',
											filename: '00001.m2ts',
											size: 800,
										},
									],
								},
							]),
						6_000
					)
				)
		);

		const pending = handler(request({ file: 'Disc2/BDMV/STREAM/00001.m2ts' }), res);
		await vi.advanceTimersByTimeAsync(6_100);
		await pending;

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/b/00001.m2ts`);
	});
});
