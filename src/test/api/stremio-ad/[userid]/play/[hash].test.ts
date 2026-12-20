import handler from '@/pages/api/stremio-ad/[userid]/play/[hash]';
import { getAllDebridUser, getMagnetFiles, unlockLink } from '@/services/allDebrid';
import { repository } from '@/services/repository';
import burst from '@/test/fixtures/castPlay/ad-webos-replay-burst-2026-11-16.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { clearUnlockMemo } from '@/utils/allDebridUnlockMemo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/allDebrid');

const mockRepository = vi.mocked(repository);
const mockGetMagnetFiles = vi.mocked(getMagnetFiles);
const mockUnlockLink = vi.mocked(unlockLink);
const mockGetAllDebridUser = vi.mocked(getAllDebridUser);

const VIDEO = (name: string) => `https://debridmediamanager.com/noprecache/cast-play/${name}.mp4`;
/** An AllDebrid refusal as the client throws it: the message and the code. */
const adError = (code: string, message = code) => Object.assign(new Error(message), { code });

describe('/api/stremio-ad/[userid]/play/[hash]', () => {
	let res: ReturnType<typeof createMockResponse>;

	beforeEach(() => {
		vi.clearAllMocks();
		clearUnlockMemo();
		res = createMockResponse();
		mockRepository.getAllDebridCastProfile = vi.fn();
		// Default: no stored link, so the existing cases exercise the magnet path
		mockRepository.getAllDebridCastLink = vi.fn().mockResolvedValue(null);
		mockGetAllDebridUser.mockResolvedValue({ isPremium: true } as any);
	});

	it('sets CORS header', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue(null);
		const req = createMockRequest({ query: { userid: 'user1', hash: '123:0' } });
		await handler(req, res);
		expect(res.setHeader).toHaveBeenCalledWith('access-control-allow-origin', '*');
	});

	it('sets no-cache headers', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue(null);
		const req = createMockRequest({ query: { userid: 'user1', hash: '123:0' } });
		await handler(req, res);
		expect(res.setHeader).toHaveBeenCalledWith(
			'Cache-Control',
			'no-store, no-cache, must-revalidate'
		);
	});

	it('returns 400 when userid or hash is missing', async () => {
		const req = createMockRequest({ query: { userid: 'user1' } });
		await handler(req, res);
		expect(res.status).toHaveBeenCalledWith(400);
	});

	it('returns 400 for invalid hash format', async () => {
		const req = createMockRequest({ query: { userid: 'user1', hash: 'invalid' } });
		await handler(req, res);
		expect(res.status).toHaveBeenCalledWith(400);
		const data = res._getData() as any;
		expect(data.errorMessage).toContain('magnetId:fileIndex');
	});

	it('returns 400 when magnetId is NaN', async () => {
		const req = createMockRequest({ query: { userid: 'user1', hash: 'abc:0' } });
		await handler(req, res);
		expect(res.status).toHaveBeenCalledWith(400);
	});

	it('returns 400 when fileIndex is NaN', async () => {
		const req = createMockRequest({ query: { userid: 'user1', hash: '123:abc' } });
		await handler(req, res);
		expect(res.status).toHaveBeenCalledWith(400);
	});

	it('plays the set-up notice when no profile found', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue(null);
		const req = createMockRequest({ query: { userid: 'user1', hash: '123:0' } });
		await handler(req, res);
		expect(res.redirect).toHaveBeenCalledWith(307, VIDEO('set-up-again-ad'));
	});

	it('redirects on success', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'key' });
		mockGetMagnetFiles.mockResolvedValue({
			magnets: [
				{
					files: [{ n: 'movie.mkv', s: 1000, l: 'https://link.test/file' }],
				},
			],
		} as any);
		mockUnlockLink.mockResolvedValue({ link: 'https://stream.test/video.mkv' } as any);
		const req = createMockRequest({ query: { userid: 'user1', hash: '123:0' } });
		await handler(req, res);
		expect(res.redirect).toHaveBeenCalledWith('https://stream.test/video.mkv');
	});

	it('plays the file notice when magnet not found', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'key' });
		mockGetMagnetFiles.mockResolvedValue({ magnets: [] } as any);
		const req = createMockRequest({ query: { userid: 'user1', hash: '123:0' } });
		await handler(req, res);
		expect(res.redirect).toHaveBeenCalledWith(307, VIDEO('file-unavailable'));
	});

	it('plays the file notice when file index out of range', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'key' });
		mockGetMagnetFiles.mockResolvedValue({
			magnets: [
				{
					files: [{ n: 'movie.mkv', s: 1000, l: 'https://link.test/file' }],
				},
			],
		} as any);
		const req = createMockRequest({ query: { userid: 'user1', hash: '123:5' } });
		await handler(req, res);
		expect(res.redirect).toHaveBeenCalledWith(307, VIDEO('file-unavailable'));
	});

	// Regression: a magnet id only resolves inside the account that created it,
	// so resolving a cast through it answers MAGNET_INVALID_ID for every other
	// user - which is every "other" stream the catalog offers. Verified live on
	// 2026-08-24: magnet 703615843 with a second premium key returned
	// MAGNET_INVALID_ID, while `link/unlock` on that same row's stored `/f/`
	// link returned a working CDN URL.
	it('unlocks the stored /f/ link without touching the magnet', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'key' });
		mockRepository.getAllDebridCastLink = vi
			.fn()
			.mockResolvedValue('https://alldebrid.com/f/token');
		mockUnlockLink.mockResolvedValue({ link: 'https://stream.test/video.mkv' } as any);

		const req = createMockRequest({ query: { userid: 'user1', hash: '123:0' } });
		await handler(req, res);

		expect(mockRepository.getAllDebridCastLink).toHaveBeenCalledWith(123, 0);
		expect(mockUnlockLink).toHaveBeenCalledWith('key', 'https://alldebrid.com/f/token');
		expect(mockGetMagnetFiles).not.toHaveBeenCalled();
		expect(res.redirect).toHaveBeenCalledWith('https://stream.test/video.mkv');
	});

	it('plays a cast whose magnet the viewer does not own', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'key' });
		mockRepository.getAllDebridCastLink = vi
			.fn()
			.mockResolvedValue('https://alldebrid.com/f/token');
		// Someone else's magnet id - AllDebrid refuses it for this key
		mockGetMagnetFiles.mockResolvedValue({
			magnets: [{ error: { code: 'MAGNET_INVALID_ID', message: 'invalid' } }],
		} as any);
		mockUnlockLink.mockResolvedValue({ link: 'https://stream.test/video.mkv' } as any);

		const req = createMockRequest({ query: { userid: 'user1', hash: '703615843:0' } });
		await handler(req, res);

		expect(res.redirect).toHaveBeenCalledWith('https://stream.test/video.mkv');
		expect(res.status).not.toHaveBeenCalledWith(500);
	});

	it('falls back to the magnet when the stored link no longer unlocks', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'key' });
		mockRepository.getAllDebridCastLink = vi
			.fn()
			.mockResolvedValue('https://alldebrid.com/f/stale');
		mockGetMagnetFiles.mockResolvedValue({
			magnets: [{ files: [{ n: 'movie.mkv', s: 1000, l: 'https://alldebrid.com/f/fresh' }] }],
		} as any);
		mockUnlockLink
			.mockRejectedValueOnce(adError('LINK_DOWN'))
			.mockResolvedValueOnce({ link: 'https://stream.test/video.mkv' } as any);

		const req = createMockRequest({ query: { userid: 'user1', hash: '123:0' } });
		await handler(req, res);

		expect(mockUnlockLink).toHaveBeenNthCalledWith(2, 'key', 'https://alldebrid.com/f/fresh');
		expect(res.redirect).toHaveBeenCalledWith('https://stream.test/video.mkv');
	});

	it('answers 503 on an error that says nothing about the file or account', async () => {
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'key' });
		mockGetMagnetFiles.mockRejectedValue(new Error('API error'));
		const req = createMockRequest({ query: { userid: 'user1', hash: '123:0' } });
		await handler(req, res);
		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.status).not.toHaveBeenCalledWith(500);
	});
});

describe('/api/stremio-ad/[userid]/play/[hash] saved links', () => {
	let res: ReturnType<typeof createMockResponse>;
	const LINK = 'https://1fichier.com/?lemotqxaz1mytbbh93i5';
	const ID = `l${Buffer.from(LINK, 'utf8').toString('base64url')}`;

	beforeEach(() => {
		vi.clearAllMocks();
		clearUnlockMemo();
		res = createMockResponse();
		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'key' });
		mockRepository.touchAvailabilityAdByLink = vi.fn().mockResolvedValue(undefined);
		mockGetAllDebridUser.mockResolvedValue({ isPremium: true } as any);
	});

	// AllDebrid's recorded releases play by their saved /f/ link; one that unlocked still
	// serves, so its record stays in Cast's window. Nothing refreshed one before.
	it('keeps the record of a saved link that unlocked, and only that', async () => {
		mockUnlockLink.mockResolvedValue({ link: 'https://cdn.test/file.mkv' } as any);
		await handler(createMockRequest({ query: { userid: 'user1', hash: `${ID}:0` } }), res);
		await vi.waitFor(() =>
			expect(mockRepository.touchAvailabilityAdByLink).toHaveBeenCalledWith(LINK)
		);

		vi.mocked(mockRepository.touchAvailabilityAdByLink).mockClear();
		clearUnlockMemo();
		mockUnlockLink.mockRejectedValue(adError('LINK_DOWN'));
		mockRepository.removeDeadAllDebridLink = vi.fn().mockResolvedValue(undefined);
		await handler(
			createMockRequest({ query: { userid: 'user1', hash: `${ID}:0` } }),
			createMockResponse()
		);
		expect(mockRepository.touchAvailabilityAdByLink).not.toHaveBeenCalled();
	});

	// A saved link is the source itself - there is no magnet id to look up, and
	// parseInt on the encoded URL is NaN, which would 400 the request outright.
	it('unlocks the encoded link and redirects', async () => {
		mockUnlockLink.mockResolvedValue({ link: 'https://cdn.test/file.mkv' } as any);
		await handler(createMockRequest({ query: { userid: 'user1', hash: `${ID}:0` } }), res);
		expect(mockUnlockLink).toHaveBeenCalledWith('key', LINK);
		expect(mockGetMagnetFiles).not.toHaveBeenCalled();
		expect(res.redirect).toHaveBeenCalledWith('https://cdn.test/file.mkv');
	});

	it('plays the file notice when the link will not unlock', async () => {
		mockUnlockLink.mockRejectedValue(adError('LINK_DOWN'));
		await handler(createMockRequest({ query: { userid: 'user1', hash: `${ID}:0` } }), res);
		expect(res.redirect).toHaveBeenCalledWith(307, VIDEO('file-unavailable'));
	});

	// An LG webOS Stremio player asked for one play URL 5,517 times in two hours, and
	// every request unlocked a new AllDebrid link: AllDebrid warned the account for
	// "thousands of links without any download". Replays the first 120 of them.
	it('unlocks once for a player that keeps asking for the same file', async () => {
		let minted = 0;
		mockUnlockLink.mockImplementation(
			async () => ({ link: `https://cdn.test/${++minted}` }) as any
		);
		const offsets: number[] = burst.offsetsSeconds;
		for (const second of new Set(offsets)) {
			const same = offsets.filter((o) => o === second);
			const answers = same.map(() => createMockResponse());
			await Promise.all(
				answers.map((r) =>
					handler(
						createMockRequest({
							query: { userid: 'user1', hash: `${ID}:0` },
							headers: { 'user-agent': burst.userAgent },
						}),
						r
					)
				)
			);
			for (const r of answers) expect(r.redirect).toHaveBeenCalledWith('https://cdn.test/1');
		}
		expect(mockUnlockLink).toHaveBeenCalledTimes(1);
	});

	it('asks AllDebrid again after a refusal, and for another account', async () => {
		mockUnlockLink.mockRejectedValueOnce(adError('LINK_DOWN'));
		mockRepository.removeDeadAllDebridLink = vi.fn().mockResolvedValue(undefined);
		await handler(createMockRequest({ query: { userid: 'user1', hash: `${ID}:0` } }), res);
		mockUnlockLink.mockResolvedValue({ link: 'https://cdn.test/file.mkv' } as any);
		const again = createMockResponse();
		await handler(createMockRequest({ query: { userid: 'user1', hash: `${ID}:0` } }), again);
		expect(again.redirect).toHaveBeenCalledWith('https://cdn.test/file.mkv');

		mockRepository.getAllDebridCastProfile = vi.fn().mockResolvedValue({ apiKey: 'other' });
		await handler(
			createMockRequest({ query: { userid: 'user2', hash: `${ID}:0` } }),
			createMockResponse()
		);
		expect(mockUnlockLink).toHaveBeenLastCalledWith('other', LINK);
		expect(mockUnlockLink).toHaveBeenCalledTimes(3);
	});

	it('still rejects a genuinely malformed id', async () => {
		await handler(createMockRequest({ query: { userid: 'user1', hash: 'abc:0' } }), res);
		expect(res.status).toHaveBeenCalledWith(400);
	});
});
