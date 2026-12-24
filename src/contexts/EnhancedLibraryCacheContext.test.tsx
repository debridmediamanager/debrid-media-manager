import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
	useAllDebridApiKey,
	useDebridLinkCredential,
	useOffcloudApiKey,
	usePremiumizeCredential,
	usePutioAccessToken,
	useRealDebridAccessToken,
	useTorBoxAccessToken,
} from '@/hooks/auth';
import deathInParadise from '@/test/fixtures/rd-death-in-paradise.json';
import tbLibrary from '@/test/fixtures/torbox/mylist-library-2026-12-24.json';
import { UserTorrent, UserTorrentStatus } from '@/torrent/userTorrent';
import { convertToTbUserTorrent, convertToUserTorrent } from '@/utils/fetchTorrents';
import {
	EnhancedLibraryCacheProvider,
	useEnhancedLibraryCache,
} from './EnhancedLibraryCacheContext';

vi.mock('react-hot-toast', () => {
	const mock = {
		success: vi.fn(),
		error: vi.fn(),
	};
	return {
		...mock,
		default: mock,
	};
});

const { fetchLibraryMock, clearLibraryCacheMock, cacheClearMock, torrentDbMocks } = vi.hoisted(
	() => {
		const resolved = () => vi.fn().mockResolvedValue(undefined);
		return {
			fetchLibraryMock: vi.fn(),
			clearLibraryCacheMock: vi.fn(),
			cacheClearMock: vi.fn(),
			torrentDbMocks: {
				all: vi.fn().mockResolvedValue([]),
				replaceAll: resolved(),
				upsert: resolved(),
				addAll: resolved(),
				deleteById: resolved(),
				deleteMany: resolved(),
				add: resolved(),
			},
		};
	}
);

const buildTorrent = (id: string): UserTorrent => ({
	id,
	filename: `${id}.mkv`,
	title: id,
	hash: `${id}-hash`,
	bytes: 1,
	progress: 1,
	status: UserTorrentStatus.finished,
	serviceStatus: 'done',
	added: new Date('2023-01-01T00:00:00Z'),
	mediaType: 'movie',
	info: undefined,
	links: [],
	selectedFiles: [],
	seeders: 0,
	speed: 0,
});

vi.mock('@/services/library/UnifiedLibraryFetcher', () => {
	class MockUnifiedLibraryFetcher {
		fetchLibrary = fetchLibraryMock;
		clearCache = clearLibraryCacheMock;
	}

	return {
		UnifiedLibraryFetcher: MockUnifiedLibraryFetcher,
		fetchLibraryMock,
	};
});

vi.mock('@/services/cache/CacheManager', () => {
	class MockCacheManager {
		clear = cacheClearMock;
	}

	return {
		CacheManager: MockCacheManager,
		getGlobalCache: vi.fn(() => new MockCacheManager()),
	};
});

class MockUnifiedRateLimiter {}

vi.mock('@/services/rateLimit/UnifiedRateLimiter', () => {
	class MockUnifiedRateLimiter {}

	return {
		UnifiedRateLimiter: MockUnifiedRateLimiter,
		getGlobalRateLimiter: vi.fn(() => new MockUnifiedRateLimiter()),
	};
});

vi.mock('@/torrent/db', () => ({
	default: class MockUserTorrentDB {
		all = torrentDbMocks.all;
		replaceAll = torrentDbMocks.replaceAll;
		upsert = torrentDbMocks.upsert;
		addAll = torrentDbMocks.addAll;
		deleteById = torrentDbMocks.deleteById;
		deleteMany = torrentDbMocks.deleteMany;
		add = torrentDbMocks.add;
	},
}));

vi.mock('@/hooks/auth', () => ({
	useRealDebridAccessToken: vi.fn(),
	useAllDebridApiKey: vi.fn(),
	useTorBoxAccessToken: vi.fn(),
	usePremiumizeCredential: vi.fn(),
	useOffcloudApiKey: vi.fn(),
	useDebridLinkCredential: vi.fn(),
	usePutioAccessToken: vi.fn(),
}));

const callsForService = (service: string) =>
	fetchLibraryMock.mock.calls.filter(([svc]) => svc === service).length;

/** Let any refresh the render would have scheduled actually fire. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const wrapper = ({ children }: { children: ReactNode }) => (
	<EnhancedLibraryCacheProvider>{children}</EnhancedLibraryCacheProvider>
);

const mockedUseRealDebridAccessToken = vi.mocked(useRealDebridAccessToken);
const mockedUseAllDebridApiKey = vi.mocked(useAllDebridApiKey);
const mockedUseTorBoxAccessToken = vi.mocked(useTorBoxAccessToken);
const mockedUsePremiumizeApiKey = vi.mocked(usePremiumizeCredential);
const mockedUseOffcloudApiKey = vi.mocked(useOffcloudApiKey);
const mockedUseDebridLinkCredential = vi.mocked(useDebridLinkCredential);
const mockedUsePutioAccessToken = vi.mocked(usePutioAccessToken);

describe('EnhancedLibraryCacheContext refreshLibrary', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		fetchLibraryMock.mockReset();
		clearLibraryCacheMock.mockReset();
		cacheClearMock.mockReset();
		for (const mockFn of Object.values(torrentDbMocks)) {
			mockFn.mockClear();
		}
		mockedUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockedUseAllDebridApiKey.mockReturnValue(null);
		mockedUseTorBoxAccessToken.mockReturnValue(null);
		mockedUsePremiumizeApiKey.mockReturnValue(null);
		mockedUseOffcloudApiKey.mockReturnValue(null);
		mockedUseDebridLinkCredential.mockReturnValue(null);
		mockedUsePutioAccessToken.mockReturnValue(null);
		window.localStorage.clear();
	});

	afterEach(() => {});

	// put.io has its own row list: without it, pt: rows fall through every
	// per-provider branch and vanish from the library on the next replace.
	it('fetches put.io on sign-in and keeps its rows through a whole-library replace', async () => {
		mockedUsePutioAccessToken.mockReturnValue('pt-token');
		fetchLibraryMock.mockResolvedValue([{ id: 'pt:1', filename: 'a', hash: 'h' }] as any);

		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(callsForService('putio')).toBe(1));
		expect(fetchLibraryMock).toHaveBeenCalledWith('putio', 'pt-token', expect.anything());
		await waitFor(() => expect(result.current.ptLibrary.map((t) => t.id)).toEqual(['pt:1']));

		// The combined list updates in an effect after the provider list changes.
		await waitFor(() => expect(result.current.libraryItems.map((t) => t.id)).toEqual(['pt:1']));
		const replacement = result.current.libraryItems.map((row) => ({
			...row,
			filename: 'updated',
		}));
		act(() => result.current.replaceLibrary(replacement));
		await waitFor(() => expect(result.current.libraryItems).toEqual(replacement));
		expect(result.current.ptLibrary).toEqual(replacement);
		expect(result.current.stats.ptItems).toBe(1);
	});

	it('refreshes every authenticated service when called without an explicit target', async () => {
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockedUseAllDebridApiKey.mockReturnValue('ad-token');
		fetchLibraryMock.mockImplementation((service) => {
			if (service === 'realdebrid') {
				return Promise.resolve([{ id: 'rd:1' }] as any);
			}
			if (service === 'alldebrid') {
				return Promise.resolve([{ id: 'ad:1' }] as any);
			}
			return Promise.resolve([]);
		});

		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(result.current.refreshLibrary).toBeDefined());
		await waitFor(() => expect(fetchLibraryMock).toHaveBeenCalledTimes(2));

		await act(async () => {
			await result.current.refreshLibrary(undefined, true);
		});

		expect(fetchLibraryMock).toHaveBeenCalledTimes(4);
		expect(fetchLibraryMock).toHaveBeenNthCalledWith(
			1,
			'realdebrid',
			'rd-token',
			expect.objectContaining({ forceRefresh: true })
		);
		expect(fetchLibraryMock).toHaveBeenNthCalledWith(
			2,
			'alldebrid',
			'ad-token',
			expect.objectContaining({ forceRefresh: true })
		);
		expect(fetchLibraryMock).toHaveBeenNthCalledWith(
			3,
			'realdebrid',
			'rd-token',
			expect.objectContaining({ forceRefresh: true })
		);
		expect(fetchLibraryMock).toHaveBeenNthCalledWith(
			4,
			'alldebrid',
			'ad-token',
			expect.objectContaining({ forceRefresh: true })
		);
	});

	it('throws when a specific service is requested without a token', async () => {
		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(result.current.refreshLibrary).toBeDefined());

		await expect(
			act(async () => {
				await result.current.refreshLibrary('alldebrid', false);
			})
		).rejects.toThrow('No token for alldebrid');
	});

	it('auto refreshes AllDebrid when api key becomes available', async () => {
		fetchLibraryMock.mockResolvedValue([]);
		mockedUseAllDebridApiKey.mockReturnValueOnce(null);
		mockedUseAllDebridApiKey.mockReturnValue('ad-token');

		const { rerender } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await act(async () => {
			rerender();
		});

		await waitFor(() =>
			expect(fetchLibraryMock).toHaveBeenCalledWith(
				'alldebrid',
				'ad-token',
				expect.objectContaining({ forceRefresh: true })
			)
		);
	});

	it('auto refreshes RealDebrid when access token becomes available', async () => {
		fetchLibraryMock.mockResolvedValue([]);
		mockedUseRealDebridAccessToken
			.mockReturnValueOnce([null, false, false])
			.mockReturnValue(['rd-token', false, false]);

		const { rerender } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await act(async () => {
			rerender();
		});

		await waitFor(() =>
			expect(fetchLibraryMock).toHaveBeenCalledWith(
				'realdebrid',
				'rd-token',
				expect.objectContaining({ forceRefresh: true })
			)
		);
	});

	it('auto refreshes AllDebrid when api key changes to a different value', async () => {
		fetchLibraryMock.mockResolvedValue([]);
		mockedUseAllDebridApiKey.mockReturnValue('first-token');

		const { rerender } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await act(async () => {
			await Promise.resolve();
		});

		fetchLibraryMock.mockClear();
		mockedUseAllDebridApiKey.mockReturnValue('second-token');

		await act(async () => {
			rerender();
		});

		await waitFor(() =>
			expect(fetchLibraryMock).toHaveBeenCalledWith(
				'alldebrid',
				'second-token',
				expect.objectContaining({ forceRefresh: true })
			)
		);
	});

	it('auto refreshes RealDebrid when access token changes to a different value', async () => {
		fetchLibraryMock.mockResolvedValue([]);
		mockedUseRealDebridAccessToken.mockReturnValue(['first-token', false, false]);

		const { rerender } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await act(async () => {
			await Promise.resolve();
		});

		fetchLibraryMock.mockClear();
		mockedUseRealDebridAccessToken.mockReturnValue(['second-token', false, false]);

		await act(async () => {
			rerender();
		});

		await waitFor(() =>
			expect(fetchLibraryMock).toHaveBeenCalledWith(
				'realdebrid',
				'second-token',
				expect.objectContaining({ forceRefresh: true })
			)
		);
	});

	it('refreshes new services once and skips re-fetching after cache hydration', async () => {
		const cachedRd = buildTorrent('rd:cached');
		const cachedAd = buildTorrent('ad:cached');
		const cachedTb = buildTorrent('tb:cached');

		let rdToken: [string | null, boolean, boolean] = [null, false, false];
		let adToken: string | null = null;
		let tbToken: string | null = null;

		mockedUseRealDebridAccessToken.mockImplementation(() => rdToken);
		mockedUseAllDebridApiKey.mockImplementation(() => adToken);
		mockedUseTorBoxAccessToken.mockImplementation(() => tbToken);

		const callsFor = (service: 'realdebrid' | 'alldebrid' | 'torbox') =>
			fetchLibraryMock.mock.calls.filter(([svc]) => svc === service).length;

		fetchLibraryMock.mockImplementation((service) => {
			if (service === 'realdebrid') {
				return Promise.resolve([buildTorrent('rd:fetched')] as UserTorrent[]);
			}
			if (service === 'alldebrid') {
				return Promise.resolve([buildTorrent('ad:fetched')] as UserTorrent[]);
			}
			return Promise.resolve([buildTorrent('tb:fetched')] as UserTorrent[]);
		});

		const render = () => renderHook(() => useEnhancedLibraryCache(), { wrapper });

		torrentDbMocks.all.mockResolvedValueOnce([]);
		let hook = render();

		await waitFor(() => expect(hook.result.current.syncStatus.isLoading).toBe(false));
		expect(callsFor('realdebrid')).toBe(0);
		expect(callsFor('alldebrid')).toBe(0);
		expect(callsFor('torbox')).toBe(0);

		rdToken = ['rd-token', false, false];
		await act(async () => {
			hook.rerender();
		});
		await waitFor(() => expect(hook.result.current.rdLibrary).toHaveLength(1));
		expect(callsFor('realdebrid')).toBe(1);

		const rdCallsAfterLogin = callsFor('realdebrid');

		hook.unmount();
		torrentDbMocks.all.mockResolvedValueOnce([cachedRd]);
		hook = render();
		await waitFor(() => expect(hook.result.current.syncStatus.isLoading).toBe(false));
		expect(hook.result.current.rdLibrary).toHaveLength(1);
		expect(hook.result.current.rdLibrary[0]?.id).toBe(cachedRd.id);
		expect(callsFor('realdebrid')).toBe(rdCallsAfterLogin);

		adToken = 'ad-token';
		await act(async () => {
			hook.rerender();
		});
		await waitFor(() => expect(hook.result.current.adLibrary).toHaveLength(1));
		expect(callsFor('alldebrid')).toBe(1);

		const rdCallsAfterAdLogin = callsFor('realdebrid');
		const adCallsAfterLogin = callsFor('alldebrid');

		hook.unmount();
		torrentDbMocks.all.mockResolvedValueOnce([cachedRd, cachedAd]);
		hook = render();
		await waitFor(() => expect(hook.result.current.syncStatus.isLoading).toBe(false));
		expect(hook.result.current.rdLibrary[0]?.id).toBe(cachedRd.id);
		expect(hook.result.current.adLibrary[0]?.id).toBe(cachedAd.id);
		expect(callsFor('realdebrid')).toBe(rdCallsAfterAdLogin);
		expect(callsFor('alldebrid')).toBe(adCallsAfterLogin);

		tbToken = 'tb-token';
		await act(async () => {
			hook.rerender();
		});
		await waitFor(() => expect(hook.result.current.tbLibrary).toHaveLength(1));
		expect(callsFor('torbox')).toBe(1);

		const rdCallsAfterTbLogin = callsFor('realdebrid');
		const adCallsAfterTbLogin = callsFor('alldebrid');
		const tbCallsAfterLogin = callsFor('torbox');

		hook.unmount();
		torrentDbMocks.all.mockResolvedValueOnce([cachedRd, cachedAd, cachedTb]);
		hook = render();
		await waitFor(() => expect(hook.result.current.syncStatus.isLoading).toBe(false));
		expect(hook.result.current.rdLibrary[0]?.id).toBe(cachedRd.id);
		expect(hook.result.current.adLibrary[0]?.id).toBe(cachedAd.id);
		expect(hook.result.current.tbLibrary[0]?.id).toBe(cachedTb.id);
		expect(callsFor('realdebrid')).toBe(rdCallsAfterTbLogin);
		expect(callsFor('alldebrid')).toBe(adCallsAfterTbLogin);
		expect(callsFor('torbox')).toBe(tbCallsAfterLogin);

		hook.unmount();
	});

	it('refetches a cached library once it has gone stale', async () => {
		// cached rows used to satisfy the "already fetched" check forever, so a
		// library changed on another device never appeared without a manual refresh
		window.localStorage.setItem(
			'library:lastSync',
			new Date(Date.now() - 90 * 60 * 1000).toISOString()
		);
		torrentDbMocks.all.mockResolvedValueOnce([buildTorrent('rd:cached')]);
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		fetchLibraryMock.mockResolvedValue([buildTorrent('rd:fresh')] as UserTorrent[]);

		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(fetchLibraryMock).toHaveBeenCalled());
		await waitFor(() => expect(result.current.rdLibrary[0]?.id).toBe('rd:fresh'));
		// a staleness sweep goes through the fetcher cache rather than forcing
		expect(fetchLibraryMock.mock.calls[0][2]).toMatchObject({ forceRefresh: false });

		unmount();
	});

	it('deletes the row a queued TorBox add stored before reading the library', async () => {
		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(result.current.syncStatus.isLoading).toBe(false));
		expect(torrentDbMocks.deleteById).toHaveBeenCalledWith('tb:undefined');
		expect(torrentDbMocks.deleteById.mock.invocationCallOrder[0]).toBeLessThan(
			torrentDbMocks.all.mock.invocationCallOrder[0]
		);

		unmount();
	});

	it('leaves a freshly synced library alone', async () => {
		window.localStorage.setItem('library:lastSync', new Date().toISOString());
		torrentDbMocks.all.mockResolvedValueOnce([buildTorrent('rd:cached')]);
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		fetchLibraryMock.mockResolvedValue([buildTorrent('rd:fresh')] as UserTorrent[]);

		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(result.current.syncStatus.isLoading).toBe(false));
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(fetchLibraryMock).not.toHaveBeenCalled();
		expect(result.current.rdLibrary[0]?.id).toBe('rd:cached');

		unmount();
	});

	it('refetches only the provider whose own library went stale', async () => {
		// Staleness used to hang off one shared `library:lastSync`, so whichever
		// provider synced last marked every other provider fresh. Real-Debrid
		// renews its access token about hourly and refreshes on its own, which
		// meant an AllDebrid library could sit untouched for days and still read
		// as synced a minute ago.
		window.localStorage.setItem('library:lastSync:realdebrid', new Date().toISOString());
		window.localStorage.setItem(
			'library:lastSync:alldebrid',
			new Date(Date.now() - 90 * 60 * 1000).toISOString()
		);
		torrentDbMocks.all.mockResolvedValueOnce([
			buildTorrent('rd:cached'),
			buildTorrent('ad:cached'),
		]);
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockedUseAllDebridApiKey.mockReturnValue('ad-key');
		fetchLibraryMock.mockResolvedValue([buildTorrent('ad:fresh')] as UserTorrent[]);

		const { unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(callsForService('alldebrid')).toBe(1));
		await settle();
		expect(callsForService('realdebrid')).toBe(0);

		unmount();
	});

	it('records a sync against the provider that synced, not the whole library', async () => {
		const seeded = new Date(Date.now() - 60 * 1000).toISOString();
		window.localStorage.setItem('library:lastSync:realdebrid', seeded);
		window.localStorage.setItem('library:lastSync:alldebrid', seeded);
		torrentDbMocks.all.mockResolvedValueOnce([
			buildTorrent('rd:cached'),
			buildTorrent('ad:cached'),
		]);
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockedUseAllDebridApiKey.mockReturnValue('ad-key');
		fetchLibraryMock.mockResolvedValue([] as UserTorrent[]);

		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.syncStatus.isLoading).toBe(false));
		await settle();
		expect(fetchLibraryMock).not.toHaveBeenCalled();

		await act(async () => {
			await result.current.refreshLibrary('realdebrid', true);
		});

		expect(window.localStorage.getItem('library:lastSync:realdebrid')).not.toBe(seeded);
		expect(window.localStorage.getItem('library:lastSync:alldebrid')).toBe(seeded);

		unmount();
	});

	it('inherits the shared timestamp per provider on upgrade instead of refetching all of them', async () => {
		// Splitting the shared key must not stampede six libraries at once the
		// first time an existing install loads the new code
		window.localStorage.setItem('library:lastSync', new Date().toISOString());
		torrentDbMocks.all.mockResolvedValueOnce([
			buildTorrent('rd:cached'),
			buildTorrent('ad:cached'),
		]);
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockedUseAllDebridApiKey.mockReturnValue('ad-key');
		fetchLibraryMock.mockResolvedValue([buildTorrent('rd:fresh')] as UserTorrent[]);

		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(result.current.syncStatus.isLoading).toBe(false));
		await settle();
		expect(fetchLibraryMock).not.toHaveBeenCalled();
		expect(window.localStorage.getItem('library:lastSync:realdebrid')).toBeTruthy();
		expect(window.localStorage.getItem('library:lastSync:alldebrid')).toBeTruthy();

		unmount();
	});

	it('re-checks staleness when the tab comes back to the foreground', async () => {
		// An AllDebrid key never expires and never changes, so nothing re-runs
		// the rule while the tab stays open - the 30 minute branch was only ever
		// reachable on a full page load
		const fresh = new Date().toISOString();
		window.localStorage.setItem('library:lastSync', fresh);
		window.localStorage.setItem('library:lastSync:alldebrid', fresh);
		torrentDbMocks.all.mockResolvedValueOnce([buildTorrent('ad:cached')]);
		mockedUseAllDebridApiKey.mockReturnValue('ad-key');
		fetchLibraryMock.mockResolvedValue([buildTorrent('ad:fresh')] as UserTorrent[]);

		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.syncStatus.isLoading).toBe(false));
		await settle();
		expect(fetchLibraryMock).not.toHaveBeenCalled();

		const stale = new Date(Date.now() - 90 * 60 * 1000).toISOString();
		window.localStorage.setItem('library:lastSync', stale);
		window.localStorage.setItem('library:lastSync:alldebrid', stale);
		await act(async () => {
			window.dispatchEvent(new Event('focus'));
		});

		await waitFor(() => expect(callsForService('alldebrid')).toBe(1));
		// a staleness sweep goes through the fetcher cache rather than forcing
		expect(fetchLibraryMock.mock.calls[0][2]).toMatchObject({ forceRefresh: false });

		unmount();
	});

	it('does not refetch a fresh provider when the tab comes back', async () => {
		const fresh = new Date().toISOString();
		window.localStorage.setItem('library:lastSync', fresh);
		window.localStorage.setItem('library:lastSync:alldebrid', fresh);
		torrentDbMocks.all.mockResolvedValueOnce([buildTorrent('ad:cached')]);
		mockedUseAllDebridApiKey.mockReturnValue('ad-key');
		fetchLibraryMock.mockResolvedValue([buildTorrent('ad:fresh')] as UserTorrent[]);

		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.syncStatus.isLoading).toBe(false));

		await act(async () => {
			window.dispatchEvent(new Event('focus'));
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await settle();

		expect(fetchLibraryMock).not.toHaveBeenCalled();

		unmount();
	});

	// What is saved is decided against the rows last read or written, not signatures kept
	// for each of them: a refresh brings a new object for every row it lists.
	it('writes only the rows a refresh really changed', async () => {
		window.localStorage.setItem('library:lastSync', new Date().toISOString());
		const cached = ['rd:same', 'rd:renamed', 'rd:gone'].map(buildTorrent);
		torrentDbMocks.all.mockResolvedValueOnce(cached);
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		const renamed = { ...buildTorrent('rd:renamed'), title: 'new name' };
		fetchLibraryMock.mockResolvedValue([buildTorrent('rd:same'), renamed]);

		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.rdLibrary).toHaveLength(3));
		await act(() => result.current.refreshLibrary('realdebrid', true));

		await waitFor(() => expect(torrentDbMocks.deleteById).toHaveBeenCalledWith('rd:gone'), {
			timeout: 3000,
		});
		expect(torrentDbMocks.upsert.mock.calls.map(([row]) => row)).toEqual([renamed]);
		expect(torrentDbMocks.addAll).not.toHaveBeenCalled();
		expect(torrentDbMocks.replaceAll).not.toHaveBeenCalled();

		unmount();
	});

	it('does not save again when a refresh brings the same rows', async () => {
		window.localStorage.setItem('library:lastSync', new Date().toISOString());
		torrentDbMocks.all.mockResolvedValueOnce([buildTorrent('rd:a'), buildTorrent('rd:b')]);
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		fetchLibraryMock.mockResolvedValue([buildTorrent('rd:a'), buildTorrent('rd:b')]);

		const { result, unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.rdLibrary).toHaveLength(2));
		await act(() => result.current.refreshLibrary('realdebrid', true));
		await new Promise((resolve) => setTimeout(resolve, 1200));

		expect(torrentDbMocks.upsert).not.toHaveBeenCalled();
		expect(torrentDbMocks.addAll).not.toHaveBeenCalled();
		expect(torrentDbMocks.replaceAll).not.toHaveBeenCalled();

		unmount();
	});

	it('hands readers the same value when a render changes nothing', async () => {
		window.localStorage.setItem('library:lastSync', new Date().toISOString());
		const { result, rerender, unmount } = renderHook(() => useEnhancedLibraryCache(), {
			wrapper,
		});
		await waitFor(() => expect(result.current.syncStatus.isLoading).toBe(false));
		await settle();

		const before = result.current;
		rerender();
		expect(result.current).toBe(before);

		unmount();
	});

	it('never logs a provider token', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-secret', false, false]);
		mockedUseAllDebridApiKey.mockReturnValue('ad-secret');
		mockedUseTorBoxAccessToken.mockReturnValue('tb-secret');
		fetchLibraryMock.mockResolvedValue([]);

		const { unmount } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(fetchLibraryMock).toHaveBeenCalledTimes(3));
		await settle();

		expect(JSON.stringify(log.mock.calls)).toContain('token transition');
		expect(JSON.stringify(log.mock.calls)).not.toContain('-secret');
		log.mockRestore();
		unmount();
	});

	it('upserts manually added torrents instead of duplicating service entries', async () => {
		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });

		await waitFor(() => expect(result.current.syncStatus.isLoading).toBe(false));

		const original = buildTorrent('rd:manual');
		const updated = { ...original, title: 'updated title' };

		act(() => {
			result.current.addTorrent(original);
			result.current.addTorrent(updated);
		});

		await waitFor(() => expect(result.current.rdLibrary).toHaveLength(1));
		expect(result.current.libraryItems).toHaveLength(1);
		expect(result.current.rdLibrary[0]?.title).toBe('updated title');
		expect(result.current.libraryItems[0]?.title).toBe('updated title');
	});

	// #356: wason92's release. Its RD name has no season token, so the listing
	// types it a movie; opening it retypes it a show from its 98 episode files.
	it('keeps a row retyped from its files a show across a refresh', async () => {
		mockedUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		fetchLibraryMock.mockImplementation(async () => [
			convertToUserTorrent(deathInParadise.torrent as any),
		]);
		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.rdLibrary).toHaveLength(1));
		expect(result.current.rdLibrary[0].mediaType).toBe('movie');

		act(() => {
			result.current.replaceLibrary([{ ...result.current.rdLibrary[0], mediaType: 'tv' }]);
		});
		await act(async () => {
			await result.current.refreshLibrary('realdebrid', true);
		});

		expect(result.current.rdLibrary[0].mediaType).toBe('tv');
	});

	it('still takes a fresh type the listing read from files', async () => {
		mockedUseTorBoxAccessToken.mockReturnValue('tb-token');
		const named = { ...buildTorrent('tb:1'), filename: 'Show' };
		fetchLibraryMock.mockResolvedValueOnce([named]);
		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.tbLibrary).toHaveLength(1));

		fetchLibraryMock.mockResolvedValueOnce([{ ...named, mediaType: 'tv' }]);
		await act(async () => {
			await result.current.refreshLibrary('torbox', true);
		});

		expect(result.current.tbLibrary[0].mediaType).toBe('tv');
	});

	// Every library stored before 2026-12-24 has these episodes down as movies.
	it('takes a stored TorBox row out of Movies once its name reads as a show', async () => {
		mockedUseTorBoxAccessToken.mockReturnValue('tb-token');
		const fresh = convertToTbUserTorrent(tbLibrary.data[0] as any);
		torrentDbMocks.all.mockResolvedValueOnce([{ ...fresh, mediaType: 'movie' }]);
		fetchLibraryMock.mockResolvedValue([fresh]);
		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(callsForService('torbox')).toBe(1));

		await waitFor(() => expect(result.current.tbLibrary[0]?.mediaType).toBe('tv'));
	});

	it('keeps a type picked by hand across a refresh', async () => {
		mockedUseTorBoxAccessToken.mockReturnValue('tb-token');
		const fresh = convertToTbUserTorrent(tbLibrary.data[0] as any);
		torrentDbMocks.all.mockResolvedValueOnce([
			{ ...fresh, mediaType: 'movie', typeSetByHand: true },
		]);
		fetchLibraryMock.mockResolvedValue([fresh]);
		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.tbLibrary).toHaveLength(1));
		await act(async () => {
			await result.current.refreshLibrary('torbox', true);
		});

		expect(result.current.tbLibrary[0]).toMatchObject({
			mediaType: 'movie',
			typeSetByHand: true,
		});
	});

	it('takes the new title of a renamed row whose type was picked by hand', async () => {
		mockedUseTorBoxAccessToken.mockReturnValue('tb-token');
		const fresh = convertToTbUserTorrent(tbLibrary.data[0] as any);
		torrentDbMocks.all.mockResolvedValueOnce([
			{ ...fresh, filename: 'Working.Title', title: 'Working Title', typeSetByHand: true },
		]);
		fetchLibraryMock.mockResolvedValue([fresh]);
		const { result } = renderHook(() => useEnhancedLibraryCache(), { wrapper });
		await waitFor(() => expect(result.current.tbLibrary).toHaveLength(1));
		await act(async () => {
			await result.current.refreshLibrary('torbox', true);
		});

		expect(result.current.tbLibrary[0]).toMatchObject({
			title: fresh.title,
			typeSetByHand: true,
		});
	});
});
