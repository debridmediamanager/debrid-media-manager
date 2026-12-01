import myLoveEunDong from '@/test/fixtures/torbox/my-love-eun-dong-checkcached.json';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/torbox', () => ({
	checkCachedStatus: vi.fn(),
	createTorrent: vi.fn(),
	deleteTorrent: vi.fn(),
	getTorrentList: vi.fn(),
	getWebDownloadList: vi.fn(),
	requestDownloadLink: vi.fn(),
	requestWebDownloadLink: vi.fn(),
}));

vi.mock('@/utils/delay', () => ({
	delay: vi.fn().mockResolvedValue(undefined),
}));

import {
	checkCachedStatus,
	createTorrent,
	deleteTorrent,
	getTorrentList,
	getWebDownloadList,
	requestDownloadLink,
	requestWebDownloadLink,
} from '@/services/torbox';
import {
	getBiggestFileTorBoxStreamUrl,
	getFileByNameTorBoxStreamUrl,
	getTorBoxStreamUrl,
	getTorBoxStreamUrlKeepTorrent,
	getWebDownloadStreamUrlByHash,
} from './getTorBoxStreamUrl';

const mockCheckCached = vi.mocked(checkCachedStatus);
const mockCreateTorrent = vi.mocked(createTorrent);
const mockDeleteTorrent = vi.mocked(deleteTorrent);
const mockGetTorrentList = vi.mocked(getTorrentList);
const mockGetWebDownloadList = vi.mocked(getWebDownloadList);
const mockRequestDownloadLink = vi.mocked(requestDownloadLink);
const mockRequestWebDownloadLink = vi.mocked(requestWebDownloadLink);

const API_KEY = 'test-api-key';
const HASH = 'abc123hash';

function makeTorrent(overrides: Record<string, any> = {}) {
	return {
		id: 42,
		hash: HASH,
		download_finished: true,
		download_present: true,
		download_state: 'completed',
		files: [
			{ id: 1, name: 'Movie.S01E03.mkv', short_name: 'Movie.S01E03.mkv', size: 1073741824 },
			{ id: 2, name: 'Sample.txt', short_name: 'Sample.txt', size: 1024 },
		],
		...overrides,
	};
}

function setupCached(cached = true) {
	mockCheckCached.mockResolvedValue({
		success: true,
		data: cached ? { [HASH]: { name: 'test', size: 100 } } : {},
	} as any);
}

function setupExistingTorrent(torrent: any = makeTorrent()) {
	mockGetTorrentList.mockResolvedValue({
		success: true,
		data: [torrent],
	} as any);
}

function setupNoExistingTorrent() {
	mockGetTorrentList.mockResolvedValue({
		success: true,
		data: [],
	} as any);
}

function setupCreateTorrent(torrentId = 42) {
	mockCreateTorrent.mockResolvedValue({
		success: true,
		data: { torrent_id: torrentId },
	} as any);
}

function setupDownloadLink(url = 'https://torbox.app/download/stream123') {
	mockRequestDownloadLink.mockResolvedValue({
		success: true,
		data: url,
	} as any);
}

beforeEach(() => {
	vi.clearAllMocks();
	mockDeleteTorrent.mockResolvedValue(undefined as any);
});

describe('getTorBoxStreamUrl', () => {
	it('returns stream URL for cached torrent with existing user torrent', async () => {
		setupCached();
		setupExistingTorrent();
		setupDownloadLink();

		const result = await getTorBoxStreamUrl(API_KEY, HASH, 1, 'movie');

		expect(result[0]).toBe('https://torbox.app/download/stream123');
		expect(result[4]).toBe(42);
		expect(result[5]).toBe(1);
		expect(mockCreateTorrent).not.toHaveBeenCalled();
	});

	it('creates new torrent when none exists', async () => {
		setupCached();
		setupNoExistingTorrent();
		setupCreateTorrent(99);
		mockGetTorrentList.mockResolvedValueOnce({ success: true, data: [] } as any);
		mockGetTorrentList.mockResolvedValueOnce({
			success: true,
			data: [makeTorrent({ id: 99 })],
		} as any);
		setupDownloadLink();

		const result = await getTorBoxStreamUrl(API_KEY, HASH, 1, 'movie');

		expect(mockCreateTorrent).toHaveBeenCalledWith(API_KEY, {
			magnet: `magnet:?xt=urn:btih:${HASH}`,
		});
		expect(result[4]).toBe(99);
	});

	it('parses season/episode for TV media type', async () => {
		setupCached();
		setupExistingTorrent();
		setupDownloadLink();

		const result = await getTorBoxStreamUrl(API_KEY, HASH, 1, 'tv');

		expect(result[1]).toBe(1);
		expect(result[2]).toBe(3);
	});

	it('returns -1 for season/episode for movie type', async () => {
		setupCached();
		setupExistingTorrent();
		setupDownloadLink();

		const result = await getTorBoxStreamUrl(API_KEY, HASH, 1, 'movie');

		expect(result[1]).toBe(-1);
		expect(result[2]).toBe(-1);
	});

	it('throws when not cached', async () => {
		setupCached(false);

		await expect(getTorBoxStreamUrl(API_KEY, HASH, 1, 'movie')).rejects.toThrow(
			'Torrent not cached on TorBox'
		);
	});

	it('throws when file not found', async () => {
		setupCached();
		setupExistingTorrent();

		await expect(getTorBoxStreamUrl(API_KEY, HASH, 999, 'movie')).rejects.toThrow(
			'File with ID 999 not found in torrent'
		);
	});

	it('cleans up torrent on error if added this call', async () => {
		setupCached();
		setupNoExistingTorrent();
		setupCreateTorrent(99);
		mockGetTorrentList.mockResolvedValueOnce({ success: true, data: [] } as any);
		mockGetTorrentList.mockResolvedValueOnce({
			success: true,
			data: [makeTorrent({ id: 99, files: [] })],
		} as any);

		await expect(getTorBoxStreamUrl(API_KEY, HASH, 1, 'movie')).rejects.toThrow(
			'File with ID 1 not found in torrent'
		);
		expect(mockDeleteTorrent).toHaveBeenCalledWith(API_KEY, 99);
	});

	it('does not clean up if torrent was pre-existing', async () => {
		setupCached();
		setupExistingTorrent(makeTorrent({ files: [] }));

		await expect(getTorBoxStreamUrl(API_KEY, HASH, 1, 'movie')).rejects.toThrow();
		expect(mockDeleteTorrent).not.toHaveBeenCalled();
	});
});

describe('getFileByNameTorBoxStreamUrl', () => {
	it('finds file by exact name match', async () => {
		setupCached();
		setupExistingTorrent();
		setupDownloadLink('https://torbox.app/download/byname');

		const result = await getFileByNameTorBoxStreamUrl(API_KEY, HASH, 'Movie.S01E03.mkv');

		expect(result[0]).toBe('https://torbox.app/download/byname');
		expect(result[4]).toBe('Movie.S01E03.mkv');
	});

	it('falls back to case-insensitive match', async () => {
		setupCached();
		setupExistingTorrent();
		setupDownloadLink('https://torbox.app/download/ci');

		const result = await getFileByNameTorBoxStreamUrl(API_KEY, HASH, 'movie.s01e03.mkv');

		expect(result[0]).toBe('https://torbox.app/download/ci');
	});

	it('throws when file not found', async () => {
		setupCached();
		setupExistingTorrent();

		await expect(
			getFileByNameTorBoxStreamUrl(API_KEY, HASH, 'nonexistent.mkv')
		).rejects.toThrow('File "nonexistent.mkv" not found in torrent');
	});
});

describe('getBiggestFileTorBoxStreamUrl', () => {
	it('finds largest file', async () => {
		setupCached();
		setupExistingTorrent();
		setupDownloadLink('https://torbox.app/download/biggest');

		const result = await getBiggestFileTorBoxStreamUrl(API_KEY, HASH);

		expect(result[0]).toBe('https://torbox.app/download/biggest');
		expect(result[3]).toBe(1);
		expect(result[4]).toBe('Movie.S01E03.mkv');
		expect(result[1]).toBe(1024);
	});
});

// A viewer resolving someone else's cast has to add that torrent to their own
// account - a TorBox torrent id only resolves inside the account that created
// it. They never asked for it, so the play and watch paths hand it back.
//
// Safe to do: measured 2026-08-24, a range request opened before the delete kept
// streaming for 44 s afterwards and completed its whole 50 MiB range, and a
// fresh seek on the same link still answered 206.
describe('releaseIfAdded', () => {
	it('deletes a torrent this call added, once the link exists', async () => {
		setupCached();
		setupNoExistingTorrent();
		setupCreateTorrent(77);
		mockGetTorrentList
			.mockResolvedValueOnce({ success: true, data: [] } as any)
			.mockResolvedValue({ success: true, data: [makeTorrent({ id: 77 })] } as any);
		setupDownloadLink('https://torbox.app/download/foreign');

		const [url] = await getBiggestFileTorBoxStreamUrl(API_KEY, HASH, { releaseIfAdded: true });

		expect(url).toBe('https://torbox.app/download/foreign');
		// The link is minted before the torrent goes away
		expect(mockRequestDownloadLink).toHaveBeenCalled();
		expect(mockDeleteTorrent).toHaveBeenCalledWith(API_KEY, 77);
	});

	it('leaves a torrent the viewer already had alone', async () => {
		setupCached();
		setupExistingTorrent();
		setupDownloadLink();

		await getBiggestFileTorBoxStreamUrl(API_KEY, HASH, { releaseIfAdded: true });

		expect(mockCreateTorrent).not.toHaveBeenCalled();
		expect(mockDeleteTorrent).not.toHaveBeenCalled();
	});

	it('keeps what it added when no policy is given, which is what casting wants', async () => {
		setupCached();
		setupNoExistingTorrent();
		setupCreateTorrent(77);
		mockGetTorrentList
			.mockResolvedValueOnce({ success: true, data: [] } as any)
			.mockResolvedValue({ success: true, data: [makeTorrent({ id: 77 })] } as any);
		setupDownloadLink();

		await getBiggestFileTorBoxStreamUrl(API_KEY, HASH);

		expect(mockDeleteTorrent).not.toHaveBeenCalled();
	});

	it('releases from the by-name lookup too', async () => {
		setupCached();
		setupNoExistingTorrent();
		setupCreateTorrent(77);
		mockGetTorrentList
			.mockResolvedValueOnce({ success: true, data: [] } as any)
			.mockResolvedValue({ success: true, data: [makeTorrent({ id: 77 })] } as any);
		setupDownloadLink();

		await getFileByNameTorBoxStreamUrl(API_KEY, HASH, 'Movie.S01E03.mkv', {
			releaseIfAdded: true,
		});

		expect(mockDeleteTorrent).toHaveBeenCalledWith(API_KEY, 77);
	});

	it('still cleans up on failure, and only once', async () => {
		setupCached();
		setupNoExistingTorrent();
		setupCreateTorrent(77);
		mockGetTorrentList
			.mockResolvedValueOnce({ success: true, data: [] } as any)
			.mockResolvedValue({ success: true, data: [makeTorrent({ id: 77 })] } as any);
		mockRequestDownloadLink.mockResolvedValue({ success: false } as any);

		await expect(
			getBiggestFileTorBoxStreamUrl(API_KEY, HASH, { releaseIfAdded: true })
		).rejects.toThrow();

		expect(mockDeleteTorrent).toHaveBeenCalledTimes(1);
	});
});

describe('getTorBoxStreamUrlKeepTorrent', () => {
	it('does not delete torrent on error', async () => {
		setupCached();
		setupNoExistingTorrent();
		setupCreateTorrent(99);
		mockGetTorrentList.mockResolvedValueOnce({ success: true, data: [] } as any);
		mockGetTorrentList.mockResolvedValueOnce({
			success: true,
			data: [makeTorrent({ id: 99, files: [] })],
		} as any);

		await expect(getTorBoxStreamUrlKeepTorrent(API_KEY, HASH, 1, 'movie')).rejects.toThrow(
			'File with ID 1 not found in torrent'
		);

		expect(mockDeleteTorrent).not.toHaveBeenCalled();
	});

	// Regression: the show page's Cast (TB) parsed `6 серия.mp4` - an episode
	// with no season - to season -1 and refused the file. On a show it is S01E06.
	it('reads an episode with no season named as season 1 of the series', async () => {
		const files = myLoveEunDong.torrent.files;
		const episode6 = files.find((f) => f.name.endsWith(' 6 серия.mp4'))!;
		setupCached();
		setupExistingTorrent(makeTorrent({ files }));
		setupDownloadLink();

		const result = await getTorBoxStreamUrlKeepTorrent(API_KEY, HASH, episode6.id, 'series');

		expect(result[1]).toBe(1);
		expect(result[2]).toBe(6);
	});
});

describe('getWebDownloadStreamUrlByHash', () => {
	const WEB_HASH = 'd41d8cd98f00b204e9800998ecf8427e';

	const makeWebDownload = (files: any[]) => ({
		id: 77,
		hash: WEB_HASH,
		name: 'Direct Movie.mkv',
		files,
	});

	it('resolves the biggest file when no filename is given', async () => {
		mockGetWebDownloadList.mockResolvedValue({
			success: true,
			data: [
				makeWebDownload([
					{ id: 0, name: 'sample.mkv', size: 10 },
					{ id: 1, name: 'Direct Movie.mkv', size: 1000 },
				]),
			],
		} as any);
		mockRequestWebDownloadLink.mockResolvedValue({
			success: true,
			data: 'https://stream.test/webdl.mkv',
		} as any);

		await expect(getWebDownloadStreamUrlByHash(API_KEY, WEB_HASH)).resolves.toBe(
			'https://stream.test/webdl.mkv'
		);
		expect(mockRequestWebDownloadLink).toHaveBeenCalledWith(API_KEY, {
			web_id: 77,
			file_id: 1,
		});
	});

	it('matches a file by name, case-insensitively and ignoring folders', async () => {
		mockGetWebDownloadList.mockResolvedValue({
			success: true,
			data: [
				makeWebDownload([
					{ id: 0, name: 'Show/Show.S01E01.mkv', size: 10 },
					{ id: 1, name: 'Show/Show.S01E02.mkv', size: 1000 },
				]),
			],
		} as any);
		mockRequestWebDownloadLink.mockResolvedValue({
			success: true,
			data: 'https://stream.test/ep01.mkv',
		} as any);

		await expect(
			getWebDownloadStreamUrlByHash(API_KEY, WEB_HASH.toUpperCase(), 'show.s01e01.mkv')
		).resolves.toBe('https://stream.test/ep01.mkv');
		expect(mockRequestWebDownloadLink).toHaveBeenCalledWith(API_KEY, {
			web_id: 77,
			file_id: 0,
		});
	});

	it('throws when the web download is not in the account', async () => {
		mockGetWebDownloadList.mockResolvedValue({ success: true, data: [] } as any);

		await expect(getWebDownloadStreamUrlByHash(API_KEY, WEB_HASH)).rejects.toThrow(
			'Web download not found on TorBox'
		);
	});

	it('throws when the web download has no files yet', async () => {
		mockGetWebDownloadList.mockResolvedValue({
			success: true,
			data: [makeWebDownload([])],
		} as any);

		await expect(getWebDownloadStreamUrlByHash(API_KEY, WEB_HASH)).rejects.toThrow(
			'No files in web download'
		);
	});

	it('throws when TorBox returns no link', async () => {
		mockGetWebDownloadList.mockResolvedValue({
			success: true,
			data: [makeWebDownload([{ id: 0, name: 'Direct Movie.mkv', size: 10 }])],
		} as any);
		mockRequestWebDownloadLink.mockResolvedValue({ success: false, data: null } as any);

		await expect(getWebDownloadStreamUrlByHash(API_KEY, WEB_HASH)).rejects.toThrow(
			'Failed to get download link'
		);
	});
});
