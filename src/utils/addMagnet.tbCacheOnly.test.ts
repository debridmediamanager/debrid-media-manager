import { AxiosError, AxiosHeaders } from 'axios';
import toast from 'react-hot-toast';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import notCached from '../test/fixtures/torbox/createtorrent-not-cached-2026-09-18.json';
import { handleAddAsMagnetInTb, TorBoxNotCachedError } from './addMagnet';

const mocks = vi.hoisted(() => ({
	createTorrent: vi.fn(),
	getTorrentList: vi.fn(),
}));

vi.mock('@/services/torbox', async (importOriginal) => {
	const actual = (await importOriginal()) as any;
	return {
		...actual,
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

// TorBox's answer to an uncached add_only_if_cached, recorded 2026-09-18
// (docs/providers/torbox.md): a 400 that created nothing.
const refusal = () =>
	new AxiosError('Request failed with status code 400', 'ERR_BAD_REQUEST', undefined, undefined, {
		status: notCached.status,
		statusText: 'Bad Request',
		data: notCached.body,
		headers: new AxiosHeaders(notCached.headers),
		config: { headers: new AxiosHeaders() },
	});

const HASH = 'a'.repeat(40);

describe('a cache-only TorBox add', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('sends add_only_if_cached only when asked', async () => {
		mocks.createTorrent.mockResolvedValue({ success: true, data: { queued_id: 1 } });

		await handleAddAsMagnetInTb('tb-key', HASH, undefined, true, { cacheOnly: true });
		await handleAddAsMagnetInTb('tb-key', HASH, undefined, true);

		expect(mocks.createTorrent.mock.calls[0][1]).toMatchObject({ add_only_if_cached: true });
		expect(mocks.createTorrent.mock.calls[1][1]).not.toHaveProperty('add_only_if_cached');
	});

	it('reports a miss as nothing added, asks once and reads nothing back', async () => {
		mocks.createTorrent.mockRejectedValue(refusal());
		const callback = vi.fn();

		await expect(
			handleAddAsMagnetInTb('tb-key', HASH, callback, false, { cacheOnly: true })
		).rejects.toBeInstanceOf(TorBoxNotCachedError);

		expect(mocks.createTorrent).toHaveBeenCalledTimes(1);
		expect(mocks.getTorrentList).not.toHaveBeenCalled();
		expect(callback).not.toHaveBeenCalled();
		// Not TorBox's own wording, which tells the user to turn the flag off.
		expect(toast.error).toHaveBeenCalledWith(
			'TorBox does not have this cached, so nothing was added.',
			expect.anything()
		);
	});

	it('stays quiet about a miss for a bulk caller', async () => {
		mocks.createTorrent.mockRejectedValue(refusal());

		await expect(
			handleAddAsMagnetInTb('tb-key', HASH, undefined, true, { cacheOnly: true })
		).rejects.toBeInstanceOf(TorBoxNotCachedError);
		expect(toast.error).not.toHaveBeenCalled();
	});
});
