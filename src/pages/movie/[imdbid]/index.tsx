import AnimeEntryLinks from '@/components/AnimeEntryLinks';
import CheckAvailabilityButtons from '@/components/CheckAvailabilityButtons';
import EasynewsResults from '@/components/EasynewsResults';
import MediaHeader from '@/components/MediaHeader';
import MovieSearchResults from '@/components/MovieSearchResults';
import ResultsTabs, { NoTorrentsYet } from '@/components/ResultsTabs';
import SearchControls from '@/components/SearchControls';
import SearchSourceProgress from '@/components/SearchSourceProgress';
import { SubtitleFilterSummary } from '@/components/SubtitleFlags';
import UsenetResults from '@/components/UsenetResults';
import WantedButton from '@/components/WantedButton';
import { useLibraryCache } from '@/contexts/LibraryCacheContext';
import {
	useAllDebridApiKey,
	useDebridLinkCredential,
	useOffcloudApiKey,
	usePremiumizeCredential,
	usePutioAccessToken,
	useRealDebridAccessToken,
	useTorBoxAccessToken,
} from '@/hooks/auth';
import { useAnimeEntries } from '@/hooks/useAnimeEntries';
import { useAvailabilityCheck } from '@/hooks/useAvailabilityCheck';
import { useExternalSources } from '@/hooks/useExternalSources';
import { useMassReport } from '@/hooks/useMassReport';
import { useSubtitleLanguages } from '@/hooks/useSubtitleLanguages';
import { useTorrentManagement } from '@/hooks/useTorrentManagement';
import { SearchApiResponse, SearchResult, hasSubstantialTitle } from '@/services/mediasearch';
import UserTorrentDB from '@/torrent/db';
import { handleCastMovieAllDebrid } from '@/utils/allDebridCastApiClient';
import axiosWithRetry from '@/utils/axiosWithRetry';
import {
	getLocalStorageBoolean,
	getLocalStorageItemOrDefault,
	hideRdBlockedTorrentsDefault,
} from '@/utils/browserStorage';
import { handleCastMovie } from '@/utils/castApiClient';
import { fileContentRequest } from '@/utils/contentRequestsApi';
import { handleCopyOrDownloadMagnet } from '@/utils/copyMagnet';
import { isCyrillicLed } from '@/utils/cyrillicLed';
import { handleCastMovieDebridLink } from '@/utils/debridLinkCastApiClient';
import { markTransferredHashes } from '@/utils/debridUploader';
import {
	checkAvailabilityOc,
	checkAvailabilityPm,
	checkDatabaseAvailabilityAd,
	checkDatabaseAvailabilityDl,
	checkDatabaseAvailabilityRd,
	checkDatabaseAvailabilityTb,
} from '@/utils/instantChecks';
import { isMovieDigitallyReleased, upcomingDigitalRelease } from '@/utils/movieReleaseDates';
import { handleCastMovieOffcloud } from '@/utils/offcloudCastApiClient';
import { handleCastMoviePremiumize } from '@/utils/premiumizeCastApiClient';
import { quickSearch } from '@/utils/quickSearch';
import { foundTorrentsMessage, isRdBlockedFilename } from '@/utils/rdFilenameFilter';
import { isAvailable, sortByBiggest } from '@/utils/results';
import { opensOnUsenet, usenetRouteFor } from '@/utils/resultsTab';
import { searchStateFromStatusHeader } from '@/utils/searchNotice';
import { showInfoForSearchResult } from '@/utils/searchResultInfo';
import {
	DMM_SOURCE,
	SearchSourceStates,
	SearchSourceStatus,
	initSourceStates,
	markSourceResults,
	markSourceStatus,
} from '@/utils/searchSources';
import {
	defaultTorrentsFilter as defaultFilterSetting,
	defaultMovieSize,
	defaultMovieYearFilter,
	defaultPlayer,
} from '@/utils/settings';
import { getStremioDetailUrl } from '@/utils/stremioLinks';
import { subtitleCoverage, subtitleStats } from '@/utils/subtitleCoverage';
import { hasSubsToken, withoutSubsTokens } from '@/utils/subtitleLanguages';
import {
	castToastOptions,
	searchToastOptions,
	showSearchCounts,
	toasterPosition,
} from '@/utils/toastOptions';
import { generateTokenAndHash } from '@/utils/token';
import { handleCastMovieTorBox } from '@/utils/torboxCastApiClient';
import { getMultipleTrackerStats } from '@/utils/trackerStats';
import {
	WATCH_SERVICE_LABEL,
	getBiggestVideoFile,
	openWatch,
	pickWatchService,
} from '@/utils/watchService';
import { withAuth } from '@/utils/withAuth';
import { buildYearRegex } from '@/utils/yearFilter';
import { Cast, CloudOff, Eye as EyeIcon, Loader2, Sparkles, Zap } from 'lucide-react';
import getConfig from 'next/config';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { FunctionComponent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import toast, { Toaster } from 'react-hot-toast';

type MovieInfo = {
	title: string;
	description: string;
	poster: string;
	backdrop: string;
	year: string;
	imdb_score: number;
	trailer: string;
	digitalReleaseDate?: string;
	expectedDigitalReleaseDate?: string;
	expectedDigitalReleaseSource?: 'tmdb' | 'estimated' | null;
	digitalReleaseAvailable?: boolean;
};

const torrentDB = new UserTorrentDB();

const emptyMovieInfo: MovieInfo = {
	title: '',
	description: '',
	poster: '',
	backdrop: '',
	year: '',
	imdb_score: 0,
	trailer: '',
	digitalReleaseDate: '',
	expectedDigitalReleaseDate: '',
	expectedDigitalReleaseSource: null,
	digitalReleaseAvailable: false,
};

// Color scale for video count
const getColorScale = () => {
	const scale = [
		{ threshold: 1, color: 'gray-800', label: 'Single' },
		{ threshold: Infinity, color: 'blue-900', label: 'With extras' },
	];
	return scale;
};

const getQueryForMovieCount = (videoCount: number) => {
	if (videoCount === 1) return 'videos:1';
	return `videos:>1`;
};

const MovieSearch: FunctionComponent = () => {
	const router = useRouter();
	// `/movie/tt…/usenet` renders this page on its Usenet tab.
	const usenetTab = !!router.pathname?.endsWith('/usenet');
	// A viewer whose results open on Usenet lands on that tab instead.
	useEffect(() => {
		if (router.isReady && !usenetTab && opensOnUsenet(router.query)) {
			router.replace(usenetRouteFor(router.pathname, router.query));
		}
	}, [router, usenetTab]);
	const { imdbid } = router.query;
	const isMounted = useRef(true);
	const hasLoadedTrackerStats = useRef(false);
	// An anime film is its own AniDB entry; this links to its anime page.
	const animeEntries = useAnimeEntries(typeof imdbid === 'string' ? [imdbid] : []);
	const animeLinks = typeof imdbid === 'string' ? (animeEntries[imdbid] ?? []) : [];

	const [movieInfo, setMovieInfo] = useState<MovieInfo>(emptyMovieInfo);
	// imdb id movieInfo belongs to - lets the search wait for its own metadata
	// instead of running against the previously viewed movie's
	const [infoImdbId, setInfoImdbId] = useState<string | null>(null);

	// Settings
	const player = getLocalStorageItemOrDefault('settings:player', defaultPlayer);
	const movieMaxSize = getLocalStorageItemOrDefault('settings:movieMaxSize', defaultMovieSize);
	const onlyTrustedTorrents = getLocalStorageBoolean('settings:onlyTrustedTorrents', false);
	const showSubtitleFlags = getLocalStorageBoolean('settings:showSubtitleFlags', false);
	const hideRdBlockedTorrents = hideRdBlockedTorrentsDefault(false);
	const defaultTorrentsFilter = getLocalStorageItemOrDefault(
		'settings:defaultTorrentsFilter',
		defaultFilterSetting
	);
	const movieYearFilter = getLocalStorageItemOrDefault(
		'settings:movieYearFilter',
		defaultMovieYearFilter
	);
	const { publicRuntimeConfig: config } = getConfig();

	// State
	const [searchState, setSearchState] = useState<string>('loading');
	const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
	const [errorMessage, setErrorMessage] = useState('');
	const [query, setQuery] = useState(defaultTorrentsFilter);
	const [descLimit, setDescLimit] = useState(100);
	const [isWatching, setIsWatching] = useState(false);
	const [onlyShowCached, setOnlyShowCached] = useState<boolean>(false);
	const [currentPage, setCurrentPage] = useState(0);
	const [hasMoreResults, setHasMoreResults] = useState(true);
	const [sourceStates, setSourceStates] = useState<SearchSourceStates>({});
	const [searchCompleteInfo, setSearchCompleteInfo] = useState<{
		finalResults: number;
		totalAvailableCount: number;
		rdAvailableCount?: number;
		adAvailableCount?: number;
		tbAvailableCount?: number;
		pmAvailableCount?: number;
		ocAvailableCount?: number;
		dlAvailableCount?: number;
		allSourcesCompleted: boolean;
		pendingAvailabilityChecks: number;
		isAvailabilityOnly?: boolean;
	} | null>(null);

	// Auth keys
	const [rdKey] = useRealDebridAccessToken();
	const adKey = useAllDebridApiKey();
	const torboxKey = useTorBoxAccessToken();
	const premiumizeKey = usePremiumizeCredential();
	const offcloudKey = useOffcloudApiKey();
	// Debrid-Link joins the add buttons and nothing else: it has no cache probe,
	// so it takes no part in the availability sweep, the cached/uncached counts
	// or the `is:` filters.
	const debridLinkKey = useDebridLinkCredential();
	const putioKey = usePutioAccessToken();

	/**
	 * A user holding only Real-Debrid cannot start a transfer at all: the uploader
	 * needs a TorBox key for the source side. They are exactly the
	 * people the request board exists for, so the Request button appears for them
	 * and for nobody else — anyone with a second service can just send it.
	 */
	// The Request button is for Real-Debrid users: it files an ask for a
	// release, which somebody with a TorBox account then fulfils.
	// It used to hide from a user who also held one of those keys, but that
	// conflated "can ask" with "cannot fetch" — a user with both may still want
	// to leave the ask for someone else rather than spend their own quota.
	const canRequest = Boolean(rdKey);

	const handleRequestContent = useCallback(
		async (result: SearchResult) => {
			if (!rdKey) return;
			try {
				const filed = await fileContentRequest(rdKey, {
					hash: result.hash,
					imdbId: imdbid as string,
					title: result.title,
					mediaType: 'movie',
					// Whole release, in bytes: the transfer cap is about what the uploader
					// moves, and a row's sizes are in MB.
					sizeBytes: result.fileSize
						? Math.round(result.fileSize * 1024 * 1024)
						: undefined,
					returnPath: window.location.pathname,
				});
				if (filed.delivered) {
					toast.success('Real-Debrid already had this. It is in your library now.', {
						duration: 6000,
					});
					return;
				}
				toast.success(
					'Requested. Anyone with TorBox can now send it to your library. Follow it under Requests.',
					{ duration: 6000 }
				);
			} catch (error) {
				toast.error(
					`Could not request: ${error instanceof Error ? error.message : 'unreachable'}`
				);
			}
		},
		[rdKey, imdbid]
	);

	// Library sync status - used to prevent auto-availability check while library is still loading
	const { isFetching: isLibrarySyncing } = useLibraryCache();

	const [shouldDownloadMagnets] = useState(
		() =>
			typeof window !== 'undefined' &&
			window.localStorage.getItem('settings:downloadMagnets') === 'true'
	);
	const [showMassReportButtons] = useState(
		() =>
			typeof window !== 'undefined' &&
			window.localStorage.getItem('settings:showMassReportButtons') === 'true'
	);

	// Use shared hooks
	const {
		hashAndProgress,
		fetchHashAndProgress,
		addRd,
		addAd,
		addTb,
		addPm,
		addOc,
		addDl,
		sendTbToRd,
		deleteRd,
		deleteAd,
		deleteTb,
		deletePm,
		deleteOc,
		deleteDl,
		addPt,
		deletePt,
	} = useTorrentManagement(
		rdKey,
		adKey,
		torboxKey,
		premiumizeKey,
		offcloudKey,
		debridLinkKey,
		imdbid as string,
		searchResults,
		setSearchResults,
		putioKey
	);

	const { fetchMovieFromExternalSource, getEnabledSources } = useExternalSources(
		rdKey,
		adKey,
		torboxKey
	);

	const {
		isAnyChecking,
		isHashServiceChecking,
		checkServiceAvailability,
		checkServiceAvailabilityBulk,
	} = useAvailabilityCheck(
		rdKey,
		adKey,
		torboxKey,
		premiumizeKey,
		offcloudKey,
		debridLinkKey,
		imdbid as string,
		searchResults,
		setSearchResults,
		hashAndProgress,
		addRd,
		addAd,
		deleteRd,
		deleteAd,
		sortByBiggest
	);

	const reporterKeys = {
		rdKey,
		adKey,
		torboxKey,
		premiumizeKey,
		offcloudKey,
		debridLinkKey,
	};
	const { handleMassReport } = useMassReport(reporterKeys, imdbid as string);

	// Fetch movie info
	useEffect(() => {
		if (!imdbid) return;
		const id = imdbid as string;

		// Drop the previous movie's metadata so nothing downstream reads it as if
		// it belonged to this one
		setMovieInfo(emptyMovieInfo);
		setInfoImdbId(null);

		const fetchMovieInfo = async () => {
			try {
				const response = await axiosWithRetry.get(`/api/info/movie?imdbid=${id}`);
				setMovieInfo(response.data);
				setInfoImdbId(id);
			} catch (error) {
				console.error('Failed to fetch movie info:', error);
			}
		};

		fetchMovieInfo();
	}, [imdbid]);

	// Apply year prefilter when movie info loads
	const hasAppliedYearFilter = useRef<string | null>(null);
	useEffect(() => {
		if (movieYearFilter === 'off' || !infoImdbId || !movieInfo.year) return;
		if (hasAppliedYearFilter.current === infoImdbId) return;
		const yearNum = parseInt(movieInfo.year, 10);
		if (isNaN(yearNum)) return;
		const tolerance = parseInt(movieYearFilter, 10);
		if (isNaN(tolerance)) return;
		hasAppliedYearFilter.current = infoImdbId;
		const yearPattern = buildYearRegex(yearNum, tolerance);
		setQuery((prev) => (prev ? `${prev} ${yearPattern}` : yearPattern));
	}, [movieYearFilter, movieInfo.year, infoImdbId]);

	// Initialize data - waits for this movie's own info so the search can use its title.
	// The Usenet tab searches on its own and never shows the torrents.
	useEffect(() => {
		if (!imdbid || infoImdbId !== imdbid || usenetTab || opensOnUsenet(router.query)) return;

		const initializeData = async () => {
			await torrentDB.initializeDB();
			await Promise.all([fetchData(imdbid as string), fetchHashAndProgress()]);
		};

		initializeData();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [imdbid, infoImdbId]);

	useEffect(() => {
		return () => {
			isMounted.current = false;
		};
	}, []);

	// Load cached tracker stats
	useEffect(() => {
		async function loadCachedTrackerStats() {
			const uncachedResults = searchResults.filter((r) => !isAvailable(r) && !r.trackerStats);

			if (uncachedResults.length === 0) return;

			try {
				const hashes = uncachedResults.map((r) => r.hash);
				const trackerStatsArray = await getMultipleTrackerStats(hashes, imdbid as string);

				if (isMounted.current && trackerStatsArray.length > 0) {
					setSearchResults((prevResults) => {
						return prevResults.map((r) => {
							const stats = trackerStatsArray.find((s) => s.hash === r.hash);
							if (stats) {
								return {
									...r,
									trackerStats: {
										seeders: stats.seeders,
										leechers: stats.leechers,
										downloads: stats.downloads,
										hasActivity:
											stats.seeders >= 1 &&
											stats.leechers + stats.downloads >= 1,
									},
								};
							}
							return r;
						});
					});
				}
				hasLoadedTrackerStats.current = true;
			} catch (error) {
				console.error('Error loading cached tracker stats:', error);
			}
		}

		// Runs once per fetch - fetchData clears the flag, so "Show More Results"
		// pages get their stats too
		if (
			searchState === 'loaded' &&
			searchResults.length > 0 &&
			!hasLoadedTrackerStats.current
		) {
			loadCachedTrackerStats();
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [searchState]);

	// Reset per-title state when navigating to another movie - the component stays
	// mounted across client-side routing, so nothing resets on its own
	useEffect(() => {
		setQuery(defaultTorrentsFilter);
		setCurrentPage(0);
		setHasMoreResults(true);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [imdbid]);

	async function fetchData(imdbId: string, page: number = 0) {
		// The search token is minted by the server now, so obtaining it can fail
		// where the old client-side computation could not. This is the first await in
		// the function and `initializeData` does not catch, so an unguarded rejection
		// escapes as an unhandled promise and leaves the page blank — no results, no
		// spinner, no message. Surface it the way a failed search is surfaced instead.
		let tokenWithTimestamp: string;
		let tokenHash: string;
		try {
			[tokenWithTimestamp, tokenHash] = await generateTokenAndHash();
		} catch (error) {
			console.error(
				'Could not obtain a search token:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			setErrorMessage('There was an error searching for the query. Please try again later.');
			setSearchState('loaded');
			setHasMoreResults(false);
			return;
		}
		if (page === 0) {
			setSearchResults([]);
		}
		setErrorMessage('');
		setSearchState('loading');
		// Newly fetched results have no tracker stats yet
		hasLoadedTrackerStats.current = false;

		// External addons only run on the first page; "Show More Results" is DMM only
		const enabledSources = page === 0 ? getEnabledSources() : [];
		setSourceStates(initSourceStates(enabledSources));

		let completedSources = 0;
		let totalSources = 1 + enabledSources.length; // DMM + external addons
		let rdAvailableCount = 0;
		let adAvailableCount = 0;
		let tbAvailableCount = 0;
		let pmAvailableCount = 0;
		let ocAvailableCount = 0;
		let dlAvailableCount = 0;
		let pendingAvailabilityChecks = 0;
		let allSourcesCompleted = false;
		let finalResultCount = 0;
		let latestResultCount = 0;
		let toastShown = false;

		// Helper to check if everything is done and show toast only once
		const checkAndShowFinalToast = () => {
			if (toastShown) return;
			if (!allSourcesCompleted || pendingAvailabilityChecks > 0) return;

			toastShown = true;
			setSearchResults((prev) => sortByBiggest([...prev]));
			setSearchCompleteInfo({
				finalResults: finalResultCount,
				totalAvailableCount:
					rdAvailableCount +
					adAvailableCount +
					tbAvailableCount +
					pmAvailableCount +
					ocAvailableCount +
					dlAvailableCount,
				rdAvailableCount,
				adAvailableCount,
				tbAvailableCount,
				pmAvailableCount,
				ocAvailableCount,
				dlAvailableCount,
				allSourcesCompleted: true,
				pendingAvailabilityChecks: 0,
			});
		};

		// Availability answers land for up to ~30 s; re-sorting on each one made
		// rows jump back and forth (#370), so they only mark rows until the end
		const keepOrder = (results: SearchResult[]) => results;

		const titleStartsWithYear = /^\d{4}\b/.test(movieInfo.title);

		// Counted once per source, never per batch of results, so the completion
		// toast reports the full set rather than whatever had arrived first
		const markSourceComplete = (source: string, status: SearchSourceStatus = 'done') => {
			setSourceStates((prev) => markSourceStatus(prev, source, status));
			completedSources++;
			if (completedSources < totalSources) return;
			allSourcesCompleted = true;
			finalResultCount = latestResultCount;
			// keep the "processing" notice if the API returned one
			setSearchState((prev) => (prev === 'processing' ? prev : 'loaded'));
			checkAndShowFinalToast();
		};

		const processSourceResults = async (sourceResults: SearchResult[], sourceName: string) => {
			if (!isMounted.current) return;

			let hashesToCheck: string[] = [];
			let addedCount = 0;

			// flushSync ensures the updater runs synchronously so hashesToCheck
			// is populated before the availability checks below.
			flushSync(() => {
				setSearchResults((prevResults) => {
					const existingHashes = new Set(prevResults.map((r) => r.hash));
					const newUniqueResults = sourceResults.filter(
						(r) =>
							r.hash &&
							!existingHashes.has(r.hash) &&
							hasSubstantialTitle(r.title) &&
							(titleStartsWithYear || !/^\d{4}\)/.test(r.title))
					);

					if (newUniqueResults.length === 0) {
						latestResultCount = prevResults.length;
						return prevResults;
					}

					// Rows already on screen keep their place while the search runs;
					// the whole list is sorted once, when every check is in (#370)
					const sorted = [...prevResults, ...sortByBiggest(newUniqueResults)];

					hashesToCheck = newUniqueResults
						.filter(
							(r) =>
								!r.rdAvailable &&
								!r.adAvailable &&
								!r.tbAvailable &&
								!r.pmAvailable &&
								!r.ocAvailable
						)
						.map((r) => r.hash);

					addedCount = newUniqueResults.length;
					latestResultCount = sorted.length;
					return sorted;
				});
			});

			if (addedCount > 0) {
				setSourceStates((prev) => markSourceResults(prev, sourceName, addedCount));
			}

			// Fire availability checks outside the state updater
			if (hashesToCheck.length > 0) {
				if (rdKey) {
					pendingAvailabilityChecks++;
					generateTokenAndHash().then(async ([tokenWithTimestamp, tokenHash]) => {
						const count = await checkDatabaseAvailabilityRd(
							tokenWithTimestamp,
							tokenHash,
							imdbId,
							hashesToCheck,
							setSearchResults,
							keepOrder
						);
						rdAvailableCount += count;
						pendingAvailabilityChecks--;
						checkAndShowFinalToast();
					});
				}

				if (adKey) {
					pendingAvailabilityChecks++;
					generateTokenAndHash().then(async ([tokenWithTimestamp, tokenHash]) => {
						const count = await checkDatabaseAvailabilityAd(
							tokenWithTimestamp,
							tokenHash,
							imdbId,
							hashesToCheck,
							setSearchResults,
							keepOrder
						);
						adAvailableCount += count;
						pendingAvailabilityChecks--;
						checkAndShowFinalToast();
					});
				}

				if (debridLinkKey) {
					pendingAvailabilityChecks++;
					generateTokenAndHash().then(async ([tokenWithTimestamp, tokenHash]) => {
						const count = await checkDatabaseAvailabilityDl(
							tokenWithTimestamp,
							tokenHash,
							imdbId,
							hashesToCheck,
							setSearchResults,
							keepOrder
						);
						dlAvailableCount += count;
						pendingAvailabilityChecks--;
						checkAndShowFinalToast();
					});
				}

				if (premiumizeKey) {
					pendingAvailabilityChecks++;
					// One request for the whole batch, and nothing is added to the
					// account - the cheapest availability check of the four.
					checkAvailabilityPm(
						premiumizeKey,
						hashesToCheck,
						setSearchResults,
						keepOrder
					).then((count) => {
						pmAvailableCount += count;
						pendingAvailabilityChecks--;
						checkAndShowFinalToast();
					});
				}

				if (offcloudKey) {
					pendingAvailabilityChecks++;
					// One batch POST, nothing added to the account. Offcloud serves
					// Premiumize's cache, so this and the check above almost always
					// agree - they stay two requests because the keys, the accounts
					// and the outages are separate.
					checkAvailabilityOc(
						offcloudKey,
						hashesToCheck,
						setSearchResults,
						keepOrder
					).then((count) => {
						ocAvailableCount += count;
						pendingAvailabilityChecks--;
						checkAndShowFinalToast();
					});
				}

				if (torboxKey) {
					pendingAvailabilityChecks++;
					checkDatabaseAvailabilityTb(
						torboxKey,
						hashesToCheck,
						setSearchResults,
						keepOrder
					).then((count) => {
						tbAvailableCount += count;
						pendingAvailabilityChecks--;
						checkAndShowFinalToast();
					});
				}

				// Suppress the redundant "TB → RD" button on rows already transferred
				// to RD by any user (content lives in RD under a rewritten hash).
				if (rdKey && torboxKey) {
					markTransferredHashes(hashesToCheck, setSearchResults);
				}
			}

			checkAndShowFinalToast();
		};

		try {
			// Start DMM fetch
			const dmmPromise = (async () => {
				let path = `api/torrents/movie?imdbId=${imdbId}&dmmProblemKey=${tokenWithTimestamp}&solution=${tokenHash}&onlyTrusted=${onlyTrustedTorrents}&maxSize=${movieMaxSize}&page=${page}`;
				if (config.externalSearchApiHostname) {
					path = encodeURIComponent(path);
				}
				let endpoint = `${config.externalSearchApiHostname || ''}/${path}`;
				const response = await axiosWithRetry.get<SearchApiResponse>(endpoint);

				if (response.status !== 200) {
					setSearchState(searchStateFromStatusHeader(response.headers.status));
					return [];
				}

				return response.data.results || [];
			})();

			// Start all external fetches simultaneously
			enabledSources.forEach((source) => {
				fetchMovieFromExternalSource(imdbId, source)
					.then((results) => processSourceResults(results, source))
					.then(
						() => markSourceComplete(source),
						(err) => {
							console.error(`${source} error:`, err);
							markSourceComplete(source, 'error');
						}
					);
			});

			// Process DMM results
			const dmmResults = await dmmPromise;
			setHasMoreResults(dmmResults.length > 0);

			const formattedDmmResults = dmmResults.map((r) => ({
				...r,
				rdAvailable: false,
				adAvailable: false,
				tbAvailable: false,
				pmAvailable: false,
				ocAvailable: false,
				noVideos: false,
				files: r.files || [],
			}));
			await processSourceResults(formattedDmmResults, DMM_SOURCE);
			markSourceComplete(DMM_SOURCE);
		} catch (error) {
			console.error(
				'Error fetching torrents:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			if ((error as any).response?.status === 403) {
				setErrorMessage(
					'Please check the time in your device. If it is correct, please try again.'
				);
			} else {
				setErrorMessage(
					'There was an error searching for the query. Please try again later.'
				);
				setHasMoreResults(false);
			}
			// DMM failed outright - stop showing it as still searching
			setSourceStates((prev) => markSourceStatus(prev, DMM_SOURCE, 'error'));
			setSearchState('loaded');
		}
	}

	// Derive filtered results and uncached count using useMemo to prevent setState during render
	// Keep an RD-blocked row when it can still reach RD through a TB/AD
	// transfer (which de-infringes the name) — that's where the block matters
	// least and the Send-to-RD button is the whole point.
	const shownBySettings = useCallback(
		(r: SearchResult) =>
			!hideRdBlockedTorrents ||
			!isRdBlockedFilename(r.title) ||
			(!!rdKey &&
				!r.rdAvailable &&
				((!!torboxKey && r.tbAvailable) ||
					(!!adKey && r.adAvailable) ||
					!!r.tbTransferred)),
		[hideRdBlockedTorrents, rdKey, torboxKey, adKey]
	);

	// Subtitle languages are asked for once the results have rendered, and only
	// when the user shows the flags or filters with subs: (opt in).
	const filteringBySubs = hasSubsToken(query);
	const resultHashes = useMemo(() => searchResults.map((r) => r.hash), [searchResults]);
	const { files: subtitleFiles, checking: checkingSubtitles } = useSubtitleLanguages(
		resultHashes,
		showSubtitleFlags || filteringBySubs,
		getLocalStorageBoolean('settings:remuxMovieSubtitles', false) && typeof imdbid === 'string'
			? imdbid
			: undefined
	);

	const [includePartial, setIncludePartial] = useState(false);
	const subtitleLanguages = useMemo(
		() => subtitleCoverage(searchResults, subtitleFiles),
		[searchResults, subtitleFiles]
	);

	const resultsFor = useCallback(
		(q: string) =>
			quickSearch(q, searchResults, subtitleLanguages, includePartial).filter(
				shownBySettings
			),
		[searchResults, shownBySettings, subtitleLanguages, includePartial]
	);
	const countFor = useCallback((q: string) => resultsFor(q).length, [resultsFor]);

	const filteredResults = useMemo(() => {
		if (searchResults.length === 0) {
			return [];
		}
		return resultsFor(query);
	}, [query, searchResults, resultsFor]);

	const subtitleCounts = useMemo(
		() =>
			filteringBySubs
				? subtitleStats(query, resultsFor(withoutSubsTokens(query)), subtitleLanguages)
				: { unknown: 0, partial: 0 },
		[filteringBySubs, query, resultsFor, subtitleLanguages]
	);

	const totalUncachedCount = useMemo(() => {
		return filteredResults.filter(
			(r) =>
				!r.rdAvailable &&
				!r.adAvailable &&
				!r.tbAvailable &&
				!r.pmAvailable &&
				!r.ocAvailable
		).length;
	}, [filteredResults]);

	// Only a release still to come earns a chip; it sits beside the title.
	const movieReleaseInfo = useMemo(() => {
		const upcoming = upcomingDigitalRelease(movieInfo);
		if (!upcoming) return null;
		return (
			<span
				className="w-fit rounded bg-slate-900/75 px-2 py-1 text-xs whitespace-nowrap text-slate-100"
				title={upcoming.title}
				data-testid="digital-release"
			>
				{upcoming.label}
			</span>
		);
	}, [movieInfo]);

	// Nothing scraped yet: the filter, chips and checks have nothing to work on.
	const noTorrents = searchState === 'loaded' && searchResults.length === 0 && !errorMessage;

	// Handle toast notifications when search completes
	useEffect(() => {
		if (!searchCompleteInfo) return;

		const {
			finalResults,
			totalAvailableCount,
			rdAvailableCount,
			adAvailableCount,
			tbAvailableCount,
			pmAvailableCount,
			ocAvailableCount,
			dlAvailableCount,
			allSourcesCompleted,
			pendingAvailabilityChecks,
			isAvailabilityOnly,
		} = searchCompleteInfo;

		// Show search results toast (only if this is not an availability-only update)
		if (!isAvailabilityOnly) {
			const hidden = searchResults.filter((r) => !shownBySettings(r)).length;
			if (hidden || showSearchCounts())
				toast(foundTorrentsMessage(finalResults, hidden), searchToastOptions);
		}

		// Show availability toast and/or auto-trigger availability check per service
		if (allSourcesCompleted && pendingAvailabilityChecks === 0) {
			// Build service-specific availability message
			const servicesWithCache = [];
			if (rdKey && (rdAvailableCount ?? 0) > 0)
				servicesWithCache.push(`RD: ${rdAvailableCount}`);
			if (adKey && (adAvailableCount ?? 0) > 0)
				servicesWithCache.push(`AD: ${adAvailableCount}`);
			if (torboxKey && (tbAvailableCount ?? 0) > 0)
				servicesWithCache.push(`TB: ${tbAvailableCount}`);
			if (premiumizeKey && (pmAvailableCount ?? 0) > 0)
				servicesWithCache.push(`PM: ${pmAvailableCount}`);
			if (offcloudKey && (ocAvailableCount ?? 0) > 0)
				servicesWithCache.push(`OC: ${ocAvailableCount}`);
			if (debridLinkKey && (dlAvailableCount ?? 0) > 0)
				servicesWithCache.push(`DL: ${dlAvailableCount}`);

			// Show toast for cached torrents if any found
			if (totalAvailableCount > 0 && showSearchCounts()) {
				const message =
					servicesWithCache.length > 0
						? `${totalAvailableCount} cached (${servicesWithCache.join(', ')})`
						: `${totalAvailableCount} cached torrents available`;
				toast(message, searchToastOptions);
			}
		}

		// Clear the info after handling
		setSearchCompleteInfo(null);
	}, [
		searchCompleteInfo,
		rdKey,
		adKey,
		torboxKey,
		premiumizeKey,
		offcloudKey,
		debridLinkKey,
		isAnyChecking,
		isLibrarySyncing,
		checkServiceAvailabilityBulk,
		filteredResults,
		searchResults,
		shownBySettings,
		imdbid,
	]);

	const handleShowInfo = (result: SearchResult) => {
		showInfoForSearchResult({
			result,
			keys: { rdKey, adKey, torboxKey },
			player,
			imdbId: imdbid as string,
			mediaType: 'movie',
			shouldDownloadMagnets,
			adInLibrary: `ad:${result.hash}` in hashAndProgress,
		});
	};

	// The cast helpers reject with the reason (an RD name refusal or account
	// pause, a provider's own error), so the toast says it and Stremio opens
	// only on a cast that was saved.
	async function castInStremio(service: string, cast: Promise<void>) {
		try {
			await toast.promise(
				cast,
				{
					loading: `Starting ${service} cast in Stremio...`,
					success: 'Cast started in Stremio',
					error: (e) =>
						(e instanceof Error && e.message) || `${service} cast failed in Stremio`,
				},
				castToastOptions
			);
		} catch {
			return;
		}
		// After the await the tap no longer counts as a gesture, and iOS Safari
		// silently blocks window.open; navigating to the deep link still works (#472)
		window.location.href = getStremioDetailUrl(imdbid as string);
	}

	const handleCast = (hash: string) =>
		castInStremio('RD', handleCastMovie(imdbid as string, rdKey!, hash));
	const handleCastTorBox = (hash: string) =>
		castInStremio('TorBox', handleCastMovieTorBox(imdbid as string, torboxKey!, hash));
	const handleCastAllDebrid = (hash: string) =>
		castInStremio('AllDebrid', handleCastMovieAllDebrid(imdbid as string, adKey!, hash));
	const handleCastPremiumize = (hash: string) =>
		castInStremio(
			'Premiumize',
			handleCastMoviePremiumize(imdbid as string, premiumizeKey!, hash)
		);
	// Debrid-Link has no cache probe, so the cast is the probe: the server adds
	// the full magnet with this member's own credential, which comes back
	// complete in one request for cached content and starts a real download -
	// one of the day's 50 torrents - otherwise.
	const handleCastDebridLink = (hash: string) =>
		castInStremio(
			'Debrid-Link',
			handleCastMovieDebridLink(imdbid as string, debridLinkKey!, hash)
		);
	const handleCastOffcloud = (hash: string) =>
		castInStremio('Offcloud', handleCastMovieOffcloud(imdbid as string, offcloudKey!, hash));

	// The one-click buttons pick for the viewer, so they pass over a release named
	// in Russian, which the list still shows (see isCyrillicLed). On The Vexxer
	// the largest cached release is a Russian-dub BDRemux.
	const getFirstAvailableRdTorrent = () => {
		return filteredResults.find((r) => r.rdAvailable && !r.noVideos && !isCyrillicLed(r.title));
	};

	// Unlike "Instant RD" and "Cast (RD)", Watch works with whichever service has
	// the torrent cached, so it gets its own pick rather than reusing the RD one.
	//
	// **Every key the user holds, every time.** `pickWatchService` answers from the
	// keys it is handed, so a partial set does not degrade gracefully - it silently
	// reports "nothing is watchable" for a service that holds the release, and this
	// button goes dead for anyone signed in only to the omitted one. Handing it
	// three of the six is what made Watch-first dead for Premiumize users, and it
	// would have shipped dead for Offcloud too. Debrid-Link is deliberately absent
	// from the *answer* (it publishes no cache probe, so `pickWatchService` can
	// never return `'dl'`), but its key still travels so `openWatch` can redeem a
	// pick made anywhere else.
	const watchKeys = {
		rdKey,
		adKey,
		torboxKey,
		premiumizeKey,
		offcloudKey,
		debridLinkKey,
	};

	const getFirstWatchableTorrent = () =>
		filteredResults.find(
			(r) => !r.noVideos && !isCyrillicLed(r.title) && pickWatchService(r, watchKeys) !== null
		);

	const handleWatchFirst = async () => {
		const result = getFirstWatchableTorrent();
		if (!result) return;
		const service = pickWatchService(result, watchKeys);
		if (!service) return;
		const biggest = getBiggestVideoFile(result);
		setIsWatching(true);
		try {
			await openWatch({
				service,
				player,
				hash: result.hash,
				keys: watchKeys,
				fileName: biggest?.filename,
				fileId: biggest?.fileId,
				adInLibrary: `ad:${result.hash}` in hashAndProgress,
			});
		} finally {
			setIsWatching(false);
		}
	};

	const handleActionButtons = () => {
		const firstWatchable = getFirstWatchableTorrent();
		const watchableService = firstWatchable
			? pickWatchService(firstWatchable, watchKeys)
			: null;
		return (
			<>
				{(rdKey || adKey || torboxKey || debridLinkKey) && (
					<>
						{!noTorrents && (
							<CheckAvailabilityButtons
								rdKey={rdKey}
								adKey={adKey}
								debridLinkKey={debridLinkKey}
								isAnyChecking={isAnyChecking}
								onCheck={(services) =>
									checkServiceAvailabilityBulk(filteredResults, services)
								}
							/>
						)}
						{getFirstAvailableRdTorrent() && (
							<>
								<button
									className="mt-0 mr-2 mb-1 rounded border-2 border-green-500 bg-green-900/30 p-1 text-xs text-green-100 transition-colors hover:bg-green-800/50"
									onClick={() => {
										const firstAvailable = getFirstAvailableRdTorrent()!;
										if (`rd:${firstAvailable.hash}` in hashAndProgress) {
											toast.success('Already in your Real-Debrid library');
											return;
										}
										addRd(firstAvailable.hash);
									}}
								>
									<b className="flex items-center justify-center">
										<Zap className="mr-1 h-3 w-3 text-yellow-500" />
										Instant RD
									</b>
								</button>
								<button
									className="mt-0 mr-2 mb-1 rounded border-2 border-green-500 bg-green-900/30 p-1 text-xs text-green-100 transition-colors hover:bg-green-800/50"
									onClick={() => handleCast(getFirstAvailableRdTorrent()!.hash)}
								>
									<b className="flex items-center justify-center">
										<Cast className="mr-1 h-3 w-3 text-green-400" />
										Cast (RD)
									</b>
								</button>
							</>
						)}
						{watchableService && player && (
							<button
								className="mt-0 mr-2 mb-1 rounded border-2 border-teal-500 bg-teal-900/30 p-1 text-xs text-teal-100 transition-colors hover:bg-teal-800/50 disabled:cursor-not-allowed disabled:opacity-50"
								title={`Watch via ${WATCH_SERVICE_LABEL[watchableService]}`}
								onClick={handleWatchFirst}
								disabled={isWatching}
							>
								<b className="flex items-center justify-center">
									{isWatching ? (
										<Loader2 className="mr-1 h-3 w-3 animate-spin text-teal-500" />
									) : (
										<EyeIcon className="mr-1 h-3 w-3 text-teal-500" />
									)}
									Watch
								</b>
							</button>
						)}
					</>
				)}
				<WantedButton imdbId={imdbid as string} kind="movie" title={movieInfo.title} />
				<button
					className="mt-0 mr-2 mb-1 rounded border-2 border-purple-500 bg-purple-900/30 p-1 text-xs text-purple-100 transition-colors hover:bg-purple-800/50"
					onClick={() => window.open(getStremioDetailUrl(imdbid as string))}
				>
					<b className="flex items-center justify-center">
						<Sparkles className="mr-1 h-3 w-3 text-purple-500" />
						Stremio
					</b>
				</button>
				{onlyShowCached && totalUncachedCount > 0 && (
					<button
						className="mt-0 mr-2 mb-1 rounded border-2 border-blue-500 bg-blue-900/30 p-1 text-xs text-blue-100 transition-colors hover:bg-blue-800/50"
						onClick={() => setOnlyShowCached(false)}
					>
						<CloudOff className="mr-1 h-3 w-3 text-blue-500" />
						Show {totalUncachedCount} uncached
					</button>
				)}
			</>
		);
	};

	if (!movieInfo.title) {
		return <div>Loading...</div>;
	}

	return (
		<div className="min-h-screen max-w-full bg-gray-900 text-gray-100">
			<Head>
				<title>
					Debrid Media Manager - Movie - {movieInfo.title} ({movieInfo.year})
				</title>
			</Head>
			<Toaster position={toasterPosition()} />

			<MediaHeader
				mediaType="movie"
				imdbId={imdbid as string}
				title={movieInfo.title}
				year={movieInfo.year}
				description={movieInfo.description}
				poster={movieInfo.poster}
				backdrop={movieInfo.backdrop}
				imdbScore={movieInfo.imdb_score}
				descLimit={descLimit}
				onDescToggle={() => setDescLimit(0)}
				actionButtons={handleActionButtons()}
				trailer={movieInfo.trailer}
				titleExtra={movieReleaseInfo}
				additionalInfo={
					animeLinks.length > 0 ? <AnimeEntryLinks entries={animeLinks} /> : null
				}
			/>

			<ResultsTabs
				basePath={`/movie/${imdbid}`}
				active={usenetTab ? 'usenet' : 'torrents'}
				extra={
					!usenetTab && searchState === 'loading' ? (
						<SearchSourceProgress sources={sourceStates} />
					) : null
				}
			/>
			{usenetTab && (
				<>
					<UsenetResults imdbId={imdbid as string} rdKey={rdKey} torboxKey={torboxKey} />
					<EasynewsResults
						title={movieInfo.title}
						imdbId={imdbid as string}
						kind="movie"
						year={movieInfo.year}
					/>
				</>
			)}
			{!usenetTab && (
				<>
					{searchState === 'processing' && (
						<div className="relative mt-4 rounded border border-blue-400 bg-blue-700 px-4 py-3 text-blue-100">
							<strong className="font-bold">Notice:</strong>
							<span className="block sm:inline">
								{' '}
								Looking for torrents in the dark web. Please wait for 1-2 minutes.
							</span>
						</div>
					)}
					{errorMessage && (
						<div className="relative mt-4 rounded border border-red-400 bg-red-900 px-4 py-3">
							<strong className="font-bold">Error:</strong>
							<span className="block sm:inline"> {errorMessage}</span>
						</div>
					)}

					{noTorrents && <NoTorrentsYet basePath={`/movie/${imdbid}`} />}
					{!noTorrents && (
						<SearchControls
							query={query}
							onQueryChange={setQuery}
							filteredCount={filteredResults.filter((r) => isAvailable(r)).length}
							totalCount={filteredResults.length}
							showMassReportButtons={showMassReportButtons}
							rdKey={rdKey}
							adKey={adKey}
							torboxKey={torboxKey}
							premiumizeKey={premiumizeKey}
							offcloudKey={offcloudKey}
							debridLinkKey={debridLinkKey}
							onMassReport={(type) => handleMassReport(type, filteredResults)}
							mediaType="movie"
							title={movieInfo.title}
							year={movieInfo.year}
							colorScales={getColorScale()}
							getQueryForScale={getQueryForMovieCount}
							countFor={countFor}
							extraTokens={
								isMovieDigitallyReleased(movieInfo)
									? [
											{
												label: 'Quality releases',
												query: 'web.?dl|web.?rip|blu.?ray|remux|dovi|hdr10|2160p',
											},
										]
									: undefined
							}
						/>
					)}
					{!noTorrents && filteringBySubs && searchResults.length > 0 && (
						<SubtitleFilterSummary
							matches={filteredResults.length}
							{...subtitleCounts}
							includePartial={includePartial}
							onIncludePartial={setIncludePartial}
							checking={checkingSubtitles}
						/>
					)}

					{searchResults.length > 0 && (
						<>
							<MovieSearchResults
								filteredResults={filteredResults}
								subtitleLanguages={
									showSubtitleFlags || filteringBySubs
										? subtitleLanguages
										: undefined
								}
								onlyShowCached={onlyShowCached}
								movieMaxSize={movieMaxSize}
								rdKey={rdKey}
								adKey={adKey}
								torboxKey={torboxKey}
								premiumizeKey={premiumizeKey}
								offcloudKey={offcloudKey}
								debridLinkKey={debridLinkKey}
								player={player}
								hashAndProgress={hashAndProgress}
								handleShowInfo={handleShowInfo}
								handleCast={handleCast}
								handleCastTorBox={torboxKey ? handleCastTorBox : undefined}
								handleCastAllDebrid={adKey ? handleCastAllDebrid : undefined}
								handleCastPremiumize={
									premiumizeKey ? handleCastPremiumize : undefined
								}
								handleCastOffcloud={offcloudKey ? handleCastOffcloud : undefined}
								handleCastDebridLink={
									debridLinkKey ? handleCastDebridLink : undefined
								}
								handleCopyMagnet={(hash) =>
									handleCopyOrDownloadMagnet(hash, shouldDownloadMagnets)
								}
								checkServiceAvailability={checkServiceAvailability}
								addRd={addRd}
								addAd={addAd}
								addTb={addTb}
								addPm={addPm}
								addOc={addOc}
								addDl={addDl}
								sendTbToRd={sendTbToRd}
								requestContent={canRequest ? handleRequestContent : undefined}
								deleteRd={deleteRd}
								deleteAd={deleteAd}
								deleteTb={deleteTb}
								deletePm={deletePm}
								deleteOc={deleteOc}
								deleteDl={deleteDl}
								putioKey={putioKey}
								addPt={addPt}
								deletePt={deletePt}
								imdbId={imdbid as string}
								isHashServiceChecking={isHashServiceChecking}
							/>

							{searchResults.length > 0 &&
								searchState === 'loaded' &&
								hasMoreResults && (
									<button
										className="my-4 w-full rounded border-2 border-gray-500 bg-gray-800/30 px-4 py-2 font-medium text-gray-100 shadow-md transition-colors duration-200 hover:bg-gray-700/50 hover:shadow-lg"
										onClick={() => {
											setCurrentPage((prev) => prev + 1);
											fetchData(imdbid as string, currentPage + 1);
										}}
									>
										Show More Results
									</button>
								)}
						</>
					)}
				</>
			)}
		</div>
	);
};

export default withAuth(MovieSearch);
