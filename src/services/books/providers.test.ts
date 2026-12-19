import {
	createTorrent,
	deleteTorrent,
	getTorrentList,
	requestDownloadLink,
} from '@/services/torbox';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listTorrentFiles, NotCachedError } from './providers';

vi.mock('@/services/torbox', () => ({
	createTorrent: vi.fn(),
	deleteTorrent: vi.fn(),
	getTorrentList: vi.fn(),
	requestDownloadLink: vi.fn(),
}));

// What TorBox listed for r_752000 on 2026-12-19: one 14 GB zip it packed the 1,000 books into.
const listing = (createdAt: string) => ({
	success: true,
	data: {
		id: 177207379,
		hash: '0110649ba72712e0cfe6355963c28a9c5b1b8a1d',
		created_at: createdAt,
		files: [{ id: 0, name: '752000/752000.zip', size: 14248224217 }],
	},
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(createTorrent).mockResolvedValue({
		success: true,
		detail: 'Found Cached Torrent. Using Cached Torrent.',
		data: { torrent_id: 177207379 },
	} as never);
	vi.mocked(requestDownloadLink).mockResolvedValue({
		success: true,
		data: 'https://tb.example/zip',
	} as never);
	vi.mocked(deleteTorrent).mockResolvedValue({ success: true } as never);
});

describe('TorBox', () => {
	it('adds cached-only without seeding, and deletes the torrent it added once done', async () => {
		vi.mocked(getTorrentList).mockResolvedValue(listing(new Date().toISOString()) as never);
		const torrent = await listTorrentFiles(
			'tb',
			'key',
			'0110649ba72712e0cfe6355963c28a9c5b1b8a1d'
		);
		expect(createTorrent).toHaveBeenCalledWith('key', {
			magnet: '0110649ba72712e0cfe6355963c28a9c5b1b8a1d',
			add_only_if_cached: true,
			seed: '3',
		});
		expect(torrent.files.map((f) => f.path)).toEqual(['752000/752000.zip']);
		expect(await torrent.files[0].link()).toBe('https://tb.example/zip');
		await torrent.release();
		expect(deleteTorrent).toHaveBeenCalledWith('key', 177207379);
	});

	it("never deletes a torrent the user's list already held", async () => {
		// Re-adding returns the existing torrent with its original created_at.
		vi.mocked(getTorrentList).mockResolvedValue(listing('2026-11-02T08:00:00Z') as never);
		const torrent = await listTorrentFiles(
			'tb',
			'key',
			'0110649ba72712e0cfe6355963c28a9c5b1b8a1d'
		);
		await torrent.release();
		expect(deleteTorrent).not.toHaveBeenCalled();
	});

	it('reports a torrent TorBox no longer has cached', async () => {
		vi.mocked(createTorrent).mockResolvedValue({
			success: false,
			detail: 'not cached',
			data: null,
		} as never);
		await expect(listTorrentFiles('tb', 'key', 'a'.repeat(40))).rejects.toThrow(NotCachedError);
	});
});
