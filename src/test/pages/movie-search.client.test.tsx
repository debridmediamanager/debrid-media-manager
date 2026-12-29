/* oxlint-disable nextjs/no-img-element */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

const {
	axiosGetMock,
	toastMock,
	routerQuery,
	routerPath,
	routerReplace,
	torrentUrls,
	torrentManagement,
	authKeys,
	torrentResults,
	searchResultsProps,
	sortByBiggestMock,
} = vi.hoisted(() => {
	const toast = Object.assign(vi.fn(), {
		success: vi.fn(),
		error: vi.fn(),
		promise: vi.fn(),
	});
	return {
		axiosGetMock: vi.fn(),
		toastMock: toast,
		routerQuery: { imdbid: 'tt1111111' } as { imdbid: string },
		routerPath: { current: '/movie/[imdbid]' },
		routerReplace: vi.fn(),
		torrentUrls: [] as string[],
		// Mutable so a test can hand the page a different combination of keys
		authKeys: { rd: 'rd-token', ad: null, tb: null, pm: null, oc: null, dl: null } as {
			rd: string | null;
			ad: string | null;
			tb: string | null;
			pm: string | null;
			oc: string | null;
			dl: string | null;
		},
		torrentResults: [] as any[],
		searchResultsProps: { current: null as any },
		// The page's own sort, swapped in where the order on screen is the point
		sortByBiggestMock: vi.fn((results: any[]) => results),
		// Stable identities - the real hook memoizes these, and fresh ones per
		// render would retrigger effects that key off them
		torrentManagement: {
			hashAndProgress: {},
			fetchHashAndProgress: vi.fn().mockResolvedValue(undefined),
			addRd: vi.fn(),
			addAd: vi.fn(),
			addTb: vi.fn(),
			addPm: vi.fn(),
			addOc: vi.fn(),
			addDl: vi.fn(),
			deleteRd: vi.fn(),
			deleteAd: vi.fn(),
			deleteTb: vi.fn(),
			deletePm: vi.fn(),
			deleteOc: vi.fn(),
			deleteDl: vi.fn(),
		},
	};
});

vi.mock('@/components/UsenetReleases', () => ({
	__esModule: true,
	default: ({ imdbId }: { imdbId: string }) => <div data-testid="usenet-results">{imdbId}</div>,
}));

vi.mock('@/components/HttpStreams', () => ({
	__esModule: true,
	default: ({ imdbId, lockers }: { imdbId: string; lockers?: boolean }) => (
		<div data-testid="http-streams">
			{imdbId} {lockers ? 'lockers' : 'streams'}
		</div>
	),
}));

vi.mock('@/components/MediaHeader', () => ({
	__esModule: true,
	default: ({
		title,
		actionButtons,
		titleExtra,
		additionalInfo,
	}: {
		title: string;
		actionButtons?: ReactNode;
		titleExtra?: ReactNode;
		additionalInfo?: ReactNode;
	}) => (
		<>
			<div data-testid="media-header">{title}</div>
			{titleExtra}
			{additionalInfo}
			{actionButtons}
		</>
	),
}));

vi.mock('@/components/MovieSearchResults', () => ({
	__esModule: true,
	default: (props: any) => {
		searchResultsProps.current = props;
		return <div data-testid="movie-search-results" />;
	},
}));

vi.mock('@/components/SearchControls', () => ({
	__esModule: true,
	default: ({ query, newest, bestMatch }: any) => (
		<div>
			<div data-testid="query-value">{query}</div>
			{newest && (
				<button aria-pressed={newest.on} onClick={newest.onToggle}>
					Newest
				</button>
			)}
			{bestMatch && (
				<button aria-pressed={bestMatch.on} onClick={bestMatch.onToggle}>
					Best match
				</button>
			)}
		</div>
	),
}));

vi.mock('@/components/showInfo', () => ({
	__esModule: true,
	showInfoForRD: vi.fn(),
	showInfoForAD: vi.fn(),
	showInfoForTB: vi.fn(),
}));

vi.mock('@/contexts/LibraryCacheContext', () => ({
	useLibraryCache: () => ({ isFetching: false }),
}));

// Mirrors the auth hooks below: the Torrents tab is only for a debrid account.
vi.mock('@/utils/guestMode', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/guestMode')>()),
	hasDebridAccount: () => Object.values(authKeys).some(Boolean),
}));

vi.mock('@/hooks/auth', () => ({
	useRealDebridAccessToken: () => [authKeys.rd],
	useAllDebridApiKey: () => authKeys.ad,
	useTorBoxAccessToken: () => authKeys.tb,
	usePremiumizeCredential: () => authKeys.pm,
	useOffcloudApiKey: () => authKeys.oc,
	useDebridLinkCredential: () => authKeys.dl,
	usePutioAccessToken: () => null,
}));

vi.mock('@/hooks/useExternalSources', () => ({
	useExternalSources: () => ({
		fetchMovieFromExternalSource: async (_id: string, source: string) =>
			addonResults[source] ?? [],
		getEnabledSources: () => Object.keys(addonResults),
	}),
}));

const { addonResults } = vi.hoisted(() => ({ addonResults: {} as Record<string, any[]> }));
/** An addon request that has failed; handled here, as the page only asks for it later. */
const failedAnswer = (): any => {
	const answer = Promise.reject(new Error('timeout'));
	answer.catch(() => {});
	return answer;
};

const { bulkCheckMock } = vi.hoisted(() => ({ bulkCheckMock: vi.fn() }));
vi.mock('@/hooks/useAvailabilityCheck', () => ({
	useAvailabilityCheck: () => ({
		isAnyChecking: false,
		isHashServiceChecking: () => false,
		checkServiceAvailability: vi.fn(),
		checkServiceAvailabilityBulk: bulkCheckMock,
	}),
}));

vi.mock('@/hooks/useMassReport', () => ({
	useMassReport: () => ({ handleMassReport: vi.fn() }),
}));

vi.mock('@/hooks/useTorrentManagement', () => ({
	useTorrentManagement: () => torrentManagement,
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
	getLocalStorageBoolean: (_key: string, defaultValue: boolean) => defaultValue,
	getLocalStorageItemOrDefault: (key: string, defaultValue: any) =>
		key === 'settings:movieYearFilter'
			? '1'
			: key === 'settings:defaultResultsTab' || key === 'settings:bestMatch'
				? (localStorage.getItem(key) ?? defaultValue)
				: defaultValue,
	hideRdBlockedTorrentsDefault: (fallback: boolean) => fallback,
}));

const { generateTokenAndHashMock } = vi.hoisted(() => ({
	generateTokenAndHashMock: vi.fn(),
}));

vi.mock('@/utils/token', () => ({
	__esModule: true,
	generateTokenAndHash: (...args: any[]) => generateTokenAndHashMock(...args),
}));

vi.mock('@/utils/instantChecks', () => ({
	checkDatabaseAvailabilityRd: vi.fn().mockResolvedValue(0),
	checkDatabaseAvailabilityDl: vi.fn().mockResolvedValue(0),
	checkDatabaseAvailabilityAd: vi.fn().mockResolvedValue(0),
	checkDatabaseAvailabilityTb: vi.fn().mockResolvedValue(0),
	checkAvailabilityPm: vi.fn().mockResolvedValue(0),
	checkAvailabilityOc: vi.fn().mockResolvedValue(0),
}));

vi.mock('@/utils/results', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/results')>()),
	sortByBiggest: (results: any[]) => sortByBiggestMock(results),
}));

vi.mock('@/utils/quickSearch', () => ({
	quickSearch: (query: string, results: any[]) =>
		query === 'x265' ? results.filter((r) => r.title.includes(query)) : results,
}));

vi.mock('@/utils/selectable', () => ({
	isVideo: () => true,
}));

vi.mock('@/utils/trackerStats', () => ({
	getMultipleTrackerStats: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/utils/castApiClient', () => ({ handleCastMovie: vi.fn() }));
vi.mock('@/utils/allDebridCastApiClient', () => ({ handleCastMovieAllDebrid: vi.fn() }));
vi.mock('@/utils/torboxCastApiClient', () => ({ handleCastMovieTorBox: vi.fn() }));
vi.mock('@/utils/premiumizeCastApiClient', () => ({ handleCastMoviePremiumize: vi.fn() }));
vi.mock('@/utils/offcloudCastApiClient', () => ({ handleCastMovieOffcloud: vi.fn() }));
vi.mock('@/utils/debridLinkCastApiClient', () => ({ handleCastMovieDebridLink: vi.fn() }));
vi.mock('@/utils/copyMagnet', () => ({ handleCopyOrDownloadMagnet: vi.fn() }));

vi.mock('@/utils/withAuth', () => ({
	__esModule: true,
	withAuth: (component: any) => component,
}));

vi.mock('@/utils/axiosWithRetry', () => ({
	__esModule: true,
	default: { get: axiosGetMock },
}));

vi.mock('next/config', () => ({
	__esModule: true,
	default: () => ({ publicRuntimeConfig: {} }),
}));

vi.mock('next/router', () => ({
	__esModule: true,
	useRouter: () => ({
		query: routerQuery,
		pathname: routerPath.current,
		isReady: true,
		push: vi.fn(),
		replace: routerReplace,
		prefetch: vi.fn(),
	}),
}));

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('react-hot-toast', () => ({
	__esModule: true,
	default: toastMock,
	Toaster: () => null,
}));

import { checkCachedStatus } from '@/services/torbox';
import cache from '@/test/fixtures/torbox/cache-only-2026-12-12.json';
vi.mock('@/services/torbox', () => ({ checkCachedStatus: vi.fn() }));

import { showInfoForAD, showInfoForRD, showInfoForTB } from '@/components/showInfo';
import MovieSearchPage from '@/pages/movie/[imdbid]/index';
import castFailures from '@/test/fixtures/castMovieFailures/production-2026-10-14.json';
import recorded from '@/test/fixtures/scraped/cyrillic-led-pages-2026-10-07.json';
import { handleCastMovieAllDebrid } from '@/utils/allDebridCastApiClient';
import { handleCastMovie } from '@/utils/castApiClient';
import { handleCastMovieDebridLink } from '@/utils/debridLinkCastApiClient';
import { checkDatabaseAvailabilityRd, checkDatabaseAvailabilityTb } from '@/utils/instantChecks';
import { handleCastMovieOffcloud } from '@/utils/offcloudCastApiClient';
import { handleCastMoviePremiumize } from '@/utils/premiumizeCastApiClient';
import { handleCastMovieTorBox } from '@/utils/torboxCastApiClient';

const daysFromNow = (days: number) =>
	new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const thisYear = String(new Date().getUTCFullYear());

const movieInfo: Record<string, { title: string; year: string; [field: string]: unknown }> = {
	tt1111111: { title: 'First Movie', year: '2019' },
	tt2222222: { title: 'Second Movie', year: '1998' },
	tt0446009: { title: 'The Vexxer', year: '2007' },
	// As production served The Godfather on 2026-10-25, a digital date to come
	// for a 1972 film; The Wizard of Oz had a 1939 "estimate".
	tt0068646: {
		title: 'The Godfather',
		year: '1972',
		expectedDigitalReleaseDate: daysFromNow(30),
		expectedDigitalReleaseSource: 'tmdb',
		digitalReleaseAvailable: false,
	},
	tt0032138: {
		title: 'The Wizard of Oz',
		year: '1939',
		expectedDigitalReleaseDate: '1939-10-05',
		expectedDigitalReleaseSource: 'estimated',
		digitalReleaseAvailable: false,
	},
	tt3137850: {
		title: 'Upcoming Movie',
		year: thisYear,
		expectedDigitalReleaseDate: daysFromNow(30),
		expectedDigitalReleaseSource: 'estimated',
		digitalReleaseAvailable: false,
	},
};

describe('Movie search page across client-side navigation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		generateTokenAndHashMock.mockReset();
		generateTokenAndHashMock.mockResolvedValue(['token', 'hash']);
		routerQuery.imdbid = 'tt1111111';
		torrentUrls.length = 0;
		torrentResults.length = 0;
		searchResultsProps.current = null;
		authKeys.rd = 'rd-token';
		authKeys.ad = null;
		authKeys.tb = null;
		authKeys.pm = null;
		authKeys.oc = null;
		authKeys.dl = null;

		axiosGetMock.mockImplementation((url: string) => {
			const infoMatch = url.match(/\/api\/info\/movie\?imdbid=(tt\d+)/);
			if (infoMatch) {
				const info = movieInfo[infoMatch[1]];
				return Promise.resolve({
					status: 200,
					data: {
						description: '',
						poster: '',
						backdrop: '',
						imdb_score: 7,
						trailer: '',
						...info,
					},
				});
			}

			if (url.includes('/api/torrents/movie')) {
				torrentUrls.push(url);
				return Promise.resolve({
					status: 200,
					headers: {},
					data: { results: torrentResults.slice() },
				});
			}

			return Promise.resolve({ status: 200, headers: {}, data: {} });
		});
	});

	it('counts TorBox hits when React batches cache evidence and playable files', async () => {
		authKeys.tb = 'tb';
		authKeys.rd = null;
		const actual =
			await vi.importActual<typeof import('@/utils/instantChecks')>('@/utils/instantChecks');
		vi.mocked(checkDatabaseAvailabilityTb).mockImplementationOnce(
			actual.checkDatabaseAvailabilityTb
		);
		vi.mocked(checkCachedStatus).mockResolvedValueOnce(
			cache.hit as unknown as Awaited<ReturnType<typeof checkCachedStatus>>
		);
		torrentResults.push({
			hash: cache.listing.hash,
			title: cache.listing.name,
			fileSize: cache.listing.size / 1024 / 1024,
		});
		render(<MovieSearchPage />);
		await waitFor(() =>
			expect(toastMock).toHaveBeenCalledWith('1 unique torrents found', expect.anything())
		);
		expect(searchResultsProps.current.filteredResults[0].tbAvailable).toBe(true);
		expect(toastMock).toHaveBeenCalledWith('1 cached (TB: 1)', expect.anything());
	});

	it('replaces the year prefilter instead of stacking it on the previous movie', async () => {
		// A result keeps the filter on screen; with none the page shows its empty state.
		torrentResults.push({
			title: 'Some Movie 2019 1080p',
			fileSize: 2048,
			hash: 'b'.repeat(40),
		});
		const { rerender } = render(<MovieSearchPage />);

		await waitFor(() =>
			expect(screen.getByTestId('query-value')).toHaveTextContent('2018|2019|2020')
		);

		routerQuery.imdbid = 'tt2222222';
		rerender(<MovieSearchPage />);

		await waitFor(() => expect(screen.getByTestId('media-header')).toHaveTextContent('Second'));
		await waitFor(() =>
			expect(screen.getByTestId('query-value')).toHaveTextContent('1997|1998|1999')
		);

		// The first movie's years must be gone - stacked regexes AND together and
		// filter every result away
		expect(screen.getByTestId('query-value')).not.toHaveTextContent('2019');
	});

	// The Usenet tab is its own route: it shows the Usenet search and never the torrents.
	it('shows the Usenet search on /usenet without searching torrents', async () => {
		routerPath.current = '/movie/[imdbid]/usenet';
		try {
			render(<MovieSearchPage />);

			expect(await screen.findByTestId('usenet-results')).toHaveTextContent('tt1111111');
			await waitFor(() => expect(screen.getByTestId('media-header')).toBeInTheDocument());
			expect(torrentUrls).toHaveLength(0);
			expect(screen.getByRole('link', { name: /Usenet/ })).toHaveAttribute(
				'aria-current',
				'page'
			);
		} finally {
			routerPath.current = '/movie/[imdbid]';
		}
	});

	// So are the HTTP Streams and File Lockers tabs. Results set to open on Usenet, or a browser with no debrid
	// account, must not send its visitor to the Usenet tab.
	it.each([
		['http', 'HTTP Streams', 'streams', 'torrents'],
		['http', 'HTTP Streams', 'streams', 'usenet'],
		['lockers', 'File Lockers', 'lockers', 'usenet'],
	])(
		'shows the web links on /%s without searching torrents (%s, %s, results on %s)',
		async (route, name, shown, tab) => {
			routerPath.current = `/movie/[imdbid]/${route}`;
			localStorage.setItem('settings:defaultResultsTab', tab);
			try {
				render(<MovieSearchPage />);

				expect(await screen.findByTestId('http-streams')).toHaveTextContent(
					`tt1111111 ${shown}`
				);
				expect(screen.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
				expect(screen.queryByTestId('usenet-results')).not.toBeInTheDocument();
				expect(screen.queryByTestId('query-value')).not.toBeInTheDocument();
				expect(torrentUrls).toHaveLength(0);
				expect(routerReplace).not.toHaveBeenCalled();
			} finally {
				routerPath.current = '/movie/[imdbid]';
				localStorage.removeItem('settings:defaultResultsTab');
			}
		}
	);

	// The Settings page's "Show results on: Usenet tab".
	describe('with results set to open on Usenet', () => {
		beforeEach(() => localStorage.setItem('settings:defaultResultsTab', 'usenet'));
		afterEach(() => {
			localStorage.removeItem('settings:defaultResultsTab');
			delete (routerQuery as Record<string, string>).tab;
		});

		it('opens the Usenet tab without searching torrents', async () => {
			render(<MovieSearchPage />);

			await waitFor(() =>
				expect(routerReplace).toHaveBeenCalledWith({
					pathname: '/movie/[imdbid]/usenet',
					query: { imdbid: 'tt1111111' },
				})
			);
			await waitFor(() => expect(screen.getByTestId('media-header')).toBeInTheDocument());
			expect(torrentUrls).toHaveLength(0);
		});

		// The Torrents tab asks for torrents in its URL, or it would bounce back.
		it('stays on the torrents the Torrents tab asked for', async () => {
			(routerQuery as Record<string, string>).tab = 'torrents';
			render(<MovieSearchPage />);

			await waitFor(() => expect(torrentUrls).toHaveLength(1));
			expect(routerReplace).not.toHaveBeenCalled();
		});
	});

	it('keeps the Usenet search off the torrent tab', async () => {
		render(<MovieSearchPage />);

		await waitFor(() => expect(torrentUrls).toHaveLength(1));
		expect(screen.queryByTestId('usenet-results')).not.toBeInTheDocument();
		// Exact names: with nothing found, the empty state links "Usenet tab" too.
		expect(screen.getByRole('link', { name: /^Usenet$/ })).toHaveAttribute(
			'href',
			'/movie/tt1111111/usenet'
		);
		expect(screen.getByRole('link', { name: /^Torrents$/ })).toHaveAttribute(
			'href',
			'/movie/tt1111111?tab=torrents'
		);
	});

	it('searches with the movie its own metadata belongs to', async () => {
		render(<MovieSearchPage />);

		await waitFor(() => expect(torrentUrls).toHaveLength(1));
		expect(torrentUrls[0]).toContain('imdbId=tt1111111');
		expect(torrentUrls[0]).toContain('page=0');
	});

	describe('digital release chip', () => {
		it.each(['tt0068646', 'tt0032138'])(
			'shows no digital date for long-released %s',
			async (id) => {
				routerQuery.imdbid = id;
				render(<MovieSearchPage />);
				await waitFor(() => expect(torrentUrls).toHaveLength(1));
				expect(screen.queryByText(/digital/i)).not.toBeInTheDocument();
			}
		);

		it('shows a release still to come in a few words, its estimate explained', async () => {
			routerQuery.imdbid = 'tt3137850';
			render(<MovieSearchPage />);
			const chip = await screen.findByTestId('digital-release');
			expect(chip).toHaveTextContent(/^Digital ~/);
			expect(chip).toHaveAttribute('title', expect.stringMatching(/estimate/));
		});
	});

	describe('with nothing found', () => {
		it('swaps the filter and checks for a pointer to Want and Usenet', async () => {
			authKeys.ad = 'ad-key';
			render(<MovieSearchPage />);
			const empty = await screen.findByTestId('no-torrents');
			expect(empty).toHaveTextContent(/No torrents found yet/);
			expect(within(empty).getByRole('link', { name: 'Usenet tab' })).toHaveAttribute(
				'href',
				'/movie/tt1111111/usenet'
			);
			expect(screen.queryByTestId('query-value')).not.toBeInTheDocument();
			expect(screen.queryByRole('button', { name: /^Check/ })).not.toBeInTheDocument();
		});
	});

	describe('availability checks', () => {
		beforeEach(() => {
			torrentResults.push({
				title: 'First Movie 2019 1080p',
				fileSize: 2048,
				hash: 'c'.repeat(40),
			});
		});

		it('keeps one service its own Check button', async () => {
			render(<MovieSearchPage />);
			await screen.findByTestId('movie-search-results');
			fireEvent.click(screen.getByRole('button', { name: 'Check RD' }));
			expect(bulkCheckMock).toHaveBeenCalledWith(expect.any(Array), ['RD']);
		});

		it('checks every checkable service from one button', async () => {
			authKeys.ad = 'ad-key';
			authKeys.dl = 'dl-key';
			render(<MovieSearchPage />);
			await screen.findByTestId('movie-search-results');
			expect(screen.queryByRole('button', { name: /Check (RD|AD|DL)/ })).toBeNull();
			fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
			expect(bulkCheckMock).toHaveBeenCalledWith(expect.any(Array), ['RD', 'AD', 'DL']);
		});
	});

	describe('info modal service selection', () => {
		const result = (availability: Partial<Record<'rd' | 'ad' | 'tb', boolean>>) => ({
			title: 'First Movie 2019 1080p',
			fileSize: 2048,
			hash: 'a'.repeat(40),
			noVideos: false,
			rdAvailable: Boolean(availability.rd),
			adAvailable: Boolean(availability.ad),
			tbAvailable: Boolean(availability.tb),
			files: [{ fileId: 1, filename: 'First.Movie.2019.1080p.mkv', filesize: 2048 }],
		});

		const openInfoFor = async (r: any) => {
			render(<MovieSearchPage />);
			await waitFor(() => expect(searchResultsProps.current).not.toBeNull());
			await waitFor(() =>
				expect(searchResultsProps.current.handleShowInfo).toBeInstanceOf(Function)
			);
			searchResultsProps.current.handleShowInfo(r);
		};

		beforeEach(() => {
			torrentResults.push(result({ rd: true }));
		});

		// The Watch rows inside the modal target whichever service the modal was
		// opened for, so opening the wrong one hands them a service that does not
		// have the torrent cached.
		it('opens the TorBox modal when only TorBox has it cached', async () => {
			authKeys.rd = 'rd-token';
			authKeys.tb = 'tb-token';

			await openInfoFor(result({ tb: true }));

			expect(showInfoForTB).toHaveBeenCalledTimes(1);
			expect(showInfoForRD).not.toHaveBeenCalled();
		});

		it('opens the AllDebrid modal when only AllDebrid has it cached', async () => {
			authKeys.rd = 'rd-token';
			authKeys.ad = 'ad-token';

			await openInfoFor(result({ ad: true }));

			expect(showInfoForAD).toHaveBeenCalledTimes(1);
			expect(showInfoForRD).not.toHaveBeenCalled();
		});

		it('prefers Real-Debrid when more than one service has it cached', async () => {
			authKeys.rd = 'rd-token';
			authKeys.ad = 'ad-token';
			authKeys.tb = 'tb-token';

			await openInfoFor(result({ rd: true, ad: true, tb: true }));

			expect(showInfoForRD).toHaveBeenCalledTimes(1);
		});

		// Nothing cached anywhere is still worth opening - the modal is the file
		// list and the add-to-library surface, not only a watch surface.
		it('falls back to key order when no service has it cached', async () => {
			authKeys.rd = 'rd-token';
			authKeys.tb = 'tb-token';

			await openInfoFor(result({}));

			expect(showInfoForRD).toHaveBeenCalledTimes(1);
			expect(showInfoForTB).not.toHaveBeenCalled();
		});

		it('skips a cached service the user has no key for', async () => {
			authKeys.rd = null;
			authKeys.ad = 'ad-token';

			await openInfoFor(result({ tb: true }));

			expect(showInfoForAD).toHaveBeenCalledTimes(1);
			expect(showInfoForTB).not.toHaveBeenCalled();
		});
	});

	// Every provider's cast button showed "Cast started in Stremio" and opened
	// Stremio after a failed cast. What production answered on 2026-10-14 is the
	// reason the toast must show instead.
	describe('cast buttons', () => {
		const casts = {
			rd: { key: 'rd', prop: 'handleCast', helper: handleCastMovie },
			tb: { key: 'tb', prop: 'handleCastTorBox', helper: handleCastMovieTorBox },
			ad: { key: 'ad', prop: 'handleCastAllDebrid', helper: handleCastMovieAllDebrid },
			pm: { key: 'pm', prop: 'handleCastPremiumize', helper: handleCastMoviePremiumize },
			oc: { key: 'oc', prop: 'handleCastOffcloud', helper: handleCastMovieOffcloud },
			dl: { key: 'dl', prop: 'handleCastDebridLink', helper: handleCastMovieDebridLink },
		} as const;
		let openSpy: MockInstance<typeof window.open>;
		const realLocation = window.location;

		beforeEach(() => {
			// react-hot-toast's promise() hands back the promise it was given.
			toastMock.promise.mockImplementation((p: Promise<unknown>) => p);
			openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
			// iOS Safari blocks a window.open made after the cast's await (#472)
			Object.defineProperty(window, 'location', {
				configurable: true,
				writable: true,
				value: { ...realLocation, href: 'http://localhost/' },
			});
		});

		afterEach(() => {
			openSpy.mockRestore();
			Object.defineProperty(window, 'location', {
				configurable: true,
				writable: true,
				value: realLocation,
			});
		});

		const castWith = async (service: keyof typeof casts) => {
			const { key, prop } = casts[service];
			authKeys[key] = `${key}-token`;
			torrentResults.push({
				title: 'First Movie 2019 1080p',
				fileSize: 2048,
				hash: 'a'.repeat(40),
				noVideos: false,
				files: [],
			});
			render(<MovieSearchPage />);
			await waitFor(() =>
				expect(searchResultsProps.current?.[prop]).toBeInstanceOf(Function)
			);
			await searchResultsProps.current[prop]('a'.repeat(40));
			return toastMock.promise.mock.calls[0][1];
		};

		it.each(Object.entries(castFailures.responses))(
			'%s: a failed cast toasts the reason and opens nothing',
			async (service, { body }) => {
				const reason = new Error(body.errorMessage);
				vi.mocked(casts[service as keyof typeof casts].helper).mockRejectedValue(reason);

				const messages = await castWith(service as keyof typeof casts);

				expect(messages.error(reason)).toBe(body.errorMessage);
				expect(openSpy).not.toHaveBeenCalled();
				expect(window.location.href).toBe('http://localhost/');
			}
		);

		it.each(Object.keys(casts))('%s: a cast that worked opens Stremio', async (service) => {
			vi.mocked(casts[service as keyof typeof casts].helper).mockResolvedValue(undefined);

			const messages = await castWith(service as keyof typeof casts);

			expect(messages.success).toBe('Cast started in Stremio');
			expect(window.location.href).toContain('stremio://');
			expect(window.location.href).toContain('tt1111111');
			expect(openSpy).not.toHaveBeenCalled();
		});
	});

	// The search token is minted over the network now. It is the first await in
	// fetchData and the effect that calls it has no catch, so an unguarded
	// rejection escaped as an unhandled promise and left the page blank — no
	// results, no spinner, no message. Any /api/challenge hiccup does this, not
	// just an unprovisioned secret.
	it('surfaces an error instead of blanking the page when the token cannot be minted', async () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		generateTokenAndHashMock.mockRejectedValue(new Error('challenge unavailable'));

		render(<MovieSearchPage />);

		await waitFor(() =>
			expect(screen.getByText(/error searching for the query/i)).toBeInTheDocument()
		);

		// The search itself must not have been attempted without a token.
		expect(torrentUrls).toHaveLength(0);

		consoleError.mockRestore();
	});

	// Card 248: the page lists trusted releases named in Russian, but its one-click
	// buttons pick for the viewer. The Vexxer as production held it on 2026-10-07:
	// its largest RD-cached release is the Russian-dub BDRemux, and before the page
	// listed it Instant RD took the German x265 encode.
	describe('one-click picks next to a release named in Russian', () => {
		const vexxer = recorded.pages.find((p) => p.key === 'movie:tt0446009')!;
		const RUSSIAN_DUB = '751970318000a45e5d8e2b49ce49ae8bcd72d101';
		const GERMAN_X265 = 'fb1d2b7ada72260ac12502523b828bcae3090d6c';

		beforeEach(() => {
			routerQuery.imdbid = 'tt0446009';
			// The route's order: biggest first.
			torrentResults.push(
				...[...(vexxer.value as { hash: string; title: string; fileSize: number }[])].sort(
					(a, b) => b.fileSize - a.fileSize
				)
			);
			const cached = new Set(vexxer.rdCached);
			// As the RD lookup answers: each cached release is one video file, and
			// the page re-sorts with what it learned.
			vi.mocked(checkDatabaseAvailabilityRd).mockImplementation(
				async (_key, _solution, _imdbId, hashes, setTorrentList, sortFn) => {
					setTorrentList((prev) =>
						sortFn(
							prev.map((r) =>
								cached.has(r.hash)
									? { ...r, rdAvailable: true, biggestFileSize: r.fileSize }
									: r
							)
						)
					);
					return hashes.filter((h) => cached.has(h)).length;
				}
			);
		});

		afterEach(() => {
			sortByBiggestMock.mockImplementation((results: any[]) => results);
		});

		// Cached first, then biggest, put the Russian-dub BDRemux at the top of the
		// list. The Cyrillic-led releases now follow the rest of their group: a
		// cached one still comes before every uncached release.
		it('lists the releases named in Russian after the rest of their group', async () => {
			const actual =
				await vi.importActual<typeof import('@/utils/results')>('@/utils/results');
			sortByBiggestMock.mockImplementation(actual.sortByBiggest);

			render(<MovieSearchPage />);
			await screen.findByRole('button', { name: /Instant RD/i });

			expect(
				searchResultsProps.current.filteredResults.map((r: { hash: string }) =>
					r.hash.slice(0, 8)
				)
			).toEqual([
				// cached, biggest first, the BDRemux named in Russian last
				'453bb1ca',
				'fb1d2b7a',
				'75197031',
				// uncached, biggest first, the two DVDRips named in Russian last
				'3e00e70c',
				'9e3a5ffc',
				'99ff6a2d',
				'c847f15e',
				'51cda441',
				'7688ea77',
				'8c997e30',
				'e61e15e5',
			]);
		});

		// GitHub #202. The German x265 encode ties the first cached release on size, so
		// biggest first listed it second and Instant RD took the other one.
		it('lists the best match first in each group, and Instant RD takes it', async () => {
			localStorage.setItem('settings:bestMatch', 'x265');
			const actual =
				await vi.importActual<typeof import('@/utils/results')>('@/utils/results');
			sortByBiggestMock.mockImplementation(actual.sortByBiggest);
			try {
				render(<MovieSearchPage />);
				const instant = await screen.findByRole('button', { name: /Instant RD/i });
				expect(
					searchResultsProps.current.filteredResults
						.slice(0, 5)
						.map((r: { hash: string }) => r.hash.slice(0, 8))
				).toEqual(['fb1d2b7a', '453bb1ca', '75197031', '7688ea77', '3e00e70c']);
				fireEvent.click(instant);
				expect(torrentManagement.addRd).toHaveBeenCalledWith(GERMAN_X265);
			} finally {
				localStorage.removeItem('settings:bestMatch');
			}
		});

		it('lists the Russian-dub release and leaves it out of Instant RD and Cast (RD)', async () => {
			render(<MovieSearchPage />);

			const instant = await screen.findByRole('button', { name: /Instant RD/i });
			const listed = searchResultsProps.current.filteredResults;
			expect(listed.map((r: { hash: string }) => r.hash)).toContain(RUSSIAN_DUB);
			expect(listed.find((r: { hash: string }) => r.hash === RUSSIAN_DUB).rdAvailable).toBe(
				true
			);

			fireEvent.click(instant);
			expect(torrentManagement.addRd).toHaveBeenCalledWith(GERMAN_X265);
			expect(torrentManagement.addRd).not.toHaveBeenCalledWith(RUSSIAN_DUB);

			fireEvent.click(screen.getByRole('button', { name: /Cast \(RD\)/i }));
			expect(handleCastMovie).toHaveBeenCalledWith('tt0446009', 'rd-token', GERMAN_X265);
		});
	});

	// #370: availability answers land for up to ~30 s, and re-sorting the list on
	// each one made rows jump back and forth while the user read it.
	it("shows a release under DMM's name, once, when an addon answers first", async () => {
		const hash = 'a'.repeat(40);
		addonResults.peerflix = [
			{ title: 'First Movie 2019 peer', hash, fileSize: 900, files: [] },
			{ title: 'First Movie 2019 peer again', hash, fileSize: 900, files: [] },
		];
		torrentResults.push({ title: 'First Movie 2019 1080p DMM', hash, fileSize: 1000 });
		const answered = axiosGetMock.getMockImplementation()!;
		axiosGetMock.mockImplementation(async (url: string) => {
			if (url.includes('/api/torrents/movie'))
				await waitFor(() =>
					expect(searchResultsProps.current?.filteredResults).toHaveLength(1)
				);
			return answered(url);
		});
		try {
			render(<MovieSearchPage />);
			await waitFor(() =>
				expect(
					searchResultsProps.current?.filteredResults.map((r: any) => r.title)
				).toEqual(['First Movie 2019 1080p DMM'])
			);
		} finally {
			delete addonResults.peerflix;
		}
	});

	const addonRow = (letter: string, fileSize: number) => ({
		title: `First Movie 2019 ${letter}`,
		hash: letter.repeat(40),
		fileSize,
		files: [],
	});
	const shownHashes = () =>
		searchResultsProps.current?.filteredResults.map((r: { hash: string }) => r.hash[0]);

	it('searches when the Usenet tab gives way to Torrents, once', async () => {
		routerPath.current = '/movie/[imdbid]/usenet';
		torrentResults.push(addonRow('a', 100));
		try {
			const { rerender } = render(<MovieSearchPage />);
			await screen.findByTestId('usenet-results');
			expect(torrentUrls).toEqual([]);

			for (const path of ['', '/usenet', '']) {
				routerPath.current = `/movie/[imdbid]${path}`;
				rerender(<MovieSearchPage />);
				await waitFor(() => expect(torrentUrls).toHaveLength(1));
			}
			await waitFor(() => expect(shownHashes()).toEqual(['a']));
		} finally {
			routerPath.current = '/movie/[imdbid]';
		}
	});

	it('drops what a check of the last movie says about a release in both', async () => {
		torrentResults.push({ ...addonRow('a', 100), title: 'Both 1998 2019' });
		let finish = () => {};
		vi.mocked(checkDatabaseAvailabilityRd).mockImplementationOnce(
			(_t, _h, _id, _hashes, setResults) =>
				new Promise((resolve) => {
					finish = () => {
						setResults((prev) => prev.map((r) => ({ ...r, title: 'stale' })));
						resolve(1);
					};
				})
		);
		const titles = () =>
			searchResultsProps.current?.filteredResults.map((r: { title: string }) => r.title);
		const { rerender } = render(<MovieSearchPage />);
		await waitFor(() => expect(titles()).toEqual(['Both 1998 2019']));

		routerQuery.imdbid = 'tt2222222';
		rerender(<MovieSearchPage />);
		await waitFor(() => expect(torrentUrls).toHaveLength(2));
		await waitFor(() => expect(titles()).toEqual(['Both 1998 2019']));
		await act(async () => finish());
		expect(titles()).toEqual(['Both 1998 2019']);
	});

	it("does not take a late 'still processing' for one movie as the next one's", async () => {
		torrentResults.push(addonRow('a', 100));
		let deliver = (_: unknown) => {};
		const answered = axiosGetMock.getMockImplementation()!;
		axiosGetMock.mockImplementation((url: string) =>
			url.includes('/api/torrents/movie?imdbId=tt1111111')
				? new Promise((resolve) => (deliver = resolve))
				: answered(url)
		);
		const { rerender } = render(<MovieSearchPage />);
		await waitFor(() =>
			expect(axiosGetMock.mock.calls.some(([url]) => url.includes('imdbId=tt1111111'))).toBe(
				true
			)
		);
		routerQuery.imdbid = 'tt2222222';
		rerender(<MovieSearchPage />);
		await screen.findByText('Show More Results');

		await act(async () => deliver({ status: 204, headers: { status: 'processing' } }));
		expect(screen.getByText('Show More Results')).toBeInTheDocument();
	});

	it('says which addon failed once the search is over, and nothing when none did', async () => {
		torrentResults.push(addonRow('a', 100));
		addonResults.peerflix = [];
		addonResults.torrentio = failedAnswer();
		try {
			const { unmount } = render(<MovieSearchPage />);
			expect(await screen.findByTestId('search-source-failed')).toHaveTextContent(
				/^Torrentio failed$/
			);
			unmount();

			addonResults.torrentio = failedAnswer();
			addonResults.peerflix = failedAnswer();
			const second = render(<MovieSearchPage />);
			const note = await screen.findByTestId('search-source-failed');
			expect(note).toHaveTextContent(/^2 addons failed$/);
			expect(note.parentElement).toHaveTextContent('from Peerflix, Torrentio.');
			second.unmount();

			addonResults.peerflix = [];
			delete (addonResults as any).torrentio;
			render(<MovieSearchPage />);
			await screen.findByText('Show More Results');
			expect(screen.queryByTestId('search-source-failed')).toBeNull();
		} finally {
			for (const source of Object.keys(addonResults)) delete addonResults[source];
		}
	});

	it('does not blame an addon for the last movie when the next gets no search token', async () => {
		addonResults.torrentio = failedAnswer();
		try {
			const { rerender } = render(<MovieSearchPage />);
			await screen.findByTestId('search-source-failed');
			generateTokenAndHashMock.mockRejectedValue(new Error('challenge failed'));
			routerQuery.imdbid = 'tt2222222';
			rerender(<MovieSearchPage />);
			await screen.findByText(/There was an error searching/);
			expect(screen.queryByTestId('search-source-failed')).toBeNull();
		} finally {
			delete (addonResults as any).torrentio;
		}
	});

	it("takes one movie's releases down when the next gets no search token", async () => {
		torrentResults.push(addonRow('a', 100));
		const { rerender } = render(<MovieSearchPage />);
		await waitFor(() => expect(shownHashes()).toEqual(['a']));

		generateTokenAndHashMock.mockRejectedValue(new Error('challenge failed'));
		routerQuery.imdbid = 'tt2222222';
		rerender(<MovieSearchPage />);
		await screen.findByText(/There was an error searching/);
		// The mock keeps the last props it got: ask what is drawn now
		searchResultsProps.current = null;
		rerender(<MovieSearchPage />);
		expect(shownHashes() ?? []).toEqual([]);
	});

	it('still sorts what the addons found when DMM fails', async () => {
		const actual = await vi.importActual<typeof import('@/utils/results')>('@/utils/results');
		sortByBiggestMock.mockImplementation(actual.sortByBiggest);
		addonResults.peerflix = [addonRow('a', 100)];
		addonResults.torrentio = new Promise((resolve) =>
			setTimeout(() => resolve([addonRow('b', 900)]), 50)
		) as any;
		const answered = axiosGetMock.getMockImplementation()!;
		axiosGetMock.mockImplementation((url: string) =>
			url.includes('/api/torrents/movie')
				? Promise.reject(new Error('Request failed with status code 500'))
				: answered(url)
		);
		try {
			render(<MovieSearchPage />);
			await waitFor(() => expect(shownHashes()).toEqual(['b', 'a']));
		} finally {
			for (const source of Object.keys(addonResults)) delete addonResults[source];
			sortByBiggestMock.mockImplementation((results: any[]) => results);
		}
	});

	it("keeps a slow addon's rows for one movie off the next", async () => {
		let deliver = (_: unknown[]) => {};
		addonResults.peerflix = new Promise((resolve) => (deliver = resolve)) as any;
		torrentResults.push(addonRow('c', 500));
		try {
			const { rerender } = render(<MovieSearchPage />);
			await waitFor(() => expect(torrentUrls).toHaveLength(1));
			addonResults.peerflix = [];
			torrentResults[0] = { ...addonRow('d', 500), title: 'Second Movie 1998' };
			routerQuery.imdbid = 'tt2222222';
			rerender(<MovieSearchPage />);
			await waitFor(() => expect(shownHashes()).toEqual(['d']));

			await act(async () => deliver([{ ...addonRow('e', 900), title: 'First Movie 1998' }]));
			expect(shownHashes()).toEqual(['d']);
		} finally {
			delete addonResults.peerflix;
		}
	});

	describe('newest first', () => {
		const row = (name: string, fileSize: number, firstSeen?: string) => ({
			title: `First Movie 2019 ${name}`,
			fileSize,
			hash: name.padEnd(40, '0'),
			...(firstSeen ? { firstSeen } : {}),
		});
		const shown = () =>
			searchResultsProps.current.filteredResults.map((r: any) => r.title.split(' ').pop());
		const page = [row('big', 9000), row('mid', 5000, '2026-12-20T00:00:00.000Z')];
		// Small, so on a later page of the biggest-first read
		const small = row('cam', 900, '2026-12-27T00:00:00.000Z');
		const answer = (newest: () => Promise<any>, dated?: number) => {
			const others = axiosGetMock.getMockImplementation()!;
			axiosGetMock.mockImplementation((url: string) => {
				if (!url.includes('/api/torrents/movie')) return others(url);
				torrentUrls.push(url);
				if (url.includes('sort=newest')) return newest();
				return Promise.resolve({
					status: 200,
					headers: {},
					data: { results: page, ...(dated ? { dated } : {}) },
				});
			});
		};
		const newestAnswer = () =>
			Promise.resolve({ status: 200, headers: {}, data: { results: [small], dated: 2 } });

		it('asks for the newest once and puts them first, then goes back', async () => {
			answer(newestAnswer, 2);
			render(<MovieSearchPage />);
			const toggle = await screen.findByRole('button', { name: 'Newest' });
			expect(torrentUrls.some((url) => url.includes('sort=newest'))).toBe(false);

			fireEvent.click(toggle);
			await waitFor(() => expect(shown()).toEqual(['cam', 'mid', 'big']));

			fireEvent.click(toggle);
			await waitFor(() => expect(shown()).not.toEqual(['cam', 'mid', 'big']));
			fireEvent.click(toggle);
			await waitFor(() => expect(shown()).toEqual(['cam', 'mid', 'big']));
			expect(torrentUrls.filter((url) => url.includes('sort=newest'))).toHaveLength(1);
			expect(screen.getByText('Show More Results')).toBeInTheDocument();
		});

		it('keeps the results when the newest cannot be read', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			answer(() => Promise.reject(new Error('down')), 1);
			render(<MovieSearchPage />);
			fireEvent.click(await screen.findByRole('button', { name: 'Newest' }));
			await waitFor(() => expect(torrentUrls.at(-1)).toContain('sort=newest'));
			await waitFor(() => expect(screen.getByText('Show More Results')).toBeInTheDocument());
			expect(shown()).toEqual(['mid', 'big']);
			expect(screen.queryByText(/error searching/)).toBeNull();
		});

		it('is not offered where no release has a date', async () => {
			answer(newestAnswer);
			render(<MovieSearchPage />);
			await screen.findByText('Show More Results');
			expect(screen.queryByRole('button', { name: 'Newest' })).toBeNull();
		});

		it('gives way to the best match when that is chosen', async () => {
			localStorage.setItem('settings:bestMatch', 'res:1080p');
			try {
				answer(newestAnswer, 2);
				render(<MovieSearchPage />);
				const newest = await screen.findByRole('button', { name: 'Newest' });
				const best = screen.getByRole('button', { name: 'Best match' });
				expect(best).toHaveAttribute('aria-pressed', 'true');
				fireEvent.click(newest);
				expect(best).toHaveAttribute('aria-pressed', 'false');
				fireEvent.click(best);
				expect(best).toHaveAttribute('aria-pressed', 'true');
				expect(newest).toHaveAttribute('aria-pressed', 'false');
			} finally {
				localStorage.removeItem('settings:bestMatch');
			}
		});
	});

	describe('while availability checks are in flight', () => {
		afterEach(() => {
			localStorage.removeItem('settings:bestMatch');
			sortByBiggestMock.mockImplementation((results: any[]) => results);
		});

		it.each(['', 'x265'])(
			'keeps the rows still, then sorts them once when every check is in (best match "%s")',
			async (preference) => {
				localStorage.setItem('settings:bestMatch', preference);
				const actual =
					await vi.importActual<typeof import('@/utils/results')>('@/utils/results');
				sortByBiggestMock.mockImplementation(actual.sortByBiggest);
				const row = (hash: string, fileSize: number) => ({
					title: `First Movie 2019 1080p ${hash}`,
					fileSize,
					hash: hash.repeat(40),
				});
				torrentResults.push(row('a', 3000), row('b', 2000), row('c', 1000));

				// The smallest release turns out cached on the first batch, and the
				// check stays open, as the later batches do on a real page
				let finishCheck!: (count: number) => void;
				vi.mocked(checkDatabaseAvailabilityRd).mockImplementationOnce(
					(_t, _h, _id, _hashes, setResults, sortFn) => {
						setResults((prev) =>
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
					searchResultsProps.current.filteredResults.map(
						(r: { hash: string }) => r.hash[0]
					);

				render(<MovieSearchPage />);
				await waitFor(() =>
					expect(
						searchResultsProps.current?.filteredResults.find(
							(r: { rdAvailable: boolean }) => r.rdAvailable
						)
					).toBeDefined()
				);
				expect(order()).toEqual(['a', 'b', 'c']);

				finishCheck(1);
				await waitFor(() => expect(order()).toEqual(['c', 'a', 'b']));
			}
		);
	});
});
