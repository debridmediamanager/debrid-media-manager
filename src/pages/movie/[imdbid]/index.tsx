import AnimeEntryLinks from '@/components/AnimeEntryLinks';
import CheckAvailabilityButtons from '@/components/CheckAvailabilityButtons';
import HttpStreams from '@/components/HttpStreams';
import type { ShowInfoHandler } from '@/components/InfoDialogActions';
import MediaHeader from '@/components/MediaHeader';
import MovieSearchResults from '@/components/MovieSearchResults';
import { PageHeader } from '@/components/PageHeader';
import ResultsTabs, { NoTorrentsYet } from '@/components/ResultsTabs';
import SearchControls from '@/components/SearchControls';
import SearchSourceProgress from '@/components/SearchSourceProgress';
import { SubtitleFilterSummary } from '@/components/SubtitleFlags';
import UsenetReleases from '@/components/UsenetReleases';
import WantedButton from '@/components/WantedButton';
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
import { useBestMatchSort, useBestMatchTracks } from '@/hooks/useBestMatch';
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
import { byNewest } from '@/utils/firstSeen';
import { mergeSearchResults } from '@/utils/mergeSearchResults';
import { isMovieDigitallyReleased, upcomingDigitalRelease } from '@/utils/movieReleaseDates';
import { handleCastMovieOffcloud } from '@/utils/offcloudCastApiClient';
import { withOriginalAudio } from '@/utils/originalAudio';
import { handleCastMoviePremiumize } from '@/utils/premiumizeCastApiClient';
import { quickSearch } from '@/utils/quickSearch';
import { foundTorrentsMessage, isRdBlockedFilename } from '@/utils/rdFilenameFilter';
import { isAvailable, sortByBiggest } from '@/utils/results';
import { opensOnUsenet, resultsTabOf, usenetRouteFor } from '@/utils/resultsTab';
import { cachedResultsMessage, checkSearchBatch } from '@/utils/searchAvailability';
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
import {
	audioProbes,
	coverageOf,
	probeHashes,
	subtitleCoverage,
	subtitleStats,
	type SubtitleLanguageMap,
} from '@/utils/subtitleCoverage';
import { hasTrackToken, withoutTrackTokens, type TrackKind } from '@/utils/subtitleLanguages';
import {
	castToastOptions,
	searchToastOptions,
	showSearchCounts,
	toasterPosition,
} from '@/utils/toastOptions';
import { generateTokenAndHash } from '@/utils/token';
import { handleCastMovieTorBox } from '@/utils/torboxCastApiClient';
import { getMultipleTrackerStats } from '@/utils/trackerStats';
import { withLanguage } from '@/utils/trackLanguageOptions';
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
	/** The language it was made in, as audio tracks are tagged. */
	original_language?: string;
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
	// `/movie/tt…/usenet`, `/http` and `/lockers` render this page on their own tab.
	const resultsTab = resultsTabOf(router.pathname);
	const usenetTab = resultsTab === 'usenet';
	const torrentsTab = resultsTab === 'torrents';
	// A viewer whose results open on Usenet lands on that tab instead.
	useEffect(() => {
		if (router.isReady && torrentsTab && opensOnUsenet(router.query)) {
			router.replace(usenetRouteFor(router.pathname, router.query));
		}
	}, [router, torrentsTab]);
	const { imdbid } = router.query;
	const isMounted = useRef(true);
	/** Counts first-page searches: an answer to an earlier one belongs to another title. */
	const searchRun = useRef(0);
	/** The movie whose releases are on screen or on their way. */
	const searchedFor = useRef<string | null>(null);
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
	const showAudioFlags = getLocalStorageBoolean('settings:showAudioFlags', true);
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
	const [languagesAsked, setLanguagesAsked] = useState(false);
	const [currentPage, setCurrentPage] = useState(0);
	const [hasMoreResults, setHasMoreResults] = useState(true);
	const [newestFirst, setNewestFirst] = useState(false);
	const [hasDates, setHasDates] = useState(false);
	// The title whose newest releases have been asked for
	const newestAskedFor = useRef<string | null>(null);
	const [sourceStates, setSourceStates] = useState<SearchSourceStates>({});
	const [searchCompleted, setSearchCompleted] = useState(false);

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
		tbHeldElsewhere,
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

	const bestMatch = useBestMatchSort(sortByBiggest, setSearchResults);
	const sortRows = bestMatch.sort;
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
		sortRows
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
		if (!imdbid || infoImdbId !== imdbid || !torrentsTab || opensOnUsenet(router.query)) return;
		// Back from the Usenet tab, which keeps the page mounted
		if (searchedFor.current === imdbid) return;
		searchedFor.current = imdbid as string;

		const initializeData = async () => {
			await torrentDB.initializeDB();
			await Promise.all([fetchData(imdbid as string), fetchHashAndProgress()]);
		};

		initializeData();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [imdbid, infoImdbId, torrentsTab]);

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
		// Now, not once the next search has its token: until then, or if it gets none,
		// the last movie's releases would stand under this one's title
		searchRun.current++;
		searchedFor.current = null;
		setSearchResults([]);
		setLanguagesAsked(false);
		setSourceStates({});
		setQuery(defaultTorrentsFilter);
		setCurrentPage(0);
		setHasMoreResults(true);
		setHasDates(false);
		newestAskedFor.current = null;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [imdbid]);

	// The pages run biggest first, so the newest releases may not be among those loaded.
	// Asked for once the search is over, as they join its rows.
	useEffect(() => {
		if (!newestFirst || !hasDates || searchState !== 'loaded') return;
		if (newestAskedFor.current === imdbid) return;
		newestAskedFor.current = imdbid as string;
		fetchData(imdbid as string, 0, true);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [newestFirst, hasDates, searchState, imdbid]);

	/** `newest` adds the newest releases to the rows on screen, and leaves the paging alone. */
	async function fetchData(imdbId: string, page: number = 0, newest = false) {
		const isNewSearch = page === 0 && !newest;
		// The search token is minted by the server now, so obtaining it can fail
		// where the old client-side computation could not. This is the first await in
		// the function and `initializeData` does not catch, so an unguarded rejection
		// escapes as an unhandled promise and leaves the page blank — no results, no
		// spinner, no message. Surface it the way a failed search is surfaced instead.
		if (isNewSearch) searchRun.current++;
		const run = searchRun.current;
		const isCurrent = () => isMounted.current && searchRun.current === run;
		let tokenWithTimestamp: string;
		let tokenHash: string;
		try {
			[tokenWithTimestamp, tokenHash] = await generateTokenAndHash();
		} catch (error) {
			console.error(
				'Could not obtain a search token:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			// The rows already on screen are still good, only not joined by the newest
			if (newest) return;
			setErrorMessage('There was an error searching for the query. Please try again later.');
			setSearchState('loaded');
			setHasMoreResults(false);
			return;
		}
		if (!isCurrent()) return;
		if (isNewSearch) {
			newestAskedFor.current = null;
			setSearchResults([]);
		}
		setErrorMessage('');
		setSearchState('loading');
		// Newly fetched results have no tracker stats yet
		hasLoadedTrackerStats.current = false;

		// External addons only run on the first page; "Show More Results" is DMM only
		const enabledSources = isNewSearch ? getEnabledSources() : [];
		setSourceStates(initSourceStates(enabledSources));

		let completedSources = 0;
		let totalSources = 1 + enabledSources.length; // DMM + external addons
		let pendingAvailabilityChecks = 0;
		let allSourcesCompleted = false;

		let toastShown = false;
		const releaseRows = bestMatch.hold(run);

		// Helper to check if everything is done and show toast only once
		const checkAndShowFinalToast = () => {
			if (toastShown || !isCurrent()) return;
			if (!allSourcesCompleted || pendingAvailabilityChecks > 0) return;

			toastShown = true;
			releaseRows();
			setSearchResults((prev) => sortRows([...prev]));
			setSearchCompleted(true);
		};

		const titleStartsWithYear = /^\d{4}\b/.test(movieInfo.title);

		// Counted once per source, never per batch of results, so the completion
		// toast reports the full set rather than whatever had arrived first
		const markSourceComplete = (source: string, status: SearchSourceStatus = 'done') => {
			if (!isCurrent()) return;
			setSourceStates((prev) => markSourceStatus(prev, source, status));
			completedSources++;
			if (completedSources < totalSources) return;
			allSourcesCompleted = true;

			// keep the "processing" notice if the API returned one
			setSearchState((prev) => (prev === 'processing' ? prev : 'loaded'));
			checkAndShowFinalToast();
		};

		const processSourceResults = async (sourceResults: SearchResult[], sourceName: string) => {
			if (!isCurrent()) return;

			let hashesToCheck: string[] = [];
			let addedCount = 0;

			// flushSync ensures the updater runs synchronously so hashesToCheck
			// is populated before the availability checks below.
			flushSync(() => {
				setSearchResults((prevResults) => {
					const { rows, added: newUniqueResults } = mergeSearchResults(
						prevResults,
						sourceResults.filter(
							(r) =>
								hasSubstantialTitle(r.title) &&
								(titleStartsWithYear || !/^\d{4}\)/.test(r.title))
						),
						sourceName
					);

					if (newUniqueResults.length === 0) {
						return rows;
					}

					// Rows already on screen keep their place while the search runs;
					// the whole list is sorted once, when every check is in (#370)
					const sorted = [...rows, ...sortRows(newUniqueResults)];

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

					return sorted;
				});
			});

			if (addedCount > 0) {
				setSourceStates((prev) => markSourceResults(prev, sourceName, addedCount));
			}

			// A check that outlives its search has nothing to say about the next one
			const setCurrentResults: typeof setSearchResults = (update) => {
				if (isCurrent()) setSearchResults(update);
			};
			// Fire availability checks outside the state updater
			if (hashesToCheck.length > 0) {
				pendingAvailabilityChecks++;
				checkSearchBatch(imdbId, hashesToCheck, setCurrentResults, {
					rdKey,
					adKey,
					torboxKey,
					premiumizeKey,
					offcloudKey,
					debridLinkKey,
				}).then(() => {
					pendingAvailabilityChecks--;
					checkAndShowFinalToast();
				});

				// Suppress the redundant "TB → RD" button on rows already transferred
				// to RD by any user (content lives in RD under a rewritten hash).
				if (rdKey && torboxKey) {
					markTransferredHashes(hashesToCheck, setCurrentResults);
				}
			}

			checkAndShowFinalToast();
		};

		try {
			// Start DMM fetch
			const dmmPromise = (async () => {
				let path = `api/torrents/movie?imdbId=${imdbId}&dmmProblemKey=${tokenWithTimestamp}&solution=${tokenHash}&onlyTrusted=${onlyTrustedTorrents}&maxSize=${movieMaxSize}&page=${page}${newest ? '&sort=newest' : ''}`;
				if (config.externalSearchApiHostname) {
					path = encodeURIComponent(path);
				}
				let endpoint = `${config.externalSearchApiHostname || ''}/${path}`;
				const response = await axiosWithRetry.get<SearchApiResponse>(endpoint);

				if (response.status !== 200) {
					if (isCurrent())
						setSearchState(searchStateFromStatusHeader(response.headers.status));
					return [];
				}

				if (isCurrent() && response.data.dated) setHasDates(true);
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
			if (!isCurrent()) return;
			if (!newest) setHasMoreResults(dmmResults.length > 0);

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
			if (!isCurrent()) return;
			// A failed `newest` read leaves the rows it would have joined as they are
			if (newest) {
				markSourceComplete(DMM_SOURCE, 'error');
				return;
			}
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
			// Counted like any other source, or the search never ends and the addons'
			// rows are never sorted
			markSourceComplete(DMM_SOURCE, 'error');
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

	// Track languages are asked for once the results have rendered: of every result
	// when the user shows subtitle flags, opens a language list or filters with subs: or audio:, and else
	// of the first cached ones, for their audio flags.
	const filteringBySubs = hasTrackToken(query, 'subs');
	const filteringByAudio = hasTrackToken(query, 'audio');
	const wantAllTracks =
		showSubtitleFlags ||
		filteringBySubs ||
		filteringByAudio ||
		languagesAsked ||
		bestMatch.needsTracks;
	const resultHashes = useMemo(
		() => probeHashes(searchResults, wantAllTracks),
		[searchResults, wantAllTracks]
	);
	const { files: subtitleFiles, checking: checkingSubtitles } = useSubtitleLanguages(
		resultHashes,
		showAudioFlags || wantAllTracks,
		wantAllTracks &&
			getLocalStorageBoolean('settings:remuxMovieSubtitles', false) &&
			typeof imdbid === 'string'
			? imdbid
			: undefined
	);

	const [includePartial, setIncludePartial] = useState(false);
	const [includeUnknown, setIncludeUnknown] = useState(false);
	const subtitleLanguages = useMemo(
		() => subtitleCoverage(searchResults, subtitleFiles),
		[searchResults, subtitleFiles]
	);
	const audioLanguages = useMemo(
		() =>
			subtitleCoverage(
				searchResults,
				withOriginalAudio(
					searchResults,
					audioProbes(subtitleFiles),
					movieInfo?.original_language
				)
			),
		[searchResults, subtitleFiles, movieInfo?.original_language]
	);

	const keepForBestMatch = useCallback(
		(term: string, rows: SearchResult[]) =>
			quickSearch(
				term,
				rows,
				subtitleLanguages,
				includePartial,
				audioLanguages,
				includeUnknown
			),
		[subtitleLanguages, includePartial, audioLanguages, includeUnknown]
	);
	useBestMatchTracks(bestMatch, setSearchResults, keepForBestMatch);

	const resultsFor = useCallback(
		(q: string) =>
			quickSearch(
				q,
				searchResults,
				subtitleLanguages,
				includePartial,
				audioLanguages,
				includeUnknown
			).filter(shownBySettings),
		[
			searchResults,
			shownBySettings,
			subtitleLanguages,
			includePartial,
			audioLanguages,
			includeUnknown,
		]
	);
	// Only languages of rows the rest of the query leaves, so none of them finds nothing.
	const offeredLanguages = useMemo(() => {
		const offered = (kind: TrackKind, tracks: SubtitleLanguageMap) => {
			const rows = quickSearch(
				withLanguage(query, kind, ''),
				searchResults,
				subtitleLanguages,
				includePartial,
				audioLanguages,
				includeUnknown
			);
			return coverageOf(rows.filter(shownBySettings), tracks);
		};
		return {
			audio: offered('audio', audioLanguages),
			subs: offered('subs', subtitleLanguages),
		};
	}, [
		query,
		searchResults,
		shownBySettings,
		subtitleLanguages,
		includePartial,
		audioLanguages,
		includeUnknown,
	]);
	const countFor = useCallback((q: string) => resultsFor(q).length, [resultsFor]);

	const filteredResults = useMemo(() => {
		if (searchResults.length === 0) {
			return [];
		}
		const rows = resultsFor(query);
		return newestFirst ? byNewest(rows) : rows;
	}, [query, searchResults, resultsFor, newestFirst]);

	const trackCounts = useMemo(
		() =>
			filteringBySubs || filteringByAudio
				? subtitleStats(
						query,
						resultsFor(withoutTrackTokens(query)),
						subtitleLanguages,
						audioLanguages
					)
				: { unknown: 0, partial: 0 },
		[filteringBySubs, filteringByAudio, query, resultsFor, subtitleLanguages, audioLanguages]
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
		if (!searchCompleted) return;
		const hidden = searchResults.filter((r) => !shownBySettings(r)).length;
		if (hidden || showSearchCounts())
			toast(foundTorrentsMessage(searchResults.length, hidden), searchToastOptions);
		if (showSearchCounts()) {
			const message = cachedResultsMessage(searchResults, {
				rdKey,
				adKey,
				torboxKey,
				premiumizeKey,
				offcloudKey,
				debridLinkKey,
			});
			if (message) toast(message, searchToastOptions);
		}
		setSearchCompleted(false);
	}, [
		searchCompleted,
		searchResults,
		shownBySettings,
		rdKey,
		adKey,
		torboxKey,
		premiumizeKey,
		offcloudKey,
		debridLinkKey,
	]);

	const handleShowInfo: ShowInfoHandler = (result, dialog) => {
		showInfoForSearchResult({
			result,
			keys: { rdKey, adKey, torboxKey },
			player,
			imdbId: imdbid as string,
			mediaType: 'movie',
			shouldDownloadMagnets,
			...dialog,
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
		return (
			<div className="dmm-page">
				<PageHeader title="Movie" className="mb-3" />
				<p role="status">Loading...</p>
			</div>
		);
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
				active={resultsTab}
				extra={
					torrentsTab ? (
						<SearchSourceProgress
							sources={sourceStates}
							searching={searchState === 'loading'}
						/>
					) : null
				}
			/>
			{usenetTab && (
				<>
					<UsenetReleases
						imdbId={imdbid as string}
						kind="movie"
						title={movieInfo.title}
						year={movieInfo.year}
						rdKey={rdKey}
						torboxKey={torboxKey}
					/>
				</>
			)}
			{(resultsTab === 'http' || resultsTab === 'lockers') && (
				<HttpStreams
					key={resultsTab}
					imdbId={imdbid as string}
					lockers={resultsTab === 'lockers'}
				/>
			)}
			{torrentsTab && (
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
							rowsFor={resultsFor}
							bestMatch={
								bestMatch.toggle && {
									...bestMatch.toggle,
									on: bestMatch.toggle.on && !newestFirst,
									onToggle: () => {
										setNewestFirst(false);
										// Newest first hid the best match order: show it again
										if (!newestFirst || !bestMatch.toggle?.on)
											bestMatch.toggle?.onToggle();
									},
								}
							}
							newest={
								hasDates
									? {
											on: newestFirst,
											onToggle: () => setNewestFirst(!newestFirst),
										}
									: undefined
							}
							audioLanguages={
								searchResults.length ? offeredLanguages.audio : undefined
							}
							subtitleLanguages={
								searchResults.length ? offeredLanguages.subs : undefined
							}
							onLanguagesOpen={() => setLanguagesAsked(true)}
							checkingLanguages={checkingSubtitles}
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
					{!noTorrents &&
						(filteringBySubs || filteringByAudio) &&
						searchResults.length > 0 && (
							<SubtitleFilterSummary
								kind={filteringBySubs ? 'subs' : 'audio'}
								matches={filteredResults.length}
								{...trackCounts}
								includePartial={includePartial}
								onIncludePartial={setIncludePartial}
								includeUnknown={includeUnknown}
								onIncludeUnknown={setIncludeUnknown}
								checking={checkingSubtitles}
							/>
						)}

					{searchResults.length > 0 && (
						<>
							<MovieSearchResults
								filteredResults={filteredResults}
								searchResults={searchResults}
								subtitleLanguages={
									showSubtitleFlags || filteringBySubs
										? subtitleLanguages
										: undefined
								}
								audioLanguages={
									showAudioFlags || filteringByAudio ? audioLanguages : undefined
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
								tbHeldElsewhere={tbHeldElsewhere}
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
