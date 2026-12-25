import {
	createTorrent,
	deleteTorrent,
	getTorrentList,
	requestDownloadLink,
} from '@/services/torbox';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
		expect(createTorrent).toHaveBeenCalledWith(
			'key',
			{
				magnet: '0110649ba72712e0cfe6355963c28a9c5b1b8a1d',
				add_only_if_cached: true,
				seed: '3',
			},
			{ timeout: undefined }
		);
		expect(torrent.files.map((f) => f.path)).toEqual(['752000/752000.zip']);
		expect(await torrent.files[0].link()).toBe('https://tb.example/zip');
		await torrent.release();
		expect(deleteTorrent).toHaveBeenCalledWith('key', 177207379);
	});

	it.each([400, 404])('takes a cached-only miss answered %s for not cached', async (status) => {
		// TorBox's answer to a hash it does not hold, 404 on 2026-12-24 (400 on 2026-09-18). Read as
		// a failure, it told readers TorBox could not be reached, 330 times that day.
		vi.mocked(createTorrent).mockRejectedValue(
			Object.assign(new Error(`Request failed with status code ${status}`), {
				response: {
					status,
					data: {
						success: false,
						error: 'DOWNLOAD_NOT_CACHED',
						detail: 'Torrent not found in cache. Disable the add only if cached parameter to add the download.',
						data: null,
					},
				},
			})
		);
		await expect(listTorrentFiles('tb', 'key', 'a'.repeat(40))).rejects.toBeInstanceOf(
			NotCachedError
		);
	});

	it('leaves any other 404 of the add a failure', async () => {
		const notFound = Object.assign(new Error('Request failed with status code 404'), {
			response: { status: 404, data: { detail: 'Not Found' } },
		});
		vi.mocked(createTorrent).mockRejectedValue(notFound);
		await expect(listTorrentFiles('tb', 'key', 'a'.repeat(40))).rejects.toBe(notFound);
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

	describe('when the torrent it just added is not listed yet', () => {
		// Live on 2026-12-23: mylist?id= answered 404 for 5 of 20 torrents createtorrent had just
		// accepted. The download failed and the torrent stayed on the account.
		const notListed = Object.assign(new Error('Request failed with status code 404'), {
			response: { status: 404 },
		});
		beforeEach(() => {
			vi.useFakeTimers();
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		it('asks again, then downloads and deletes it as usual', async () => {
			vi.mocked(getTorrentList)
				.mockRejectedValueOnce(notListed)
				.mockResolvedValueOnce({ success: true, data: null } as never)
				.mockResolvedValue(listing(new Date().toISOString()) as never);
			const pending = listTorrentFiles('tb', 'key', 'a'.repeat(40));
			pending.catch(() => undefined);
			await vi.runAllTimersAsync();
			const torrent = await pending;
			expect(torrent.files.map((f) => f.path)).toEqual(['752000/752000.zip']);
			await torrent.release();
			expect(deleteTorrent).toHaveBeenCalledWith('key', 177207379);
			expect(createTorrent).toHaveBeenCalledOnce();
		});

		it('gives up after a few seconds', async () => {
			vi.mocked(getTorrentList).mockReset().mockRejectedValue(notListed);
			const pending = listTorrentFiles('tb', 'key', 'a'.repeat(40));
			pending.catch(() => undefined);
			await vi.runAllTimersAsync();
			await expect(pending).rejects.toThrow('404');
			expect(getTorrentList).toHaveBeenCalledTimes(6);
		});

		it('does not ask again after any other error', async () => {
			vi.mocked(getTorrentList)
				.mockReset()
				.mockRejectedValue(
					Object.assign(new Error('bad token'), { response: { status: 403 } })
				);
			await expect(listTorrentFiles('tb', 'key', 'a'.repeat(40))).rejects.toThrow(
				'bad token'
			);
			expect(getTorrentList).toHaveBeenCalledOnce();
		});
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
