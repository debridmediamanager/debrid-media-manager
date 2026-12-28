/* oxlint-disable nextjs/no-img-element */
import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
	axiosGetMock,
	toastMock,
	AxiosErrorMock,
	posterMock,
	fetchEpisodeMock,
	storage,
	route,
	shown,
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
		fetchEpisodeMock: vi.fn(),
		storage: { hideRdBlocked: false },
		route: { season: '1', tab: '' },
		shown: { titles: null as string[] | null },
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
	default: ({ filteredResults }: { filteredResults: { title: string }[] }) => {
		shown.titles = filteredResults.map((r) => r.title);
		return <div data-testid="tv-search-results" />;
	},
}));

vi.mock('@/components/UsenetReleases', () => ({
	__esModule: true,
	default: () => <div data-testid="usenet-results" />,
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
	useAllDebridApiKey: () => null,
	useTorBoxAccessToken: () => null,
	usePremiumizeCredential: () => null,
	useOffcloudApiKey: () => null,
	useDebridLinkCredential: () => null,
	usePutioAccessToken: () => null,
}));

vi.mock('@/hooks/useExternalSources', () => ({
	useExternalSources: () => ({
		fetchEpisodeFromExternalSource: fetchEpisodeMock,
		getEnabledSources: () => ['torrentio'],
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
	hideRdBlockedTorrentsDefault: () => storage.hideRdBlocked,
}));

vi.mock('@/utils/token', () => ({
	__esModule: true,
	generateTokenAndHash: () => Promise.resolve(['token', 'hash']),
}));

vi.mock('@/utils/delay', () => ({
	delay: () => Promise.resolve(),
}));

vi.mock('@/utils/instantChecks', () => ({
	checkDatabaseAvailabilityRd: vi.fn().mockResolvedValue(0),
	checkDatabaseAvailabilityDl: vi.fn().mockResolvedValue(0),
	checkDatabaseAvailabilityAd: vi.fn().mockResolvedValue(0),
	checkDatabaseAvailabilityTb: vi.fn().mockResolvedValue(0),
	instantCheckInRd: vi.fn().mockResolvedValue(0),
	instantCheckInTb: vi.fn().mockResolvedValue(0),
}));

vi.mock('@/utils/results', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/results')>()),
	sortByMedian: (results: any[]) => results,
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
		pathname: `/show/[imdbid]/[seasonNum]${route.tab}`,
		query: { imdbid: 'tt1234567', seasonNum: route.season },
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
import slayTheGodsS02 from '../fixtures/searchToast/slay-the-gods-s02.json';

const externalResult = (letter: string, episode: number) => ({
	hash: letter.repeat(40),
	title: `Example Show S01E0${episode}`,
	fileSize: 1024,
	files: [],
	rdAvailable: false,
	adAvailable: false,
	tbAvailable: false,
	noVideos: false,
	videoCount: 1,
	medianFileSize: 1024,
	biggestFileSize: 1024,
	imdbId: 'tt1234567',
});

describe('Show page source completion', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		storage.hideRdBlocked = false;
		route.season = '1';
		route.tab = '';
		shown.titles = null;

		axiosGetMock.mockImplementation((url: string) => {
			if (url.startsWith('/api/info/show')) {
				return Promise.resolve({
					status: 200,
					data: {
						title: 'Example Show',
						description: 'Example description',
						poster: '',
						backdrop: '',
						season_count: 1,
						season_names: ['Season One'],
						imdb_score: 7.2,
						season_episode_counts: { 1: 3 },
					},
				});
			}

			if (url.startsWith('/api/torrents/tv')) {
				return Promise.resolve({
					status: 200,
					headers: {},
					data: {
						results: [
							{ hash: 'a'.repeat(40), title: 'Example Show S01', fileSize: 4096 },
							{ hash: 'b'.repeat(40), title: 'Example Show S01E01', fileSize: 2048 },
						],
					},
				});
			}

			return Promise.resolve({ status: 200, data: {} });
		});
	});

	const searches = () =>
		axiosGetMock.mock.calls.filter(([url]) => url.startsWith('/api/torrents/tv'));

	it("keeps a slow addon's episodes of one season off the next", async () => {
		const answered = axiosGetMock.getMockImplementation()!;
		axiosGetMock.mockImplementation(async (url: string) => {
			const answer = await answered(url);
			if (!url.startsWith('/api/info/show')) return answer;
			return { ...answer, data: { ...answer.data, season_count: 2 } };
		});
		let deliver = (_: unknown[]) => {};
		const late = new Promise((resolve) => (deliver = resolve));
		fetchEpisodeMock.mockImplementation((_id: string, season: number, episode: number) =>
			season === 1 && episode === 1 ? late : Promise.resolve([])
		);

		const { rerender } = render(<ShowSeasonPage />);
		await waitFor(() => expect(shown.titles).toHaveLength(2));
		route.season = '2';
		rerender(<ShowSeasonPage />);
		await waitFor(() => expect(searches()).toHaveLength(2));
		await waitFor(() => expect(shown.titles).toHaveLength(2));

		await act(async () => deliver([{ ...externalResult('c', 1), title: 'Late S01E01' }]));
		expect(shown.titles).not.toContain('Late S01E01');
	});

	it('searches when the Usenet tab gives way to Torrents, once', async () => {
		fetchEpisodeMock.mockResolvedValue([]);
		route.tab = '/usenet';
		const { rerender } = render(<ShowSeasonPage />);
		await screen.findByTestId('usenet-results');
		expect(searches()).toHaveLength(0);

		for (const tab of ['', '/usenet', '']) {
			route.tab = tab;
			rerender(<ShowSeasonPage />);
			await waitFor(() => expect(searches()).toHaveLength(1));
		}
		await waitFor(() => expect(shown.titles).toHaveLength(2));
	});

	it('waits for every external episode batch before reporting the total', async () => {
		// One external source that streams results across several episode batches -
		// each batch used to count as a finished source and ended the search early
		fetchEpisodeMock.mockImplementation((_imdbId: string, _season: number, episode: number) => {
			if (episode === 1) return Promise.resolve([externalResult('c', 1)]);
			if (episode === 2) return Promise.resolve([externalResult('d', 2)]);
			if (episode === 3) return Promise.resolve([externalResult('e', 3)]);
			return Promise.resolve([]);
		});

		render(<ShowSeasonPage />);

		await waitFor(() =>
			expect(toastMock).toHaveBeenCalledWith('5 unique torrents found', expect.anything())
		);

		// The count is reported once, after the last source finishes
		const searchToasts = toastMock.mock.calls.filter((call) =>
			String(call[0]).includes('unique torrents found')
		);
		expect(searchToasts).toHaveLength(1);
	});

	it('says how many found torrents the RD-blocked setting hides (card 365)', async () => {
		// Live Slay the Gods S02 result: 24 found, 18 are WEB-DL names RD refuses, and an
		// RD-only account hides those by default, so the list showed 6 under "24 found"
		storage.hideRdBlocked = true;
		fetchEpisodeMock.mockResolvedValue([]);
		axiosGetMock.mockImplementation((url: string) => {
			if (url.startsWith('/api/info/show'))
				return Promise.resolve({
					status: 200,
					data: {
						title: 'Slay the Gods',
						description: '',
						poster: '',
						backdrop: '',
						imdb_score: 8.2,
						season_count: 2,
						season_names: [],
						season_episode_counts: { 2: 15 },
					},
				});
			if (url.startsWith('/api/torrents/tv'))
				return Promise.resolve({ status: 200, headers: {}, data: slayTheGodsS02 });
			return Promise.resolve({ status: 200, data: {} });
		});

		render(<ShowSeasonPage />);

		await waitFor(() =>
			expect(toastMock).toHaveBeenCalledWith(
				'24 unique torrents found, 18 hidden because Real-Debrid blocks their names (Settings), 6 shown',
				expect.anything()
			)
		);
	});

	it('keeps the episodes an addon did answer and says that it failed', async () => {
		fetchEpisodeMock.mockImplementation((_id: string, _season: number, episode: number) =>
			episode === 1
				? Promise.reject(new Error('timeout'))
				: Promise.resolve(episode === 2 ? [externalResult('c', 2)] : [])
		);
		render(<ShowSeasonPage />);

		expect(await screen.findByTestId('search-source-failed')).toHaveTextContent(
			'Torrentio failed'
		);
		expect(shown.titles).toHaveLength(3);
	});

	it('stops asking an addon that keeps failing, so a season does not wait on each', async () => {
		const answered = axiosGetMock.getMockImplementation()!;
		axiosGetMock.mockImplementation(async (url: string) => {
			const answer = await answered(url);
			if (!url.startsWith('/api/info/show')) return answer;
			return { ...answer, data: { ...answer.data, season_episode_counts: { 1: 24 } } };
		});
		// Every other episode fails, so no batch is ever empty
		fetchEpisodeMock.mockImplementation((_id: string, _season: number, episode: number) =>
			episode % 2
				? Promise.reject(new Error('timeout'))
				: Promise.resolve([externalResult('cdef'[episode % 4], 2)])
		);
		render(<ShowSeasonPage />);

		await screen.findByTestId('search-source-failed');
		expect(fetchEpisodeMock).toHaveBeenCalledTimes(6);
	});

	describe('an addon asked for a long season', () => {
		let now = 0;
		const season = (episodes: number, pairMs: number) => {
			const answered = axiosGetMock.getMockImplementation()!;
			axiosGetMock.mockImplementation(async (url: string) => {
				const answer = await answered(url);
				if (!url.startsWith('/api/info/show')) return answer;
				const season_episode_counts = { 1: episodes };
				return { ...answer, data: { ...answer.data, season_episode_counts } };
			});
			now = Date.now();
			vi.spyOn(Date, 'now').mockImplementation(() => now);
			fetchEpisodeMock.mockImplementation(async (_i: string, _s: number, episode: number) => {
				if (episode % 2) now += pairMs;
				return [externalResult('cdef'[episode % 4], 2)];
			});
		};
		afterEach(() => vi.mocked(Date.now).mockRestore());

		it('is dropped when it keeps answering slowly', async () => {
			season(24, 9_900);
			render(<ShowSeasonPage />);
			await screen.findByTestId('search-source-failed');
			expect(fetchEpisodeMock).toHaveBeenCalledTimes(6);
		});

		it('is dropped for slowness after a request of it failed too', async () => {
			season(300, 9_000);
			const answers = fetchEpisodeMock.getMockImplementation()!;
			fetchEpisodeMock.mockImplementation(async (...asked: [string, number, number]) => {
				const answer = await answers(...asked);
				if (asked[2] === 1) throw new Error('timeout');
				return answer;
			});
			render(<ShowSeasonPage />);
			await screen.findByTestId('search-source-failed');
			expect(fetchEpisodeMock).toHaveBeenCalledTimes(6);
		});

		it('has not failed when it was slow but gave the whole season', async () => {
			season(2, 6_000);
			const answers = fetchEpisodeMock.getMockImplementation()!;
			fetchEpisodeMock.mockImplementation(async (...asked: [string, number, number]) => {
				const answer = await answers(...asked);
				return asked[2] > 2 ? [] : answer;
			});
			render(<ShowSeasonPage />);
			await waitFor(() => expect(fetchEpisodeMock).toHaveBeenCalledTimes(6));
			await waitFor(() =>
				expect(screen.queryByTestId('search-source-progress')).not.toBeInTheDocument()
			);
			expect(screen.queryByTestId('search-source-failed')).not.toBeInTheDocument();
		});

		it('is asked for every episode when it answers normally', async () => {
			season(300, 400);
			render(<ShowSeasonPage />);
			await waitFor(() => expect(fetchEpisodeMock).toHaveBeenCalledTimes(310));
			await waitFor(() =>
				expect(screen.queryByTestId('search-source-progress')).not.toBeInTheDocument()
			);
			expect(screen.queryByTestId('search-source-failed')).not.toBeInTheDocument();
		});
	});

	it('names every source it is waiting on in the loading indicator', async () => {
		// hold DMM open so the indicator stays mounted for the assertions
		let releaseDmm: (value: unknown) => void = () => {};
		const dmmPending = new Promise((resolve) => {
			releaseDmm = resolve;
		});
		axiosGetMock.mockImplementation((url: string) => {
			if (url.startsWith('/api/info/show')) {
				return Promise.resolve({
					status: 200,
					data: {
						title: 'Example Show',
						description: '',
						poster: '',
						backdrop: '',
						season_count: 1,
						season_names: ['Season One'],
						imdb_score: 7.2,
						season_episode_counts: { 1: 3 },
					},
				});
			}
			if (url.startsWith('/api/torrents/tv')) {
				return dmmPending;
			}
			return Promise.resolve({ status: 200, data: {} });
		});

		fetchEpisodeMock.mockImplementation((_imdbId: string, _season: number, episode: number) =>
			Promise.resolve(episode === 1 ? [externalResult('c', 1)] : [])
		);

		render(<ShowSeasonPage />);

		// The indicator is up before the sources are known, saying only "Searching..."
		expect(await screen.findByTestId('search-source-DMM')).toHaveTextContent('DMM');
		expect(await screen.findByTestId('search-source-torrentio')).toHaveTextContent('Torrentio');

		// the external source finishes first and reports what it contributed
		await waitFor(() =>
			expect(screen.getByTestId('search-source-torrentio')).toHaveAttribute(
				'title',
				'Torrentio: 1 unique result'
			)
		);
		// DMM is still outstanding, so the indicator is still up. Torrentio's result can show
		// a moment before it counts as finished.
		await waitFor(() =>
			expect(screen.getByTestId('search-source-progress')).toHaveTextContent('Searching 1/2')
		);

		releaseDmm({ status: 200, headers: {}, data: { results: [] } });

		// once every source is done the indicator goes away
		await waitFor(() =>
			expect(screen.queryByTestId('search-source-progress')).not.toBeInTheDocument()
		);
	});
});
