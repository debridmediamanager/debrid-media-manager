import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository', () => ({
	repository: {
		getTorBoxCastProfile: vi.fn(),
		identifyLibraryHashes: vi.fn(async () => new Map()),
	},
}));

vi.mock('@/services/torbox', () => ({
	getTorrentList: vi.fn(),
	getWebDownloadList: vi.fn(),
	getUsenetList: vi.fn(),
}));

import { repository as db } from '@/services/repository';
import { getTorrentList, getUsenetList, getWebDownloadList } from '@/services/torbox';
import { _resetLibraryCopiesForTest } from '@/services/torboxLibraryCopy';
import type { TorBoxResponse, TorBoxTorrentInfo, TorBoxWebDownload } from '@/services/types';
import { getTorBoxDMMLibrary, getTorBoxDMMTorrent, PAGE_SIZE } from './torboxCastCatalogHelper';

const READY = { download_finished: true, download_present: true };

describe('torboxCastCatalogHelper', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		_resetLibraryCopiesForTest();
		process.env.DMM_ORIGIN = 'https://debridmediamanager.com';
		// Most cases are about torrents; the merged web-download list is opted into.
		vi.mocked(getWebDownloadList).mockResolvedValue({ success: true, data: [] } as any);
		vi.mocked(getUsenetList).mockResolvedValue({ success: true, data: [] } as any);
	});

	describe('PAGE_SIZE', () => {
		it('is 12', () => {
			expect(PAGE_SIZE).toBe(12);
		});
	});

	describe('getTorBoxDMMLibrary', () => {
		it('returns 401 when no profile found', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue(null);

			const result = await getTorBoxDMMLibrary('user1', 1);

			expect(result).toEqual({
				error: 'Go to DMM and connect your TorBox account',
				status: 401,
			});
		});

		// Read as "no profile", a database blip would tell the member to set up
		// an addon that is fine.
		it('lets a profile lookup error propagate', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockRejectedValue(new Error('DB error'));

			await expect(getTorBoxDMMLibrary('user1', 1)).rejects.toThrow('DB error');
		});

		it('returns 500 when torrent list fails', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({ success: false, data: null } as any);

			const result = await getTorBoxDMMLibrary('user1', 1);

			expect(result).toEqual({
				error: 'Failed to get user torrents list',
				status: 500,
			});
		});

		it('returns metas for torrent array', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: [
					{ ...READY, id: 1, name: 'Movie A' },
					{ ...READY, id: 2, name: 'Movie B' },
				],
			} as any);

			const result = await getTorBoxDMMLibrary('user1', 1);

			expect(result.status).toBe(200);
			expect(result.data!.metas).toEqual([
				{ id: 'dmm-tb:1', name: 'Movie A', type: 'other' },
				{ id: 'dmm-tb:2', name: 'Movie B', type: 'other' },
			]);
		});

		it('wraps single torrent object in array', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: { ...READY, id: 99, name: 'Single' },
			} as any);

			const result = await getTorBoxDMMLibrary('user1', 1);

			expect(result.data!.metas).toHaveLength(1);
			expect(result.data!.metas[0].id).toBe('dmm-tb:99');
		});

		it('sets hasMore true when results equal PAGE_SIZE', async () => {
			const torrents = Array.from({ length: PAGE_SIZE }, (_, i) => ({
				...READY,
				id: i,
				name: `T${i}`,
			}));
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: torrents,
			} as any);

			const result = await getTorBoxDMMLibrary('user1', 1);

			expect(result.data!.hasMore).toBe(true);
		});

		it('sets hasMore false when results less than PAGE_SIZE', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: [{ ...READY, id: 1, name: 'Only' }],
			} as any);

			const result = await getTorBoxDMMLibrary('user1', 1);

			expect(result.data!.hasMore).toBe(false);
		});
	});

	describe('getTorBoxDMMTorrent', () => {
		it('returns 401 when no profile found', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue(null);

			const result = await getTorBoxDMMTorrent('user1', '123');

			expect(result).toEqual({
				error: 'Go to DMM and connect your TorBox account',
				status: 401,
			});
		});

		it('returns 400 for invalid torrent ID', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);

			const result = await getTorBoxDMMTorrent('user1', 'not-a-number');

			expect(result).toEqual({
				error: 'Invalid torrent ID',
				status: 400,
			});
		});

		it('returns 500 when torrent list fails', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: false,
				data: null,
			} as any);

			const result = await getTorBoxDMMTorrent('user1', '123');

			expect(result).toEqual({
				error: 'Failed to get torrent info',
				status: 500,
			});
		});

		it('returns 404 when torrent not found in results', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: [],
			} as any);

			const result = await getTorBoxDMMTorrent('user1', '123');

			expect(result).toEqual({
				error: 'Torrent not found',
				status: 404,
			});
		});

		it('returns torrent meta with files as videos', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: {
					...READY,
					id: 42,
					name: 'Test Torrent',
					files: [
						{ id: 1, name: 'file1.mkv', short_name: 'file1', size: 1073741824 },
						{ id: 2, name: 'file2.mp4', short_name: 'file2', size: 2147483648 },
					],
				},
			} as any);

			const result = await getTorBoxDMMTorrent('user1', '42');

			expect(result.status).toBe(200);
			expect(result.data!.meta.id).toBe('dmm-tb:42');
			expect(result.data!.meta.type).toBe('other');
			expect(result.data!.meta.videos).toHaveLength(2);
			expect(result.data!.meta.videos[0].streams[0].url).toContain(
				'/api/stremio-tb/user1/play/42:'
			);
		});

		it('handles torrent with no files', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: { ...READY, id: 10, name: 'Empty', files: [] },
			} as any);

			const result = await getTorBoxDMMTorrent('user1', '10');

			expect(result.status).toBe(200);
			expect(result.data!.meta.videos).toHaveLength(0);
		});

		it('handles single torrent object (not array)', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: {
					...READY,
					id: 5,
					name: 'Single',
					files: [{ id: 1, name: 'video.mkv', short_name: 'video', size: 500000000 }],
				},
			} as any);

			const result = await getTorBoxDMMTorrent('user1', '5');

			expect(result.status).toBe(200);
			expect(result.data!.meta.name).toContain('Single');
		});

		it('sorts videos by title', async () => {
			vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
			vi.mocked(getTorrentList).mockResolvedValue({
				success: true,
				data: {
					...READY,
					id: 1,
					name: 'Show',
					files: [
						{ id: 2, name: 'z-file.mkv', short_name: 'z-file', size: 100 },
						{ id: 1, name: 'a-file.mkv', short_name: 'a-file', size: 100 },
					],
				},
			} as any);

			const result = await getTorBoxDMMTorrent('user1', '1');

			const titles = result.data!.meta.videos.map((v: any) => v.title);
			expect(titles[0]).toMatch(/^a-file/);
			expect(titles[1]).toMatch(/^z-file/);
		});
	});
});

describe('torboxCastCatalogHelper web downloads', () => {
	const webDownloads = (count: number, offset = 0) =>
		Array.from({ length: count }, (_, i) => ({
			...READY,
			id: 1000 + offset + i,
			name: `W${offset + i}`,
		}));
	const torrents = (count: number, offset = 0) =>
		Array.from({ length: count }, (_, i) => ({
			...READY,
			id: offset + i,
			name: `T${offset + i}`,
		}));

	beforeEach(() => {
		vi.clearAllMocks();
		_resetLibraryCopiesForTest();
		process.env.DMM_ORIGIN = 'https://debridmediamanager.com';
		vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
		vi.mocked(getUsenetList).mockResolvedValue({ success: true, data: [] } as any);
	});

	// Web downloads are a whole second library TorBox keeps in its own table.
	// The catalog listed only torrents, so 73 of them were invisible in Stremio
	// while the DMM web library showed them.
	it('lists web downloads ahead of torrents, prefixing their ids with w', async () => {
		vi.mocked(getWebDownloadList).mockResolvedValue({
			success: true,
			data: webDownloads(2),
		} as any);
		vi.mocked(getTorrentList).mockResolvedValue({ success: true, data: torrents(3) } as any);

		const result = await getTorBoxDMMLibrary('user1', 1);
		if ('error' in result) throw new Error(result.error);

		expect(result.data.metas.map((m) => m.id)).toEqual([
			'dmm-tb:w1000',
			'dmm-tb:w1001',
			'dmm-tb:0',
			'dmm-tb:1',
			'dmm-tb:2',
		]);
	});

	it('continues torrents where the straddling page stopped', async () => {
		vi.mocked(getWebDownloadList).mockResolvedValue({
			success: true,
			data: webDownloads(14),
		} as TorBoxResponse<TorBoxWebDownload[]>);
		vi.mocked(getTorrentList).mockResolvedValue({
			success: true,
			data: torrents(30),
		} as TorBoxResponse<TorBoxTorrentInfo[]>);

		const second = await getTorBoxDMMLibrary('user1', 2);
		const third = await getTorBoxDMMLibrary('user1', 3);
		expect(second.data?.metas.map((m) => m.id)).toEqual([
			'dmm-tb:w1012',
			'dmm-tb:w1013',
			...Array.from({ length: 10 }, (_, i) => `dmm-tb:${i}`),
		]);
		expect(third.data?.metas.map((m) => m.id)).toEqual(
			Array.from({ length: PAGE_SIZE }, (_, i) => `dmm-tb:${10 + i}`)
		);
	});

	it('fills a page from web downloads alone', async () => {
		vi.mocked(getWebDownloadList).mockResolvedValue({
			success: true,
			data: webDownloads(PAGE_SIZE),
		} as any);
		vi.mocked(getTorrentList).mockResolvedValue({ success: true, data: torrents(3) } as any);

		const result = await getTorBoxDMMLibrary('user1', 1);
		if ('error' in result) throw new Error(result.error);

		expect(result.data.metas.every((m) => m.id.startsWith('dmm-tb:w'))).toBe(true);
		expect(result.data.hasMore).toBe(true);
	});

	// A web download outage must not cost the user their torrents.
	it('still serves torrents when the web download list fails', async () => {
		vi.mocked(getWebDownloadList).mockRejectedValue(new Error('TorBox down'));
		vi.mocked(getTorrentList).mockResolvedValue({ success: true, data: torrents(2) } as any);

		const result = await getTorBoxDMMLibrary('user1', 1);
		if ('error' in result) throw new Error(result.error);
		expect(result.data.metas.map((m) => m.id)).toEqual(['dmm-tb:0', 'dmm-tb:1']);
	});

	it('builds a web download meta from the webdl table, not the torrent one', async () => {
		vi.mocked(getWebDownloadList).mockResolvedValue({
			success: true,
			data: [
				{
					...READY,
					id: 1599037,
					name: 'ztest.rar',
					files: [{ id: 0, short_name: 'ztest.rar', size: 1024 ** 3 }],
				},
			],
		} as any);

		const result = await getTorBoxDMMTorrent('user1', 'w1599037');
		if ('error' in result) throw new Error(result.error);

		expect(getWebDownloadList).toHaveBeenCalledWith('key', { id: 1599037 });
		expect(getTorrentList).not.toHaveBeenCalled();
		expect(result.data.meta.id).toBe('dmm-tb:w1599037');
		expect(result.data.meta.videos[0].streams[0].url).toBe(
			'https://debridmediamanager.com/api/stremio-tb/user1/play/w1599037:0'
		);
	});

	it('rejects an id that is neither a torrent nor a web download', async () => {
		expect(await getTorBoxDMMTorrent('user1', 'nonsense')).toMatchObject({ status: 400 });
	});
});

describe('torboxCastCatalogHelper usenet downloads', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		_resetLibraryCopiesForTest();
		process.env.DMM_ORIGIN = 'https://debridmediamanager.com';
		vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
		vi.mocked(getWebDownloadList).mockResolvedValue({ success: true, data: [] } as any);
		vi.mocked(getUsenetList).mockResolvedValue({ success: true, data: [] } as any);
		vi.mocked(getTorrentList).mockResolvedValue({ success: true, data: [] } as any);
	});

	// Usenet is TorBox's third download table. It shares an id space with neither
	// of the others, so its entries carry a `u` prefix.
	it('lists usenet downloads after web downloads and before torrents', async () => {
		vi.mocked(getWebDownloadList).mockResolvedValue({
			success: true,
			data: [{ ...READY, id: 1, name: 'W' }],
		} as any);
		vi.mocked(getUsenetList).mockResolvedValue({
			success: true,
			data: [{ ...READY, id: 2367148, name: 'Big Buck Bunny' }],
		} as any);
		vi.mocked(getTorrentList).mockResolvedValue({
			success: true,
			data: [{ ...READY, id: 9, name: 'T' }],
		} as any);

		const result = await getTorBoxDMMLibrary('user1', 1);
		if ('error' in result) throw new Error(result.error);
		expect(result.data.metas.map((m) => m.id)).toEqual([
			'dmm-tb:w1',
			'dmm-tb:u2367148',
			'dmm-tb:9',
		]);
	});

	it('reads a u-prefixed meta from the usenet table', async () => {
		vi.mocked(getUsenetList).mockResolvedValue({
			success: true,
			data: [
				{
					...READY,
					id: 2367148,
					name: 'Big Buck Bunny 480p test',
					files: [{ id: 0, short_name: 'bbb.mov', size: 1024 ** 3 }],
				},
			],
		} as any);

		const result = await getTorBoxDMMTorrent('user1', 'u2367148');
		if ('error' in result) throw new Error(result.error);

		expect(getUsenetList).toHaveBeenCalledWith('key', { id: 2367148 });
		expect(getTorrentList).not.toHaveBeenCalled();
		expect(getWebDownloadList).not.toHaveBeenCalled();
		expect(result.data.meta.videos[0].streams[0].url).toBe(
			'https://debridmediamanager.com/api/stremio-tb/user1/play/u2367148:0'
		);
	});

	it('still serves the rest when the usenet list fails', async () => {
		vi.mocked(getUsenetList).mockRejectedValue(new Error('TorBox down'));
		vi.mocked(getTorrentList).mockResolvedValue({
			success: true,
			data: [{ ...READY, id: 9, name: 'T' }],
		} as any);

		const result = await getTorBoxDMMLibrary('user1', 1);
		if ('error' in result) throw new Error(result.error);
		expect(result.data.metas.map((m) => m.id)).toEqual(['dmm-tb:9']);
	});
});

// TorBox web and usenet downloads carry no info hash, so only torrents can be
// matched to a title.
describe('torboxCastCatalogHelper library art', () => {
	const HASH = '0570516261fb339abb9dec9809fbf5c8951e166d';
	const art = {
		imdb_id: 'tt0816692',
		poster: 'https://images.metahub.space/poster/small/tt0816692/img',
		background: 'https://images.metahub.space/background/medium/tt0816692/img',
		description: 'Interstellar',
		releaseInfo: '2014',
	};

	beforeEach(() => {
		vi.clearAllMocks();
		_resetLibraryCopiesForTest();
		process.env.DMM_ORIGIN = 'https://debridmediamanager.com';
		vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey: 'key' } as any);
		vi.mocked(db.identifyLibraryHashes).mockResolvedValue(
			new Map([[HASH, { imdbId: 'tt0816692', title: 'Interstellar', year: 2014 }]])
		);
		vi.mocked(getUsenetList).mockResolvedValue({ success: true, data: [] } as any);
	});

	it('puts a cover on a torrent DMM knows by hash and leaves a web download bare', async () => {
		vi.mocked(getWebDownloadList).mockResolvedValue({
			success: true,
			data: [{ ...READY, id: 7, name: 'archive.7z' }],
		} as any);
		vi.mocked(getTorrentList).mockResolvedValue({
			success: true,
			data: [{ ...READY, id: 1, name: 'Interstellar (2014).mkv', hash: HASH }],
		} as any);

		const result = await getTorBoxDMMLibrary('user1', 1);
		if ('error' in result) throw new Error(result.error);

		expect(db.identifyLibraryHashes).toHaveBeenCalledWith([HASH]);
		expect(result.data.metas).toEqual([
			{ id: 'dmm-tb:w7', name: 'archive.7z', type: 'other' },
			{ id: 'dmm-tb:1', name: 'Interstellar (2014).mkv', type: 'other', ...art },
		]);
	});

	it('gives an opened torrent the same art', async () => {
		vi.mocked(getTorrentList).mockResolvedValue({
			success: true,
			data: [
				{
					...READY,
					id: 1,
					name: 'Interstellar (2014).mkv',
					hash: HASH,
					files: [{ id: 0, name: 'Interstellar (2014).mkv', size: 1024 }],
				},
			],
		} as any);

		const result = await getTorBoxDMMTorrent('user1', '1');
		if ('error' in result) throw new Error(result.error);

		expect(result.data.meta).toMatchObject(art);
	});

	it('looks nothing up for an opened web download', async () => {
		vi.mocked(getWebDownloadList).mockResolvedValue({
			success: true,
			data: [{ ...READY, id: 7, name: 'archive.7z', files: [] }],
		} as any);

		const result = await getTorBoxDMMTorrent('user1', 'w7');
		if ('error' in result) throw new Error(result.error);

		expect(db.identifyLibraryHashes).not.toHaveBeenCalled();
		expect(result.data.meta).not.toHaveProperty('poster');
	});
});
