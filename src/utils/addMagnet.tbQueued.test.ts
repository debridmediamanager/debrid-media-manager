import cache from '@/test/fixtures/torbox/cache-only-2026-12-12.json';
import toast from 'react-hot-toast';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import queuedReply from '../test/fixtures/torbox/createtorrent-queued-zurg-228.json';
import mylistEntry from '../test/fixtures/torbox/mylist-entry-349-files-2026-10-22.json';
import { handleAddAsMagnetInTb } from './addMagnet';

const mocks = vi.hoisted(() => ({
	checkCachedStatus: vi.fn(),
	createTorrent: vi.fn(),
	getTorrentList: vi.fn(),
}));

vi.mock('@/services/torbox', async (importOriginal) => {
	const actual = (await importOriginal()) as any;
	return {
		...actual,
		checkCachedStatus: mocks.checkCachedStatus,
		createTorrent: mocks.createTorrent,
		getTorrentList: mocks.getTorrentList,
	};
});

vi.mock('@/services/realDebrid');
vi.mock('@/services/allDebrid');
vi.mock('./deleteTorrent');

vi.mock('react-hot-toast', () => ({
	default: Object.assign(vi.fn(), {
		success: vi.fn(),
		error: vi.fn(),
		promise: vi.fn(),
	}),
}));

describe('a TorBox add with no free slot', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.createTorrent.mockResolvedValue(queuedReply);
		// mylist without an id answers with the whole library, measured live 2026-10-30.
		mocks.getTorrentList.mockResolvedValue({ success: true, data: [mylistEntry] });
	});

	it('writes no library row, because the reply has no torrent to read', async () => {
		const callback = vi.fn();

		await handleAddAsMagnetInTb('tb-key', 'a'.repeat(40), callback);

		expect(callback).not.toHaveBeenCalled();
		expect(mocks.getTorrentList).not.toHaveBeenCalled();
	});

	it('tells the user it is queued rather than added', async () => {
		await handleAddAsMagnetInTb('tb-key', 'a'.repeat(40));

		expect(toast.success).toHaveBeenCalledWith(
			'Queued on TorBox until a slot is free.',
			expect.any(Object)
		);
		expect(toast.error).not.toHaveBeenCalled();
	});

	it('stays quiet for a bulk caller', async () => {
		await handleAddAsMagnetInTb('tb-key', 'a'.repeat(40), undefined, true);

		expect(toast.success).not.toHaveBeenCalled();
	});
});

describe('TorBox strict cache-only submission', () => {
	const hash = Object.keys(cache.hit.data)[0];
	const submit = () =>
		handleAddAsMagnetInTb('secret', hash, undefined, false, { cacheOnly: true });
	beforeEach(() => vi.clearAllMocks());
	it.each([cache.miss, cache.refusal, null])(
		'stops before creating on a miss or failed check',
		async (answer) => {
			mocks.checkCachedStatus.mockResolvedValue(answer);
			await expect(submit()).rejects.toThrow();
			expect(mocks.checkCachedStatus).toHaveBeenCalledTimes(1);
			expect(mocks.createTorrent).not.toHaveBeenCalled();
		}
	);
	it('rechecks once, adds once with seeding disabled and reads the returned id', async () => {
		mocks.checkCachedStatus.mockResolvedValue(cache.hit);
		mocks.createTorrent.mockResolvedValue(cache.create);
		mocks.getTorrentList.mockResolvedValue({ success: true, data: cache.listing });
		await submit();
		expect(mocks.checkCachedStatus).toHaveBeenCalledTimes(1);
		expect(mocks.createTorrent).toHaveBeenCalledExactlyOnceWith('secret', {
			magnet: 'magnet:?xt=urn:btih:' + hash,
			seed: '3',
			add_only_if_cached: true,
		});
		expect(mocks.getTorrentList).toHaveBeenCalledExactlyOnceWith('secret', { id: 1 });
	});
	it('accepts a strict queue acknowledgement without claiming a library entry', async () => {
		mocks.checkCachedStatus.mockResolvedValue(cache.hit);
		mocks.createTorrent.mockResolvedValue(queuedReply);
		await submit();
		expect(mocks.createTorrent).toHaveBeenCalledTimes(1);
		expect(mocks.getTorrentList).not.toHaveBeenCalled();
		expect(toast.success).toHaveBeenCalledWith(
			expect.stringMatching(/Queued on TorBox/),
			expect.anything()
		);
		expect(toast.error).not.toHaveBeenCalled();
	});
	it('reports a completed submission to the previous account without mixing libraries', async () => {
		mocks.checkCachedStatus.mockResolvedValue(cache.hit);
		mocks.createTorrent.mockResolvedValue(cache.create);
		mocks.getTorrentList.mockResolvedValue({ success: true, data: cache.listing });
		const callback = vi.fn();
		await handleAddAsMagnetInTb('secret', hash, callback, false, {
			cacheOnly: true,
			accountCurrent: vi.fn().mockReturnValueOnce(true).mockReturnValue(false),
		});
		expect(callback).not.toHaveBeenCalled();
		expect(toast.success).toHaveBeenCalledWith(
			expect.stringMatching(/previous TorBox account/),
			expect.anything()
		);
	});
	it('stops if the signed-in account changed during the check', async () => {
		mocks.checkCachedStatus.mockResolvedValue(cache.hit);
		await expect(
			handleAddAsMagnetInTb('secret', hash, undefined, false, {
				cacheOnly: true,
				accountCurrent: () => false,
			})
		).rejects.toThrow(/account changed/i);
		expect(mocks.createTorrent).not.toHaveBeenCalled();
	});
	it('does not retry or fall back after eviction', async () => {
		mocks.checkCachedStatus.mockResolvedValue(cache.hit);
		mocks.createTorrent.mockRejectedValueOnce({ response: { data: cache.refusal } });
		await expect(submit()).rejects.toThrow(/cache/i);
		expect(mocks.createTorrent).toHaveBeenCalledExactlyOnceWith('secret', {
			magnet: 'magnet:?xt=urn:btih:' + hash,
			seed: '3',
			add_only_if_cached: true,
		});
		expect(mocks.getTorrentList).not.toHaveBeenCalled();
	});
});
