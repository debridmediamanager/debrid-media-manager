import type { SearchResult } from '@/services/mediasearch';
/* oxlint-disable nextjs/no-img-element */
import myLoveEunDong from '@/test/fixtures/torbox/my-love-eun-dong-checkcached.json';
import { render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
	axiosGetMock,
	toastMock,
	AxiosErrorMock,
	posterMock,
	checkDatabaseAvailabilityRdMock,
	checkDatabaseAvailabilityAdMock,
	checkDatabaseAvailabilityTbMock,
	tvResultsProps,
	sortByMedianMock,
} = vi.hoisted(() => {
	class AxiosError extends Error {
		response?: { status?: number };
	}
	const toast = Object.assign(vi.fn(), {
		success: vi.fn(),
		error: vi.fn(),
	});
	return {
		axiosGetMock: vi.fn(),
		toastMock: toast,
		AxiosErrorMock: AxiosError,
		posterMock: vi.fn(({ title }: { title: string }) => (
			<div data-testid="poster-fallback">{title}</div>
		)),
		checkDatabaseAvailabilityRdMock: vi.fn().mockResolvedValue(0),
		checkDatabaseAvailabilityAdMock: vi.fn().mockResolvedValue(0),
		checkDatabaseAvailabilityTbMock: vi.fn().mockResolvedValue(0),
		tvResultsProps: { current: null as any },
		sortByMedianMock: vi.fn((results: any[]) => results),
	};
});

vi.mock('@/components/poster', () => ({
	__esModule: true,
	default: posterMock,
}));

vi.mock('@/components/RelatedMedia', () => ({
	__esModule: true,
	default: () => <div data-testid="related-media" />,
}));

vi.mock('@/components/SearchTokens', () => ({
	__esModule: true,
	default: ({ title }: { title: string }) => (
		<div data-testid="search-tokens">tokens:{title}</div>
	),
}));

vi.mock('@/components/TvSearchResults', () => ({
	__esModule: true,
	default: (props: any) => {
		tvResultsProps.current = props;
		return <div data-testid="tv-search-results" />;
	},
}));

vi.mock('@/components/showInfo', () => ({
	__esModule: true,
	showInfoForRD: vi.fn(),
}));

vi.mock('@/contexts/LibraryCacheContext', () => ({
	useLibraryCache: () => ({
		libraryItems: [],
		isLoading: false,
		isFetching: false,
		lastFetchTime: null,
		error: null,
		refreshLibrary: vi.fn(),
		setLibraryItems: vi.fn(),
		addTorrent: vi.fn(),
		removeTorrent: vi.fn(),
		updateTorrent: vi.fn(),
	}),
}));

// Mirrors the auth hooks below: the Torrents tab is only for a debrid account.
vi.mock('@/utils/guestMode', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/guestMode')>()),
	hasDebridAccount: () => true,
}));

vi.mock('@/hooks/auth', () => ({
	useRealDebridAccessToken: () => ['rd-token'],
	useAllDebridApiKey: () => 'ad-token',
	useTorBoxAccessToken: () => 'tb-token',
	usePremiumizeCredential: () => null,
	useOffcloudApiKey: () => null,
	useDebridLinkCredential: () => null,
	usePutioAccessToken: () => null,
}));

vi.mock('@/hooks/useExternalSources', () => ({
	useExternalSources: () => ({
		fetchEpisodeFromExternalSource: vi.fn().mockResolvedValue([]),
		getEnabledSources: () => [],
	}),
}));

vi.mock('@/hooks/useAvailabilityCheck', () => ({
	useAvailabilityCheck: () => ({
		isAnyChecking: false,
		isHashServiceChecking: () => false,
		checkServiceAvailability: vi.fn(),
		checkServiceAvailabilityBulk: vi.fn(),
	}),
}));

vi.mock('@/hooks/useMassReport', () => ({
	useMassReport: () => ({ handleMassReport: vi.fn() }),
}));

vi.mock('@/hooks/useTorrentManagement', () => ({
	useTorrentManagement: () => ({
		hashAndProgress: {},
		fetchHashAndProgress: vi.fn().mockResolvedValue(undefined),
		addRd: vi.fn(),
		addAd: vi.fn(),
		addTb: vi.fn(),
		deleteRd: vi.fn(),
		deleteAd: vi.fn(),
		deleteTb: vi.fn(),
	}),
}));

vi.mock('@/torrent/db', () => ({
	__esModule: true,
	default: class {
		async initializeDB() {
			return Promise.resolve();
		}
	},
}));

vi.mock('@/utils/browserStorage', () => ({
	__esModule: true,
	getLocalStorageBoolean: () => false,
	getLocalStorageItemOrDefault: (_key: string, defaultValue: any) => defaultValue,
	hideRdBlockedTorrentsDefault: (fallback: boolean) => fallback,
}));

vi.mock('@/utils/token', () => ({
	__esModule: true,
	generateTokenAndHash: () => Promise.resolve(['token', 'hash']),
}));

vi.mock('@/utils/instantChecks', () => ({
	checkDatabaseAvailabilityRd: checkDatabaseAvailabilityRdMock,
	checkDatabaseAvailabilityDl: vi.fn().mockResolvedValue(0),
	checkDatabaseAvailabilityAd: checkDatabaseAvailabilityAdMock,
	checkDatabaseAvailabilityTb: checkDatabaseAvailabilityTbMock,
	instantCheckInRd: vi.fn().mockResolvedValue(0),
	instantCheckInTb: vi.fn().mockResolvedValue(0),
}));

vi.mock('@/utils/results', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/results')>()),
	sortByMedian: (results: any[]) => sortByMedianMock(results),
}));

vi.mock('@/utils/quickSearch', () => ({
	quickSearch: (_query: string, results: any[]) => results,
}));

vi.mock('@/utils/selectable', () => ({
	isVideo: () => true,
}));

vi.mock('@/utils/trackerStats', () => ({
	getMultipleTrackerStats: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/utils/castApiClient', () => ({
	handleCastTvShow: vi.fn(),
}));

vi.mock('@/utils/copyMagnet', () => ({
	handleCopyOrDownloadMagnet: vi.fn(),
}));

vi.mock('@/utils/withAuth', () => ({
	__esModule: true,
	withAuth: (component: any) => component,
}));

vi.mock('axios', () => ({
	__esModule: true,
	default: {
		get: axiosGetMock,
		create: () => ({
			get: axiosGetMock,
			post: vi.fn(),
			delete: vi.fn(),
			interceptors: {
				request: { use: vi.fn() },
				response: { use: vi.fn() },
			},
		}),
	},
	get: axiosGetMock,
	AxiosError: AxiosErrorMock,
}));

vi.mock('next/image', () => ({
	__esModule: true,
	default: ({ alt, ...props }: any) => <img alt={alt} {...props} />,
}));

vi.mock('next/router', () => ({
	__esModule: true,
	useRouter: () => ({
		query: { imdbid: 'tt1234567', seasonNum: '1' },
		push: vi.fn(),
		prefetch: vi.fn(),
	}),
}));

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
	__esModule: true,
	default: ({ href, children, ...props }: any) => (
		<a href={typeof href === 'string' ? href : String(href)} {...props}>
			{children}
		</a>
	),
}));

vi.mock('next/config', () => ({
	default: () => ({ publicRuntimeConfig: {} }),
}));

vi.mock('react-hot-toast', () => ({
	__esModule: true,
	default: toastMock,
	Toaster: () => null,
}));

import ShowSeasonPage from '@/pages/show/[imdbid]/[seasonNum]';

const showInfoResponse = {
	status: 200,
	data: {
		title: 'Example Show',
		description: 'Example description',
		poster: '',
		backdrop: 'https://example.com/backdrop.jpg',
		season_count: 2,
		season_names: ['Season One', 'Season Two'],
		imdb_score: 7.2,
		season_episode_counts: { 1: 10, 2: 8 },
	},
};

describe('Show page availability checks', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('reports the playable season after another service times out', async () => {
		const { name, hash, size } = myLoveEunDong.torrent;
		axiosGetMock.mockImplementation(async (url: string) =>
			url.startsWith('/api/info/show')
				? showInfoResponse
				: {
						status: 200,
						headers: {},
						data: { results: [{ hash, title: name, fileSize: size / 1024 / 1024 }] },
					}
		);
		checkDatabaseAvailabilityAdMock.mockRejectedValueOnce(new Error('timeout'));
		checkDatabaseAvailabilityTbMock.mockImplementationOnce(async (_key, _hashes, setRows) => {
			setRows((rows: SearchResult[]) => rows.map((row) => ({ ...row, tbAvailable: true })));
			return 1;
		});
		render(<ShowSeasonPage />);
		await waitFor(() => expect(checkDatabaseAvailabilityTbMock).toHaveBeenCalled());
		await waitFor(
			() => expect(toastMock).toHaveBeenCalledWith('1 cached (TB: 1)', expect.anything()),
			{ timeout: 1000 }
		);
	});
	it('fires availability check after torrent results load', async () => {
		axiosGetMock.mockImplementation((url: string) => {
			if (url.startsWith('/api/info/show')) {
				return Promise.resolve(showInfoResponse);
			}

			if (url.startsWith('/api/torrents/tv')) {
				return Promise.resolve({
					status: 200,
					headers: {},
					data: {
						results: [
							{
								hash: 'a'.repeat(40),
								title: 'Test Show S01E01',
								fileSize: 1024,
								files: [],
							},
							{
								hash: 'b'.repeat(40),
								title: 'Test Show S01E02',
								fileSize: 2048,
								files: [],
							},
						],
					},
				});
			}

			return Promise.resolve({ status: 200, data: {} });
		});

		render(<ShowSeasonPage />);

		await waitFor(() => {
			expect(axiosGetMock).toHaveBeenCalledWith(expect.stringContaining('/api/torrents/tv'));
		});

		await waitFor(() => {
			expect(checkDatabaseAvailabilityRdMock).toHaveBeenCalledWith(
				'token',
				'hash',
				'tt1234567',
				expect.arrayContaining(['a'.repeat(40), 'b'.repeat(40)]),
				expect.any(Function),
				expect.any(Function)
			);
		});
	});

	it('does not fire availability check when no torrents returned', async () => {
		axiosGetMock.mockImplementation((url: string) => {
			if (url.startsWith('/api/info/show')) {
				return Promise.resolve(showInfoResponse);
			}

			if (url.startsWith('/api/torrents/tv')) {
				return Promise.resolve({
					status: 200,
					headers: {},
					data: { results: [] },
				});
			}

			return Promise.resolve({ status: 200, data: {} });
		});

		render(<ShowSeasonPage />);

		await waitFor(() => {
			expect(axiosGetMock).toHaveBeenCalledWith(expect.stringContaining('/api/torrents/tv'));
		});

		// Give some time for any async callbacks to fire
		await new Promise((resolve) => setTimeout(resolve, 100));

		expect(checkDatabaseAvailabilityRdMock).not.toHaveBeenCalled();
	});

	// #370: on Breaking Bad S1 availability answers kept landing for 31 s and
	// rows swapped places and back as each one re-sorted the list.
	describe('while availability checks are in flight', () => {
		afterEach(() => {
			sortByMedianMock.mockImplementation((results: any[]) => results);
		});

		it('keeps the rows still, then sorts them once when every check is in', async () => {
			const actual =
				await vi.importActual<typeof import('@/utils/results')>('@/utils/results');
			sortByMedianMock.mockImplementation(actual.sortByMedian);
			const row = (hash: string, fileSize: number) => ({
				hash: hash.repeat(40),
				title: `Test Show S01 ${hash}`,
				fileSize,
				files: [],
			});
			axiosGetMock.mockImplementation((url: string) => {
				if (url.startsWith('/api/info/show')) return Promise.resolve(showInfoResponse);
				if (url.startsWith('/api/torrents/tv')) {
					return Promise.resolve({
						status: 200,
						headers: {},
						data: { results: [row('a', 3000), row('b', 2000), row('c', 1000)] },
					});
				}
				return Promise.resolve({ status: 200, data: {} });
			});
			let finishCheck!: (count: number) => void;
			checkDatabaseAvailabilityRdMock.mockImplementationOnce(
				(
					_t: string,
					_h: string,
					_id: string,
					_hashes: string[],
					setResults: any,
					sortFn: any
				) => {
					setResults((prev: any[]) =>
						sortFn(
							prev.map((r) =>
								r.hash === 'c'.repeat(40) ? { ...r, rdAvailable: true } : r
							)
						)
					);
					return new Promise((resolve) => (finishCheck = resolve));
				}
			);
			const order = () =>
				tvResultsProps.current.filteredResults.map((r: { hash: string }) => r.hash[0]);

			render(<ShowSeasonPage />);
			await waitFor(() =>
				expect(
					tvResultsProps.current?.filteredResults.find(
						(r: { rdAvailable: boolean }) => r.rdAvailable
					)
				).toBeDefined()
			);
			expect(order()).toEqual(['a', 'b', 'c']);

			finishCheck(1);
			await waitFor(() => expect(order()).toEqual(['c', 'a', 'b']));
		});
	});
});
