import {
	addHashAsMagnet,
	deleteTorrent,
	getTorrentInfo,
	selectFiles,
	unrestrictLink,
} from '@/services/realDebrid';
import type { TorrentInfoResponse, UnrestrictResponse } from '@/services/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import multi from './__fixtures__/rd-book-multifile.json';
import captures from './__fixtures__/rd-book-selection.json';
import single from './__fixtures__/rd-book-tar.json';
import type { BookRecord } from './catalog';
import { BookNotFoundError } from './locate';
import { NotCachedError } from './providers';
import { openRealDebridBook } from './realDebridBooks';

vi.mock('@/services/realDebrid', () => ({
	addHashAsMagnet: vi.fn(),
	deleteTorrent: vi.fn(),
	getTorrentInfo: vi.fn(),
	selectFiles: vi.fn(),
	unrestrictLink: vi.fn(),
}));
const locateRarFile = vi.hoisted(() => vi.fn());
vi.mock('./rar', () => ({ locateRarFile }));

// From the 2026-12-23 cache survey. The fixture keeps status before and after
// selecting all, file/link counts and torrent sizes. No account IDs or links.
// The two /info captures use placeholders for IDs, links and hashes. The
// single file's path and size came from a separate projection, its ID is synthetic.
const {
	id,
	hash,
	links: [link],
} = single.listing;
const read = vi.fn();
const ipAddress = '192.0.2.10';
const download = 'https://example.invalid/book';
const tar: BookRecord = {
	id: 42,
	btih: hash,
	title: 'Pride and Prejudice',
	author: '',
	path: single.listing.filename,
	size: 475470,
	member: 'tar',
	memberOffset: 74169643008,
	md5: null,
	ext: 'epub',
	providers: [],
};
const info = (status: string, overrides: Partial<TorrentInfoResponse> = {}) =>
	({
		...single.listing,
		status,
		links: status === 'downloaded' ? [link] : [],
		...overrides,
	}) as TorrentInfoResponse;
const unlocked = (filename: string, filesize: number) =>
	({ filename, filesize, download }) as UnrestrictResponse;
const missing = { response: { status: 404 } };

beforeEach(() => {
	vi.resetAllMocks();
	vi.useFakeTimers();
	vi.mocked(addHashAsMagnet).mockResolvedValue(id);
	vi.mocked(deleteTorrent).mockResolvedValue();
	vi.mocked(selectFiles).mockResolvedValue();
	vi.mocked(getTorrentInfo).mockResolvedValue(info(captures.tar.s2));
	vi.mocked(unrestrictLink).mockResolvedValue(
		unlocked(single.unrestrict.filename, single.unrestrict.filesize)
	);
});
afterEach(() => {
	vi.useRealTimers();
});

async function open(book = tar) {
	const pending = openRealDebridBook('key', book, read, ipAddress);
	pending.catch(() => undefined);
	await vi.runAllTimersAsync();
	return pending;
}

describe('Real-Debrid collection selection', () => {
	it('keeps the original TAR as a whole until the caller finishes reading the member', async () => {
		vi.mocked(getTorrentInfo).mockResolvedValueOnce(info(captures.tar.s1));
		const result = await open();
		expect(selectFiles).toHaveBeenCalledWith('key', id, ['all'], false);
		expect(unrestrictLink).toHaveBeenCalledWith('key', link, ipAddress, false);
		expect(result.span).toEqual({
			start: 0,
			length: captures.tar.bytes,
			parts: [{ url: download, size: captures.tar.bytes }],
		});
		expect(locateRarFile).not.toHaveBeenCalled();
		expect(deleteTorrent).not.toHaveBeenCalled();
		await Promise.all([result.release(), result.release()]);
		expect(deleteTorrent).toHaveBeenCalledExactlyOnceWith('key', id, false);
	});

	it('warns when cleanup fails without losing the download', async () => {
		vi.mocked(deleteTorrent).mockRejectedValueOnce(new Error('failed'));
		const warn = vi.fn();
		const result = await openRealDebridBook('key', tar, read, ipAddress, warn);
		await result.release();
		expect(warn).toHaveBeenCalledOnce();
	});
	it('retries registration and selection on the new ID only, never re-adding the magnet', async () => {
		vi.mocked(getTorrentInfo)
			.mockRejectedValueOnce(missing)
			.mockResolvedValueOnce(info(captures.converting.s1))
			.mockResolvedValueOnce(info(captures.tar.s1))
			.mockResolvedValueOnce(info(captures.tar.s1))
			.mockResolvedValueOnce(info(captures.queued.s2));
		vi.mocked(selectFiles).mockRejectedValueOnce(missing);
		const result = await open();
		await result.release();
		expect(addHashAsMagnet).toHaveBeenCalledOnce();
		expect(getTorrentInfo).toHaveBeenCalledWith('key', id, false);
		expect(selectFiles).toHaveBeenCalledTimes(2);
		expect(deleteTorrent).toHaveBeenCalledExactlyOnceWith('key', id, false);
	});

	it.each([captures.miss.s2, captures.queued.s2, captures.converting.s1])(
		'gives up on %s and cleans up',
		async (status) => {
			vi.mocked(getTorrentInfo).mockResolvedValue(info(status));
			await expect(open()).rejects.toThrow(NotCachedError);
			expect(getTorrentInfo).toHaveBeenCalledTimes(status === 'downloading' ? 1 : 8);
			expect(addHashAsMagnet).toHaveBeenCalledOnce();
			expect(unrestrictLink).not.toHaveBeenCalled();
			expect(deleteTorrent).toHaveBeenCalledExactlyOnceWith('key', id, false);
		}
	);

	it('does not retry or remove anything after an uncertain add', async () => {
		vi.mocked(addHashAsMagnet).mockRejectedValue(new Error('timeout'));
		await expect(open()).rejects.toThrow('timeout');
		expect(addHashAsMagnet).toHaveBeenCalledOnce();
		expect(deleteTorrent).not.toHaveBeenCalled();
	});

	it('leaves the account alone if the add returned no valid ID', async () => {
		vi.mocked(addHashAsMagnet).mockResolvedValue('');
		await expect(open()).rejects.toThrow();
		expect(getTorrentInfo).not.toHaveBeenCalled();
		expect(deleteTorrent).not.toHaveBeenCalled();
	});

	it.each([
		{ id: 'existing' },
		{ hash: 'b'.repeat(40) },
		{ links: [] },
		{ links: [link, link] },
		{ files: [] },
		{ files: [{ id: 1, path: '/other.tar', bytes: captures.tar.bytes, selected: 1 }] },
		{
			files: [
				{
					id: 1,
					path: single.listing.files[0].path,
					bytes: captures.tar.bytes,
					selected: 0,
				},
			],
		},
	])('rejects an incomplete or mismatched listing', async (overrides) => {
		vi.mocked(getTorrentInfo).mockResolvedValue(info('downloaded', overrides));
		await expect(open()).rejects.toThrow(BookNotFoundError);
		expect(unrestrictLink).not.toHaveBeenCalled();
		expect(deleteTorrent).toHaveBeenCalledExactlyOnceWith('key', id, false);
	});

	it('keeps an authentication error even if cleanup also fails', async () => {
		const refused = { response: { status: 401 } };
		vi.mocked(unrestrictLink).mockRejectedValue(refused);
		vi.mocked(deleteTorrent).mockRejectedValue(new Error('cannot delete'));
		await expect(open()).rejects.toBe(refused);
		expect(deleteTorrent).toHaveBeenCalledExactlyOnceWith('key', id, false);
	});
});

// Truncated /info and /unrestrict responses for the same collection. The
// member of interest was file 427 in the listing but RD packed 962 first.
const moods: BookRecord = {
	...tar,
	title: 'Moods',
	path: '1402000/6c130fb514849ce3751a170514501704',
	member: null,
	memberOffset: null,
	size: 354219,
};
function serveRar() {
	vi.mocked(addHashAsMagnet).mockResolvedValue(multi.listing.id);
	vi.mocked(getTorrentInfo)
		.mockResolvedValueOnce(
			info(captures.rar.s1, { id: multi.listing.id, files: multi.listing.files })
		)
		.mockResolvedValue(multi.listing as TorrentInfoResponse);
	vi.mocked(unrestrictLink).mockResolvedValue(
		unlocked(multi.unrestrict.filename, multi.unrestrict.filesize)
	);
}

it('opens the whole stored RAR by its download size and locates by path, with the offset hint', async () => {
	serveRar();
	const part = { url: download, size: multi.unrestrict.filesize };
	const span = { parts: [part], start: 10500172, length: moods.size };
	locateRarFile.mockResolvedValue(span);
	const result = await open({ ...moods, rdHeaderOffset: 10500103 });
	expect(result.span).toEqual(span);
	expect(selectFiles).toHaveBeenCalledExactlyOnceWith('key', multi.listing.id, ['all'], false);
	expect(locateRarFile).toHaveBeenCalledExactlyOnceWith(
		part,
		moods.path,
		moods.size,
		read,
		10500103
	);
	await result.release();
	expect(deleteTorrent).toHaveBeenCalledExactlyOnceWith('key', multi.listing.id, false);
});

it('releases the new torrent when the archive cannot be read', async () => {
	serveRar();
	locateRarFile.mockRejectedValue(new Error('bad header'));
	await expect(open(moods)).rejects.toThrow('bad header');
	expect(deleteTorrent).toHaveBeenCalledExactlyOnceWith('key', multi.listing.id, false);
});
