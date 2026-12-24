import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Dispatch, SetStateAction } from 'react';

import type { TorrentInfoResponse } from '@/services/types';
import { UserTorrentStatus, type UserTorrent } from '@/torrent/userTorrent';

const showInfoSpy = vi.hoisted(() => vi.fn());
const reinsertSpy = vi.hoisted(() => vi.fn());
const modalMock = vi.hoisted(() => ({
	fire: vi.fn(),
	close: vi.fn(),
	showLoading: vi.fn(),
}));

vi.mock('@/components/showInfo/index', () => ({
	showInfoForRD: showInfoSpy,
	showInfoForAD: vi.fn(),
	showInfoForTB: vi.fn(),
}));

vi.mock('@/services/realDebrid', () => ({
	getTorrentInfo: vi.fn(),
	addHashAsMagnet: vi.fn(),
	proxyUnrestrictLink: vi.fn(),
	selectFiles: vi.fn(),
}));

vi.mock('@/utils/addMagnet', () => ({
	handleReinsertTorrentinRd: reinsertSpy,
}));

vi.mock('@/components/modals/modal', () => ({
	default: modalMock,
}));

vi.mock('@/utils/deleteTorrent', () => ({
	handleDeleteRdTorrent: vi.fn(),
	handleDeleteAdTorrent: vi.fn(),
	handleDeleteTbTorrent: vi.fn(),
}));

vi.mock('@/utils/libraryFetching', () => ({
	fetchLatestRDTorrents: vi.fn(),
}));

import { getTorrentInfo } from '@/services/realDebrid';
import { handleReinsertTorrentinRd } from '@/utils/addMagnet';
import { handleDeleteRdTorrent } from '@/utils/deleteTorrent';

import { handleShowInfoForRD } from './torrentInfo';

describe('handleShowInfoForRD reinsert handler', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		showInfoSpy.mockImplementation(async () => {});
	});

	it('preserves torrent metadata when reinserting from modal', async () => {
		const baseTorrent: UserTorrent = {
			id: 'rd:123',
			filename: 'Film.2020.mkv',
			title: 'Film',
			hash: 'abc',
			bytes: 123,
			progress: 100,
			status: UserTorrentStatus.finished,
			serviceStatus: 'finished',
			added: new Date('2023-01-01T00:00:00Z'),
			mediaType: 'movie',
			info: undefined,
			links: ['link'],
			selectedFiles: [],
			seeders: 0,
			speed: 0,
		};

		let userTorrents: UserTorrent[] = [baseTorrent];
		const setUserTorrentsList = (updater: (prev: UserTorrent[]) => UserTorrent[]) => {
			userTorrents = updater(userTorrents);
		};

		let selected = new Set<string>([baseTorrent.id]);
		const setSelectedTorrents: Dispatch<SetStateAction<Set<string>>> = (value) => {
			if (typeof value === 'function') {
				selected = value(selected);
			} else {
				selected = value;
			}
		};

		const torrentInfo: TorrentInfoResponse = {
			id: '123',
			filename: 'Film.2020.mkv',
			original_filename: 'Film.2020.mkv',
			hash: 'abc',
			bytes: 123,
			original_bytes: 123,
			host: 'host',
			split: 0,
			progress: 100,
			status: 'downloaded',
			added: new Date('2023-01-01T00:00:00Z').toISOString(),
			files: [
				{
					id: 1,
					path: 'Film.2020.mkv',
					bytes: 123,
					selected: 1,
				},
			],
			links: ['link'],
			ended: new Date('2023-01-01T01:00:00Z').toISOString(),
			speed: 0,
			seeders: 0,
			fake: false,
		};

		const reinsertionInfo: TorrentInfoResponse = {
			...torrentInfo,
			id: '999',
			added: '2025-02-02T02:02:02.000Z',
			status: 'waiting_files_selection',
			progress: 0,
			seeders: 0,
			speed: 0,
			links: [],
		};

		vi.mocked(getTorrentInfo)
			.mockResolvedValueOnce(torrentInfo)
			.mockResolvedValueOnce(reinsertionInfo);
		vi.mocked(handleReinsertTorrentinRd).mockResolvedValue('rd:999');

		const torrentDB = {
			add: vi.fn(),
			upsert: vi.fn(),
			deleteById: vi.fn(),
			getById: vi.fn().mockResolvedValue(baseTorrent),
		} as any;

		let capturedHandlers: any = null;
		showInfoSpy.mockImplementation(
			async (_player, _key, _info, _imdb, _mediaType, _shouldDownload, handlers) => {
				capturedHandlers = handlers;
			}
		);

		await handleShowInfoForRD(
			baseTorrent,
			'rdKey',
			setUserTorrentsList,
			torrentDB,
			setSelectedTorrents
		);

		expect(capturedHandlers?.onReinsertRd).toBeTypeOf('function');

		await capturedHandlers.onReinsertRd(
			'rdKey',
			{ id: baseTorrent.id, hash: baseTorrent.hash } as UserTorrent,
			true,
			['file-1']
		);

		expect(handleReinsertTorrentinRd).toHaveBeenCalledWith(
			'rdKey',
			expect.objectContaining({
				id: baseTorrent.id,
				hash: baseTorrent.hash,
				filename: baseTorrent.filename,
				title: baseTorrent.title,
				mediaType: baseTorrent.mediaType,
			}),
			true,
			['file-1']
		);
		expect(getTorrentInfo).toHaveBeenLastCalledWith('rdKey', '999');

		expect(userTorrents).toHaveLength(1);
		expect(userTorrents[0]).toMatchObject({
			id: 'rd:999',
			title: baseTorrent.title,
			filename: baseTorrent.filename,
			mediaType: baseTorrent.mediaType,
			hash: baseTorrent.hash,
		});
		expect(userTorrents[0].added.toISOString()).toBe(reinsertionInfo.added);

		expect(selected.has(baseTorrent.id)).toBe(false);
		expect(torrentDB.upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				id: 'rd:999',
				title: baseTorrent.title,
				added: expect.any(Date),
			})
		);
		expect(
			(vi.mocked(torrentDB.upsert).mock.calls[0][0] as UserTorrent).added.toISOString()
		).toBe(reinsertionInfo.added);
		expect(torrentDB.deleteById).toHaveBeenCalledWith(baseTorrent.id);
		expect(modalMock.close).toHaveBeenCalled();
	});

	it('removes torrent from list and selection when deleting from modal', async () => {
		const baseTorrent: UserTorrent = {
			id: 'rd:123',
			filename: 'Film.2020.mkv',
			title: 'Film',
			hash: 'abc',
			bytes: 123,
			progress: 100,
			status: UserTorrentStatus.finished,
			serviceStatus: 'finished',
			added: new Date('2023-01-01T00:00:00Z'),
			mediaType: 'movie',
			info: undefined,
			links: ['link'],
			selectedFiles: [],
			seeders: 0,
			speed: 0,
		};

		let userTorrents: UserTorrent[] = [baseTorrent];
		const setUserTorrentsList = (updater: (prev: UserTorrent[]) => UserTorrent[]) => {
			userTorrents = updater(userTorrents);
		};

		let selected = new Set<string>([baseTorrent.id]);
		const setSelectedTorrents: Dispatch<SetStateAction<Set<string>>> = (value) => {
			if (typeof value === 'function') {
				selected = value(selected);
			} else {
				selected = value;
			}
		};

		const torrentInfo: TorrentInfoResponse = {
			id: '123',
			filename: 'Film.2020.mkv',
			original_filename: 'Film.2020.mkv',
			hash: 'abc',
			bytes: 123,
			original_bytes: 123,
			host: 'host',
			split: 0,
			progress: 100,
			status: 'downloaded',
			added: new Date('2023-01-01T00:00:00Z').toISOString(),
			files: [
				{
					id: 1,
					path: 'Film.2020.mkv',
					bytes: 123,
					selected: 1,
				},
			],
			links: ['link'],
			ended: new Date('2023-01-01T01:00:00Z').toISOString(),
			speed: 0,
			seeders: 0,
			fake: false,
		};

		vi.mocked(getTorrentInfo).mockResolvedValue(torrentInfo);

		const torrentDB = {
			add: vi.fn(),
			upsert: vi.fn(),
			deleteById: vi.fn(),
			getById: vi.fn().mockResolvedValue(baseTorrent),
		} as any;

		let capturedHandlers: any = null;
		showInfoSpy.mockImplementation(
			async (_player, _key, _info, _imdb, _mediaType, _shouldDownload, handlers) => {
				capturedHandlers = handlers;
			}
		);

		await handleShowInfoForRD(
			baseTorrent,
			'rdKey',
			setUserTorrentsList,
			torrentDB,
			setSelectedTorrents
		);

		expect(capturedHandlers?.onDeleteRd).toBeTypeOf('function');
		vi.mocked(handleDeleteRdTorrent).mockResolvedValue(true);

		await capturedHandlers.onDeleteRd('rdKey', baseTorrent.id);

		expect(handleDeleteRdTorrent).toHaveBeenCalledWith('rdKey', baseTorrent.id);
		expect(userTorrents).toHaveLength(0);
		expect(selected.has(baseTorrent.id)).toBe(false);
		expect(torrentDB.deleteById).toHaveBeenCalledWith(baseTorrent.id);
		expect(modalMock.close).toHaveBeenCalled();
	});
});

it('leaves a type picked by hand alone when the info window opens', async () => {
	const torrent = {
		id: 'rd:890',
		filename: 'One Piece - 890.mkv',
		title: 'One Piece',
		hash: 'abc',
		status: UserTorrentStatus.finished,
		mediaType: 'tv',
		typeSetByHand: true,
	} as UserTorrent;
	let list = [torrent];
	vi.mocked(getTorrentInfo).mockResolvedValue({
		id: '890',
		progress: 100,
		files: [{ id: 1, path: '/One Piece - 890.mkv', bytes: 1, selected: 1 }],
		links: ['link'],
	} as unknown as TorrentInfoResponse);

	await handleShowInfoForRD(
		torrent,
		'key',
		(update) => (list = update(list)),
		{ add: vi.fn() } as any,
		vi.fn()
	);

	expect(list[0].mediaType).toBe('tv');
});

// The library page draws a row again only when it is a new object.
it.each([
	['progress', { status: UserTorrentStatus.downloading, mediaType: 'movie' }, { progress: 40 }],
	[
		'progress and type',
		{ status: UserTorrentStatus.downloading, mediaType: 'movie' },
		{ progress: 40, mediaType: 'tv' },
	],
	['type', { status: UserTorrentStatus.finished, mediaType: 'movie' }, { mediaType: 'tv' }],
])('replaces and stores a row whose %s the info window changed', async (_what, was, becomes) => {
	const torrent = {
		id: 'rd:1',
		filename: 'Show',
		title: 'Show',
		hash: 'abc',
		progress: 5,
		...was,
	} as UserTorrent;
	// The library's own setter hands every update the list as it was last drawn
	const drawn = [torrent];
	let list = drawn;
	vi.mocked(getTorrentInfo).mockResolvedValue({
		id: '1',
		status: 'downloading',
		progress: 40,
		files: [{ id: 1, path: '/Show.S01E01.mkv', bytes: 1, selected: 1 }],
		links: [],
	} as unknown as TorrentInfoResponse);
	const add = vi.fn();

	await handleShowInfoForRD(
		torrent,
		'key',
		(update) => (list = update(drawn)),
		{ add } as any,
		vi.fn()
	);

	expect(list[0]).not.toBe(torrent);
	expect(list[0]).toMatchObject(becomes);
	expect(add).toHaveBeenLastCalledWith(expect.objectContaining(becomes));
});

it('reinserts a row with what the info window corrected', async () => {
	const torrent = {
		id: 'rd:1',
		filename: 'Show',
		title: 'Show',
		hash: 'abc',
		status: UserTorrentStatus.finished,
		mediaType: 'movie',
	} as UserTorrent;
	const drawn = [torrent];
	let list = drawn;
	const set = (update: (prev: UserTorrent[]) => UserTorrent[]) => (list = update(drawn));
	vi.mocked(getTorrentInfo).mockResolvedValue({
		id: '1',
		status: 'downloaded',
		progress: 100,
		files: [{ id: 1, path: '/Show.S01E01.mkv', bytes: 1, selected: 1 }],
		links: ['link'],
	} as unknown as TorrentInfoResponse);
	vi.mocked(handleReinsertTorrentinRd).mockResolvedValue('rd:2');
	let handlers: any;
	showInfoSpy.mockImplementation(async (...args: any[]) => {
		handlers = args[6];
	});
	const db = { add: vi.fn(), upsert: vi.fn(), deleteById: vi.fn(), getById: vi.fn() } as any;

	await handleShowInfoForRD(torrent, 'key', set, db, vi.fn());
	await handlers.onReinsertRd('key', { id: 'rd:1', hash: 'abc' }, true);

	expect(list[0]).toMatchObject({ id: 'rd:2', mediaType: 'tv' });
});
