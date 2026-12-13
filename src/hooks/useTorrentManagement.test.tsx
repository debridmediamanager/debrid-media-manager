import { recordRdAddPause, resetRdThrottleTracking } from '@/services/realDebrid';
import adRegression from '@/test/fixtures/allDebridAvailable/regressed-magnet-2026-11-05.json';
import cache from '@/test/fixtures/torbox/cache-only-2026-12-12.json';
import { UserTorrentStatus } from '@/torrent/userTorrent';
import { TorBoxNotCachedError } from '@/utils/addMagnet';
import { findJoinableTransfer, followTransferToRd } from '@/utils/debridUploader';
import { act, renderHook, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTorrentManagement } from './useTorrentManagement';

const {
	mockDb,
	mockAddTorrentToCache,
	mockRemoveTorrentFromCache,
	mockHandleAddAsMagnetInRd,
	mockHandleAddAsMagnetInAd,
	mockHandleAddAsMagnetInTb,
	mockHandleAddAsMagnetInPm,
	mockHandleAddAsMagnetInOc,
	mockHandleAddAsMagnetInDl,
	mockHandleAddCachedInDl,
	mockFetchAllDebrid,
	mockConvertToUserTorrent,
	mockGenerateTokenAndHash,
	mockSubmitAvailability,
	mockSubmitAvailabilityAd,
	mockRemoveAvailability,
	mockReportAdNotCached,
	mockHandleDeleteRdTorrent,
	mockHandleDeleteAdTorrent,
	mockHandleDeleteTbTorrent,
	mockHandleDeletePmTorrent,
	mockHandleDeleteOcTorrent,
	mockHandleDeleteDlTorrent,
} = vi.hoisted(() => ({
	mockDb: {
		all: vi.fn(),
		add: vi.fn(),
		addAll: vi.fn(),
		deleteByHash: vi.fn(),
		deleteById: vi.fn(),
		getAllByHash: vi.fn(),
	},
	mockAddTorrentToCache: vi.fn(),
	mockRemoveTorrentFromCache: vi.fn(),
	mockHandleAddAsMagnetInRd: vi.fn(),
	mockHandleAddAsMagnetInAd: vi.fn(),
	mockHandleAddAsMagnetInTb: vi.fn(),
	mockHandleAddAsMagnetInPm: vi.fn(),
	mockHandleAddAsMagnetInOc: vi.fn(),
	mockHandleAddAsMagnetInDl: vi.fn(),
	mockHandleAddCachedInDl: vi.fn(),
	mockFetchAllDebrid: vi.fn(),
	mockConvertToUserTorrent: vi.fn(),
	mockGenerateTokenAndHash: vi.fn(),
	mockSubmitAvailability: vi.fn(),
	mockSubmitAvailabilityAd: vi.fn(),
	mockRemoveAvailability: vi.fn(),
	mockReportAdNotCached: vi.fn(),
	mockHandleDeleteRdTorrent: vi.fn(),
	mockHandleDeleteAdTorrent: vi.fn(),
	mockHandleDeleteTbTorrent: vi.fn(),
	mockHandleDeletePmTorrent: vi.fn(),
	mockHandleDeleteOcTorrent: vi.fn(),
	mockHandleDeleteDlTorrent: vi.fn(),
}));

const libraryCache = vi.hoisted(() => ({
	items: [] as { id: string; hash: string; progress: number }[],
}));
vi.mock('@/contexts/LibraryCacheContext', () => ({
	useLibraryCache: () => ({
		addTorrent: mockAddTorrentToCache,
		removeTorrent: mockRemoveTorrentFromCache,
		libraryItems: libraryCache.items,
	}),
}));

vi.mock('@/torrent/db', () => ({
	default: vi.fn().mockImplementation(function () {
		return mockDb;
	}),
}));

vi.mock('@/utils/addMagnet', () => ({
	TorBoxNotCachedError: class TorBoxNotCachedError extends Error {},
	handleAddAsMagnetInRd: mockHandleAddAsMagnetInRd,
	handleAddAsMagnetInAd: mockHandleAddAsMagnetInAd,
	handleAddAsMagnetInTb: mockHandleAddAsMagnetInTb,
	handleAddAsMagnetInPm: mockHandleAddAsMagnetInPm,
	handleAddAsMagnetInOc: mockHandleAddAsMagnetInOc,
	handleAddAsMagnetInDl: mockHandleAddAsMagnetInDl,
	handleAddCachedInDl: mockHandleAddCachedInDl,
}));

vi.mock('@/utils/fetchTorrents', () => ({
	convertToUserTorrent: mockConvertToUserTorrent,
	fetchAllDebrid: mockFetchAllDebrid,
}));

vi.mock('@/utils/token', () => ({
	generateTokenAndHash: mockGenerateTokenAndHash,
}));

vi.mock('@/utils/availability', () => ({
	submitAvailability: mockSubmitAvailability,
	submitAvailabilityAd: mockSubmitAvailabilityAd,
	removeAvailability: mockRemoveAvailability,
	reportAdNotCached: mockReportAdNotCached,
}));

vi.mock('@/utils/deleteTorrent', () => ({
	handleDeleteRdTorrent: mockHandleDeleteRdTorrent,
	handleDeleteAdTorrent: mockHandleDeleteAdTorrent,
	handleDeleteTbTorrent: mockHandleDeleteTbTorrent,
	handleDeletePmTorrent: mockHandleDeletePmTorrent,
	handleDeleteOcTorrent: mockHandleDeleteOcTorrent,
	handleDeleteDlTorrent: mockHandleDeleteDlTorrent,
}));

// Pass-through by default; the card 109 tests below steer the send flow's two
// network-bound steps without reimplementing them.
vi.mock('@/utils/debridUploader', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/utils/debridUploader')>();
	return {
		...actual,
		findJoinableTransfer: vi.fn(actual.findJoinableTransfer),
		followTransferToRd: vi.fn(actual.followTransferToRd),
	};
});

vi.mock('react-hot-toast', () => ({
	default: {
		error: vi.fn(),
		success: vi.fn(),
		// The send flows carry one toast from submit onwards, so anything that
		// gets past a guard and actually starts a transfer needs this.
		loading: vi.fn(() => 'toast-id'),
	},
}));

const makeTorrentInfo = (hash: string, overrides: Partial<any> = {}) => ({
	id: '123',
	hash,
	status: 'downloaded',
	progress: 100,
	bytes: 1024,
	original_bytes: 1024,
	files: [{ id: 1, path: 'file.mkv', bytes: 1024, selected: 1 }],
	links: ['https://rd/link'],
	added: new Date().toISOString(),
	speed: 0,
	seeders: 0,
	...overrides,
});

const makeUserTorrent = (overrides: Partial<any> = {}) => ({
	id: 'rd:123',
	hash: 'hash-1',
	filename: 'File.mkv',
	title: 'File',
	bytes: 1024,
	progress: 100,
	status: UserTorrentStatus.finished,
	serviceStatus: 'done',
	added: new Date(),
	mediaType: 'movie',
	links: [],
	selectedFiles: [],
	seeders: 0,
	speed: 0,
	...overrides,
});

const createSearchResult = (overrides: Partial<any> = {}) => ({
	id: 'hash-1',
	hash: 'hash-1',
	title: 'Sample Torrent',
	fileSize: 1024,
	medianFileSize: 1024,
	biggestFileSize: 1024,
	videoCount: 1,
	rdAvailable: false,
	tbAvailable: false,
	pmAvailable: false,
	ocAvailable: false,
	dlAvailable: false,
	adAvailable: false,
	noVideos: false,
	files: [],
	...overrides,
});

describe('useTorrentManagement', () => {
	const searchResults = [createSearchResult()];
	let currentResults = [...searchResults];
	const setSearchResults = vi.fn((updater) => {
		currentResults =
			typeof updater === 'function'
				? (updater as (prev: any[]) => any[])(currentResults)
				: updater;
	});

	beforeEach(() => {
		vi.clearAllMocks();
		currentResults = [...searchResults];
		mockDb.all.mockResolvedValue([]);
		mockDb.add.mockResolvedValue(undefined);
		mockDb.addAll.mockResolvedValue(undefined);
		mockDb.deleteByHash.mockResolvedValue(undefined);
		mockDb.deleteById.mockResolvedValue(undefined);
		mockDb.getAllByHash.mockResolvedValue([]);
		mockHandleAddAsMagnetInRd.mockImplementation(async (_rdKey, hash, cb) => {
			await cb(makeTorrentInfo(hash));
		});
		mockHandleAddAsMagnetInAd.mockImplementation(async (_adKey, hash, cb) => {
			if (cb) {
				await cb({
					id: 123,
					filename: `${hash}.mkv`,
					size: 1000000,
					status: 'Ready',
					statusCode: 4,
				} as any);
			}
		});
		mockHandleAddAsMagnetInTb.mockImplementation(async (_tbKey, hash, cb) => {
			await cb(
				makeUserTorrent({
					id: `tb:${hash}`,
					hash,
					progress: 40,
					status: UserTorrentStatus.downloading,
				})
			);
		});
		mockFetchAllDebrid.mockImplementation(async (_key, cb) => {
			await cb([
				makeUserTorrent({
					id: 'ad:hash-ad',
					hash: 'hash-ad',
					progress: 80,
				}),
			]);
		});
		mockConvertToUserTorrent.mockImplementation((info) =>
			makeUserTorrent({ id: `rd:${info.id}`, hash: info.hash })
		);
		mockGenerateTokenAndHash.mockResolvedValue(['token-ts', 'token-hash']);
		mockSubmitAvailability.mockResolvedValue(undefined);
		mockRemoveAvailability.mockResolvedValue(undefined);
		mockHandleDeleteRdTorrent.mockResolvedValue(true);
		mockHandleDeleteAdTorrent.mockResolvedValue(true);
		mockHandleDeleteTbTorrent.mockResolvedValue(true);
		mockHandleDeleteOcTorrent.mockResolvedValue(true);
		mockHandleDeleteDlTorrent.mockResolvedValue(true);
	});

	const renderManagementHook = () =>
		renderHook(() =>
			useTorrentManagement(
				'rd-key',
				'ad-key',
				'tb-key',
				'pm-key',
				'oc-key',
				'dl-key',
				'tt123',
				currentResults,
				setSearchResults
			)
		);

	// Seen live: a fresh browser opened a movie page before the library loaded, and
	// every release put.io held still offered "Add to PT".
	it('shows put.io rows the library loads after the page opened', async () => {
		const { result, rerender } = renderManagementHook();
		expect(result.current.hashAndProgress['pt:hash-held']).toBeUndefined();

		libraryCache.items = [{ id: 'pt:9001', hash: 'hash-held', progress: 100 }];
		rerender();

		await waitFor(() => expect(result.current.hashAndProgress['pt:hash-held']).toBe(100));
		libraryCache.items = [];
	});

	it('adds RD torrents, submits availability, and updates progress state', async () => {
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addRd('hash-1');
		});

		expect(mockHandleAddAsMagnetInRd).toHaveBeenCalledWith(
			'rd-key',
			'hash-1',
			expect.any(Function),
			false,
			0,
			false,
			'Sample Torrent',
			0,
			[],
			expect.toBeOneOf([undefined, expect.any(Function)])
		);
		// the torrent id, not the torrent: DMM reads it from RD itself
		expect(mockSubmitAvailability).toHaveBeenCalledWith(
			'token-ts',
			'token-hash',
			'rd-key',
			expect.any(String),
			'tt123'
		);
		expect(result.current.hashAndProgress['rd:hash-1']).toBe(100);
		expect(mockAddTorrentToCache).toHaveBeenCalled();
	});

	it('handles false positives for RD availability', async () => {
		mockHandleAddAsMagnetInRd.mockImplementation(async (_rdKey, hash, cb) => {
			await cb(makeTorrentInfo(hash, { status: 'downloading', progress: 50 }));
		});
		currentResults = [createSearchResult({ rdAvailable: true })];
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addRd('hash-1');
		});

		expect(mockRemoveAvailability).toHaveBeenCalled();
		expect(setSearchResults).toHaveBeenCalled();
	});

	it('addRd with deleteIfNotInstant=true returns true when torrent is instant', async () => {
		currentResults = [createSearchResult({ rdAvailable: true })];
		const { result } = renderManagementHook();

		let returnValue: any;
		await act(async () => {
			returnValue = await result.current.addRd('hash-1', false, true);
		});

		expect(mockHandleAddAsMagnetInRd).toHaveBeenCalledWith(
			'rd-key',
			'hash-1',
			expect.any(Function),
			true,
			0,
			false,
			// The row title goes with it: it is the only way to tell RD's
			// content block apart from its throttle penalty, since both come
			// back as 451 infringing_file.
			'Sample Torrent',
			0,
			// …and so do the filenames, because RD reads the paths inside the
			// torrent too and a display title can have lost the dots it blocks on.
			[],
			expect.toBeOneOf([undefined, expect.any(Function)])
		);
		expect(returnValue).toBe(true);
		expect(mockSubmitAvailability).toHaveBeenCalled();
		expect(mockRemoveAvailability).not.toHaveBeenCalled();
	});

	// RD blocks on the paths inside a torrent, not only on its root name, and the
	// row title is often the space-separated display form that has lost the dots
	// the block keys on — measured 2026-09-03 on a `WEB.h264` release whose title
	// read clean. Without these the 451 is misread as a throttle and the add sits
	// through two 20-second backoffs before failing with the wrong message.
	it('addRd hands over every filename it knows for the row', async () => {
		currentResults = [
			createSearchResult({
				files: [{ fileId: 1, filename: 'from.files.mkv', filesize: 1 }],
				tbFiles: [{ fileId: 7, filename: 'from.tbFiles.mkv', filesize: 1 }],
				rdFiles: [{ fileId: 2, filename: 'from.rdFiles.mkv', filesize: 1 }],
			}),
		];
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addRd('hash-1');
		});

		expect(mockHandleAddAsMagnetInRd).toHaveBeenCalledWith(
			'rd-key',
			'hash-1',
			expect.any(Function),
			false,
			0,
			false,
			'Sample Torrent',
			0,
			['from.files.mkv', 'from.tbFiles.mkv', 'from.rdFiles.mkv'],
			expect.toBeOneOf([undefined, expect.any(Function)])
		);
	});

	it('addRd reads the row from opts when the hash is not on screen', async () => {
		// A run over seasons the page never rendered finds nothing in
		// searchResults. Without the row it hands RD an empty title, and the
		// blocked-name test that separates a real 451 from a throttle penalty
		// then has nothing to read - so every block is waited out as a throttle.
		currentResults = [];
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addRd('hash-9', false, false, {
				row: createSearchResult({
					hash: 'hash-9',
					title: 'Other.Season.Pack',
					files: [{ fileId: 1, filename: 'other.season.pack.mkv', filesize: 1 }],
				}),
			});
		});

		expect(mockHandleAddAsMagnetInRd).toHaveBeenCalledWith(
			'rd-key',
			'hash-9',
			expect.any(Function),
			false,
			0,
			false,
			'Other.Season.Pack',
			0,
			['other.season.pack.mkv'],
			expect.toBeOneOf([undefined, expect.any(Function)])
		);
	});

	it('addRd passes opts.silent through to the add handler', async () => {
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addRd('hash-1', false, false, { silent: true });
		});

		// Position six is `silent`; a bulk caller reports its own progress and
		// would otherwise be buried under three toasts per season.
		expect(mockHandleAddAsMagnetInRd.mock.calls[0][5]).toBe(true);
	});

	it('addRd with deleteIfNotInstant=true returns false and cleans up when torrent is not instant', async () => {
		// When deleteIfNotInstant=true and torrent is not instant,
		// handleAddAsMagnetInRd deletes the torrent and does NOT call the callback.
		mockHandleAddAsMagnetInRd.mockImplementation(
			async (_rdKey, _hash, _cb, deleteIfNotInstant, ...rest) => {
				// Simulate: torrent not instant, callback not called when deleteIfNotInstant=true
				if (!deleteIfNotInstant) {
					await _cb(makeTorrentInfo(_hash, { status: 'downloading', progress: 50 }));
				}
				// Not instant: the add is reported, by id, before it is deleted
				const onNotInstant = rest[5];
				if (deleteIfNotInstant) await onNotInstant?.('RDTORRENT1');
			}
		);
		mockRemoveAvailability.mockResolvedValue({ success: true });
		currentResults = [createSearchResult({ rdAvailable: true })];
		const { result } = renderManagementHook();

		let returnValue: any;
		await act(async () => {
			returnValue = await result.current.addRd('hash-1', false, true);
		});

		expect(returnValue).toBe(false);
		// Should clean up the false positive in availability DB
		expect(mockRemoveAvailability).toHaveBeenCalledWith(
			'token-ts',
			'token-hash',
			'hash-1',
			'Torrent not instant; deleted from RD',
			{ rdKey: 'rd-key', torrentId: 'RDTORRENT1' }
		);
		// Should update search results to mark as not available
		expect(setSearchResults).toHaveBeenCalled();
		const updatedResult = currentResults.find((r: any) => r.hash === 'hash-1');
		expect(updatedResult?.rdAvailable).toBe(false);
	});

	// RD answers `451 infringing_file` both for a blocked filename and as a
	// throttle penalty mid-burst, and the throttle form shows up long before it
	// ever escalates to 429. Deleting the availability row on the raw status
	// evicted 285 hashes in one day that RD then downloaded to 100% once the
	// burst subsided — and the row is shared, so one user's burst cost everyone.
	describe('RD infringing_file', () => {
		beforeEach(() => {
			// A 451 throws inside handleAddAsMagnetInRd, so the callback never
			// runs and torrentInfo stays null.
			mockHandleAddAsMagnetInRd.mockResolvedValue('infringing_file');
		});

		it('keeps availability when the name is not one RD blocks', async () => {
			currentResults = [
				createSearchResult({
					rdAvailable: true,
					title: 'Would.I.Lie.To.You.S19E10.1080p.HEVC.x265-MeGusta',
				}),
			];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addRd('hash-1');
			});

			expect(mockRemoveAvailability).not.toHaveBeenCalled();
		});

		it('keeps availability mid-sweep, where deleteIfNotInstant is set', async () => {
			currentResults = [
				createSearchResult({
					rdAvailable: true,
					title: 'Would.I.Lie.To.You.S19E10.1080p.HDTV.H264-FTP',
				}),
			];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addRd('hash-1', false, true);
			});

			// A failed add is not evidence the torrent was slow to cache.
			expect(mockRemoveAvailability).not.toHaveBeenCalled();
		});

		it('removes availability when the name is one RD blocks', async () => {
			currentResults = [
				createSearchResult({
					rdAvailable: true,
					title: 'Movie.2019.1080p.WEB-DL.DDP5.1.H.264-GROUP',
				}),
			];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addRd('hash-1');
			});

			expect(mockRemoveAvailability).toHaveBeenCalledWith(
				'token-ts',
				'token-hash',
				'hash-1',
				'RD infringing_file'
			);
			const updatedResult = currentResults.find((r: any) => r.hash === 'hash-1');
			expect(updatedResult?.rdAvailable).toBe(false);
		});

		it('keeps availability when the title is unknown', async () => {
			currentResults = [createSearchResult({ rdAvailable: true, hash: 'hash-other' })];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addRd('hash-1');
			});

			expect(mockRemoveAvailability).not.toHaveBeenCalled();
		});
	});

	// A 451 on a name RD does not block is far more often the whole account
	// being refused for a while than the release (measured 2026-10-04/05, see
	// rdAddPause.ts). Such an add comes back 'paused' and must never cost the
	// shared availability row anything.
	describe('RD 451 the name does not explain', () => {
		beforeEach(() => {
			resetRdThrottleTracking();
			mockHandleAddAsMagnetInRd.mockResolvedValue('paused');
		});

		it('keeps availability on a bulk add, where deleteIfNotInstant is set', async () => {
			currentResults = [
				createSearchResult({
					rdAvailable: true,
					title: 'Would.I.Lie.To.You.S19E10.1080p.HEVC.x265-MeGusta',
				}),
			];
			const { result } = renderManagementHook();

			let added: unknown;
			await act(async () => {
				added = await result.current.addRd('hash-1', false, true);
			});

			// Never added, so never shown not to be instant either.
			expect(mockRemoveAvailability).not.toHaveBeenCalled();
			expect(added).toBe(false);
			expect(currentResults[0].rdAvailable).toBe(true);
		});

		it('keeps availability even for a name RD blocks', async () => {
			currentResults = [
				createSearchResult({
					rdAvailable: true,
					title: 'Movie.2019.1080p.WEB-DL.DDP5.1.H.264-GROUP',
				}),
			];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addRd('hash-1', false, true);
			});

			expect(mockRemoveAvailability).not.toHaveBeenCalled();
		});

		it('tells a bulk caller, so it can try again after the pause', async () => {
			const onPaused = vi.fn();
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addRd('hash-1', false, true, { silent: true, onPaused });
			});

			expect(onPaused).toHaveBeenCalledTimes(1);
		});

		it('leaves an availability check unanswered while the account is paused', async () => {
			recordRdAddPause('rd-key');
			const { result } = renderManagementHook();

			let probe: unknown;
			await act(async () => {
				probe = await result.current.addRd('hash-1', true);
			});

			// Not fired into the pause, and null: "RD did not say".
			expect(probe).toBeNull();
			expect(mockHandleAddAsMagnetInRd).not.toHaveBeenCalled();
		});
	});

	it('adds AD torrents via handleAddAsMagnetInAd', async () => {
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addAd('hash-ad');
		});

		expect(mockHandleAddAsMagnetInAd).toHaveBeenCalledWith(
			'ad-key',
			'hash-ad',
			expect.any(Function), // callback
			false, // deleteIfNotInstant (isCheckingAvailability)
			true, // keepInLibrary (!isCheckingAvailability)
			false // silent
		);
		// Torrent is added directly in the callback via torrentDB.add
		expect(mockDb.add).toHaveBeenCalled();
	});

	// AllDebrid rows were never corrected: a cached-looking row that AD did not have ready
	// stayed green for everybody (2026-11-05 audit; 6 of 30 sampled rows were not cached).
	it('reports a release shown AD-cached that AD did not have ready', async () => {
		mockHandleAddAsMagnetInAd.mockResolvedValue('not_cached');
		currentResults = [createSearchResult({ hash: 'hash-ad', adAvailable: true })];
		const { result } = renderManagementHook();
		await act(async () => {
			await result.current.addAd('hash-ad');
		});
		expect(mockReportAdNotCached).toHaveBeenCalledWith('token-ts', 'token-hash', 'hash-ad');
	});

	// A plain add keeps the magnet, so a miss comes back `downloading`, never `not_cached`
	// (handleAddAsMagnetInAd only answers that when deleteIfNotInstant): the plain add,
	// the common case, never corrected the shared row.
	it('reports a release shown AD-cached that a plain add found downloading', async () => {
		mockHandleAddAsMagnetInAd.mockResolvedValue('downloading');
		currentResults = [createSearchResult({ hash: 'hash-ad', adAvailable: true })];
		const { result } = renderManagementHook();
		await act(async () => {
			await result.current.addAd('hash-ad');
		});
		expect(mockReportAdNotCached).toHaveBeenCalledWith('token-ts', 'token-hash', 'hash-ad');
	});

	it('keeps the AD row when the add failed for reasons of the account, not the release', async () => {
		mockHandleAddAsMagnetInAd.mockResolvedValue('no_peers');
		currentResults = [createSearchResult({ hash: 'hash-ad', adAvailable: true })];
		const { result } = renderManagementHook();
		await act(async () => {
			await result.current.addAd('hash-ad');
		});
		mockHandleAddAsMagnetInAd.mockResolvedValue('not_cached');
		currentResults = [createSearchResult({ hash: 'hash-ad', adAvailable: false })];
		const second = renderManagementHook();
		await act(async () => {
			await second.result.current.addAd('hash-ad');
		});
		expect(mockReportAdNotCached).not.toHaveBeenCalled();
	});

	it('adds TB torrents and persists them', async () => {
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addTb('hash-tb');
		});

		expect(mockHandleAddAsMagnetInTb).toHaveBeenCalledWith(
			'tb-key',
			'hash-tb',
			expect.any(Function),
			false,
			{ cacheOnly: false, accountCurrent: expect.any(Function) }
		);
		expect(mockAddTorrentToCache).toHaveBeenCalled();
		expect(result.current.hashAndProgress['tb:hash-tb']).toBe(40);
	});

	describe('with TorBox cache-only adds turned on in settings', () => {
		beforeEach(() => localStorage.setItem('settings:tbCacheOnly', 'true'));
		afterEach(() => localStorage.removeItem('settings:tbCacheOnly'));

		it('asks TorBox to add only what it has cached', async () => {
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addTb('hash-tb');
			});

			expect(mockHandleAddAsMagnetInTb).toHaveBeenCalledWith(
				'tb-key',
				'hash-tb',
				expect.any(Function),
				false,
				{ cacheOnly: true, accountCurrent: expect.any(Function) }
			);
		});

		it('takes a miss as nothing added, without another add or a removal', async () => {
			mockHandleAddAsMagnetInTb.mockRejectedValue(new TorBoxNotCachedError());
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addTb('hash-tb');
			});

			expect(mockHandleAddAsMagnetInTb).toHaveBeenCalledTimes(1);
			expect(mockHandleDeleteTbTorrent).not.toHaveBeenCalled();
			expect(mockAddTorrentToCache).not.toHaveBeenCalled();
			expect(result.current.hashAndProgress['tb:hash-tb']).toBeUndefined();
		});
	});

	it('distinguishes navigation from a signed-out or switched TorBox account during a strict add', async () => {
		localStorage.setItem('tb:apiKey', JSON.stringify('tb-key'));
		try {
			const { result, unmount } = renderManagementHook();
			await act(async () => result.current.addTb('hash-tb', { onlyIfCached: true }));
			const { accountCurrent } = mockHandleAddAsMagnetInTb.mock.calls[0][4];
			expect(accountCurrent()).toBe(true);
			unmount();
			expect(accountCurrent()).toBe(true);
			localStorage.setItem('tb:apiKey', JSON.stringify('other-key'));
			expect(accountCurrent()).toBe(false);
			localStorage.removeItem('tb:apiKey');
			expect(accountCurrent()).toBe(false);
		} finally {
			localStorage.removeItem('tb:apiKey');
		}
	});

	it('withdraws an earlier TorBox hit from filters and casting after a confirmed miss', async () => {
		const { hash } = cache.listing;
		currentResults = [
			createSearchResult({
				hash,
				tbAvailable: true,
				rdAvailable: true,
				tbFiles: cache.listing.files,
				cacheChecks: { tb: { state: 'hit', at: 1 } },
			}),
		];
		mockHandleAddAsMagnetInTb.mockRejectedValueOnce(new TorBoxNotCachedError());
		const { result } = renderManagementHook();
		await act(async () => {
			await expect(result.current.addTb(hash, { onlyIfCached: true })).rejects.toBeInstanceOf(
				TorBoxNotCachedError
			);
		});
		expect(currentResults[0]).toMatchObject({
			tbAvailable: false,
			rdAvailable: true,
			cacheChecks: { tb: { state: 'miss' } },
		});
		expect(currentResults[0]).not.toHaveProperty('tbFiles', expect.anything());
	});

	it('forwards cache-only intent from a single result', async () => {
		const { result } = renderManagementHook();
		await act(async () => result.current.addTb('hash-tb', { onlyIfCached: true }));
		expect(mockHandleAddAsMagnetInTb).toHaveBeenCalledWith(
			'tb-key',
			'hash-tb',
			expect.any(Function),
			false,
			{ cacheOnly: true, accountCurrent: expect.any(Function) }
		);
	});
	it('addTb takes its row and stays quiet for a bulk caller', async () => {
		currentResults = [];
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addTb('hash-tb', {
				row: createSearchResult({ hash: 'hash-tb', tbAvailable: true }),
				silent: true,
			});
		});

		expect(mockHandleAddAsMagnetInTb).toHaveBeenCalledWith(
			'tb-key',
			'hash-tb',
			expect.any(Function),
			true,
			{ cacheOnly: false, accountCurrent: expect.any(Function) }
		);
		// The row said cached, so the entry lands at 100 rather than at whatever
		// progress TorBox reports for a torrent it has only just accepted.
		expect(result.current.hashAndProgress['tb:hash-tb']).toBe(100);
	});

	it('retains the failed transfer when two IDs share one hash', async () => {
		const rows = [
			makeUserTorrent({ id: 'rd:one', hash: 'hash-1', progress: 40 }),
			makeUserTorrent({ id: 'rd:two', hash: 'hash-1', progress: 100 }),
		];
		mockDb.all.mockResolvedValue(rows);
		mockDb.getAllByHash.mockResolvedValue(rows);
		mockHandleDeleteRdTorrent.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		const { result } = renderManagementHook();
		await act(async () => {
			await result.current.fetchHashAndProgress();
			await result.current.deleteRd('hash-1');
		});
		expect(mockDb.deleteById.mock.calls).toEqual([['rd:two']]);
		expect(mockRemoveTorrentFromCache.mock.calls).toEqual([['rd:two']]);
		expect(result.current.hashAndProgress['rd:hash-1']).toBe(40);
	});
	it('deletes RD torrents and removes them from cache', async () => {
		mockDb.getAllByHash.mockResolvedValue([
			makeUserTorrent({ id: 'rd:hash-1', hash: 'hash-1' }),
		]);
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.deleteRd('hash-1');
		});

		expect(mockHandleDeleteRdTorrent).toHaveBeenCalledWith('rd-key', 'rd:hash-1');
		expect(mockDb.deleteById).toHaveBeenCalledWith('rd:hash-1');
		expect(mockRemoveTorrentFromCache).toHaveBeenCalledWith('rd:hash-1');
	});

	it('deletes AD torrents and removes progress tracking entries', async () => {
		mockDb.getAllByHash.mockResolvedValue([
			makeUserTorrent({ id: 'ad:hash-ad', hash: 'hash-ad' }),
		]);
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.deleteAd('hash-ad');
		});

		expect(mockHandleDeleteAdTorrent).toHaveBeenCalledWith('ad-key', 'ad:hash-ad');
		expect(mockDb.deleteById).toHaveBeenCalledWith('ad:hash-ad');
		expect(mockRemoveTorrentFromCache).toHaveBeenCalledWith('ad:hash-ad');
	});

	it('deletes TB torrents when removing from the library', async () => {
		mockDb.getAllByHash.mockResolvedValue([
			makeUserTorrent({ id: 'tb:hash-tb', hash: 'hash-tb' }),
		]);
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.deleteTb('hash-tb');
		});

		expect(mockHandleDeleteTbTorrent).toHaveBeenCalledWith('tb-key', 'tb:hash-tb');
		expect(mockDb.deleteById).toHaveBeenCalledWith('tb:hash-tb');
		expect(mockRemoveTorrentFromCache).toHaveBeenCalledWith('tb:hash-tb');
	});

	it('fetches hash progress from IndexedDB and updates state', async () => {
		mockDb.all.mockResolvedValue([
			makeUserTorrent({ id: 'rd:first', hash: 'hash-1', progress: 70 }),
			makeUserTorrent({ id: 'ad:second', hash: 'hash-2', progress: 20 }),
		]);
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.fetchHashAndProgress();
		});

		expect(result.current.hashAndProgress['rd:hash-1']).toBe(70);
		expect(result.current.hashAndProgress['ad:hash-2']).toBe(20);
	});

	// The uploader refuses these anyway once it knows the size, but not before
	// the submission has crossed the network and taken a job row. Measured over
	// 30 days to 2026-08-29, releases this size never complete: 0 of 14 above
	// 200 GB, against a largest-ever success of 186.1 GB.
	describe('the transfer size cap', () => {
		// `fileSize` is in MB and is the whole release; the hook's routing hint
		// uses `biggestFileSize` first, which would read a 600 GB season pack as
		// one 8 GB episode — so the cap has to read the total itself.
		const oversize = { fileSize: 600_000, biggestFileSize: 8_000, tbAvailable: true };

		it('refuses to send a release over the cap', async () => {
			currentResults = [createSearchResult(oversize)];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.sendTbToRd('hash-1');
			});

			expect(toast.error).toHaveBeenCalledWith(
				expect.stringContaining('over the 100 GB limit'),
				expect.anything()
			);
			expect(setSearchResults).not.toHaveBeenCalled();
		});

		it('names the actual size so the refusal is explicable', async () => {
			currentResults = [createSearchResult(oversize)];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.sendTbToRd('hash-1');
			});

			expect(toast.error).toHaveBeenCalledWith(
				expect.stringContaining('629.1 GB'),
				expect.anything()
			);
		});

		// A season pack whose biggest file is small must still be measured whole.
		it('measures the whole release, not its biggest file', async () => {
			currentResults = [
				createSearchResult({ fileSize: 50_000, biggestFileSize: 8_000, tbAvailable: true }),
			];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.sendTbToRd('hash-1');
			});

			// 50 GB total is under the cap, so this one is not refused here.
			expect(toast.error).not.toHaveBeenCalledWith(
				expect.stringContaining('over the 100 GB limit'),
				expect.anything()
			);
		});
	});
	// Card 109. Joining a transfer this browser already tracks marks the row as
	// transferred straight away, which swaps the TB → RD button for an "In RD"
	// badge. When that transfer then fails, the content is in nobody's RD and
	// the badge was the only thing left on the row: no way to send it again
	// short of reloading the page.
	describe('a joined TB → RD transfer that fails', () => {
		const joined = {
			tracked: {
				id: 'job-joined',
				hash: 'hash-1',
				imdbId: 'tt123',
				createdAt: 1,
				adopted: false,
			},
			job: { id: 'job-joined', status: 'uploading' as const },
		};

		it('gives the row its TB → RD button back', async () => {
			currentResults = [createSearchResult({ tbAvailable: true })];
			vi.mocked(findJoinableTransfer).mockResolvedValueOnce(joined);
			vi.mocked(followTransferToRd).mockResolvedValueOnce('failed');
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.sendTbToRd('hash-1');
			});

			expect(followTransferToRd).toHaveBeenCalledWith(
				expect.objectContaining({ jobId: 'job-joined' })
			);
			expect((currentResults[0] as { tbTransferred?: boolean }).tbTransferred).toBe(false);
		});

		it('keeps the row marked while the transfer is still going', async () => {
			currentResults = [createSearchResult({ tbAvailable: true })];
			vi.mocked(findJoinableTransfer).mockResolvedValueOnce(joined);
			vi.mocked(followTransferToRd).mockResolvedValueOnce('started');
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.sendTbToRd('hash-1');
			});

			expect((currentResults[0] as { tbTransferred?: boolean }).tbTransferred).toBe(true);
		});
	});

	describe('Offcloud', () => {
		it('stores the row the add handler builds and records its progress', async () => {
			const row = makeUserTorrent({
				id: 'oc:req-1',
				hash: 'hash-1',
				progress: 100,
				status: UserTorrentStatus.finished,
			});
			mockHandleAddAsMagnetInOc.mockImplementation(async (_key, _hash, callback) => {
				if (callback) await callback(row);
			});
			mockDb.all.mockResolvedValue([row]);
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addOc('hash-1');
			});

			expect(mockHandleAddAsMagnetInOc).toHaveBeenCalledWith(
				'oc-key',
				'hash-1',
				expect.any(Function)
			);
			expect(mockDb.add).toHaveBeenCalledWith(row);
			expect(mockAddTorrentToCache).toHaveBeenCalledWith(row);
			expect(result.current.hashAndProgress['oc:hash-1']).toBe(100);
		});

		it('deletes only the oc: rows for a hash, leaving the other services alone', async () => {
			mockDb.getAllByHash.mockResolvedValue([
				makeUserTorrent({ id: 'oc:req-1', hash: 'hash-1' }),
				makeUserTorrent({ id: 'pm:tabc', hash: 'hash-1' }),
			]);
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.deleteOc('hash-1');
			});

			expect(mockHandleDeleteOcTorrent).toHaveBeenCalledTimes(1);
			expect(mockHandleDeleteOcTorrent).toHaveBeenCalledWith('oc-key', 'oc:req-1');
			expect(mockDb.deleteById).toHaveBeenCalledWith('oc:req-1');
		});

		it('does nothing at all without an Offcloud key', async () => {
			const { result } = renderHook(() =>
				useTorrentManagement('rd-key', null, null, null, null, null, 'tt123', [], vi.fn())
			);

			await act(async () => {
				await result.current.addOc('hash-1');
				await result.current.deleteOc('hash-1');
			});

			expect(mockHandleAddAsMagnetInOc).not.toHaveBeenCalled();
			expect(mockHandleDeleteOcTorrent).not.toHaveBeenCalled();
		});
	});

	describe('Debrid-Link', () => {
		it('stores the row the add handler builds and records its progress', async () => {
			const row = makeUserTorrent({
				id: 'dl:seed-1',
				hash: 'hash-1',
				progress: 100,
				status: UserTorrentStatus.finished,
			});
			mockHandleAddAsMagnetInDl.mockImplementation(async (_key, _hash, callback) => {
				if (callback) await callback(row);
			});
			mockDb.all.mockResolvedValue([row]);
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addDl('hash-1');
			});

			expect(mockHandleAddAsMagnetInDl).toHaveBeenCalledWith(
				'dl-key',
				'hash-1',
				expect.any(Function)
			);
			expect(mockDb.add).toHaveBeenCalledWith(row);
			expect(mockAddTorrentToCache).toHaveBeenCalledWith(row);
			expect(result.current.hashAndProgress['dl:hash-1']).toBe(100);
		});

		it('adds without consulting any availability flag - there is none to consult', async () => {
			// Debrid-Link publishes no cache probe, so `addDl` cannot be gated on
			// one. This asserts the absence: an add on a row with every flag false
			// still reaches the handler.
			mockHandleAddAsMagnetInDl.mockResolvedValue(undefined);
			currentResults = [createSearchResult({ hash: 'hash-1' })];
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addDl('hash-1');
			});

			expect(mockHandleAddAsMagnetInDl).toHaveBeenCalled();
		});

		it('deletes only the dl: rows for a hash, leaving the other services alone', async () => {
			mockDb.getAllByHash.mockResolvedValue([
				makeUserTorrent({ id: 'dl:seed-1', hash: 'hash-1' }),
				makeUserTorrent({ id: 'oc:req-1', hash: 'hash-1' }),
			]);
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.deleteDl('hash-1');
			});

			expect(mockHandleDeleteDlTorrent).toHaveBeenCalledTimes(1);
			expect(mockHandleDeleteDlTorrent).toHaveBeenCalledWith('dl-key', 'dl:seed-1');
			expect(mockDb.deleteById).toHaveBeenCalledWith('dl:seed-1');
		});

		it('does nothing at all without a Debrid-Link credential', async () => {
			const { result } = renderHook(() =>
				useTorrentManagement('rd-key', null, null, null, null, null, 'tt123', [], vi.fn())
			);

			await act(async () => {
				await result.current.addDl('hash-1');
				await result.current.deleteDl('hash-1');
			});

			expect(mockHandleAddAsMagnetInDl).not.toHaveBeenCalled();
			expect(mockHandleDeleteDlTorrent).not.toHaveBeenCalled();
		});
	});

	// An availability row is keyed by hash and an upsert rewrites its imdbId.
	// The anime page of an entry with no IMDb id passes '', and filing a row
	// under that would move it off the show page it was recorded for.
	describe('on a page with no IMDb id', () => {
		const renderWithoutImdbId = () =>
			renderHook(() =>
				useTorrentManagement(
					'rd-key',
					'ad-key',
					'tb-key',
					'pm-key',
					'oc-key',
					'dl-key',
					'',
					currentResults,
					setSearchResults
				)
			);

		it('adds to RD without filing availability', async () => {
			const { result } = renderWithoutImdbId();

			await act(async () => {
				await result.current.addRd('hash-1');
			});

			expect(mockHandleAddAsMagnetInRd).toHaveBeenCalled();
			expect(mockSubmitAvailability).not.toHaveBeenCalled();
			expect(result.current.hashAndProgress['rd:hash-1']).toBe(100);
		});

		it('adds to AD without filing availability, and still stores the torrent', async () => {
			mockHandleAddAsMagnetInAd.mockImplementation(async (_adKey, hash, cb) => {
				await cb({
					id: 123,
					filename: `${hash}.mkv`,
					size: 1000000,
					status: 'Ready',
					statusCode: 4,
					files: [{ n: `${hash}.mkv`, s: 1000000, l: 'https://alldebrid.com/f/x' }],
				} as any);
			});
			const { result } = renderWithoutImdbId();

			await act(async () => {
				await result.current.addAd('hash-ad');
			});

			expect(mockSubmitAvailabilityAd).not.toHaveBeenCalled();
			expect(mockDb.add).toHaveBeenCalled();
		});

		it('files AD availability as before when the page has one', async () => {
			mockHandleAddAsMagnetInAd.mockImplementation(async (_adKey, hash, cb) => {
				await cb({
					id: 123,
					filename: `${hash}.mkv`,
					size: 1000000,
					status: 'Ready',
					statusCode: 4,
					files: [{ n: `${hash}.mkv`, s: 1000000, l: 'https://alldebrid.com/f/x' }],
				} as any);
			});
			const { result } = renderManagementHook();

			await act(async () => {
				await result.current.addAd('hash-ad');
			});

			expect(mockSubmitAvailabilityAd).toHaveBeenCalledWith(
				'token-ts',
				'token-hash',
				expect.objectContaining({ hash: 'hash-ad', imdbId: 'tt123' })
			);
		});
	});

	it('submits the recorded regressed AD magnet so the shared Ready row is demoted', async () => {
		const magnet = adRegression.ad_magnet_status_regressed.body.data.magnets;
		mockHandleAddAsMagnetInAd.mockImplementation(async (_adKey, _hash, cb) => {
			await cb({
				...magnet,
				files: adRegression.ad_magnet_files_regressed.body.data.magnets[0].files,
			});
		});
		const { result } = renderManagementHook();

		await act(async () => {
			await result.current.addAd(magnet.hash);
		});

		expect(mockSubmitAvailabilityAd).toHaveBeenCalledWith(
			'token-ts',
			'token-hash',
			expect.objectContaining({
				hash: magnet.hash,
				status: 'Downloading',
				statusCode: 1,
				files: [],
			})
		);
	});

	describe('addCached', () => {
		const finishedRow = (service: string, hash: string, progress = 100) =>
			makeUserTorrent({
				id: `${service}:42`,
				hash,
				progress,
				status:
					progress >= 100 ? UserTorrentStatus.finished : UserTorrentStatus.downloading,
			});

		it.each([
			['tb', () => mockHandleAddAsMagnetInTb],
			['pm', () => mockHandleAddAsMagnetInPm],
			['oc', () => mockHandleAddAsMagnetInOc],
		] as const)('keeps a %s add that came back finished', async (service, handler) => {
			handler().mockImplementation(async (_key: string, hash: string, cb: any) => {
				await cb(finishedRow(service, hash));
			});
			const { result } = renderManagementHook();

			let added: boolean | undefined;
			await act(async () => {
				added = await result.current.addCached(service, 'hash-9', { silent: true });
			});

			expect(added).toBe(true);
			expect(handler()).toHaveBeenCalledWith(
				`${service}-key`,
				'hash-9',
				expect.any(Function),
				true,
				// TorBox can refuse an uncached add outright; the others cannot.
				...(service === 'tb'
					? [{ cacheOnly: true, accountCurrent: expect.any(Function) }]
					: [])
			);
			expect(mockDb.add).toHaveBeenCalledWith(
				expect.objectContaining({ id: `${service}:42` })
			);
			expect(result.current.hashAndProgress[`${service}:hash-9`]).toBe(100);
		});

		it.each([
			['tb', () => mockHandleAddAsMagnetInTb, () => mockHandleDeleteTbTorrent],
			['pm', () => mockHandleAddAsMagnetInPm, () => mockHandleDeletePmTorrent],
			['oc', () => mockHandleAddAsMagnetInOc, () => mockHandleDeleteOcTorrent],
		] as const)(
			'removes a %s add the cache probe was wrong about',
			async (service, handler, remover) => {
				// The probe said cached; the account says it is downloading.
				handler().mockImplementation(async (_key: string, hash: string, cb: any) => {
					await cb(finishedRow(service, hash, 3));
				});
				const { result } = renderManagementHook();

				let added: boolean | undefined;
				await act(async () => {
					added = await result.current.addCached(service, 'hash-9', { silent: true });
				});

				expect(added).toBe(false);
				expect(remover()).toHaveBeenCalledWith(`${service}-key`, `${service}:42`, true);
				expect(mockDb.add).not.toHaveBeenCalled();
			}
		);

		// An uncached TorBox add is a real download on the user's account, the
		// first fetch TorBox's notice process counts, even when it is removed a
		// moment later. add_only_if_cached makes TorBox refuse it instead.
		it('asks TorBox to add only what it has cached, and removes nothing on a miss', async () => {
			mockHandleAddAsMagnetInTb.mockRejectedValue(new TorBoxNotCachedError());
			const { result } = renderManagementHook();

			let added: boolean | undefined;
			await act(async () => {
				added = await result.current.addCached('tb', 'hash-9', { silent: true });
			});

			expect(added).toBe(false);
			expect(mockHandleAddAsMagnetInTb).toHaveBeenCalledTimes(1);
			expect(mockHandleAddAsMagnetInTb).toHaveBeenCalledWith(
				'tb-key',
				'hash-9',
				expect.any(Function),
				true,
				{ cacheOnly: true, accountCurrent: expect.any(Function) }
			);
			expect(mockHandleDeleteTbTorrent).not.toHaveBeenCalled();
			expect(mockDb.add).not.toHaveBeenCalled();
		});

		it('answers false rather than throwing when the add is refused', async () => {
			mockHandleAddAsMagnetInPm.mockRejectedValue(new Error('refused'));
			const { result } = renderManagementHook();

			let added: boolean | undefined;
			await act(async () => {
				added = await result.current.addCached('pm', 'hash-9', { silent: true });
			});
			expect(added).toBe(false);
		});

		// The season-pack adder could not run on Debrid-Link: it had no cached-only add for it.
		it('adds to Debrid-Link only what Debrid-Link holds whole', async () => {
			mockHandleAddCachedInDl.mockImplementation(
				async (_key: string, hash: string, cb: any) => {
					await cb(finishedRow('dl', hash), {
						id: '42',
						status: 100,
						downloadPercent: 100,
					});
					return 'added';
				}
			);
			const { result } = renderManagementHook();

			let added: boolean | undefined;
			await act(async () => {
				added = await result.current.addCached('dl', 'hash-dl', { silent: true });
			});
			expect(added).toBe(true);
			expect(mockHandleAddCachedInDl).toHaveBeenCalledWith(
				'dl-key',
				'hash-dl',
				expect.any(Function)
			);
			expect(mockDb.add).toHaveBeenCalledWith(expect.objectContaining({ id: 'dl:42' }));
			expect(result.current.hashAndProgress['dl:hash-dl']).toBe(100);

			for (const outcome of ['not_cached', 'partial']) {
				mockHandleAddCachedInDl.mockResolvedValueOnce(outcome);
				await act(async () => {
					added = await result.current.addCached('dl', 'hash-other', { silent: true });
				});
				expect(added).toBe(false);
			}
		});

		it('keeps an AllDebrid magnet only when AD serves it at once', async () => {
			const { result } = renderManagementHook();

			let added: boolean | undefined;
			await act(async () => {
				added = await result.current.addCached('ad', 'hash-ad', { silent: true });
			});

			expect(added).toBe(true);
			// deleteIfNotInstant, keepInLibrary, silent
			expect(mockHandleAddAsMagnetInAd).toHaveBeenCalledWith(
				'ad-key',
				'hash-ad',
				expect.any(Function),
				true,
				true,
				true
			);
			expect(mockDb.add).toHaveBeenCalledWith(expect.objectContaining({ id: 'ad:123' }));
		});

		it('reports an AllDebrid miss, which the handler has already deleted', async () => {
			mockHandleAddAsMagnetInAd.mockImplementation(
				async (_k: string, _h: string, cb: any) => {
					await cb(null);
				}
			);
			const { result } = renderManagementHook();

			let added: boolean | undefined;
			await act(async () => {
				added = await result.current.addCached('ad', 'hash-ad', { silent: true });
			});
			expect(added).toBe(false);
			expect(mockDb.add).not.toHaveBeenCalled();
		});

		it('adds to Real-Debrid through the delete-if-not-instant path', async () => {
			const { result } = renderManagementHook();

			let added: boolean | undefined;
			await act(async () => {
				added = await result.current.addCached('rd', 'hash-1', { silent: true });
			});
			expect(added).toBe(true);
			// deleteIfNotInstant is the fourth argument of the RD handler.
			expect(mockHandleAddAsMagnetInRd.mock.calls[0][3]).toBe(true);
		});

		it('treats a release already in the library as held, without adding it again', async () => {
			// Premiumize and Offcloud hand back the existing item for a repeated
			// magnet; judging that one could remove the user's own transfer.
			mockDb.all.mockResolvedValue([
				makeUserTorrent({ id: 'pm:t:1', hash: 'hash-9', progress: 10 }),
			]);
			const { result } = renderManagementHook();
			await act(async () => {
				await result.current.fetchHashAndProgress();
			});

			let added: boolean | undefined;
			await act(async () => {
				added = await result.current.addCached('pm', 'hash-9', { silent: true });
			});
			expect(added).toBe(true);
			expect(mockHandleAddAsMagnetInPm).not.toHaveBeenCalled();
			expect(mockHandleDeletePmTorrent).not.toHaveBeenCalled();
		});
	});
});
