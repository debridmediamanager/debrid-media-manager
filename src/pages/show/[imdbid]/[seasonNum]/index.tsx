import AnimeEntryLinks from '@/components/AnimeEntryLinks';
import CheckAvailabilityButtons from '@/components/CheckAvailabilityButtons';
import EpisodeChips, { type EpisodeChipItem } from '@/components/EpisodeChips';
import { showEpisodeSummary } from '@/components/EpisodeSummaryToast';
import HttpStreams from '@/components/HttpStreams';
import type { ShowInfoHandler } from '@/components/InfoDialogActions';
import MediaHeader from '@/components/MediaHeader';
import { PageHeader } from '@/components/PageHeader';
import ResultsTabs, { NoTorrentsYet } from '@/components/ResultsTabs';
import SearchControls from '@/components/SearchControls';
import SearchSourceProgress from '@/components/SearchSourceProgress';
import { SubtitleFilterSummary } from '@/components/SubtitleFlags';
import TvSearchResults from '@/components/TvSearchResults';
import UsenetReleases from '@/components/UsenetReleases';
import WantedButton from '@/components/WantedButton';
import Modal from '@/components/modals/modal';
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
import useLocalStorage from '@/hooks/localStorage';
import { useAnimeEntries } from '@/hooks/useAnimeEntries';
import { useAvailabilityCheck } from '@/hooks/useAvailabilityCheck';
import { useBestMatchSort, useBestMatchTracks } from '@/hooks/useBestMatch';
import { useExternalSources } from '@/hooks/useExternalSources';
import { useMassReport } from '@/hooks/useMassReport';
import {
	useSeasonPackAdder,
	type SeasonAdderService,
	type SeasonRunState,
} from '@/hooks/useSeasonPackAdder';
import { sponsorHeaders, useSponsor } from '@/hooks/useSponsor';
import { useSubtitleLanguages } from '@/hooks/useSubtitleLanguages';
import { useTorrentManagement } from '@/hooks/useTorrentManagement';
import { SearchApiResponse, SearchResult, hasSubstantialTitle } from '@/services/mediasearch';
import type { UsenetResult } from '@/services/nzb2rd';
import { RD_ADD_MIN_SPACING_MS, RD_BULK_ADD_SPACING_MS } from '@/services/realDebrid';
import UserTorrentDB from '@/torrent/db';
import { handleCastTvShowAllDebrid } from '@/utils/allDebridCastApiClient';
import axiosWithRetry from '@/utils/axiosWithRetry';
import {
	getLocalStorageBoolean,
	getLocalStorageItemOrDefault,
	hideRdBlockedTorrentsDefault,
} from '@/utils/browserStorage';
import { handleCastTvShow } from '@/utils/castApiClient';
import { fileContentRequest } from '@/utils/contentRequestsApi';
import { handleCopyOrDownloadMagnet } from '@/utils/copyMagnet';
import { isCyrillicLed } from '@/utils/cyrillicLed';
import { handleCastTvShowDebridLink } from '@/utils/debridLinkCastApiClient';
import { markTransferredHashes } from '@/utils/debridUploader';
import { delay } from '@/utils/delay';
import {
	getColorScale,
	getExpectedEpisodeCount,
	getQueryForEpisodeCount,
} from '@/utils/episodeUtils';
import { mergeSearchResults } from '@/utils/mergeSearchResults';
import { handleCastTvShowOffcloud } from '@/utils/offcloudCastApiClient';
import { withOriginalAudio } from '@/utils/originalAudio';
import { handleCastTvShowPremiumize } from '@/utils/premiumizeCastApiClient';
import { providerColors } from '@/utils/providerColors';
import { quickSearch } from '@/utils/quickSearch';
import { RD_ADD_PAUSE_GIVE_UP_MS, RdPauseStreak, addThroughRdPause } from '@/utils/rdAddPause';
import { foundTorrentsMessage, isRdBlockedFilename } from '@/utils/rdFilenameFilter';
import { isAvailable, packEpisodes, sortByMedian } from '@/utils/results';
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
import { buildSeasonRegex } from '@/utils/seasonFilter';
import { seasonPagingParams } from '@/utils/seasonPaging';
import {
	defaultEpisodeSize,
	defaultTorrentsFilter as defaultFilterSetting,
	defaultPlayer,
	defaultShowSeasonFilter,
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
import { handleCastTvShowTorBox } from '@/utils/torboxCastApiClient';
import { withLanguage } from '@/utils/trackLanguageOptions';
import { getMultipleTrackerStats } from '@/utils/trackerStats';
import {
	TvEpisodeFilter,
	createTvEpisodeReader,
	firstUnairedEpisode,
	matchesTvEpisodeFilter,
	parseTvEpisodeFilter,
	summarizeTvEpisodes,
} from '@/utils/tvEpisodes';
import { withAuth } from '@/utils/withAuth';
import { AxiosError } from 'axios';
import {
	Calendar,
	CheckCircle,
	CircleSlash,
	CloudOff,
	Layers,
	Loader2,
	Sparkles,
	Square,
	X,
	Zap,
} from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { FunctionComponent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import toast, { Toaster } from 'react-hot-toast';

// Failed requests and slow pairs of episodes after which a season stops asking an addon:
// Show More waits for the last one, and a long season has hundreds.
const MAX_ADDON_STRIKES = 3;
const SLOW_ADDON_MS = 5000;

/**
 * The services the Instant buttons can promise "cached only" on, and how each
 * one's buttons are drawn. Debrid-Link's is its bare-hash add, which takes only what it holds.
 * Class names are written out whole: the build cannot see an assembled one.
 */
const INSTANT_SERVICES: {
	service: SeasonAdderService;
	short: string;
	label: string;
	available:
		| 'rdAvailable'
		| 'adAvailable'
		| 'tbAvailable'
		| 'pmAvailable'
		| 'ocAvailable'
		| 'dlAvailable';
	button: string;
	icon: string;
	/** The provider picker, in the service's identity colour (AGENTS.md). */
	picked: string;
	unpicked: string;
}[] = [
	{
		service: 'rd',
		short: 'RD',
		label: 'Real-Debrid',
		available: 'rdAvailable',
		button: 'border-green-500 bg-green-900/30 text-green-100 hover:bg-green-800/50',
		icon: 'text-yellow-500',
		picked: providerColors.rd.active,
		unpicked: providerColors.rd.overArtwork,
	},
	{
		service: 'ad',
		short: 'AD',
		label: 'AllDebrid',
		available: 'adAvailable',
		button: 'border-orange-500 bg-orange-900/30 text-orange-100 hover:bg-orange-800/50',
		icon: 'text-orange-400',
		picked: providerColors.ad.active,
		unpicked: providerColors.ad.overArtwork,
	},
	{
		service: 'tb',
		short: 'TB',
		label: 'TorBox',
		available: 'tbAvailable',
		button: 'border-indigo-500 bg-indigo-900/30 text-indigo-100 hover:bg-indigo-800/50',
		icon: 'text-indigo-300',
		picked: providerColors.tb.active,
		unpicked: providerColors.tb.overArtwork,
	},
	{
		service: 'pm',
		short: 'PM',
		label: 'Premiumize',
		available: 'pmAvailable',
		button: 'border-rose-500 bg-rose-900/30 text-rose-100 hover:bg-rose-800/50',
		icon: 'text-rose-300',
		picked: providerColors.pm.active,
		unpicked: providerColors.pm.overArtwork,
	},
	{
		service: 'oc',
		short: 'OC',
		label: 'Offcloud',
		available: 'ocAvailable',
		button: 'border-teal-500 bg-teal-900/30 text-teal-100 hover:bg-teal-800/50',
		icon: 'text-teal-300',
		picked: providerColors.oc.active,
		unpicked: providerColors.oc.overArtwork,
	},
	{
		service: 'dl',
		short: 'DL',
		label: 'Debrid-Link',
		available: 'dlAvailable',
		button: 'border-sky-500 bg-sky-900/30 text-sky-100 hover:bg-sky-800/50',
		icon: 'text-sky-300',
		picked: providerColors.dl.active,
		unpicked: providerColors.dl.overArtwork,
	},
];

/** "S29" for the generic "Season 29" the metadata names most seasons; a real name stays. */
const seasonLabel = (name: string | undefined, season: number) =>
	name && name.trim().toLowerCase() !== `season ${season}` ? name : `S${season}`;

const labelFor = (service: SeasonAdderService) =>
	INSTANT_SERVICES.find((entry) => entry.service === service)!.label;

type EpisodeAirInfo = {
	first_aired: string;
	episode_number: number;
	season_number: number;
	name: string;
};

type ShowInfo = {
	title: string;
	description: string;
	poster: string;
	backdrop: string;
	season_count: number;
	season_names: string[];
	has_specials: boolean;
	imdb_score: number;
	season_episode_counts: Record<number, number>;
	trailer: string;
	status?: string;
	next_episode_to_air?: EpisodeAirInfo;
	last_episode_to_air?: EpisodeAirInfo;
	origin_country?: string[];
	/** The language it was made in, as audio tracks are tagged. */
	original_language?: string;
	series_imdbid?: string;
	/** Set when the id is a film's. */
	is_movie?: boolean;
};

const torrentDB = new UserTorrentDB();

const TvSearch: FunctionComponent = () => {
	const isMounted = useRef(true);
	/** Counts first-page searches: an answer to an earlier one belongs to another title. */
	const searchRun = useRef(0);
	/** The season whose releases are on screen or on their way. */
	const searchedFor = useRef<string | null>(null);
	const hasLoadedTrackerStats = useRef(false);
	const player = getLocalStorageItemOrDefault('settings:player', defaultPlayer);
	const episodeMaxSize = getLocalStorageItemOrDefault(
		'settings:episodeMaxSize',
		defaultEpisodeSize
	);
	const onlyTrustedTorrents = getLocalStorageBoolean('settings:onlyTrustedTorrents', false);
	const showSubtitleFlags = getLocalStorageBoolean('settings:showSubtitleFlags', false);
	const showAudioFlags = getLocalStorageBoolean('settings:showAudioFlags', true);
	const hideRdBlockedTorrents = hideRdBlockedTorrentsDefault(false);
	const storedTorrentsFilter = useMemo(
		() => getLocalStorageItemOrDefault('settings:defaultTorrentsFilter', defaultFilterSetting),
		[]
	);
	const showSeasonFilter = getLocalStorageBoolean(
		'settings:showSeasonFilter',
		defaultShowSeasonFilter
	);

	const [showInfo, setShowInfo] = useState<ShowInfo | null>(null);
	// imdb id showInfo belongs to - lets the search wait for its own metadata
	// instead of running against the previously viewed show's
	const [infoImdbId, setInfoImdbId] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	const [searchState, setSearchState] = useState<string>('loading');
	const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
	const [errorMessage, setErrorMessage] = useState('');
	// One summary per service, so concurrent RD and AD runs each keep their totals.
	const episodeSummaryIds = useRef(new Map<string, string>());
	const episodeSummaryRuns = useRef(new Map<string, number>());
	const episodeSummaryGeneration = useRef(0);
	const [query, setQuery] = useState(storedTorrentsFilter);
	const [descLimit, setDescLimit] = useState(100);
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

	const { libraryItems } = useLibraryCache();

	const [onlyShowCached, setOnlyShowCached] = useState<boolean>(false);
	const [languagesAsked, setLanguagesAsked] = useState(false);
	const [currentPage, setCurrentPage] = useState(0);
	const [hasMoreResults, setHasMoreResults] = useState(true);
	const [sourceStates, setSourceStates] = useState<SearchSourceStates>({});
	const [searchCompleted, setSearchCompleted] = useState(false);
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

	const router = useRouter();
	// `/show/tt…/N/usenet`, `/http` and `/lockers` render this page on their own tab; its season and episode
	// links stay on that tab.
	const resultsTab = resultsTabOf(router.pathname);
	const usenetTab = resultsTab === 'usenet';
	const torrentsTab = resultsTab === 'torrents';
	// A viewer whose results open on Usenet lands on that tab instead.
	useEffect(() => {
		if (router.isReady && torrentsTab && opensOnUsenet(router.query)) {
			router.replace(usenetRouteFor(router.pathname, router.query));
		}
	}, [router, torrentsTab]);
	const tabSuffix = torrentsTab ? '' : `/${resultsTab}`;
	// Torrents asked for over a Usenet default stay asked for across seasons and chips.
	const torrentsAsked = torrentsTab && router.query.tab === 'torrents';
	const seasonLinkSuffix = torrentsAsked ? '?tab=torrents' : tabSuffix;
	const { imdbid, seasonNum } = router.query;
	// How many episodes a cached pack holds, 0 while the show info is unknown: it
	// ranks on its largest that many videos (see packEpisodes and episodeSize). Read
	// through a ref because fetchData keeps the sort it started with while the show
	// info loads beside it.
	const episodeCountsRef = useRef({ counts: {} as Record<number, number>, season: 0 });
	episodeCountsRef.current = {
		counts: showInfo?.season_episode_counts ?? {},
		season: Number(seasonNum),
	};
	const seasonEpisodes = useCallback(
		(result: SearchResult) =>
			packEpisodes(result, episodeCountsRef.current.counts, episodeCountsRef.current.season),
		[]
	);
	const packsBySize = useCallback(
		(results: SearchResult[]) => sortByMedian(results, seasonEpisodes),
		[seasonEpisodes]
	);
	const bestMatch = useBestMatchSort(packsBySize, setSearchResults);
	const sortPacks = bestMatch.sort;
	useEffect(
		() => () => {
			episodeSummaryGeneration.current++;
			episodeSummaryIds.current.forEach((id) => toast.dismiss(id));
			episodeSummaryIds.current.clear();
		},
		[imdbid, seasonNum]
	);

	/**
	 * The AniDB entries this show is split into. IMDb files every season, cour
	 * and OVA under one id while AniDB gives each its own entry, so these links
	 * reach the releases this page's season numbering cannot place.
	 */
	const animeEntries = useAnimeEntries(typeof imdbid === 'string' ? [imdbid] : []);
	const animeLinks = typeof imdbid === 'string' ? (animeEntries[imdbid] ?? []) : [];

	/** The episode chip picked, from `?episode=` so back and forward walk the chips. */
	const episodeFilter = parseTvEpisodeFilter(router.query.episode);
	const { isSponsor } = useSponsor();
	/**
	 * DMM's reads of this season so far, by chip and by whether the show read as
	 * anime (the server reads names by both): the last page read and whether
	 * there is more. A chip already read is never read again; its "Show More
	 * Results" goes on from where it stopped.
	 */
	const dmmReadsRef = useRef(new Map<string, { page: number; hasMore: boolean }>());
	const dmmReadKey = (filter: TvEpisodeFilter | null, anime: boolean) =>
		`${anime ? 'anime:' : ''}${filter ?? 'all'}`;

	/**
	 * Usenet rows, once that section has been opened and searched. Keyed by
	 * show and season: the section keeps its rows when the season changes
	 * under it, and another season's rows must not count here.
	 */
	const usenetKey = `${imdbid}:${seasonNum}`;
	const [usenetRows, setUsenetRows] = useState<{ key: string; rows: UsenetResult[] } | null>(
		null
	);
	const handleUsenetResults = useCallback(
		(rows: UsenetResult[]) => setUsenetRows({ key: usenetKey, rows }),
		[usenetKey]
	);
	const currentUsenetRows = useMemo(
		() => (usenetRows?.key === usenetKey ? usenetRows.rows : []),
		[usenetRows, usenetKey]
	);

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
					mediaType: 'show',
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

	// Use shared hooks
	const {
		hashAndProgress,
		tbHeldElsewhere,
		fetchHashAndProgress,
		refreshTbKeys,
		addRd,
		addAd,
		addTb,
		addPm,
		addOc,
		addDl,
		addCached,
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

	const { fetchEpisodeFromExternalSource, getEnabledSources } = useExternalSources(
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
		sortPacks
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

	const showFacts = useMemo(
		() =>
			showInfo
				? {
						title: showInfo.title,
						seasonCount: showInfo.season_count,
						episodeCounts: showInfo.season_episode_counts ?? {},
						lastEpisodeToAir: showInfo.last_episode_to_air ?? null,
					}
				: null,
		[showInfo]
	);

	const {
		discover: discoverSeasons,
		run: runSeasons,
		stop: stopSeasons,
		discovering: isDiscoveringSeasons,
		running: isAddingSeasons,
		seasonState,
	} = useSeasonPackAdder({
		imdbId: (imdbid as string) ?? '',
		show: showFacts,
		libraryItems,
		hashAndProgress,
		addCached,
		episodeMaxSize,
	});

	/**
	 * Adds every season this library is missing, in one go.
	 *
	 * Discovery runs first and adds nothing: the dialog it leads to is the only
	 * point at which the cost is knowable, and a user with a slot limit needs to
	 * see "four seasons have no cached pack" before spending the other fourteen.
	 */
	const handleAllSeasons = useCallback(
		async (service: SeasonAdderService) => {
			if (!showInfo) return;
			const label = labelFor(service);
			const discoverToast = toast.loading(`Checking all ${showInfo.season_count} seasons...`);
			let plan;
			try {
				plan = await discoverSeasons(service, {
					tb: torboxKey,
					pm: premiumizeKey,
					oc: offcloudKey,
				});
			} catch (error) {
				toast.error('Could not check the other seasons. Please try again.', {
					id: discoverToast,
				});
				return;
			}
			toast.dismiss(discoverToast);
			if (!plan) return;

			const { summary } = plan;
			if (summary.totalAddCount === 0) {
				toast(
					summary.held.length > 0
						? `Nothing to add - all ${summary.held.length} seasons are already in your ${label} library.`
						: `Nothing cached for any season of this show on ${label}.`,
					{ duration: 6000 }
				);
				return;
			}

			// Seasons that were already complete episode by episode are named apart
			// from the ones that were missing something. Nothing is deleted, so
			// those seasons end up holding the pack and the episodes at once, and
			// a confirmation that folded them together would read as if the
			// library were merely being filled in.
			const newPackCount = summary.packs.length - summary.upgrades.length;
			const lines: string[] = [];
			if (newPackCount > 0) {
				lines.push(
					`${newPackCount} season${newPackCount === 1 ? '' : 's'} as a complete pack`
				);
			}
			if (summary.upgrades.length > 0) {
				lines.push(
					`${summary.upgrades.length} season${
						summary.upgrades.length === 1 ? '' : 's'
					} you already have episode by episode, upgraded to a pack (the episodes stay)`
				);
			}
			if (summary.episodes.length > 0) {
				lines.push(
					`${summary.episodes.length} season${
						summary.episodes.length === 1 ? '' : 's'
					} episode by episode (${summary.episodeAddCount} episodes)`
				);
			}
			if (summary.held.length > 0) {
				lines.push(`${summary.held.length} already in your library`);
			}
			if (summary.gaps.length > 0) {
				lines.push(
					`${summary.gaps.length} with nothing cached (${summary.gaps
						.map((entry) => `S${entry.season}`)
						.join(', ')})`
				);
			}

			const confirmed = (
				await Modal.fire({
					title: `Add all seasons to ${label}?`,
					text: `${lines.join('. ')}. That is ${summary.totalAddCount} torrent${
						summary.totalAddCount === 1 ? '' : 's'
					} in total. Only cached releases are added, and the filter box is ignored.`,
					icon: 'question',
					showCancelButton: true,
					confirmButtonColor: '#0891b2',
					cancelButtonColor: '#374151',
					confirmButtonText: `Yes, add ${summary.totalAddCount}`,
					background: '#111827',
					color: '#f3f4f6',
					customClass: {
						popup: 'bg-gray-900',
						htmlContainer: 'text-gray-100',
					},
				})
			).isConfirmed;
			if (!confirmed) return;

			// No duration: a run that sits through a Real-Debrid backoff outlives
			// any fixed one, and a progress notice that vanishes mid-run reads as
			// a crash.
			const runToast = toast.loading(`Adding seasons to ${label}...`);
			try {
				const outcome = await runSeasons(plan, (paused) =>
					toast.loading(
						paused
							? `${label} refused an add for now. Waiting, then trying again...`
							: `Adding seasons to ${label}...`,
						{ id: runToast }
					)
				);
				if (plan.service === 'tb') await refreshTbKeys();
				toast.dismiss(runToast);

				const parts: string[] = [];
				if (outcome.added > 0) parts.push(`${outcome.added} added`);
				if (summary.held.length > 0) parts.push(`${summary.held.length} already held`);
				if (outcome.gaps.length > 0) {
					parts.push(
						`${outcome.gaps.length} with nothing cached (${outcome.gaps
							.map((season) => `S${season}`)
							.join(', ')})`
					);
				}
				if (outcome.refused.length > 0) {
					parts.push(
						`${outcome.refused.length} refused by ${label} for now (${outcome.refused
							.map((season) => `S${season}`)
							.join(', ')})`
					);
				}
				const summaryText = parts.length > 0 ? parts.join(', ') : 'nothing to do';

				if (outcome.abortedByThrottle) {
					toast.error(
						`${label} refused every add for over ${RD_ADD_PAUSE_GIVE_UP_MS / 60_000} minutes, so the run stopped early: ${summaryText}. Try the rest later.`,
						{ duration: 10000 }
					);
				} else if (outcome.stopped) {
					toast(`Stopped: ${summaryText}.`, { duration: 8000 });
				} else if (outcome.added > 0) {
					toast.success(`${summaryText}.`, { duration: 8000 });
				} else {
					toast.error(`${summaryText}.`, { duration: 8000 });
				}
			} catch (error) {
				toast.error('The run failed part way through.', { id: runToast });
			}
		},
		[
			showInfo,
			discoverSeasons,
			runSeasons,
			torboxKey,
			premiumizeKey,
			offcloudKey,
			refreshTbKeys,
		]
	);

	const instantServices = INSTANT_SERVICES.filter(
		({ service }) =>
			({
				rd: rdKey,
				ad: adKey,
				tb: torboxKey,
				pm: premiumizeKey,
				oc: offcloudKey,
				dl: debridLinkKey,
			})[service]
	);
	// With several services the header shows one button per action and a picker
	// for which service it adds to, remembered across titles.
	const [pickedInstant, setPickedInstant] = useLocalStorage<string>('settings:instantService');
	const multiInstant = instantServices.length > 1;
	const shownInstantServices = multiInstant
		? [instantServices.find((entry) => entry.service === pickedInstant) ?? instantServices[0]]
		: instantServices;

	const expectedEpisodeCount = useMemo(
		() =>
			getExpectedEpisodeCount(
				seasonNum as string | undefined,
				showInfo?.season_episode_counts || {}
			),
		[seasonNum, showInfo]
	);

	const [redirectPath, setRedirectPath] = useState<string | null>(null);

	// Fetch show info - keyed on the show alone so switching seasons reuses it
	useEffect(() => {
		if (!imdbid) return;
		const id = imdbid as string;

		// Drop the previous show's metadata so nothing downstream reads it as if
		// it belonged to this one
		setShowInfo(null);
		setInfoImdbId(null);
		setRedirectPath(null);
		setIsLoading(true);
		setErrorMessage('');

		const fetchShowInfo = async () => {
			try {
				const response = await axiosWithRetry.get(`/api/info/show?imdbid=${id}`);
				// An episode's IMDb id filed as a show's: the series it belongs to
				// has every season, this id only the ones its providers agree on.
				const seriesImdbId = response.data?.series_imdbid;
				if (typeof seriesImdbId === 'string' && seriesImdbId !== id) {
					setRedirectPath(`/show/${seriesImdbId}/1`);
					return;
				}
				// A film's id: its releases and its page are the movie route's.
				if (response.data?.is_movie === true) {
					setRedirectPath(`/movie/${id}`);
					return;
				}
				setShowInfo(response.data);
				setInfoImdbId(id);
			} catch (error) {
				console.error('Error fetching show info:', error);
				setErrorMessage('Failed to fetch show information');
			} finally {
				setIsLoading(false);
			}
		};

		fetchShowInfo();
	}, [imdbid]);

	useEffect(() => {
		if (redirectPath) router.replace(redirectPath);
	}, [redirectPath, router]);

	// Redirect away from seasons this show doesn't have
	useEffect(() => {
		if (!showInfo || !seasonNum || infoImdbId !== imdbid) return;
		const requestedSeason = parseInt(seasonNum as string, 10);
		if (
			isNaN(requestedSeason) ||
			requestedSeason > showInfo.season_count ||
			(requestedSeason === 0 && !showInfo.has_specials) ||
			requestedSeason < 0
		) {
			router.push(`/show/${imdbid}/1`);
		}
	}, [showInfo, infoImdbId, seasonNum, imdbid, router]);

	// Another show's releases go at once, not when this one's info is in
	useEffect(() => {
		searchRun.current++;
		searchedFor.current = null;
		setSearchResults([]);
		setLanguagesAsked(false);
		setSourceStates({});
	}, [imdbid]);

	useEffect(() => {
		// The Usenet tab searches on its own and never shows the torrents.
		if (
			!imdbid ||
			!seasonNum ||
			infoImdbId !== imdbid ||
			!torrentsTab ||
			opensOnUsenet(router.query)
		)
			return;
		const parsedSeason = parseInt(seasonNum as string, 10);
		if (isNaN(parsedSeason)) return;

		// Back from the Usenet tab, which keeps the page mounted
		const season = `${imdbid}:${parsedSeason}:${storedTorrentsFilter}`;
		if (searchedFor.current === season) return;
		searchedFor.current = season;
		// What the last season's search still brings is not this one's
		searchRun.current++;

		// Clear previous results and query input when the show or season changes
		setSearchResults([]);
		setSourceStates({});
		setQuery(storedTorrentsFilter);
		setCurrentPage(0);
		setHasMoreResults(true);
		// Now, not once the read below starts: the chip effect runs in this same
		// commit and must not read the new season's chip a second time.
		dmmReadsRef.current = new Map([
			[
				dmmReadKey(isSponsor ? episodeFilter : null, animeLinks.length > 0),
				{ page: 0, hasMore: true },
			],
		]);
		setSearchState('loading');

		const initializeData = async () => {
			await torrentDB.initializeDB();
			await Promise.all([
				fetchData(imdbid as string, parsedSeason, 0),
				fetchHashAndProgress(),
			]);
		};

		initializeData();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [imdbid, seasonNum, infoImdbId, storedTorrentsFilter, torrentsTab]);

	// A chip not read yet reads DMM's first page for that chip into the list, so
	// it shows its episode's largest releases, not the few the season's first
	// page happened to hold. So does the anime lookup answering after the first
	// read, which read fansub names as another season's. Only once the running
	// search is done, since a read resets the source states it reports; clicks
	// made meanwhile end in one read, for the chip picked last.
	const readsAsAnime = animeLinks.length > 0;
	useEffect(() => {
		// Paging by episode is a sponsor perk; for everyone else a chip filters
		// the rows already loaded, as it always did.
		if (!isSponsor) return;
		if (!imdbid || !seasonNum || !torrentsTab || searchState !== 'loaded') return;
		const parsedSeason = parseInt(seasonNum as string, 10);
		if (isNaN(parsedSeason)) return;
		const read = dmmReadsRef.current.get(dmmReadKey(episodeFilter, readsAsAnime));
		if (read) {
			setCurrentPage(read.page);
			setHasMoreResults(read.hasMore);
			return;
		}
		setCurrentPage(0);
		setHasMoreResults(true);
		fetchData(imdbid as string, parsedSeason, 0, { append: true });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [episodeFilter, readsAsAnime, isSponsor, searchState, imdbid, seasonNum, torrentsTab]);

	// Apply season prefilter when the season loads. Keyed on show + season so it
	// reapplies when switching to another show at the same season number.
	const hasAppliedSeasonFilter = useRef<string | null>(null);
	useEffect(() => {
		if (!showSeasonFilter || !seasonNum || infoImdbId !== imdbid) return;
		const sn = Array.isArray(seasonNum) ? seasonNum[0] : seasonNum;
		if (!sn) return;
		const filterKey = `${infoImdbId}:${sn}`;
		if (hasAppliedSeasonFilter.current === filterKey) return;
		const seasonNumParsed = parseInt(sn, 10);
		if (isNaN(seasonNumParsed)) return;
		hasAppliedSeasonFilter.current = filterKey;
		const seasonPattern = buildSeasonRegex(seasonNumParsed);
		setQuery((prev) => (prev ? `${prev} ${seasonPattern}` : seasonPattern));
	}, [showSeasonFilter, seasonNum, infoImdbId, imdbid]);

	useEffect(() => {
		return () => {
			isMounted.current = false;
		};
	}, []);

	/**
	 * Reads one page of results. Page 0 starts the search over: it clears the
	 * list and asks the external sources too. `append` reads DMM alone into the
	 * list as it stands, as "Show More Results" and a new episode chip do.
	 */
	async function fetchData(
		imdbId: string,
		seasonNum: number,
		page: number = 0,
		{ append = false }: { append?: boolean } = {}
	) {
		const firstLoad = page === 0 && !append;
		// DMM pages the season by this chip (seasonPaging), so its first page holds
		// the chip's largest releases rather than the season's.
		// Only a sponsor's reads go by chip; the server checks the token too.
		const dmmEpisodeFilter = isSponsor ? episodeFilter : null;
		const readKey = dmmReadKey(dmmEpisodeFilter, isAnimeShow);
		const recordRead = (hasMore: boolean) =>
			dmmReadsRef.current.set(readKey, { page, hasMore });
		recordRead(true);
		// The search token is minted by the server now, so obtaining it can fail
		// where the old client-side computation could not. This is the first await in
		// the function and `initializeData` does not catch, so an unguarded rejection
		// escapes as an unhandled promise and leaves the page blank — no results, no
		// spinner, no message. Surface it the way a failed search is surfaced instead.
		if (firstLoad) searchRun.current++;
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
			setErrorMessage('There was an error searching for the query. Please try again later.');
			// A failed read counts as read: forgetting it would have the chip effect
			// read again on every failure. Reloading the page tries again.
			recordRead(false);
			setSearchState('loaded');
			setHasMoreResults(false);
			return;
		}
		if (!isCurrent()) return;
		if (firstLoad) {
			setSearchResults([]);
		}
		setErrorMessage('');
		setSearchState('loading');
		// Newly fetched results have no tracker stats yet
		hasLoadedTrackerStats.current = false;

		// External addons only run on the first page; "Show More Results" is DMM only
		const enabledSources = firstLoad ? getEnabledSources() : [];
		setSourceStates(initSourceStates(enabledSources));

		// Track completion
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
			setSearchResults((prev) => sortPacks([...prev]));
			setSearchCompleted(true);
		};

		const titleStartsWithYear = showInfo ? /^\d{4}\b/.test(showInfo.title) : false;

		// Counted once per source, never per episode batch - an external source
		// streams in many batches, and counting those overran totalSources and
		// completed the search while results were still arriving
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

		// Helper to process results from any source
		const processSourceResults = async (sourceResults: SearchResult[], sourceName: string) => {
			if (!isCurrent()) return;

			let hashesToCheck: string[] = [];
			let addedCount = 0;

			flushSync(() => {
				setSearchResults((prevResults) => {
					// An addon lists a pack once per file it holds, so one answer can
					// name a hash many times. Rows are keyed by hash: a hash held twice
					// left its cards on screen after the filter hid them.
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
					const sorted = [...rows, ...sortPacks(newUniqueResults)];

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
			const dmmPromise = axiosWithRetry.get<SearchApiResponse>(
				`/api/torrents/tv?imdbId=${imdbId}&seasonNum=${seasonNum}&dmmProblemKey=${tokenWithTimestamp}&solution=${tokenHash}&onlyTrusted=${onlyTrustedTorrents}&maxSize=${episodeMaxSize}&page=${page}${
					isSponsor
						? `&${seasonPagingParams(
								showInfo?.season_episode_counts,
								showInfo?.season_count,
								isAnimeShow,
								dmmEpisodeFilter
							)}`
						: ''
				}`,
				...(isSponsor ? [{ headers: sponsorHeaders() }] : [])
			);

			// Start external sources if first page
			if (enabledSources.length > 0) {
				const episodeCount = expectedEpisodeCount || 10;

				// Process each source in parallel
				enabledSources.forEach(async (source) => {
					let failures = 0;
					let slowPairs = 0;
					try {
						let episodeNum = 1;
						let consecutiveEmpty = 0;

						// Keep fetching episodes, 2 at a time
						while (isCurrent() && episodeNum <= episodeCount + 10) {
							// Allow some buffer beyond expected
							const batch = [episodeNum, episodeNum + 1];
							const askedAt = Date.now();
							const failedBefore = failures;
							const batchPromises = batch.map((ep) =>
								fetchEpisodeFromExternalSource(imdbId, seasonNum, ep, source)
							);

							// One episode failing must not cost the season the others
							const batchResults = (await Promise.allSettled(batchPromises)).map(
								(answer) => {
									if (answer.status === 'fulfilled') return answer.value;
									failures++;
									return [];
								}
							);

							if (failures === failedBefore && Date.now() - askedAt > SLOW_ADDON_MS)
								slowPairs++;

							// Process each episode's results immediately
							let allEmpty = true;
							for (let i = 0; i < batchResults.length; i++) {
								const episodeResults = batchResults[i];
								if (episodeResults.length > 0) {
									allEmpty = false;
									// Send results immediately for progressive display
									await processSourceResults(episodeResults, source);
								}
							}

							if (allEmpty) {
								consecutiveEmpty++;
								// Stop if we get 2 consecutive empty batches (4 episodes)
								if (consecutiveEmpty >= 2) {
									break;
								}
							} else {
								consecutiveEmpty = 0;
							}

							episodeNum += 2;

							if (failures + slowPairs >= MAX_ADDON_STRIKES) {
								// Did not finish if it still had episodes of the season to give
								if (episodeNum <= episodeCount) failures++;
								break;
							}

							// Add a small delay to avoid hammering the API
							await delay(100);
						}
					} catch (error) {
						console.error(`Error fetching ${source}:`, error);
						failures++;
					} finally {
						// Source completed
						markSourceComplete(source, failures > 0 ? 'error' : 'done');
					}
				});
			}

			// Process DMM results
			const response = await dmmPromise;
			if (!isCurrent()) return;

			if (response.status !== 200) {
				// 204 carries no results, but DMM still has to count as done or the
				// external sources never complete
				setSearchState(searchStateFromStatusHeader(response.headers.status));
				recordRead(false);
				setHasMoreResults(false);
				markSourceComplete(DMM_SOURCE);
				return;
			}

			const dmmResults = response.data.results || [];
			recordRead(dmmResults.length > 0);
			setHasMoreResults(dmmResults.length > 0);

			// Always process DMM results through processSourceResults for consistency
			const formattedResults = dmmResults.map((r) => ({
				...r,
				rdAvailable: false,
				adAvailable: false,
				tbAvailable: false,
				pmAvailable: false,
				ocAvailable: false,
				noVideos: false,
				files: r.files || [],
			}));
			await processSourceResults(formattedResults, DMM_SOURCE);
			markSourceComplete(DMM_SOURCE);
		} catch (error) {
			console.error(
				'Error fetching torrents:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			if (!isCurrent()) return;
			recordRead(false);
			if ((error as AxiosError).response?.status === 403) {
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
	const chipSeason = typeof seasonNum === 'string' ? Number.parseInt(seasonNum, 10) : NaN;
	const isAnimeShow = animeLinks.length > 0;
	/**
	 * Reads every title once for this season. A new reader, with an empty
	 * cache, only when the season or what it knows about the show changes;
	 * availability updates and new pages reuse the answers already read.
	 */
	const episodeReader = useMemo(() => {
		if (!showInfo || infoImdbId !== imdbid || !Number.isInteger(chipSeason)) return null;
		return createTvEpisodeReader({
			season: chipSeason,
			episodeCounts: showInfo.season_episode_counts ?? {},
			seasonCount: showInfo.season_count,
			anime: isAnimeShow,
		});
	}, [showInfo, infoImdbId, imdbid, chipSeason, isAnimeShow]);

	/**
	 * Whether the user's settings let a row on the page at all. A Real-Debrid
	 * only account hides the names RD refuses by default, and keeps one only
	 * when it can still reach RD through a TorBox or AllDebrid transfer (which
	 * de-infringes the name) - that's where the block matters least and the
	 * Send-to-RD button is the whole point.
	 */
	const shownBySettings = useCallback(
		(r: SearchResult) => {
			if (!hideRdBlockedTorrents || !isRdBlockedFilename(r.title)) return true;
			return (
				!!rdKey &&
				!r.rdAvailable &&
				((!!torboxKey && r.tbAvailable) || (!!adKey && r.adAvailable) || !!r.tbTransferred)
			);
		},
		[hideRdBlockedTorrents, rdKey, torboxKey, adKey]
	);

	/**
	 * Chip counts, over every row the page lists - every source's torrents and
	 * the Usenet rows once loaded - before the text filter, so typing never
	 * changes them. A row the settings hide is not on the page and not counted:
	 * a chip opens as many rows as it says.
	 */
	const episodeSummary = useMemo(() => {
		if (!episodeReader) return null;
		const titles: string[] = [];
		for (const r of searchResults) if (shownBySettings(r)) titles.push(r.title);
		for (const row of currentUsenetRows) titles.push(row.title);
		return summarizeTvEpisodes(titles, episodeReader);
	}, [episodeReader, searchResults, currentUsenetRows, shownBySettings]);

	const usenetRowFilter = useMemo(() => {
		if (episodeFilter === null || !episodeReader) return undefined;
		return (title: string) => matchesTvEpisodeFilter(episodeReader(title), episodeFilter);
	}, [episodeFilter, episodeReader]);

	const setEpisodeFilter = useCallback(
		(filter: TvEpisodeFilter | null) => {
			if (typeof imdbid !== 'string' || typeof seasonNum !== 'string') return;
			const nextQuery: Record<string, string> = { imdbid, seasonNum };
			if (filter !== null) nextQuery.episode = String(filter);
			if (torrentsAsked) nextQuery.tab = 'torrents';
			// Pushed, not replaced, so back and forward step through the chips.
			router.push(
				{ pathname: `/show/[imdbid]/[seasonNum]${tabSuffix}`, query: nextQuery },
				undefined,
				{
					shallow: true,
					scroll: false,
				}
			);
		},
		[imdbid, seasonNum, router, tabSuffix, torrentsAsked]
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
		showAudioFlags || wantAllTracks
	);

	const [includePartial, setIncludePartial] = useState(false);
	const [includeUnknown, setIncludeUnknown] = useState(false);
	const trackScope = useMemo(
		() =>
			episodeReader
				? {
						read: episodeReader,
						filter: episodeFilter,
						seasonSize: showInfo?.season_episode_counts?.[chipSeason] ?? 0,
					}
				: null,
		[episodeReader, episodeFilter, showInfo, chipSeason]
	);
	const subtitleLanguages = useMemo(
		() => subtitleCoverage(searchResults, subtitleFiles, trackScope),
		[searchResults, subtitleFiles, trackScope]
	);
	const audioLanguages = useMemo(
		() =>
			subtitleCoverage(
				searchResults,
				withOriginalAudio(
					searchResults,
					audioProbes(subtitleFiles),
					showInfo?.original_language
				),
				trackScope
			),
		[searchResults, subtitleFiles, showInfo?.original_language, trackScope]
	);

	// What the episode filter leaves. A pack whose tracks for the episode are known
	// stands in for it when filtering by them.
	const episodeResults = useCallback(
		(tracks?: SubtitleLanguageMap) =>
			episodeFilter === null || !episodeReader
				? searchResults
				: searchResults.filter(
						(r) =>
							matchesTvEpisodeFilter(episodeReader(r.title), episodeFilter) ||
							(typeof episodeFilter === 'number' &&
								!!tracks?.has(r.hash.toLowerCase()) &&
								episodeReader(r.title).kind === 'pack')
					),
		[searchResults, episodeFilter, episodeReader]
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
		(q: string) => {
			let results = episodeResults(
				filteringBySubs ? subtitleLanguages : filteringByAudio ? audioLanguages : undefined
			);
			results = quickSearch(
				q,
				results,
				subtitleLanguages,
				includePartial,
				audioLanguages,
				includeUnknown
			);
			if (hideRdBlockedTorrents) results = results.filter(shownBySettings);
			return results;
		},
		[
			episodeResults,
			hideRdBlockedTorrents,
			shownBySettings,
			subtitleLanguages,
			includePartial,
			filteringBySubs,
			filteringByAudio,
			audioLanguages,
			includeUnknown,
		]
	);
	// Only languages of rows the rest of the query leaves, so none of them finds nothing.
	const offeredLanguages = useMemo(() => {
		const offered = (kind: TrackKind, tracks: SubtitleLanguageMap) => {
			const rows = quickSearch(
				withLanguage(query, kind, ''),
				episodeResults(tracks),
				subtitleLanguages,
				includePartial,
				audioLanguages,
				includeUnknown
			);
			return coverageOf(hideRdBlockedTorrents ? rows.filter(shownBySettings) : rows, tracks);
		};
		return {
			audio: offered('audio', audioLanguages),
			subs: offered('subs', subtitleLanguages),
		};
	}, [
		query,
		episodeResults,
		hideRdBlockedTorrents,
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
		return resultsFor(query);
	}, [query, searchResults, resultsFor]);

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

	// Load cached tracker stats from database for uncached torrents
	useEffect(() => {
		async function loadCachedTrackerStats() {
			// Find uncached results that don't have tracker stats yet
			const uncachedResults = searchResults.filter((r) => !isAvailable(r) && !r.trackerStats);

			if (uncachedResults.length === 0) {
				return;
			}

			try {
				// Bulk fetch existing tracker stats from database (no new scraping)
				const hashes = uncachedResults.map((r) => r.hash);
				const trackerStatsArray = await getMultipleTrackerStats(hashes, imdbid as string);

				if (!isMounted.current) return;

				// Update search results with cached tracker stats
				if (trackerStatsArray.length > 0) {
					setSearchResults((prev) => {
						return prev.map((r) => {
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
				// Mark that we've loaded tracker stats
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
	}, [searchState]); // Depend on searchState only

	const handleShowInfo: ShowInfoHandler = (result, dialog) => {
		showInfoForSearchResult({
			result,
			keys: { rdKey, adKey, torboxKey },
			player,
			imdbId: imdbid as string,
			mediaType: 'tv',
			shouldDownloadMagnets,
			...dialog,
		});
	};

	// The cast helpers reject when no episode was cast, with the reason (an RD
	// name refusal or account pause, a provider's own error), so the toast says
	// it and Stremio opens only on a cast that saved something.
	async function castInStremio(loading: string, cast: Promise<void>) {
		try {
			await toast.promise(
				cast,
				{
					loading,
					success: 'Casting succeeded.',
					error: (e) => (e instanceof Error && e.message) || 'Casting failed.',
				},
				castToastOptions
			);
		} catch {
			return;
		}
		// After the await the tap no longer counts as a gesture, and iOS Safari
		// silently blocks window.open; navigating to the deep link still works (#472)
		window.location.href = getStremioDetailUrl(imdbid as string, {
			season: String(seasonNum),
			episode: 1,
		});
	}

	const handleCast = (hash: string, fileIds: string[]) =>
		castInStremio(
			`Casting ${fileIds.length} episodes...`,
			handleCastTvShow(imdbid as string, rdKey!, hash, fileIds)
		);
	const handleCastTorBox = (hash: string, fileIds: string[]) =>
		castInStremio(
			`Casting ${fileIds.length} episodes (TorBox)...`,
			handleCastTvShowTorBox(imdbid as string, torboxKey!, hash, fileIds)
		);
	const handleCastAllDebrid = (hash: string, files: { filename: string }[]) =>
		castInStremio(
			`Casting ${files.length} episodes (AllDebrid)...`,
			handleCastTvShowAllDebrid(imdbid as string, adKey!, hash, files)
		);
	// No file list goes over for Debrid-Link, Offcloud or Premiumize: the server
	// resolves the release and casts every episode in it. Debrid-Link's
	// `POST /seedbox/add` and Offcloud's `cache/info` answer with the whole
	// listing; Premiumize's cache probe reports no files, so this browser could
	// not have built one anyway.
	const handleCastDebridLink = (hash: string) =>
		castInStremio(
			'Casting episodes (Debrid-Link)...',
			handleCastTvShowDebridLink(imdbid as string, debridLinkKey!, hash)
		);
	const handleCastOffcloud = (hash: string) =>
		castInStremio(
			'Casting episodes (Offcloud)...',
			handleCastTvShowOffcloud(imdbid as string, offcloudKey!, hash)
		);
	const handleCastPremiumize = (hash: string) =>
		castInStremio(
			'Casting episodes (Premiumize)...',
			handleCastTvShowPremiumize(imdbid as string, premiumizeKey!, hash)
		);

	// Complete season torrents the service holds: its own availability, and a
	// video count within two of the season's episode count. The instant actions
	// pick for the viewer, so they pass over a release named in Russian, which
	// the list still shows (see isCyrillicLed).
	const getCompleteSeasonTorrents = (entry: (typeof INSTANT_SERVICES)[number]) => {
		const minEpisodes = Math.max(1, expectedEpisodeCount - 2);
		const maxEpisodes = expectedEpisodeCount + 2;
		return filteredResults.filter((result) => {
			if (!result[entry.available] || isCyrillicLed(result.title)) return false;
			return result.videoCount >= minEpisodes && result.videoCount <= maxEpisodes;
		});
	};

	// Single-episode torrents (exactly one video) the service holds.
	const getIndividualEpisodeTorrents = (entry: (typeof INSTANT_SERVICES)[number]) =>
		filteredResults.filter(
			(result) =>
				result[entry.available] && result.videoCount === 1 && !isCyrillicLed(result.title)
		);

	// A TorBox bulk add rereads TorBox's keys once at the end, so a release TorBox
	// filed under another hash shows as held (tbHeldElsewhere). Other services' keys stay.
	async function handleInstantWholeSeason(entry: (typeof INSTANT_SERVICES)[number]) {
		try {
			await instantWholeSeason(entry);
		} finally {
			if (entry.service === 'tb') await refreshTbKeys();
		}
	}

	async function instantWholeSeason(entry: (typeof INSTANT_SERVICES)[number]) {
		const { service, label } = entry;
		const candidates = getCompleteSeasonTorrents(entry);
		if (candidates.length === 0) {
			toast.error('No complete season torrents found.');
			return;
		}

		let attempted = 0;
		let sawPause = false;
		for (const candidate of candidates) {
			// Skip if already in library
			if (`${service}:${candidate.hash}` in hashAndProgress) {
				toast.success(`Season already in your ${label} library.`);
				return;
			}

			// Walking the candidates is a burst of adds like any other.
			if (attempted > 0)
				await delay(service === 'rd' ? RD_BULK_ADD_SPACING_MS : RD_ADD_MIN_SPACING_MS);
			attempted++;
			// Cached only: a release the service does not serve at once is
			// removed again (and, on RD, cleaned out of the availability table).
			// An RD add refused with a 451 its name does not explain has already
			// had its second try, and was not shown to be uncached.
			const wasInstant = await addCached(service, candidate.hash, {
				onPaused: () => {
					sawPause = true;
				},
			});
			if (wasInstant) return;
		}

		toast.error(
			sawPause
				? `${label} refused these releases. If other releases get refused too, wait a few minutes and try again.`
				: 'No truly instant season torrents found. False positives were cleaned up.'
		);
	}

	// A TorBox bulk add rereads TorBox's keys once at the end, so a release TorBox
	// filed under another hash shows as held (tbHeldElsewhere). Other services' keys stay.
	async function handleInstantEveryEpisode(entry: (typeof INSTANT_SERVICES)[number]) {
		try {
			await instantEveryEpisode(entry);
		} finally {
			if (entry.service === 'tb') await refreshTbKeys();
		}
	}

	async function instantEveryEpisode(entry: (typeof INSTANT_SERVICES)[number]) {
		const { service, label } = entry;
		const individualEpisodes = getIndividualEpisodeTorrents(entry);
		if (individualEpisodes.length === 0) {
			toast.error('No individual episode torrents found.');
			return;
		}

		// Extract episode numbers from torrents
		const episodesWithNumbers = individualEpisodes.map((ep) => {
			// Try to extract episode number from title or filename
			let episodeNum = 0;
			const title = ep.title.toLowerCase();

			// Common patterns: S##E##, ##x##, E##, Episode ##
			const patterns = [
				/s\d+e(\d+)/i, // S01E05
				/\d+x(\d+)/i, // 1x05
				/episode\s*(\d+)/i, // Episode 5
				/ep\s*(\d+)/i, // Ep 5
				/e(\d+)/i, // E05
				/\s(\d{1,2})\s/, // isolated numbers
			];

			for (const pattern of patterns) {
				const match = title.match(pattern);
				if (match && match[1]) {
					episodeNum = parseInt(match[1]);
					break;
				}
			}

			// If still no match, check first file in torrent
			if (episodeNum === 0 && ep.files && ep.files.length > 0) {
				const filename = ep.files[0].filename.toLowerCase();
				for (const pattern of patterns) {
					const match = filename.match(pattern);
					if (match && match[1]) {
						episodeNum = parseInt(match[1]);
						break;
					}
				}
			}

			return { ...ep, episodeNum };
		});

		// Sort by episode number (0 will go to the end)
		episodesWithNumbers.sort((a, b) => {
			if (a.episodeNum === 0) return 1;
			if (b.episodeNum === 0) return -1;
			return a.episodeNum - b.episodeNum;
		});

		// Create a map for quick episode lookup
		const episodeMap = new Map<number, (typeof episodesWithNumbers)[0]>();
		episodesWithNumbers.forEach((ep) => {
			if (ep.episodeNum > 0 && !episodeMap.has(ep.episodeNum)) {
				episodeMap.set(ep.episodeNum, ep);
			}
		});

		// Determine the range of episodes to add
		const maxEpisode = Math.max(expectedEpisodeCount, ...Array.from(episodeMap.keys()));
		const summaryGeneration = episodeSummaryGeneration.current;
		const summaryRun = (episodeSummaryRuns.current.get(service) ?? 0) + 1;
		episodeSummaryRuns.current.set(service, summaryRun);

		const toastId = toast.loading(`Checking episodes 1-${maxEpisode}...`);

		let addedCount = 0;
		let skippedCount = 0;
		let notFoundCount = 0;
		let uncachedCount = 0;
		let refusedCount = 0;
		const notFoundEpisodes: number[] = [];
		const pauseStreak = new RdPauseStreak();

		try {
			// Process episodes sequentially from 1 to max
			for (let epNum = 1; epNum <= maxEpisode; epNum++) {
				const episode = episodeMap.get(epNum);

				if (!episode) {
					notFoundCount++;
					notFoundEpisodes.push(epNum);
					toast.error(`Episode ${epNum}: Not found`, { duration: 2000 });
					continue;
				}

				// Check if already in library
				if (`${service}:${episode.hash}` in hashAndProgress) {
					skippedCount++;
					toast(`Episode ${epNum}: Already in library`, { duration: 2000 });
					continue;
				}

				// Update progress toast
				toast.loading(
					`Adding Episode ${epNum} (${addedCount} added, ${skippedCount} skipped, ${notFoundCount + uncachedCount} missing)...`,
					{ id: toastId }
				);

				// Spaced: RD's `addMagnet` sustains about 30 adds a minute per
				// account, and this loop used to run flat out, so a season of
				// any length spent the user's whole add budget partway through
				// and then failed every episode after that.
				if (addedCount + uncachedCount + refusedCount > 0) {
					await delay(service === 'rd' ? RD_BULK_ADD_SPACING_MS : RD_ADD_MIN_SPACING_MS);
				}
				// Cached only, like the button says: a miss is removed again
				// rather than left downloading. An RD add refused with a 451 its
				// name does not explain is the account's pause far more often
				// than the release, so it is tried again once the pause is over
				// (the add itself waits) instead of being called "not cached".
				const outcome = await addThroughRdPause((onPaused) =>
					addCached(service, episode.hash, {
						silent: true,
						onPaused: () => {
							toast.loading(
								`Episode ${epNum}: ${label} refused it for now. Waiting, then trying again...`,
								{ id: toastId }
							);
							onPaused();
						},
					})
				);
				pauseStreak.note(outcome);
				if (outcome === 'added') {
					addedCount++;
					toast.success(`Episode ${epNum}: Added`, { duration: 2000 });
				} else if (outcome === 'paused') {
					refusedCount++;
					toast.error(`Episode ${epNum}: Refused by ${label} for now`, {
						duration: 2000,
					});
					// RD has refused everything for longer than it was ever
					// seen to pause; the rest is better left for later.
					if (pauseStreak.exhausted) break;
				} else {
					uncachedCount++;
					toast.error(`Episode ${epNum}: Not cached`, { duration: 2000 });
				}
			}

			// Final summary
			toast.dismiss(toastId);
			// Finish provider work, but do not resurrect a summary on another page or
			// replace a newer run's summary for the same service.
			if (
				summaryGeneration !== episodeSummaryGeneration.current ||
				summaryRun !== episodeSummaryRuns.current.get(service)
			)
				return;

			const summaryParts = [];
			if (addedCount > 0) summaryParts.push(`${addedCount} added`);
			if (skippedCount > 0) summaryParts.push(`${skippedCount} already in library`);
			if (uncachedCount > 0) summaryParts.push(`${uncachedCount} not cached`);
			if (refusedCount > 0) {
				summaryParts.push(
					`${refusedCount} refused by ${label} for now (try again in a few minutes)`
				);
			}
			if (notFoundCount > 0) {
				summaryParts.push(`${notFoundCount} not found`);
				if (notFoundEpisodes.length <= 5) {
					summaryParts.push(`(Episodes ${notFoundEpisodes.join(', ')})`);
				}
			}

			const summaryMessage = `Episodes 1-${maxEpisode}: ${summaryParts.join(', ')}`;

			const previousSummary = episodeSummaryIds.current.get(service);
			if (previousSummary) toast.dismiss(previousSummary);
			const summaryId = showEpisodeSummary(
				summaryMessage,
				(notFoundCount === 0 && uncachedCount === 0 && refusedCount === 0) || addedCount > 0
			);
			episodeSummaryIds.current.set(service, summaryId);
		} catch (error) {
			toast.error('Failed to add some episodes.', { id: toastId });
			console.error('Error adding episodes:', error);
		}
	}

	if (isLoading) {
		return (
			<div className="dmm-page">
				<PageHeader title="Show" className="mb-3" />
				<p role="status">Loading...</p>
			</div>
		);
	}

	if (!showInfo) {
		return (
			<div className="dmm-page">
				<PageHeader title="Show" className="mb-3" />
				No show information available
			</div>
		);
	}

	const imdbId = (Array.isArray(imdbid) ? imdbid[0] : imdbid) ?? '';
	const seasonId = (Array.isArray(seasonNum) ? seasonNum[0] : seasonNum) ?? '1';
	const selectedSeason = Number.parseInt(seasonId, 10);

	/**
	 * What the All Seasons run did to each season, drawn on the season nav.
	 *
	 * Icons rather than colours: the nav builds its Tailwind classes by string
	 * assembly (`border-${color}-500`), and the build cannot see an assembled
	 * class name, so a state expressed as a colour would render unstyled.
	 */
	const seasonRunIcon = (season: number) => {
		const state: SeasonRunState | undefined = seasonState[season];
		if (!state || state === 'pending') return null;
		if (state === 'running')
			return <Loader2 className="ml-1 h-3 w-3 animate-spin text-cyan-300" />;
		if (state === 'added') return <CheckCircle className="ml-1 h-3 w-3 text-green-400" />;
		if (state === 'held') return <CheckCircle className="ml-1 h-3 w-3 text-gray-400" />;
		if (state === 'gap') return <CircleSlash className="ml-1 h-3 w-3 text-gray-500" />;
		return <X className="ml-1 h-3 w-3 text-red-400" />;
	};

	const seasonRunTitle = (season: number) => {
		const state: SeasonRunState | undefined = seasonState[season];
		if (state === 'running') return 'Adding this season';
		if (state === 'added') return 'Added by the last All Seasons run';
		if (state === 'held') return 'Already in your library';
		if (state === 'gap') return 'Nothing cached for this season';
		if (state === 'failed') return 'Could not be added';
		return undefined;
	};

	// A lone "S1" only repeats the title, so a one-season show without specials has no nav.
	const seasonNavigation = (showInfo.season_count > 1 || showInfo.has_specials) && (
		<div className="flex items-center overflow-x-auto" data-testid="media-header-season-nav">
			{showInfo.has_specials && (
				<Link
					href={`/show/${imdbId}/0${seasonLinkSuffix}`}
					className={`inline-flex items-center border-2 p-1 text-xs border-${selectedSeason === 0 ? 'red' : 'yellow'}-500 bg-${selectedSeason === 0 ? 'red' : 'yellow'}-900/30 text-${selectedSeason === 0 ? 'red' : 'yellow'}-100 hover:bg-${selectedSeason === 0 ? 'red' : 'yellow'}-800/50 mr-2 mb-1 rounded transition-colors`}
				>
					<span className="whitespace-nowrap">Specials</span>
				</Link>
			)}
			{Array.from({ length: showInfo.season_count }, (_, i) => showInfo.season_count - i).map(
				(season, idx) => {
					const color = selectedSeason === season ? 'red' : 'yellow';
					return (
						<Link
							key={idx}
							href={`/show/${imdbId}/${season}${seasonLinkSuffix}`}
							title={seasonRunTitle(season)}
							className={`inline-flex items-center border-2 p-1 text-xs border-${color}-500 bg-${color}-900/30 text-${color}-100 hover:bg-${color}-800/50 mr-2 mb-1 rounded transition-colors`}
						>
							<span className="whitespace-nowrap">
								{seasonLabel(showInfo.season_names?.[season - 1], season)}
							</span>
							{seasonRunIcon(season)}
						</Link>
					);
				}
			)}
		</div>
	);

	const formatAirDate = (dateStr: string) => {
		const date = new Date(dateStr);
		const datePart = new Intl.DateTimeFormat(undefined, {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
		}).format(date);
		const timePart = date.toLocaleTimeString([], {
			hour: '2-digit',
			minute: '2-digit',
		});
		return `${datePart} ${timePart}`;
	};

	const episodeCode = (ep: EpisodeAirInfo) =>
		`S${String(ep.season_number).padStart(2, '0')}E${String(ep.episode_number).padStart(2, '0')}`;

	// Ended, Canceled and an Airing show with nothing scheduled ride after the
	// rating as a few words; a scheduled episode keeps its own chip.
	const statusSuffix = (() => {
		const status = showInfo.status;
		const last = showInfo.last_episode_to_air;
		if (status === 'Ended' || status === 'Canceled') {
			return <span className="text-gray-300"> &middot; {status}</span>;
		}
		if (status === 'Returning Series' && !showInfo.next_episode_to_air) {
			return (
				<span
					className="text-green-200"
					title={last ? `Last aired ${formatAirDate(last.first_aired)}` : undefined}
				>
					{' '}
					&middot; Airing{last ? ` (last ${episodeCode(last)})` : ''}
				</span>
			);
		}
		return null;
	})();

	const airingStatus = (() => {
		const status = showInfo.status;
		const next = showInfo.next_episode_to_air;
		const episodeCount = showInfo.season_episode_counts[selectedSeason] ?? 0;

		const badges: React.ReactNode[] = [];

		if (status === 'In Production' || status === 'Planned' || status === 'Pilot') {
			badges.push(
				<span
					key="status"
					className="inline-flex items-center rounded border border-yellow-500 bg-yellow-900/30 px-2 py-0.5 text-xs text-yellow-100"
				>
					{status === 'Planned' ? 'Upcoming' : 'In Production'}
				</span>
			);
		}

		// Show next episode info
		if (next) {
			badges.push(
				<span
					key="next"
					className="inline-flex items-center rounded border border-cyan-500 bg-cyan-900/30 px-2 py-0.5 text-xs text-cyan-100"
				>
					<Calendar className="mr-1 h-3 w-3" />
					Next: {episodeCode(next)} &middot; {formatAirDate(next.first_aired)}
				</span>
			);
		}

		// Show warning for seasons with no episodes
		if (episodeCount === 0 && selectedSeason > 0) {
			badges.push(
				<span
					key="no-eps"
					className="inline-flex items-center rounded border border-yellow-500 bg-yellow-900/30 px-2 py-0.5 text-xs text-yellow-100"
				>
					No episodes yet for this season
				</span>
			);
		}

		if (badges.length === 0) return null;

		// The AniDB links share the row rather than taking one of their own.
		return (
			<div className="flex flex-wrap items-center gap-2">
				{badges}
				<AnimeEntryLinks entries={animeLinks} />
			</div>
		);
	})();

	const episodeNav = (() => {
		if (!episodeSummary) return null;
		if (searchResults.length === 0 && currentUsenetRows.length === 0) return null;
		const seasonEpisodeCount = showInfo.season_episode_counts?.[selectedSeason] ?? 0;
		// Every episode the season has, so one with no release shows as a 0.
		// A season with no count yet shows the episodes its releases name.
		const numbered = new Set<number>();
		for (let episode = 1; episode <= seasonEpisodeCount; episode++) numbered.add(episode);
		if (seasonEpisodeCount === 0) {
			for (const episode of episodeSummary.episodes.keys()) numbered.add(episode);
		}
		if (typeof episodeFilter === 'number') numbered.add(episodeFilter);

		const next = showInfo.next_episode_to_air;
		const firstUnaired = firstUnairedEpisode(
			selectedSeason,
			next,
			showInfo.last_episode_to_air
		);
		const items: EpisodeChipItem<TvEpisodeFilter>[] = [
			{ filter: null, label: 'All' },
			{
				filter: 'packs',
				label: 'Packs',
				count: episodeSummary.packs,
				empty: episodeSummary.packs === 0,
				title: 'Whole-season packs, and multi-season packs that include this season',
			},
		];
		for (const episode of [...numbered].sort((a, b) => a - b)) {
			const count = episodeSummary.episodes.get(episode) ?? 0;
			const unaired = firstUnaired !== null && episode >= firstUnaired;
			const airsNext =
				next?.season_number === selectedSeason && next.episode_number === episode;
			items.push({
				filter: episode,
				label: String(episode).padStart(2, '0'),
				count,
				empty: count === 0,
				unaired,
				title: airsNext
					? `Airs ${formatAirDate(next.first_aired)}`
					: unaired
						? 'Not aired yet'
						: count === 0
							? 'No releases for this episode yet'
							: undefined,
			});
		}
		if (episodeSummary.other > 0 || episodeFilter === 'other') {
			items.push({
				filter: 'other',
				label: 'Other',
				count: episodeSummary.other,
				empty: episodeSummary.other === 0,
				title: 'Releases whose names place them in no episode of this season',
			});
		}
		return (
			<EpisodeChips<TvEpisodeFilter>
				testId="season-episode-nav"
				items={items}
				selected={episodeFilter}
				onSelect={setEpisodeFilter}
			/>
		);
	})();

	const episodeEmptyMessage =
		episodeFilter === null
			? null
			: episodeFilter === 'packs'
				? query
					? 'No packs match the filter.'
					: 'No packs for this season.'
				: episodeFilter === 'other'
					? query
						? 'Nothing else matches the filter.'
						: 'Every release names an episode of this season or a pack.'
					: query
						? `No releases for episode ${episodeFilter} match the filter.`
						: `No releases for episode ${episodeFilter}.`;

	// Nothing scraped yet: the filter, chips and checks have nothing to work on.
	const noTorrents = searchState === 'loaded' && searchResults.length === 0 && !errorMessage;
	const hasInstantAction = instantServices.some(
		(entry) =>
			getCompleteSeasonTorrents(entry).length > 0 ||
			getIndividualEpisodeTorrents(entry).length > 0
	);
	const finished = showInfo.status === 'Ended' || showInfo.status === 'Canceled';

	const headerActionButtons = (
		<div data-testid="media-header-actions">
			{(rdKey || adKey || torboxKey || premiumizeKey || offcloudKey || debridLinkKey) && (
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
					{multiInstant && (showInfo.season_count > 1 || hasInstantAction) && (
						<span
							role="group"
							aria-label="Service the Instant buttons add to"
							className="mt-0 mr-2 mb-1 inline-flex align-middle text-xs max-sm:m-0"
						>
							{instantServices.map((entry) => {
								const picked = entry === shownInstantServices[0];
								return (
									<button
										key={`pick-${entry.service}`}
										className={`haptic-sm border-2 px-1.5 py-0.5 font-bold transition-colors first:rounded-l last:rounded-r ${picked ? entry.picked : entry.unpicked}`}
										aria-pressed={picked}
										title={`Instant buttons add to ${entry.label}`}
										onClick={() => setPickedInstant(entry.service)}
									>
										{entry.short}
									</button>
								);
							})}
						</span>
					)}
					{shownInstantServices.map(
						(entry) =>
							getCompleteSeasonTorrents(entry).length > 0 && (
								<button
									key={`whole-${entry.service}`}
									className={`haptic-sm mt-0 mr-2 mb-1 rounded border-2 p-1 text-xs transition-colors ${entry.button}`}
									onClick={() => handleInstantWholeSeason(entry)}
									aria-label={
										multiInstant
											? `Instant ${entry.short} (Whole Season)`
											: undefined
									}
								>
									<b className="flex items-center justify-center">
										<Zap className={`mr-1 h-3 w-3 ${entry.icon}`} />
										Instant {multiInstant ? '' : `${entry.short} `}(Whole
										Season)
									</b>
								</button>
							)
					)}
					{shownInstantServices.map(
						(entry) =>
							getIndividualEpisodeTorrents(entry).length > 0 && (
								<button
									key={`every-${entry.service}`}
									className={`haptic-sm mt-0 mr-2 mb-1 rounded border-2 p-1 text-xs transition-colors ${entry.button}`}
									onClick={() => handleInstantEveryEpisode(entry)}
									aria-label={
										multiInstant
											? `Instant ${entry.short} (Every Episode)`
											: undefined
									}
								>
									<b className="flex items-center justify-center">
										<Zap className={`mr-1 h-3 w-3 ${entry.icon}`} />
										Instant {multiInstant ? '' : `${entry.short} `}(Every
										Episode)
									</b>
								</button>
							)
					)}
					{showInfo.season_count > 1 && (isAddingSeasons || isDiscoveringSeasons) && (
						<button
							className="haptic-sm mt-0 mr-2 mb-1 rounded border-2 border-red-500 bg-red-900/30 p-1 text-xs text-red-100 transition-colors hover:bg-red-800/50"
							onClick={stopSeasons}
						>
							<b className="flex items-center justify-center">
								<Square className="mr-1 h-3 w-3 text-red-400" />
								Stop
							</b>
						</button>
					)}
					{/*
					 * Deliberately not gated on this season having a cached pack the
					 * way Whole Season is: that gate reads the rows on screen, and a
					 * show-wide action must not disappear because season one's first
					 * page happens to hold nothing.
					 */}
					{showInfo.season_count > 1 &&
						!isAddingSeasons &&
						shownInstantServices.map((entry) => (
							<button
								key={`all-${entry.service}`}
								className={`haptic-sm mt-0 mr-2 mb-1 rounded border-2 p-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${entry.button}`}
								onClick={() => handleAllSeasons(entry.service)}
								disabled={isDiscoveringSeasons}
								aria-label={
									multiInstant
										? `Instant ${entry.short} (All Seasons)`
										: undefined
								}
							>
								<b className="flex items-center justify-center">
									{isDiscoveringSeasons ? (
										<Loader2
											className={`mr-1 h-3 w-3 animate-spin ${entry.icon}`}
										/>
									) : (
										<Layers className={`mr-1 h-3 w-3 ${entry.icon}`} />
									)}
									Instant {multiInstant ? '' : `${entry.short} `}(All Seasons)
								</b>
							</button>
						))}
					<button
						className="mt-0 mr-2 mb-1 rounded border-2 border-purple-500 bg-purple-900/30 p-1 text-xs text-purple-100 transition-colors hover:bg-purple-800/50"
						onClick={() =>
							window.open(
								getStremioDetailUrl(imdbId, { season: seasonId, episode: 1 })
							)
						}
					>
						<b className="flex items-center justify-center">
							<Sparkles className="mr-1 h-3 w-3 text-purple-500" />
							Stremio
						</b>
					</button>
				</>
			)}
			{/* zurg's acquisition takes no specials, so season 0 offers only the whole show;
			    nor does a finished one-season show need its season wanted apart. */}
			{selectedSeason >= 1 && !(finished && showInfo.season_count === 1) && (
				<WantedButton
					imdbId={imdbId}
					kind="show"
					title={showInfo.title}
					season={selectedSeason}
				/>
			)}
			<WantedButton imdbId={imdbId} kind="show" title={showInfo.title} />
			{onlyShowCached && totalUncachedCount > 0 && (
				<button
					className="haptic-sm mt-0 mr-2 mb-1 rounded border-2 border-blue-500 bg-blue-900/30 p-1 text-xs text-blue-100 transition-colors hover:bg-blue-800/50"
					onClick={() => {
						setOnlyShowCached(false);
					}}
				>
					<CloudOff className="mr-1 h-3 w-3 text-blue-500" />
					Show {totalUncachedCount} uncached
				</button>
			)}
		</div>
	);

	return (
		<div className="min-h-screen max-w-full bg-gray-900 text-gray-100">
			<Head>
				<title>
					Debrid Media Manager - TV Show - {showInfo.title} - Season {seasonNum}
				</title>
			</Head>
			<Toaster position={toasterPosition()} />

			<MediaHeader
				mediaType="tv"
				imdbId={imdbId}
				title={showInfo.title}
				seasonNum={seasonId}
				description={showInfo.description}
				poster={showInfo.poster}
				backdrop={showInfo.backdrop}
				imdbScore={showInfo.imdb_score}
				descLimit={descLimit}
				onDescToggle={() => setDescLimit(0)}
				actionButtons={headerActionButtons}
				scoreSuffix={statusSuffix}
				additionalInfo={
					airingStatus || seasonNavigation || animeLinks.length > 0 ? (
						<>
							{airingStatus}
							{seasonNavigation}
							{!airingStatus && <AnimeEntryLinks entries={animeLinks} />}
						</>
					) : null
				}
				trailer={showInfo.trailer}
			/>

			<ResultsTabs
				basePath={`/show/${imdbId}/${seasonId}`}
				active={resultsTab}
				query={episodeFilter !== null ? { episode: String(episodeFilter) } : undefined}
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
					{episodeNav && <div className="p-2">{episodeNav}</div>}
					<UsenetReleases
						imdbId={imdbId}
						kind="show"
						seasonNum={selectedSeason}
						title={showInfo.title}
						countries={showInfo.origin_country}
						rdKey={rdKey}
						torboxKey={torboxKey}
						onResults={handleUsenetResults}
						rowFilter={usenetRowFilter}
						episodeReader={episodeReader}
					/>
				</>
			)}
			{(resultsTab === 'http' || resultsTab === 'lockers') && (
				<HttpStreams
					key={resultsTab}
					lockers={resultsTab === 'lockers'}
					imdbId={imdbId}
					seasonNum={selectedSeason}
					episodeCount={showInfo.season_episode_counts?.[selectedSeason] ?? 0}
					episode={episodeFilter}
					onEpisode={setEpisodeFilter}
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

					{noTorrents && <NoTorrentsYet basePath={`/show/${imdbId}/${seasonId}`} />}
					{!noTorrents && (
						<SearchControls
							query={query}
							onQueryChange={setQuery}
							mediaType="tv"
							totalCount={filteredResults.length}
							episodeNav={episodeNav}
							{...reporterKeys}
							showMassReportButtons={showMassReportButtons}
							onMassReport={(type) => handleMassReport(type, filteredResults)}
							title={showInfo.title}
							year={seasonNum as string}
							isShow
							filteredCount={filteredResults.filter((r) => isAvailable(r)).length}
							colorScales={getColorScale(expectedEpisodeCount)}
							getQueryForScale={(threshold) =>
								getQueryForEpisodeCount(threshold, expectedEpisodeCount)
							}
							countFor={countFor}
							rowsFor={resultsFor}
							bestMatch={bestMatch.toggle}
							audioLanguages={
								searchResults.length ? offeredLanguages.audio : undefined
							}
							subtitleLanguages={
								searchResults.length ? offeredLanguages.subs : undefined
							}
							onLanguagesOpen={() => setLanguagesAsked(true)}
							checkingLanguages={checkingSubtitles}
						/>
					)}

					{episodeEmptyMessage &&
						searchState === 'loaded' &&
						searchResults.length > 0 &&
						filteredResults.length === 0 && (
							<div
								className="mx-2 my-4 rounded border border-gray-600 bg-gray-800/50 px-4 py-3 text-sm text-gray-300"
								data-testid="season-episode-empty"
							>
								{episodeEmptyMessage}
							</div>
						)}

					{(filteringBySubs || filteringByAudio) && searchResults.length > 0 && (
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

					<TvSearchResults
						filteredResults={filteredResults}
						searchResults={searchResults}
						subtitleLanguages={
							showSubtitleFlags || filteringBySubs ? subtitleLanguages : undefined
						}
						audioLanguages={
							showAudioFlags || filteringByAudio ? audioLanguages : undefined
						}
						expectedEpisodeCount={expectedEpisodeCount}
						seasonEpisodes={seasonEpisodes}
						onlyShowCached={onlyShowCached}
						episodeMaxSize={episodeMaxSize}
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
						handleCastPremiumize={premiumizeKey ? handleCastPremiumize : undefined}
						handleCastOffcloud={offcloudKey ? handleCastOffcloud : undefined}
						handleCastDebridLink={debridLinkKey ? handleCastDebridLink : undefined}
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

					{searchResults.length > 0 && searchState === 'loaded' && hasMoreResults && (
						<button
							className="haptic my-4 w-full rounded border-2 border-gray-500 bg-gray-800/30 px-4 py-2 font-medium text-gray-100 shadow-md transition-colors duration-200 hover:bg-gray-700/50 hover:shadow-lg"
							onClick={() => {
								setCurrentPage((prev) => prev + 1);
								fetchData(
									imdbid as string,
									parseInt(seasonNum as string),
									currentPage + 1,
									{ append: true }
								);
							}}
						>
							Show More Results
						</button>
					)}
				</>
			)}
		</div>
	);
};

export default withAuth(TvSearch);
