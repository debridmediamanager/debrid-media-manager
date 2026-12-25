import ProgramWarning from '@/components/ProgramWarning';
import SubtitleFlags, { AudioFlags } from '@/components/SubtitleFlags';
import type { DebridService } from '@/hooks/useAvailabilityCheck';
import { FileData, SearchResult } from '@/services/mediasearch';
import { getLocalStorageBoolean } from '@/utils/browserStorage';
import { oneFilePerEpisode, showEpisodeOf } from '@/utils/castLibraryPlan';
import { downloadMagnetFile } from '@/utils/downloadMagnet';
import { getEpisodeCountClass, getEpisodeCountLabel } from '@/utils/episodeUtils';
import { providerColors } from '@/utils/providerColors';
import { reporterIdFor } from '@/utils/reporterId';
import { borderColor, episodeSize, fileSize, isAvailable, totalFileSize } from '@/utils/results';
import type { SubtitleLanguageMap } from '@/utils/subtitleCoverage';
import { TB_HELD_ELSEWHERE_TITLE } from '@/utils/tbHeldElsewhere';
import {
	getBiggestVideoFile,
	openWatch,
	pickWatchService,
	WATCH_SERVICE_LABEL,
} from '@/utils/watchService';
import {
	Cast,
	Eye as EyeIcon,
	Folder,
	HandHeart,
	Link2,
	Loader2,
	Search as SearchIcon,
	Send,
	X,
	Zap,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ProviderAdd, ProviderCheck, TorBoxActions, useCacheClock } from './CacheAction';
import ReportButton from './ReportButton';

type TvSearchResultsProps = {
	filteredResults: SearchResult[];
	/** Embedded subtitle languages by lowercase hash; a missing hash is unknown. */
	subtitleLanguages?: SubtitleLanguageMap;
	audioLanguages?: SubtitleLanguageMap;
	expectedEpisodeCount: number;
	// How many episodes a pack holds, 0 when unknown (see packEpisodes and episodeSize).
	seasonEpisodes?: number | ((result: SearchResult) => number);
	onlyShowCached: boolean;
	episodeMaxSize: string;
	rdKey: string | null;
	adKey: string | null;
	torboxKey?: string | null;
	premiumizeKey?: string | null;
	offcloudKey?: string | null;
	/**
	 * Debrid-Link's OAuth token or pasted API token.
	 *
	 * Debrid-Link's cache answer comes from `dlAvailable`, set by what DMM has
	 * recorded and by a Check DL the user pressed. The probe is a bare-hash add
	 * and therefore mutates, so it is not run across the page the way
	 * Premiumize's and Offcloud's read-only probes are.
	 */
	debridLinkKey?: string | null;
	player: string;
	hashAndProgress: Record<string, number>;
	/**
	 * Hashes TorBox holds only under another hash: shown as held, never removable
	 * here. Required, and a TorBox remove button shows only when it is given, so
	 * no page can show such a card with one.
	 */
	tbHeldElsewhere: ReadonlySet<string>;
	handleShowInfo: (result: SearchResult) => void;
	/**
	 * Absent on the anime page: Stremio casts are keyed by IMDb season and
	 * episode, which an absolutely numbered AniDB entry does not have.
	 */
	handleCast?: (hash: string, fileIds: string[]) => Promise<void>;
	handleCastTorBox?: (hash: string, fileIds: string[]) => Promise<void>;
	handleCastAllDebrid?: (hash: string, files: { filename: string }[]) => Promise<void>;
	handleCastPremiumize?: (hash: string) => Promise<void>;
	handleCastOffcloud?: (hash: string) => Promise<void>;
	handleCastDebridLink?: (hash: string) => Promise<void>;
	handleCopyMagnet: (hash: string) => void;
	checkServiceAvailability: (
		result: SearchResult,
		servicesToCheck?: DebridService[]
	) => Promise<void>;
	addRd: (hash: string) => Promise<void>;
	addAd: (hash: string) => Promise<void>;
	addTb: (hash: string, opts?: { onlyIfCached?: boolean }) => Promise<void>;
	addPm: (hash: string) => Promise<void>;
	addOc: (hash: string) => Promise<void>;
	addDl?: (hash: string) => Promise<void>;
	sendTbToRd?: (hash: string) => Promise<void>;
	/**
	 * File a request for a release this account cannot fetch on its own.
	 *
	 * Absent unless the page decided the user has only Real-Debrid — the
	 * uploader needs a TorBox key for the source side, so a user
	 * holding neither has no way to start a transfer themselves.
	 */
	requestContent?: (result: SearchResult) => Promise<void>;
	deleteRd: (hash: string) => Promise<void>;
	deleteAd: (hash: string) => Promise<void>;
	deleteTb: (hash: string) => Promise<void>;
	deletePm: (hash: string) => Promise<void>;
	deleteOc: (hash: string) => Promise<void>;
	deleteDl?: (hash: string) => Promise<void>;
	/** put.io's OAuth token. put.io has no cache check, so it gets add and remove only. */
	putioKey?: string | null;
	addPt?: (hash: string) => Promise<void>;
	deletePt?: (hash: string) => Promise<void>;
	imdbId?: string;
	isHashServiceChecking: (hash: string, service: DebridService) => boolean;
};

const TvSearchResults: React.FC<TvSearchResultsProps> = ({
	filteredResults,
	audioLanguages,
	subtitleLanguages,
	expectedEpisodeCount,
	seasonEpisodes = 0,
	onlyShowCached,
	episodeMaxSize,
	rdKey,
	adKey,
	torboxKey,
	premiumizeKey,
	offcloudKey,
	debridLinkKey,
	player,
	hashAndProgress,
	tbHeldElsewhere,
	handleShowInfo,
	handleCast,
	handleCastTorBox,
	handleCastAllDebrid,
	handleCastPremiumize,
	handleCastOffcloud,
	handleCastDebridLink,
	handleCopyMagnet,
	checkServiceAvailability,
	addRd,
	addAd,
	addTb,
	addPm,
	addOc,
	addDl,
	sendTbToRd,
	requestContent,
	deleteRd,
	deleteAd,
	deleteTb,
	deletePm,
	deleteOc,
	deleteDl,
	putioKey,
	addPt,
	deletePt,
	imdbId,
	isHashServiceChecking,
}) => {
	const episodesOf = typeof seasonEpisodes === 'number' ? () => seasonEpisodes : seasonEpisodes;
	const now = useCacheClock();
	const reporter = reporterIdFor({
		rdKey,
		adKey,
		torboxKey,
		premiumizeKey,
		offcloudKey,
		debridLinkKey,
	});
	const [loadingHashes, setLoadingHashes] = useState<Set<string>>(new Set());
	// Read at render, like the page's other settings: the add reads it again at click time.
	const tbCacheOnly = getLocalStorageBoolean('settings:tbCacheOnly', false);
	const [sendingToRdHashes, setSendingToRdHashes] = useState<Set<string>>(new Set());
	const [castingHashes, setCastingHashes] = useState<Set<string>>(new Set());
	const [castingTbHashes, setCastingTbHashes] = useState<Set<string>>(new Set());
	const [castingAdHashes, setCastingAdHashes] = useState<Set<string>>(new Set());
	const [castingPmHashes, setCastingPmHashes] = useState<Set<string>>(new Set());
	const [castingOcHashes, setCastingOcHashes] = useState<Set<string>>(new Set());
	const [castingDlHashes, setCastingDlHashes] = useState<Set<string>>(new Set());
	const [watchingHashes, setWatchingHashes] = useState<Set<string>>(new Set());
	const [requestingHashes, setRequestingHashes] = useState<Set<string>>(new Set());
	const [downloadMagnets, setDownloadMagnets] = useState(false);

	useEffect(() => {
		const shouldDownloadMagnets =
			window.localStorage.getItem('settings:downloadMagnets') === 'true';
		setDownloadMagnets(shouldDownloadMagnets);
	}, []);

	const isDownloading = (service: string, hash: string) =>
		`${service}:${hash}` in hashAndProgress && hashAndProgress[`${service}:${hash}`] < 100;
	const isDownloaded = (service: string, hash: string) =>
		`${service}:${hash}` in hashAndProgress && hashAndProgress[`${service}:${hash}`] === 100;
	const inLibrary = (service: string, hash: string) => `${service}:${hash}` in hashAndProgress;
	const notInLibrary = (service: string, hash: string) =>
		!(`${service}:${hash}` in hashAndProgress);

	const handleAddRd = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await addRd(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleAddAd = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await addAd(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleRequest = async (result: SearchResult) => {
		if (!requestContent || requestingHashes.has(result.hash)) return;
		setRequestingHashes((prev) => new Set(prev).add(result.hash));
		try {
			await requestContent(result);
		} finally {
			setRequestingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(result.hash);
				return newSet;
			});
		}
	};

	const handleDeleteRd = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await deleteRd(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleDeleteAd = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await deleteAd(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const runSendToRd = async (hash: string, fn?: (hash: string) => Promise<void>) => {
		if (!fn || sendingToRdHashes.has(hash)) return;
		setSendingToRdHashes((prev) => new Set(prev).add(hash));
		try {
			await fn(hash);
		} finally {
			setSendingToRdHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};
	const handleSendTbToRd = (hash: string) => runSendToRd(hash, sendTbToRd);

	const handleCastWithLoading = async (hash: string, fileIds: string[]) => {
		if (!handleCast || castingHashes.has(hash)) return;
		setCastingHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCast(hash, fileIds);
		} finally {
			setCastingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleCastTorBoxWithLoading = async (hash: string, fileIds: string[]) => {
		if (!handleCastTorBox || castingTbHashes.has(hash)) return;
		setCastingTbHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCastTorBox(hash, fileIds);
		} finally {
			setCastingTbHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleCastAllDebridWithLoading = async (hash: string, files: { filename: string }[]) => {
		if (!handleCastAllDebrid || castingAdHashes.has(hash)) return;
		setCastingAdHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCastAllDebrid(hash, files);
		} finally {
			setCastingAdHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleCastPremiumizeWithLoading = async (hash: string) => {
		if (!handleCastPremiumize || castingPmHashes.has(hash)) return;
		setCastingPmHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCastPremiumize(hash);
		} finally {
			setCastingPmHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleCastOffcloudWithLoading = async (hash: string) => {
		if (!handleCastOffcloud || castingOcHashes.has(hash)) return;
		setCastingOcHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCastOffcloud(hash);
		} finally {
			setCastingOcHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleCastDebridLinkWithLoading = async (hash: string) => {
		if (!handleCastDebridLink || castingDlHashes.has(hash)) return;
		setCastingDlHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCastDebridLink(hash);
		} finally {
			setCastingDlHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleMagnetAction = (hash: string) => {
		if (downloadMagnets) {
			downloadMagnetFile(hash);
		} else {
			handleCopyMagnet(hash);
		}
	};

	const EpisodeCountDisplay = ({
		result,
		videoCount,
	}: {
		result: SearchResult;
		videoCount: number;
	}) => (
		<button
			type="button"
			className={`haptic-sm inline-flex min-h-6 items-center rounded px-1.5 align-middle hover:bg-gray-700 ${getEpisodeCountClass(videoCount, expectedEpisodeCount, true)}`}
			onClick={() => handleShowInfo(result)}
		>
			<Folder className="mr-1 h-4 w-4" />
			{getEpisodeCountLabel(videoCount, expectedEpisodeCount)}
		</button>
	);

	const handleWatch = async (result: SearchResult) => {
		// The render-time and click-time service picks are two separate calls, and
		// both need every key: leaving one out of the second silently does nothing
		// on click, which is exactly what happened to Premiumize in 91aad488.
		const service = pickWatchService(result, {
			rdKey,
			adKey,
			torboxKey,
			premiumizeKey,
			offcloudKey,
		});
		if (!service) return;
		const biggest = getBiggestVideoFile(result);
		setWatchingHashes((prev) => new Set(prev).add(result.hash));
		try {
			await openWatch({
				service,
				player,
				hash: result.hash,
				keys: { rdKey, adKey, torboxKey, premiumizeKey, offcloudKey, debridLinkKey },
				fileName: biggest?.filename,
				fileId: biggest?.fileId,
				adInLibrary: inLibrary('ad', result.hash),
			});
		} finally {
			setWatchingHashes((prev) => {
				const next = new Set(prev);
				next.delete(result.hash);
				return next;
			});
		}
	};

	/**
	 * Watch through Debrid-Link, which `pickWatchService` can never choose.
	 *
	 * That is not an oversight: choosing needs an availability flag and
	 * Debrid-Link has no cache probe to set one from. Its watch button is offered
	 * on rows the user has already added instead, where the torrent is known to
	 * be in the account and the resolve is a re-add that returns the same id.
	 */
	const handleWatchDl = async (result: SearchResult) => {
		if (!debridLinkKey) return;
		const biggest = getBiggestVideoFile(result);
		setWatchingHashes((prev) => new Set(prev).add(result.hash));
		try {
			await openWatch({
				service: 'dl',
				player,
				hash: result.hash,
				keys: { rdKey, adKey, torboxKey, premiumizeKey, offcloudKey, debridLinkKey },
				fileName: biggest?.filename,
				fileId: biggest?.fileId,
			});
		} finally {
			setWatchingHashes((prev) => {
				const next = new Set(prev);
				next.delete(result.hash);
				return next;
			});
		}
	};

	return (
		<div className="result-grid mx-1 my-1 grid gap-2">
			{filteredResults && filteredResults.length > 0
				? filteredResults.map((r: SearchResult) => {
						const downloaded =
							isDownloaded('rd', r.hash) ||
							isDownloaded('ad', r.hash) ||
							isDownloaded('tb', r.hash) ||
							isDownloaded('pm', r.hash) ||
							isDownloaded('oc', r.hash) ||
							isDownloaded('dl', r.hash) ||
							isDownloaded('pt', r.hash);
						const downloading =
							isDownloading('rd', r.hash) ||
							isDownloading('ad', r.hash) ||
							isDownloading('tb', r.hash) ||
							isDownloading('pm', r.hash) ||
							isDownloading('oc', r.hash) ||
							// Debrid-Link contributes to the library state but never
							// to the availability flags beside it - it has no cache
							// probe to set one.
							isDownloading('dl', r.hash) ||
							isDownloading('pt', r.hash);
						const inYourLibrary = downloaded || downloading;

						if (onlyShowCached && !isAvailable(r) && !inYourLibrary) return null;
						if (
							episodeMaxSize !== '0' &&
							(r.medianFileSize
								? episodeSize(r, episodesOf(r))
								: (r.medianFileSize ?? r.fileSize)) >
								parseFloat(episodeMaxSize) * 1024 &&
							!inYourLibrary
						)
							return null;

						// The files the cast endpoints can key: anything the parser reads an
						// episode from, with season 1 when the name gives none (`6 серия`,
						// `Episode 5`, `Show - 05`). Two regexes for `S01E05` and `1x05` hid
						// the cast buttons on releases that never name a season.
						const episodeFilesOf = (files: FileData[] | undefined) =>
							(files ?? []).filter((f) => showEpisodeOf(f.filename) !== null);
						// One file per episode, the biggest: an Internet Archive torrent
						// holds every episode twice, the upload and the .mp4 the Archive
						// derives from it, and both would land on the episode's cast row.
						const castFilesOf = (files: FileData[] | undefined) =>
							oneFilePerEpisode(
								episodeFilesOf(files),
								(f) => ({ filename: f.filename, size: f.filesize }),
								true
							);
						const castableFiles = castFilesOf(r.files);
						// `r.files` holds whichever availability check answered last, and
						// the four run concurrently. RD file ids and TorBox file ids are
						// different numbering systems, so each cast button reads its own
						// provider's array - see the same reasoning in `pickRdLink`.
						const castableRdFileIds = castFilesOf(r.rdFiles).map((f) => `${f.fileId}`);
						const castableTbFileIds = castFilesOf(r.tbFiles).map((f) => `${f.fileId}`);
						// AllDebrid casts by filename, so it is unaffected by the above.
						const castableAdFiles = castableFiles.map((f) => ({
							filename: f.filename.split('/').pop() || f.filename,
						}));

						const isLoading = loadingHashes.has(r.hash);
						// A completed TB → RD transfer lives under its own hash, so its
						// library and loading state are that hash's, never this row's.
						const transferHash = r.tbTransferredHash;
						const isAddingTransfer = !!transferHash && loadingHashes.has(transferHash);
						const transferInLibrary = !!transferHash && inLibrary('rd', transferHash);
						const isSendingToRd = sendingToRdHashes.has(r.hash);
						const isCasting = castingHashes.has(r.hash);
						const isCastingTb = castingTbHashes.has(r.hash);
						const isRequesting = requestingHashes.has(r.hash);
						const isCastingAd = castingAdHashes.has(r.hash);
						const isCastingPm = castingPmHashes.has(r.hash);
						const isCastingOc = castingOcHashes.has(r.hash);
						const isCastingDl = castingDlHashes.has(r.hash);
						const canRequest =
							requestContent && !r.rdAvailable && notInLibrary('rd', r.hash);
						const isCheckingRd = isHashServiceChecking(r.hash, 'RD');
						const isCheckingAd = isHashServiceChecking(r.hash, 'AD');
						const isCheckingDl = isHashServiceChecking(r.hash, 'DL');
						const watchService = pickWatchService(r, {
							rdKey,
							adKey,
							torboxKey,
							premiumizeKey,
							offcloudKey,
						});
						const isWatching = watchingHashes.has(r.hash);

						return (
							<div
								key={r.hash}
								className={`border-2 border-gray-700 ${borderColor(downloaded, downloading)} ${getEpisodeCountClass(r.videoCount, expectedEpisodeCount, isAvailable(r))} overflow-hidden rounded-lg shadow transition-shadow duration-200 ease-in hover:shadow-lg`}
							>
								<div className="sibling-space-y-2 p-1">
									<h2 className="text-sm leading-tight font-bold [overflow-wrap:anywhere]">
										<AudioFlags
											coverage={audioLanguages?.get(r.hash.toLowerCase())}
										/>
										{r.title}
									</h2>
									<SubtitleFlags
										coverage={subtitleLanguages?.get(r.hash.toLowerCase())}
									/>
									<ProgramWarning program={r.program} />

									{r.videoCount > 0 ? (
										<div className="text-xs text-gray-300">
											<EpisodeCountDisplay
												result={r}
												videoCount={r.videoCount}
											/>
											<span
												className="ml-2"
												title={`Total: ${fileSize(totalFileSize(r))} GB; Median: ${fileSize(episodeSize(r, episodesOf(r)))} GB per episode`}
											>
												{fileSize(totalFileSize(r))} GB
												{r.videoCount > 1 &&
													` · ${fileSize(episodeSize(r, episodesOf(r)))} GB/ep`}
												{r.trackerStats &&
													!isAvailable(r) &&
													(r.trackerStats.seeders > 0 ? (
														<span className="text-green-400">
															{' '}
															• Has seeders
														</span>
													) : (
														<span className="text-red-400">
															{' '}
															• No seeders
														</span>
													))}
											</span>
										</div>
									) : (
										<div
											className="text-xs text-gray-300"
											title={`Total: ${fileSize(totalFileSize(r))} GB`}
										>
											{fileSize(totalFileSize(r))} GB
											{r.trackerStats &&
												!isAvailable(r) &&
												(r.trackerStats.hasActivity ? (
													<span className="text-green-400">
														{' '}
														• Has seeders
													</span>
												) : (
													<span className="text-red-400">
														{' '}
														• No seeders
													</span>
												))}
										</div>
									)}
									<div className="flex flex-wrap items-start gap-1">
										{rdKey && (
											<span
												data-action-group="rd"
												className="inline-flex max-w-full flex-wrap items-center gap-1"
											>
												{/* — RD — */}
												{rdKey && inLibrary('rd', r.hash) && (
													<button
														className="haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50"
														onClick={() => handleDeleteRd(r.hash)}
														disabled={isLoading}
													>
														{isLoading ? (
															<span className="inline-block animate-spin">
																⌛
															</span>
														) : (
															<X className="mr-2 inline h-3 w-3" />
														)}
														{isLoading
															? 'Removing...'
															: `RD (${hashAndProgress[`rd:${r.hash}`] + '%'})`}
													</button>
												)}
												{rdKey && notInLibrary('rd', r.hash) && (
													<ProviderAdd
														service="rd"
														row={r}
														now={now}
														disabled={isLoading}
														onClick={() => handleAddRd(r.hash)}
													/>
												)}
												{rdKey &&
													(torboxKey || adKey) &&
													r.tbTransferred &&
													!r.rdAvailable &&
													(transferHash && !transferInLibrary ? (
														<button
															className="haptic-sm inline rounded border-2 border-indigo-500 bg-indigo-900/30 px-1 text-xs text-indigo-100 transition-colors hover:bg-indigo-800/50"
															onClick={() =>
																handleAddRd(transferHash)
															}
															disabled={isAddingTransfer}
															title="Already in Real-Debrid under a transferred torrent. This row's own name is the one RD blocks, so adding it can only fail — this adds the copy that works."
														>
															{isAddingTransfer ? (
																<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
															) : (
																<Zap className="mr-1 inline h-3 w-3 text-yellow-400" />
															)}
															{isAddingTransfer
																? 'Adding...'
																: 'Instant RD'}
														</button>
													) : (
														<span
															className="px-1 text-xs text-indigo-200"
															title="Already in Real-Debrid via a transfer, and in your library."
														>
															<span className="inline-flex items-center">
																<Send className="mr-1 h-3 w-3" />
																In RD
															</span>
														</span>
													))}
												{handleCast &&
													rdKey &&
													r.rdAvailable &&
													castableRdFileIds.length > 0 && (
														<button
															className="haptic-sm inline rounded border-2 border-green-500 bg-green-900/30 px-1 text-xs text-green-100 transition-colors hover:bg-green-800/50"
															onClick={() =>
																handleCastWithLoading(
																	r.hash,
																	castableRdFileIds
																)
															}
															disabled={isCasting}
														>
															{isCasting ? (
																<>
																	<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																	Casting...
																</>
															) : (
																<>
																	<Cast className="mr-1 inline-block h-3 w-3" />
																	Cast (RD)
																</>
															)}
														</button>
													)}
												{rdKey && !r.rdAvailable && (
													<ProviderCheck
														service="RD"
														checking={isCheckingRd}
														onClick={() =>
															checkServiceAvailability(r, ['RD'])
														}
													/>
												)}
											</span>
										)}
										{adKey && (
											<span
												data-action-group="ad"
												className="inline-flex max-w-full flex-wrap items-center gap-1"
											>
												{/* — AD — */}
												{adKey && inLibrary('ad', r.hash) && (
													<button
														className="haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50"
														onClick={() => handleDeleteAd(r.hash)}
														disabled={isLoading}
													>
														{isLoading ? (
															<span className="inline-block animate-spin">
																⌛
															</span>
														) : (
															<X className="mr-2 inline h-3 w-3" />
														)}
														{isLoading
															? 'Removing...'
															: `AD (${hashAndProgress[`ad:${r.hash}`] + '%'})`}
													</button>
												)}
												{adKey && notInLibrary('ad', r.hash) && (
													<ProviderAdd
														service="ad"
														row={r}
														now={now}
														disabled={isLoading}
														onClick={() => handleAddAd(r.hash)}
													/>
												)}
												{adKey &&
													handleCastAllDebrid &&
													r.adAvailable &&
													castableAdFiles.length > 0 && (
														<button
															className="haptic-sm inline rounded border-2 border-green-500 bg-green-900/30 px-1 text-xs text-green-100 transition-colors hover:bg-green-800/50"
															onClick={() =>
																handleCastAllDebridWithLoading(
																	r.hash,
																	castableAdFiles
																)
															}
															disabled={isCastingAd}
														>
															{isCastingAd ? (
																<>
																	<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																	Casting...
																</>
															) : (
																<>
																	<Cast className="mr-1 inline-block h-3 w-3" />
																	Cast (AD)
																</>
															)}
														</button>
													)}
												{adKey && !r.adAvailable && (
													<ProviderCheck
														service="AD"
														checking={isCheckingAd}
														onClick={() =>
															checkServiceAvailability(r, ['AD'])
														}
													/>
												)}
											</span>
										)}
										{torboxKey && (
											<span
												data-action-group="tb"
												className="inline-flex max-w-full flex-wrap items-center gap-1"
											>
												{/* — TB — */}
												{torboxKey &&
													inLibrary('tb', r.hash) &&
													tbHeldElsewhere &&
													!tbHeldElsewhere.has(r.hash) && (
														<button
															className="haptic-sm inline rounded border-2 border-yellow-500 bg-yellow-900/30 px-1 text-xs text-yellow-100 transition-colors hover:bg-yellow-800/50"
															onClick={() => deleteTb(r.hash)}
															disabled={isLoading}
														>
															{isLoading ? (
																<span className="inline-block animate-spin">
																	⌛
																</span>
															) : (
																<X className="mr-2 inline h-3 w-3" />
															)}
															{isLoading
																? 'Removing...'
																: `TB (${hashAndProgress[`tb:${r.hash}`] + '%'})`}
														</button>
													)}
												{torboxKey &&
													inLibrary('tb', r.hash) &&
													tbHeldElsewhere?.has(r.hash) && (
														<span
															className="inline cursor-default rounded border-2 border-yellow-500/60 bg-yellow-900/20 px-1 text-xs text-yellow-100"
															title={TB_HELD_ELSEWHERE_TITLE}
														>
															{`TB (${hashAndProgress[`tb:${r.hash}`] + '%'})`}
														</span>
													)}
												{torboxKey && notInLibrary('tb', r.hash) && (
													<TorBoxActions
														cacheOnly={tbCacheOnly}
														key={r.hash}
														row={r}
														now={now}
														disabled={isLoading}
														add={addTb}
													/>
												)}
												{rdKey &&
													torboxKey &&
													sendTbToRd &&
													r.tbAvailable &&
													!r.rdAvailable &&
													!r.tbTransferred &&
													notInLibrary('rd', r.hash) && (
														<button
															className="haptic-sm inline rounded border-2 border-indigo-500 bg-indigo-900/30 px-1 text-xs text-indigo-100 transition-colors hover:bg-indigo-800/50"
															onClick={() => handleSendTbToRd(r.hash)}
															disabled={isSendingToRd}
															title="Via DMM · may fetch"
															aria-label={
																isSendingToRd
																	? undefined
																	: 'TB → RD · Via DMM · may fetch'
															}
														>
															{isSendingToRd ? (
																<>
																	<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																	Sending...
																</>
															) : (
																<>
																	<Send className="mr-1 inline-block h-3 w-3" />
																	TB → RD
																</>
															)}
														</button>
													)}
												{torboxKey &&
													handleCastTorBox &&
													r.tbAvailable &&
													castableTbFileIds.length > 0 && (
														<button
															className="haptic-sm inline rounded border-2 border-green-500 bg-green-900/30 px-1 text-xs text-green-100 transition-colors hover:bg-green-800/50"
															onClick={() =>
																handleCastTorBoxWithLoading(
																	r.hash,
																	castableTbFileIds
																)
															}
															disabled={isCastingTb}
														>
															{isCastingTb ? (
																<>
																	<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																	Casting...
																</>
															) : (
																<>
																	<Cast className="mr-1 inline-block h-3 w-3" />
																	Cast (TB)
																</>
															)}
														</button>
													)}
											</span>
										)}
										{premiumizeKey && (
											<span
												data-action-group="pm"
												className="inline-flex max-w-full flex-wrap items-center gap-1"
											>
												{/* — PM — */}
												{premiumizeKey && inLibrary('pm', r.hash) && (
													<button
														className="haptic-sm inline rounded border-2 border-yellow-500 bg-yellow-900/30 px-1 text-xs text-yellow-100 transition-colors hover:bg-yellow-800/50"
														onClick={() => deletePm(r.hash)}
														disabled={isLoading}
													>
														{isLoading ? (
															<span className="inline-block animate-spin">
																⌛
															</span>
														) : (
															<X className="mr-2 inline h-3 w-3" />
														)}
														{isLoading
															? 'Removing...'
															: `PM (${hashAndProgress[`pm:${r.hash}`] + '%'})`}
													</button>
												)}
												{premiumizeKey && notInLibrary('pm', r.hash) && (
													<ProviderAdd
														service="pm"
														row={r}
														now={now}
														disabled={isLoading}
														onClick={() => addPm(r.hash)}
													/>
												)}
												{/* No `castableAdFiles` gate: Premiumize's cache probe
										    returns no file listing, so this browser may know of
										    no episodes at all. The server resolves them. */}
												{premiumizeKey &&
													handleCastPremiumize &&
													r.pmAvailable && (
														<button
															className="haptic-sm inline rounded border-2 border-green-500 bg-green-900/30 px-1 text-xs text-green-100 transition-colors hover:bg-green-800/50"
															onClick={() =>
																handleCastPremiumizeWithLoading(
																	r.hash
																)
															}
															disabled={isCastingPm}
														>
															{isCastingPm ? (
																<>
																	<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																	Casting...
																</>
															) : (
																<>
																	<Cast className="mr-1 inline-block h-3 w-3" />
																	Cast (PM)
																</>
															)}
														</button>
													)}
											</span>
										)}
										{offcloudKey && (
											<span
												data-action-group="oc"
												className="inline-flex max-w-full flex-wrap items-center gap-1"
											>
												{/* — OC —
										    No "Check OC" button on purpose: the
										    page-load sweep already probed every row
										    with the same `/cache` call, so a per-row
										    repeat finds nothing new. Premiumize had
										    one and it was removed in d3d6dd49 for
										    exactly that reason. */}
												{offcloudKey && inLibrary('oc', r.hash) && (
													<button
														className="haptic-sm inline rounded border-2 border-yellow-500 bg-yellow-900/30 px-1 text-xs text-yellow-100 transition-colors hover:bg-yellow-800/50"
														onClick={() => deleteOc(r.hash)}
														disabled={isLoading}
													>
														{isLoading ? (
															<span className="inline-block animate-spin">
																⌛
															</span>
														) : (
															<X className="mr-2 inline h-3 w-3" />
														)}
														{isLoading
															? 'Removing...'
															: `OC (${hashAndProgress[`oc:${r.hash}`] + '%'})`}
													</button>
												)}
												{offcloudKey && notInLibrary('oc', r.hash) && (
													<ProviderAdd
														service="oc"
														row={r}
														now={now}
														disabled={isLoading}
														onClick={() => addOc(r.hash)}
													/>
												)}

												{/* No file-list gate, the same as Premiumize's: the
										    episodes are resolved server-side out of one
										    `cache/info`, so this browser needing to know
										    them first would make Cast (OC) a movies-only
										    button. */}
												{offcloudKey &&
													handleCastOffcloud &&
													r.ocAvailable && (
														<button
															className="haptic-sm inline rounded border-2 border-green-500 bg-green-900/30 px-1 text-xs text-green-100 transition-colors hover:bg-green-800/50"
															onClick={() =>
																handleCastOffcloudWithLoading(
																	r.hash
																)
															}
															disabled={isCastingOc}
														>
															{isCastingOc ? (
																<>
																	<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																	Casting...
																</>
															) : (
																<>
																	<Cast className="mr-1 inline-block h-3 w-3" />
																	Cast (OC)
																</>
															)}
														</button>
													)}
											</span>
										)}
										{debridLinkKey && (
											<span
												data-action-group="dl"
												className="inline-flex max-w-full flex-wrap items-center gap-1"
											>
												{/* — DL —
										    Check DL asks by adding the bare info
										    hash, which Debrid-Link only accepts when
										    it already holds the release. That costs
										    nothing either way, but a hit lands the
										    torrent in the library and is removed
										    again, so it is a button rather than part
										    of the page sweep, like RD's and AD's. The
										    add button below still sends the full
										    magnet, because there the intent really is
										    "download this". */}
												{debridLinkKey && inLibrary('dl', r.hash) && (
													<button
														className="haptic-sm inline rounded border-2 border-yellow-500 bg-yellow-900/30 px-1 text-xs text-yellow-100 transition-colors hover:bg-yellow-800/50"
														onClick={() => deleteDl?.(r.hash)}
														disabled={isLoading}
													>
														{isLoading ? (
															<span className="inline-block animate-spin">
																⌛
															</span>
														) : (
															<X className="mr-2 inline h-3 w-3" />
														)}
														{isLoading
															? 'Removing...'
															: `DL (${hashAndProgress[`dl:${r.hash}`] + '%'})`}
													</button>
												)}
												{debridLinkKey && !r.dlAvailable && (
													<button
														className={`haptic-sm inline rounded border-2 px-1 text-xs transition-colors ${providerColors.dl.button}`}
														onClick={() =>
															checkServiceAvailability(r, ['DL'])
														}
														disabled={isCheckingDl}
														title="Asks Debrid-Link by adding the bare hash, which only works when it already has the release. A hit is removed again straight away."
													>
														{isCheckingDl ? (
															<span className="inline-flex items-center">
																<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																Checking DL...
															</span>
														) : (
															<span className="inline-flex items-center">
																<SearchIcon className="mr-1 h-3 w-3" />
																Check DL
															</span>
														)}
													</button>
												)}
												{debridLinkKey && notInLibrary('dl', r.hash) && (
													<ProviderAdd
														service="dl"
														row={r}
														now={now}
														disabled={isLoading}
														onClick={() => addDl?.(r.hash)}
													/>
												)}
												{/* No file-list gate: the episodes are resolved
										    server-side out of one `seedbox/add`, so this
										    browser needing to know them first would make
										    Cast (DL) a movies-only button. It is gated on
										    `dlAvailable` now that a sweep can set it, so
										    casting never silently starts a download. */}
												{debridLinkKey &&
													handleCastDebridLink &&
													r.dlAvailable && (
														<button
															className="haptic-sm inline rounded border-2 border-green-500 bg-green-900/30 px-1 text-xs text-green-100 transition-colors hover:bg-green-800/50"
															onClick={() =>
																handleCastDebridLinkWithLoading(
																	r.hash
																)
															}
															disabled={isCastingDl}
															title="Debrid-Link holds this — casting is instant"
														>
															{isCastingDl ? (
																<>
																	<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																	Casting...
																</>
															) : (
																<>
																	<Cast className="mr-1 inline-block h-3 w-3" />
																	Cast (DL)
																</>
															)}
														</button>
													)}

												{debridLinkKey &&
													inLibrary('dl', r.hash) &&
													player && (
														<button
															className="haptic-sm inline rounded border-2 border-teal-500 bg-teal-900/30 px-1 text-xs text-teal-100 transition-colors hover:bg-teal-800/50"
															title="Watch via Debrid-Link"
															onClick={() => handleWatchDl(r)}
															disabled={isWatching}
														>
															<>
																{isWatching ? (
																	<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
																) : (
																	<EyeIcon className="mr-1 inline-block h-3 w-3" />
																)}
																Watch (DL)
															</>
														</button>
													)}
											</span>
										)}

										{putioKey && (
											<span
												data-action-group="pt"
												className="inline-flex max-w-full flex-wrap items-center gap-1"
											>
												{/* — PT —
	    put.io has no cache check, so there is no instant badge, cast or
	    watch here: an add always downloads and uses put.io storage. */}
												{inLibrary('pt', r.hash) && (
													<button
														className="haptic-sm inline rounded border-2 border-yellow-500 bg-yellow-900/30 px-1 text-xs text-yellow-100 transition-colors hover:bg-yellow-800/50"
														onClick={() => deletePt?.(r.hash)}
														disabled={isLoading}
													>
														<X className="mr-2 inline h-3 w-3" />
														{`PT (${hashAndProgress[`pt:${r.hash}`] + '%'})`}
													</button>
												)}
												{notInLibrary('pt', r.hash) && (
													<ProviderAdd
														service="pt"
														row={r}
														now={now}
														disabled={isLoading}
														onClick={() => addPt?.(r.hash)}
													/>
												)}
											</span>
										)}

										{watchService && player && (
											<button
												className="haptic-sm inline rounded border-2 border-teal-500 bg-teal-900/30 px-1 text-xs text-teal-100 transition-colors hover:bg-teal-800/50"
												title={`Watch via ${WATCH_SERVICE_LABEL[watchService]}`}
												onClick={() => handleWatch(r)}
												disabled={isWatching}
											>
												<>
													{isWatching ? (
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
													) : (
														<EyeIcon className="mr-1 inline-block h-3 w-3" />
													)}
													Watch
												</>
											</button>
										)}

										{/* — Generic — */}
										<button
											className="haptic-sm inline rounded border-2 border-pink-500 bg-pink-900/30 px-1 text-xs text-pink-100 transition-colors hover:bg-pink-800/50"
											onClick={() => handleMagnetAction(r.hash)}
										>
											<Link2 className="mr-1 inline h-3 w-3" />
											{downloadMagnets ? 'Download' : 'Copy'}
										</button>
										{canRequest && (
											<button
												className="haptic-sm inline rounded border-2 border-cyan-500 bg-cyan-900/30 px-1 text-xs text-cyan-100 transition-colors hover:bg-cyan-800/50"
												onClick={() => handleRequest(r)}
												disabled={isRequesting}
												title="Ask someone with a TorBox account to send this to your Real-Debrid"
											>
												{isRequesting ? (
													<>
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
														Requesting...
													</>
												) : (
													<>
														<HandHeart className="mr-1 inline-block h-3 w-3" />
														Request
													</>
												)}
											</button>
										)}
										{reporter && (
											<ReportButton
												hash={r.hash}
												imdbId={imdbId!}
												userId={reporter}
												isShow={true}
											/>
										)}
									</div>
								</div>
							</div>
						);
					})
				: null}
		</div>
	);
};

export default TvSearchResults;
