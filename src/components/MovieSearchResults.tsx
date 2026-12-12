import SubtitleFlags from '@/components/SubtitleFlags';
import type { DebridService } from '@/hooks/useAvailabilityCheck';
import { SearchResult } from '@/services/mediasearch';
import { getLocalStorageBoolean } from '@/utils/browserStorage';
import { downloadMagnetFile } from '@/utils/downloadMagnet';
import { canReportWith, reporterIdFor } from '@/utils/reporterId';
import {
	addButtonTitle,
	borderColor,
	btnColor,
	btnIcon,
	btnLabel,
	fileSize,
	isAvailable,
	totalFileSize,
} from '@/utils/results';
import type { SubtitleLanguageMap } from '@/utils/subtitleCoverage';
import {
	getBiggestVideoFile,
	openWatch,
	pickWatchService,
	WATCH_SERVICE_LABEL,
} from '@/utils/watchService';
import {
	Cast,
	Download,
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
import ReportButton from './ReportButton';

// A rule between two action groups. Only rendered when the groups on both
// sides of it actually produced buttons, so a single-service user never sees
// a stray line.

/**
 * The three states of an add button, written out in full.
 *
 * Tailwind only keeps class names it can find as literals in the source, so an
 * assembled one (`` `border-${color}-500` ``) is silently dropped from the
 * build. The older service blocks in this file still assemble theirs off
 * `btnColor` and render unstyled because of it - a latent bug, not a pattern to
 * copy.
 */
const addButtonClass = (avail: boolean, noVideos: boolean) =>
	avail
		? 'border-green-500 bg-green-900/30 text-green-100 hover:bg-green-800/50'
		: noVideos
			? 'border-gray-500 bg-gray-900/30 text-gray-100 hover:bg-gray-800/50'
			: 'border-blue-500 bg-blue-900/30 text-blue-100 hover:bg-blue-800/50';

type MovieSearchResultsProps = {
	filteredResults: SearchResult[];
	/** Embedded subtitle languages by lowercase hash; a missing hash is unknown. */
	subtitleLanguages?: SubtitleLanguageMap;
	onlyShowCached: boolean;
	movieMaxSize: string;
	rdKey: string | null;
	adKey: string | null;
	torboxKey: string | null;
	premiumizeKey: string | null;
	offcloudKey: string | null;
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
	handleShowInfo: (result: SearchResult) => void;
	handleCast: (hash: string) => Promise<void>;
	handleCastTorBox?: (hash: string) => Promise<void>;
	handleCastAllDebrid?: (hash: string) => Promise<void>;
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
	addTb: (hash: string) => Promise<void>;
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

const MovieSearchResults = ({
	filteredResults,
	onlyShowCached,
	movieMaxSize,
	rdKey,
	adKey,
	torboxKey,
	premiumizeKey,
	offcloudKey,
	debridLinkKey,
	player,
	hashAndProgress,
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
	subtitleLanguages,
}: MovieSearchResultsProps) => {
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

	const handleAddTb = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await addTb(hash);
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

	const handleDeleteTb = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await deleteTb(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};
	const handleAddPm = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await addPm(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};
	const handleDeletePm = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await deletePm(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};
	const handleAddOc = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await addOc(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};
	const handleDeleteOc = async (hash: string) => {
		if (loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await deleteOc(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};
	// A second click while the first is in flight is harmless upstream anyway -
	// Debrid-Link is idempotent by hash and hands back the same torrent id - so
	// the guard here is only to keep the button from flickering.
	const handleAddDl = async (hash: string) => {
		if (!addDl || loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await addDl(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};
	const handleDeleteDl = async (hash: string) => {
		if (!deleteDl || loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await deleteDl(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleAddPt = async (hash: string) => {
		if (!addPt || loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await addPt(hash);
		} finally {
			setLoadingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};
	const handleDeletePt = async (hash: string) => {
		if (!deletePt || loadingHashes.has(hash)) return;
		setLoadingHashes((prev) => new Set(prev).add(hash));
		try {
			await deletePt(hash);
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

	const handleCastWithLoading = async (hash: string) => {
		if (castingHashes.has(hash)) return;
		setCastingHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCast(hash);
		} finally {
			setCastingHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleCastTorBoxWithLoading = async (hash: string) => {
		if (!handleCastTorBox || castingTbHashes.has(hash)) return;
		setCastingTbHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCastTorBox(hash);
		} finally {
			setCastingTbHashes((prev) => {
				const newSet = new Set(prev);
				newSet.delete(hash);
				return newSet;
			});
		}
	};

	const handleCastAllDebridWithLoading = async (hash: string) => {
		if (!handleCastAllDebrid || castingAdHashes.has(hash)) return;
		setCastingAdHashes((prev) => new Set(prev).add(hash));
		try {
			await handleCastAllDebrid(hash);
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

	const getMovieCountLabel = (videoCount: number) => {
		if (videoCount === 1) return '1 video';
		return `${videoCount} videos`;
	};

	const getMovieCountClass = (videoCount: number, isInstantlyAvailable: boolean) => {
		if (!isInstantlyAvailable) return ''; // No color for unavailable torrents
		if (videoCount === 1) return 'bg-gray-800/30';
		return 'bg-blue-900/30';
	};

	return (
		<div className="mx-1 my-1 grid grid-cols-1 gap-2 overflow-x-auto sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
			{filteredResults.map((r: SearchResult, i: number) => {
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
					isDownloading('dl', r.hash) ||
					isDownloading('pt', r.hash);
				const inYourLibrary = downloaded || downloading;

				if (onlyShowCached && !isAvailable(r) && !inYourLibrary) return null;
				if (
					movieMaxSize !== '0' &&
					(r.biggestFileSize ?? r.fileSize) > parseInt(movieMaxSize) * 1024 &&
					!inYourLibrary
				)
					return null;

				const rdColor = btnColor(r.rdAvailable, r.noVideos || !!r.archiveOnly?.rd);
				const adColor = btnColor(r.adAvailable, r.noVideos || !!r.archiveOnly?.ad);
				const tbColor = btnColor(r.tbAvailable, r.noVideos || !!r.archiveOnly?.tb);
				const pmColor = btnColor(r.pmAvailable, r.noVideos);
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
				const watchService = pickWatchService(r, {
					rdKey,
					adKey,
					torboxKey,
					premiumizeKey,
					offcloudKey,
				});
				const isWatching = watchingHashes.has(r.hash);
				const isCastingAd = castingAdHashes.has(r.hash);
				const isCastingPm = castingPmHashes.has(r.hash);
				const isCastingOc = castingOcHashes.has(r.hash);
				const isCastingDl = castingDlHashes.has(r.hash);
				const isCheckingRd = isHashServiceChecking(r.hash, 'RD');
				const isCheckingAd = isHashServiceChecking(r.hash, 'AD');
				const isCheckingDl = isHashServiceChecking(r.hash, 'DL');

				return (
					<div
						key={i}
						className={`border-2 border-gray-700 ${borderColor(downloaded, downloading)} ${getMovieCountClass(r.videoCount, isAvailable(r))} overflow-hidden rounded-lg shadow transition-shadow duration-200 ease-in hover:shadow-lg`}
					>
						<div className="sibling-space-y-2 p-1">
							<h2 className="text-sm leading-tight font-bold [overflow-wrap:anywhere]">
								{r.title}
							</h2>
							<SubtitleFlags
								coverage={subtitleLanguages?.get(r.hash.toLowerCase())}
							/>

							{r.videoCount > 0 ? (
								<div className="text-xs text-gray-300">
									<span
										className="haptic-sm inline-flex cursor-pointer items-center rounded bg-black/50 px-2 py-1 hover:bg-black/75"
										onClick={() => handleShowInfo(r)}
										title={
											r.videoCount === 1
												? 'Single: one video file'
												: `With extras: ${r.videoCount} video files`
										}
									>
										<Folder className="mr-1 h-4 w-4" />
										{getMovieCountLabel(r.videoCount)}
									</span>
									{r.videoCount > 1 ? (
										<span
											className="ml-2"
											title={`Total: ${fileSize(totalFileSize(r))} GB; Biggest: ${fileSize(r.biggestFileSize)} GB`}
										>
											{fileSize(r.biggestFileSize)} of{' '}
											{fileSize(totalFileSize(r))} GB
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
									) : (
										<span
											className="ml-2"
											title={`Total: ${fileSize(totalFileSize(r))} GB`}
										>
											{fileSize(totalFileSize(r))} GB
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
									)}
								</div>
							) : (
								<div
									className="text-xs text-gray-300"
									title={`Total: ${fileSize(totalFileSize(r))} GB`}
								>
									{fileSize(totalFileSize(r))} GB
									{r.trackerStats &&
										!isAvailable(r) &&
										(r.trackerStats.seeders > 0 ? (
											<span className="text-green-400"> • Has seeders</span>
										) : (
											<span className="text-red-400"> • No seeders</span>
										))}
								</div>
							)}

							<div className="flex flex-wrap items-center gap-1">
								{rdKey && (
									<span
										data-action-group="rd"
										className="inline-flex max-w-full flex-wrap items-center gap-1"
									>
										{/* — RD — */}
										{rdKey && inLibrary('rd', r.hash) && (
											<button
												className={`haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50 ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleDeleteRd(r.hash)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													<X className="mr-2 inline h-3 w-3" />
												)}
												{isLoading
													? 'Removing...'
													: `RD (${hashAndProgress[`rd:${r.hash}`] + '%'})`}
											</button>
										)}
										{rdKey && notInLibrary('rd', r.hash) && (
											<button
												className={`border-2 border-${rdColor}-500 bg-${rdColor}-900/30 text-${rdColor}-100 hover:bg-${rdColor}-800/50 haptic-sm inline rounded px-1 text-xs transition-colors ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleAddRd(r.hash)}
												title={addButtonTitle('RD', r.rdAvailable)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													btnIcon(r.rdAvailable)
												)}
												{isLoading
													? 'Adding...'
													: btnLabel(
															r.rdAvailable,
															'RD',
															r.archiveOnly?.rd
														)}
											</button>
										)}
										{rdKey &&
											(torboxKey || adKey) &&
											r.tbTransferred &&
											!r.rdAvailable &&
											(transferHash && !transferInLibrary ? (
												<button
													className={`haptic-sm inline rounded border-2 border-indigo-500 bg-indigo-900/30 px-1 text-xs text-indigo-100 transition-colors hover:bg-indigo-800/50 ${isAddingTransfer ? 'cursor-not-allowed opacity-50' : ''}`}
													onClick={() => handleAddRd(transferHash)}
													disabled={isAddingTransfer}
													title="Already in Real-Debrid under a transferred torrent. This row's own name is the one RD blocks, so adding it can only fail — this adds the copy that works."
												>
													{isAddingTransfer ? (
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
													) : (
														<Zap className="mr-1 inline h-3 w-3 text-yellow-400" />
													)}
													{isAddingTransfer ? 'Adding...' : 'Instant RD'}
												</button>
											) : (
												<span
													className="inline rounded border-2 border-indigo-500/50 bg-indigo-900/20 px-1 text-xs text-indigo-300"
													title="Already in Real-Debrid via a transfer, and in your library."
												>
													<span className="inline-flex items-center">
														<Send className="mr-1 h-3 w-3 text-indigo-400" />
														In RD
													</span>
												</span>
											))}
										{rdKey && r.rdAvailable && (
											<button
												className={`haptic-sm inline rounded border-2 border-green-500 bg-green-900/30 px-1 text-xs text-green-100 transition-colors hover:bg-green-800/50 ${isCasting ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleCastWithLoading(r.hash)}
												disabled={isCasting}
											>
												{isCasting ? (
													<>
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
														Casting...
													</>
												) : (
													<span className="inline-flex items-center">
														<Cast className="mr-1 h-3 w-3 text-green-400" />
														Cast (RD)
													</span>
												)}
											</button>
										)}
										{rdKey && !r.rdAvailable && (
											<button
												className={`haptic-sm inline rounded border-2 border-yellow-500 bg-yellow-900/30 px-1 text-xs text-yellow-100 transition-colors hover:bg-yellow-800/50 ${isCheckingRd ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => checkServiceAvailability(r, ['RD'])}
												disabled={isCheckingRd}
											>
												{isCheckingRd ? (
													<>
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
														Checking RD...
													</>
												) : (
													<span className="inline-flex items-center">
														<SearchIcon className="mr-1 h-3 w-3 text-yellow-500" />
														Check RD
													</span>
												)}
											</button>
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
												className={`haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50 ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleDeleteAd(r.hash)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													<X className="mr-2 inline h-3 w-3" />
												)}
												{isLoading
													? 'Removing...'
													: `AD (${hashAndProgress[`ad:${r.hash}`] + '%'})`}
											</button>
										)}
										{adKey && notInLibrary('ad', r.hash) && (
											<button
												className={`border-2 border-${adColor}-500 bg-${adColor}-900/30 text-${adColor}-100 hover:bg-${adColor}-800/50 haptic-sm inline rounded px-1 text-xs transition-colors ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleAddAd(r.hash)}
												title={addButtonTitle('AD', r.adAvailable)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													btnIcon(r.adAvailable)
												)}
												{isLoading
													? 'Adding...'
													: btnLabel(
															r.adAvailable,
															'AD',
															r.archiveOnly?.ad
														)}
											</button>
										)}
										{adKey && handleCastAllDebrid && r.adAvailable && (
											<button
												className={`haptic-sm inline rounded border-2 border-yellow-500 bg-yellow-900/30 px-1 text-xs text-yellow-100 transition-colors hover:bg-yellow-800/50 ${isCastingAd ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() =>
													handleCastAllDebridWithLoading(r.hash)
												}
												disabled={isCastingAd}
											>
												{isCastingAd ? (
													<>
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
														Casting...
													</>
												) : (
													<span className="inline-flex items-center">
														<Cast className="mr-1 h-3 w-3 text-yellow-400" />
														Cast (AD)
													</span>
												)}
											</button>
										)}
										{adKey && !r.adAvailable && (
											<button
												className={`haptic-sm inline rounded border-2 border-orange-500 bg-orange-900/30 px-1 text-xs text-orange-100 transition-colors hover:bg-orange-800/50 ${isCheckingAd ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => checkServiceAvailability(r, ['AD'])}
												disabled={isCheckingAd}
											>
												{isCheckingAd ? (
													<>
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
														Checking AD...
													</>
												) : (
													<span className="inline-flex items-center">
														<SearchIcon className="mr-1 h-3 w-3 text-orange-500" />
														Check AD
													</span>
												)}
											</button>
										)}
									</span>
								)}
								{torboxKey && (
									<span
										data-action-group="tb"
										className="inline-flex max-w-full flex-wrap items-center gap-1"
									>
										{/* — TB — */}
										{torboxKey && inLibrary('tb', r.hash) && (
											<button
												className={`haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50 ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleDeleteTb(r.hash)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													<X className="mr-2 inline h-3 w-3" />
												)}
												{isLoading
													? 'Removing...'
													: `TB (${hashAndProgress[`tb:${r.hash}`] + '%'})`}
											</button>
										)}
										{torboxKey && notInLibrary('tb', r.hash) && (
											<button
												className={`border-2 border-${tbColor}-500 bg-${tbColor}-900/30 text-${tbColor}-100 hover:bg-${tbColor}-800/50 haptic-sm inline rounded px-1 text-xs transition-colors ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleAddTb(r.hash)}
												title={addButtonTitle('TB', r.tbAvailable, {
													cacheOnly: tbCacheOnly,
												})}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													btnIcon(r.tbAvailable)
												)}
												{isLoading
													? 'Adding...'
													: btnLabel(
															r.tbAvailable,
															'TB',
															r.archiveOnly?.tb,
															tbCacheOnly
														)}
											</button>
										)}
										{rdKey &&
											torboxKey &&
											sendTbToRd &&
											r.tbAvailable &&
											!r.rdAvailable &&
											!r.tbTransferred &&
											notInLibrary('rd', r.hash) && (
												<button
													className={`haptic-sm inline rounded border-2 border-indigo-500 bg-indigo-900/30 px-1 text-xs text-indigo-100 transition-colors hover:bg-indigo-800/50 ${isSendingToRd ? 'cursor-not-allowed opacity-50' : ''}`}
													onClick={() => handleSendTbToRd(r.hash)}
													disabled={isSendingToRd}
												>
													{isSendingToRd ? (
														<>
															<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
															Sending...
														</>
													) : (
														<span className="inline-flex items-center">
															<Send className="mr-1 h-3 w-3 text-indigo-400" />
															TB → RD
														</span>
													)}
												</button>
											)}
										{torboxKey && handleCastTorBox && r.tbAvailable && (
											<button
												className={`haptic-sm inline rounded border-2 border-purple-500 bg-purple-900/30 px-1 text-xs text-purple-100 transition-colors hover:bg-purple-800/50 ${isCastingTb ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleCastTorBoxWithLoading(r.hash)}
												disabled={isCastingTb}
											>
												{isCastingTb ? (
													<>
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
														Casting...
													</>
												) : (
													<span className="inline-flex items-center">
														<Cast className="mr-1 h-3 w-3 text-purple-400" />
														Cast (TB)
													</span>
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
												className={`haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50 ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleDeletePm(r.hash)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													<X className="mr-2 inline h-3 w-3" />
												)}
												{isLoading
													? 'Removing...'
													: `PM (${hashAndProgress[`pm:${r.hash}`] + '%'})`}
											</button>
										)}
										{premiumizeKey && notInLibrary('pm', r.hash) && (
											<button
												className={`border-2 border-${pmColor}-500 bg-${pmColor}-900/30 text-${pmColor}-100 hover:bg-${pmColor}-800/50 haptic-sm inline rounded px-1 text-xs transition-colors ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleAddPm(r.hash)}
												title={addButtonTitle('PM', r.pmAvailable)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													btnIcon(r.pmAvailable)
												)}
												{isLoading
													? 'Adding...'
													: btnLabel(r.pmAvailable, 'PM')}
											</button>
										)}
										{premiumizeKey && handleCastPremiumize && r.pmAvailable && (
											<button
												className={`haptic-sm inline rounded border-2 border-[#aa0000] bg-[#aa0000]/30 px-1 text-xs text-red-100 transition-colors hover:bg-[#aa0000]/50 ${isCastingPm ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() =>
													handleCastPremiumizeWithLoading(r.hash)
												}
												disabled={isCastingPm}
											>
												{isCastingPm ? (
													<>
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
														Casting...
													</>
												) : (
													<span className="inline-flex items-center">
														<Cast className="mr-1 h-3 w-3 text-red-400" />
														Cast (PM)
													</span>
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
								    No "Check OC" button on purpose: the page-load
								    sweep already probed every row with the same
								    `/cache` call, so a per-row repeat finds nothing
								    new. Premiumize had one and it was removed in
								    d3d6dd49 for exactly that reason. */}
										{offcloudKey && inLibrary('oc', r.hash) && (
											<button
												className={`haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50 ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleDeleteOc(r.hash)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													<X className="mr-2 inline h-3 w-3" />
												)}
												{isLoading
													? 'Removing...'
													: `OC (${hashAndProgress[`oc:${r.hash}`] + '%'})`}
											</button>
										)}
										{offcloudKey && notInLibrary('oc', r.hash) && (
											<button
												className={`haptic-sm inline rounded border-2 px-1 text-xs transition-colors ${addButtonClass(r.ocAvailable, r.noVideos)} ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleAddOc(r.hash)}
												title={addButtonTitle('OC', r.ocAvailable)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													btnIcon(r.ocAvailable)
												)}
												{isLoading
													? 'Adding...'
													: btnLabel(r.ocAvailable, 'OC')}
											</button>
										)}

										{offcloudKey && handleCastOffcloud && r.ocAvailable && (
											<button
												className={`haptic-sm inline rounded border-2 border-[#f97316] bg-[#f97316]/30 px-1 text-xs text-orange-100 transition-colors hover:bg-[#f97316]/50 ${isCastingOc ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() =>
													handleCastOffcloudWithLoading(r.hash)
												}
												disabled={isCastingOc}
											>
												{isCastingOc ? (
													<>
														<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
														Casting...
													</>
												) : (
													<span className="inline-flex items-center">
														<Cast className="mr-1 h-3 w-3 text-orange-400" />
														Cast (OC)
													</span>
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
								    Debrid-Link retired `/seedbox/cached`, but
								    `/seedbox/add` takes a bare info hash and only
								    accepts one it already holds, so the availability
								    sweep probes with that: free on a hit and on a
								    miss, and a hit is removed again afterwards.
								    `dlAvailable` therefore means the same thing here
								    as every other service's flag. The add button
								    below still sends the full magnet, because there
								    the intent is "download this". */}
										{debridLinkKey && inLibrary('dl', r.hash) && (
											<button
												className={`haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50 ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleDeleteDl(r.hash)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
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
												className={`haptic-sm inline rounded border-2 border-[#38bdf8] bg-[#38bdf8]/20 px-1 text-xs text-sky-100 transition-colors hover:bg-[#38bdf8]/40 ${isCheckingDl ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => checkServiceAvailability(r, ['DL'])}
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
														<SearchIcon className="mr-1 h-3 w-3 text-sky-400" />
														Check DL
													</span>
												)}
											</button>
										)}
										{debridLinkKey && notInLibrary('dl', r.hash) && (
											<button
												className={`haptic-sm inline rounded border-2 px-1 text-xs transition-colors ${addButtonClass(r.dlAvailable, r.noVideos)} ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleAddDl(r.hash)}
												disabled={isLoading}
												title={
													r.dlAvailable
														? 'Debrid-Link already holds this — it will be ready at once'
														: 'Not found in Debrid-Link’s cache — adding starts a real download'
												}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													<Download className="mr-2 inline h-3 w-3" />
												)}
												{isLoading ? (
													'Adding...'
												) : r.dlAvailable ? (
													<b>Instant DL</b>
												) : (
													'Add to DL'
												)}
											</button>
										)}
										{/* Gated on `dlAvailable` now that a sweep can set
								    it, matching Cast (OC). The cast adds the full
								    magnet with the caster's own credential, so an
								    uncached one would download for real — which is
								    exactly what the gate avoids offering. */}
										{debridLinkKey && handleCastDebridLink && r.dlAvailable && (
											<button
												className={`haptic-sm inline rounded border-2 border-[#38bdf8] bg-[#38bdf8]/20 px-1 text-xs text-sky-100 transition-colors hover:bg-[#38bdf8]/40 ${isCastingDl ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() =>
													handleCastDebridLinkWithLoading(r.hash)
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
													<span className="inline-flex items-center">
														<Cast className="mr-1 h-3 w-3 text-sky-400" />
														Cast (DL)
													</span>
												)}
											</button>
										)}

										{debridLinkKey && inLibrary('dl', r.hash) && player && (
											<button
												className={`haptic-sm inline rounded border-2 border-[#38bdf8] bg-[#38bdf8]/20 px-1 text-xs text-sky-100 transition-colors hover:bg-[#38bdf8]/40 ${isWatching ? 'cursor-not-allowed opacity-50' : ''}`}
												title="Watch via Debrid-Link"
												onClick={() => handleWatchDl(r)}
												disabled={isWatching}
											>
												<span className="inline-flex items-center">
													{isWatching ? (
														<Loader2 className="mr-1 h-3 w-3 animate-spin" />
													) : (
														<EyeIcon className="mr-1 h-3 w-3 text-sky-400" />
													)}
													Watch (DL)
												</span>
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
												className={`haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50 ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleDeletePt(r.hash)}
												disabled={isLoading}
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													<X className="mr-2 inline h-3 w-3" />
												)}
												{isLoading
													? 'Removing...'
													: `PT (${hashAndProgress[`pt:${r.hash}`] + '%'})`}
											</button>
										)}
										{notInLibrary('pt', r.hash) && (
											<button
												className={`haptic-sm inline rounded border-2 px-1 text-xs transition-colors ${addButtonClass(false, r.noVideos)} ${isLoading ? 'cursor-not-allowed opacity-50' : ''}`}
												onClick={() => handleAddPt(r.hash)}
												disabled={isLoading}
												title="put.io has no cache check: adding downloads it and uses your put.io storage"
											>
												{isLoading ? (
													<Loader2 className="inline-block h-3 w-3 animate-spin" />
												) : (
													<Download className="mr-2 inline h-3 w-3" />
												)}
												{isLoading ? 'Adding...' : 'Add to PT'}
											</button>
										)}
									</span>
								)}

								{watchService && player && (
									<button
										className={`haptic-sm inline rounded border-2 border-teal-500 bg-teal-900/30 px-1 text-xs text-teal-100 transition-colors hover:bg-teal-800/50 ${isWatching ? 'cursor-not-allowed opacity-50' : ''}`}
										title={`Watch via ${WATCH_SERVICE_LABEL[watchService]}`}
										onClick={() => handleWatch(r)}
										disabled={isWatching}
									>
										<span className="inline-flex items-center">
											{isWatching ? (
												<Loader2 className="mr-1 h-3 w-3 animate-spin" />
											) : (
												<EyeIcon className="mr-1 h-3 w-3 text-teal-500" />
											)}
											Watch
										</span>
									</button>
								)}

								{/* — Generic — */}
								<button
									className="haptic-sm inline rounded border-2 border-pink-500 bg-pink-900/30 px-1 text-xs text-pink-100 transition-colors hover:bg-pink-800/50"
									onClick={() => handleMagnetAction(r.hash)}
								>
									<span className="inline-flex items-center">
										<Link2 className="mr-1 h-3 w-3 text-teal-500" />
										{downloadMagnets ? 'Download' : 'Copy'}
									</span>
								</button>
								{requestContent && !r.rdAvailable && notInLibrary('rd', r.hash) && (
									<button
										className={`haptic-sm inline rounded border-2 border-cyan-500 bg-cyan-900/30 px-1 text-xs text-cyan-100 transition-colors hover:bg-cyan-800/50 ${isRequesting ? 'cursor-not-allowed opacity-50' : ''}`}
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
											<span className="inline-flex items-center">
												<HandHeart className="mr-1 h-3 w-3 text-cyan-400" />
												Request
											</span>
										)}
									</button>
								)}
								{canReportWith({
									rdKey,
									adKey,
									torboxKey,
									premiumizeKey,
									offcloudKey,
									debridLinkKey,
								}) && (
									<ReportButton
										hash={r.hash}
										imdbId={imdbId!}
										userId={reporterIdFor({
											rdKey,
											adKey,
											torboxKey,
											premiumizeKey,
											offcloudKey,
											debridLinkKey,
										})}
									/>
								)}
							</div>
						</div>
					</div>
				);
			})}
		</div>
	);
};

export default MovieSearchResults;
