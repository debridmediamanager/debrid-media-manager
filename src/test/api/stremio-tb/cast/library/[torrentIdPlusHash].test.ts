import handler from '@/pages/api/stremio-tb/cast/library/[torrentIdPlusHash]';
import { repository } from '@/services/repository';
import {
	getTorrentList,
	getWebDownloadList,
	requestDownloadLink,
	requestWebDownloadLink,
} from '@/services/torbox';
import myLoveEunDong from '@/test/fixtures/torbox/my-love-eun-dong-checkcached.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { generateTorBoxUserId } from '@/utils/torboxCastApiHelpers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/torbox');
vi.mock('@/utils/torboxCastApiHelpers');
// `requestdl` spacing: a 16-episode cast would otherwise wait out 15 pauses
vi.mock('@/utils/delay', () => ({ delay: vi.fn().mockResolvedValue(undefined) }));

const mockRepository = vi.mocked(repository);
const mockGetTorrentList = vi.mocked(getTorrentList);
const mockGetWebDownloadList = vi.mocked(getWebDownloadList);
const mockRequestDownloadLink = vi.mocked(requestDownloadLink);
const mockRequestWebDownloadLink = vi.mocked(requestWebDownloadLink);

const TORRENT_HASH = 'fbadffe5476df0674dbec75e81426895e40b6427';
const WEB_DOWNLOAD_HASH = 'd41d8cd98f00b204e9800998ecf8427e';

const item = (id: number, hash: string) => ({
	id,
	hash,
	name: 'Some Movie 2021.mkv',
	files: [{ id: 0, name: 'Some Movie 2021.mkv', size: 1000 }],
});

describe('/api/stremio-tb/cast/library/[torrentIdPlusHash]', () => {
	let res: ReturnType<typeof createMockResponse>;
	const originalOrigin = process.env.DMM_ORIGIN;

	beforeEach(() => {
		process.env.DMM_ORIGIN = 'https://dmm.test';
		vi.clearAllMocks();
		res = createMockResponse();
		vi.mocked(generateTorBoxUserId).mockResolvedValue('user1');
		mockRepository.getIMDBIdByHash = vi.fn().mockResolvedValue('tt1234567');
		mockRepository.saveIMDBIdMapping = vi.fn().mockResolvedValue(undefined);
		// a typed title belongs where the member put it unless a test says otherwise
		mockRepository.titleToRecord = vi.fn(async (imdbId: string) => ({ imdbId }));
		mockRepository.saveTorBoxCast = vi.fn().mockResolvedValue(undefined);
	});

	afterAll(() => {
		process.env.DMM_ORIGIN = originalOrigin;
	});

	// an id the library identified from the filename casts, but is not filed under the
	// hash: it would come back as a page-add row agreeing with the identifier
	it('casts with an identified imdb id without saving the mapping', async () => {
		mockRepository.getIMDBIdByHash = vi.fn().mockResolvedValue(null);
		mockGetTorrentList.mockResolvedValue({
			success: true,
			data: item(123, TORRENT_HASH),
		} as any);
		mockRequestDownloadLink.mockResolvedValue({
			success: true,
			data: 'https://stream.test/torrent.mkv',
		} as any);

		const req = createMockRequest({
			query: {
				torrentIdPlusHash: `123:${TORRENT_HASH}`,
				apiKey: 'key',
				imdbId: 'tt7654321',
				identified: '1',
			},
		});
		await handler(req, res);

		expect(mockRepository.saveIMDBIdMapping).not.toHaveBeenCalled();
		expect(mockRepository.saveTorBoxCast).toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	// A typed title becomes the release's title for every member and puts the cast in that
	// title's shared list, so it is checked like a page's availability report.
	it('refuses a typed title the release plainly is not, and casts nothing', async () => {
		mockRepository.getIMDBIdByHash = vi.fn().mockResolvedValue(null);
		mockRepository.titleToRecord = vi.fn().mockResolvedValue({ refused: 'year' });
		mockGetTorrentList.mockResolvedValue({
			success: true,
			data: item(123, TORRENT_HASH),
		} as any);

		const req = createMockRequest({
			query: { torrentIdPlusHash: `123:${TORRENT_HASH}`, apiKey: 'key', imdbId: 'tt1922777' },
		});
		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(400);
		expect(mockRepository.saveIMDBIdMapping).not.toHaveBeenCalled();
		expect(mockRepository.saveTorBoxCast).not.toHaveBeenCalled();
	});

	it('files a typed title the cleaner moved under the film it belongs to', async () => {
		mockRepository.getIMDBIdByHash = vi.fn().mockResolvedValue(null);
		mockRepository.titleToRecord = vi.fn().mockResolvedValue({ imdbId: 'tt0114746' });
		mockGetTorrentList.mockResolvedValue({
			success: true,
			data: item(123, TORRENT_HASH),
		} as any);
		mockRequestDownloadLink.mockResolvedValue({
			success: true,
			data: 'https://stream.test/torrent.mkv',
		} as any);

		const req = createMockRequest({
			query: { torrentIdPlusHash: `123:${TORRENT_HASH}`, apiKey: 'key', imdbId: 'tt0111161' },
		});
		await handler(req, res);

		expect(mockRepository.saveIMDBIdMapping).toHaveBeenCalledWith(TORRENT_HASH, 'tt0114746');
		expect(vi.mocked(mockRepository.saveTorBoxCast).mock.calls[0][0]).toBe('tt0114746');
	});

	it('rejects a non-numeric id', async () => {
		const req = createMockRequest({
			query: { torrentIdPlusHash: `abc:${TORRENT_HASH}`, apiKey: 'key' },
		});
		await handler(req, res);
		expect(res.status).toHaveBeenCalledWith(400);
	});

	it('casts a torrent through the torrent endpoints', async () => {
		mockGetTorrentList.mockResolvedValue({
			success: true,
			data: item(123, TORRENT_HASH),
		} as any);
		mockRequestDownloadLink.mockResolvedValue({
			success: true,
			data: 'https://stream.test/torrent.mkv',
		} as any);

		const req = createMockRequest({
			query: { torrentIdPlusHash: `123:${TORRENT_HASH}`, apiKey: 'key' },
		});
		await handler(req, res);

		expect(mockGetTorrentList).toHaveBeenCalledWith('key', { id: 123 });
		expect(mockRequestDownloadLink).toHaveBeenCalledWith('key', {
			torrent_id: 123,
			file_id: 0,
		});
		expect(mockGetWebDownloadList).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	// Regression: TorBoxCast is unique on (imdbId, userId, hash), so every video
	// file without a season/episode used to be written to the bare imdb id and
	// overwrite the one before it - a movie with extras kept whichever file came
	// last, and each of the discarded writes still spent a `requestdl` call.
	it('writes one row for a movie shipped with extras, and it is the feature', async () => {
		mockGetTorrentList.mockResolvedValue({
			success: true,
			data: {
				id: 42,
				hash: TORRENT_HASH,
				name: 'Some Movie 2021',
				files: [
					{ id: 3, name: 'Trailer.mkv', size: 200 },
					{ id: 7, name: 'Some Movie 2021.mkv', size: 90000 },
					{ id: 9, name: 'Behind.The.Scenes.mkv', size: 800 },
				],
			},
		} as any);
		mockRequestDownloadLink.mockResolvedValue({ success: true, data: 'https://tb/dl' } as any);

		const req = createMockRequest({
			query: { torrentIdPlusHash: `42:${TORRENT_HASH}`, apiKey: 'key' },
		});
		await handler(req, res);

		expect(mockRequestDownloadLink).toHaveBeenCalledTimes(1);
		expect(mockRepository.saveTorBoxCast).toHaveBeenCalledTimes(1);
		expect(mockRepository.saveTorBoxCast).toHaveBeenCalledWith(
			'tt1234567',
			'user1',
			TORRENT_HASH,
			'Some Movie 2021.mkv',
			'https://tb/dl',
			expect.any(Number),
			42,
			7
		);
	});

	// Regression: `[BigBoss]My Love Eun Dong 6 серия.mp4` names an episode and no
	// season, so the cast of this real release kept one row - episode 6, the
	// biggest - under the series' bare imdb id. A show's files are season 1.
	it('casts each episode of a show whose files name no season as season 1', async () => {
		mockRepository.getIMDBIdByHash = vi.fn().mockResolvedValue(myLoveEunDong.imdbId);
		mockRepository.getImdbTitleType = vi.fn().mockResolvedValue(myLoveEunDong.titleType);
		mockGetTorrentList.mockResolvedValue({
			success: true,
			data: { id: 77, ...myLoveEunDong.torrent },
		} as any);
		mockRequestDownloadLink.mockResolvedValue({ success: true, data: 'https://tb/dl' } as any);

		const req = createMockRequest({
			query: { torrentIdPlusHash: `77:${myLoveEunDong.torrent.hash}`, apiKey: 'key' },
		});
		await handler(req, res);

		const keys = vi.mocked(mockRepository.saveTorBoxCast).mock.calls.map((c) => c[0]);
		expect(keys).toHaveLength(16);
		expect(new Set(keys)).toEqual(
			new Set(Array.from({ length: 16 }, (_, i) => `tt4791426:1:${i + 1}`))
		);
		expect(mockRepository.saveTorBoxCast).toHaveBeenCalledWith(
			'tt4791426:1:6',
			'user1',
			myLoveEunDong.torrent.hash,
			'[BigBoss]My Love Eun Dong 6 серия.mp4',
			'https://tb/dl',
			expect.any(Number),
			77,
			myLoveEunDong.torrent.files.find((f) => f.name.endsWith(' 6 серия.mp4'))!.id
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('reports the files it could not get a link for instead of dropping them', async () => {
		mockGetTorrentList.mockResolvedValue({
			success: true,
			data: {
				id: 42,
				hash: TORRENT_HASH,
				name: 'Some Show',
				files: [
					{ id: 1, name: 'Show.S01E01.mkv', size: 100 },
					{ id: 2, name: 'Show.S01E02.mkv', size: 100 },
				],
			},
		} as any);
		mockRequestDownloadLink
			.mockResolvedValueOnce({ success: true, data: 'https://tb/dl' } as any)
			.mockResolvedValueOnce({ success: false } as any);

		const req = createMockRequest({
			query: { torrentIdPlusHash: `42:${TORRENT_HASH}`, apiKey: 'key' },
		});
		await handler(req, res);

		const payload = res._getData() as any;
		expect(payload.status).toBe('success');
		expect(payload.failedFiles).toEqual(['Show.S01E02.mkv']);
	});

	it('casts a web download through the webdl endpoints', async () => {
		mockGetWebDownloadList.mockResolvedValue({
			success: true,
			data: item(77, WEB_DOWNLOAD_HASH),
		} as any);
		mockRequestWebDownloadLink.mockResolvedValue({
			success: true,
			data: 'https://stream.test/webdl.mkv',
		} as any);

		const req = createMockRequest({
			query: { torrentIdPlusHash: `w77:${WEB_DOWNLOAD_HASH}`, apiKey: 'key' },
		});
		await handler(req, res);

		expect(mockGetWebDownloadList).toHaveBeenCalledWith('key', { id: 77 });
		expect(mockGetTorrentList).not.toHaveBeenCalled();
		expect(mockRequestWebDownloadLink).toHaveBeenCalledWith('key', {
			web_id: 77,
			file_id: 0,
		});
		expect(mockRepository.saveTorBoxCast).toHaveBeenCalledWith(
			'tt1234567',
			'user1',
			WEB_DOWNLOAD_HASH,
			'Some Movie 2021.mkv',
			'https://stream.test/webdl.mkv',
			expect.any(Number),
			77,
			0
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('asks for an imdb id when a web download has no mapping yet', async () => {
		mockRepository.getIMDBIdByHash = vi.fn().mockResolvedValue('');
		mockGetWebDownloadList.mockResolvedValue({
			success: true,
			data: item(77, WEB_DOWNLOAD_HASH),
		} as any);

		const req = createMockRequest({
			query: { torrentIdPlusHash: `w77:${WEB_DOWNLOAD_HASH}`, apiKey: 'key' },
		});
		await handler(req, res);

		expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'need_imdb_id' }));
	});
});
