import {
	deleteMagnetAd,
	getMagnetFiles,
	getMagnetStatus,
	getMagnetStatusAd,
	isAdMagnetInstant,
	isAdStatusReady,
	MagnetStatus,
	restartMagnet,
	uploadMagnet,
	uploadMagnetAd,
	uploadTorrentFile,
} from '@/services/allDebrid';
import {
	addSeedboxTorrent,
	addSeedboxTorrentFile,
	DebridLinkError,
	deleteSeedboxTorrents,
	isDlFinished,
	type DebridLinkTorrent,
} from '@/services/debridLink';
import {
	addOffcloudCloud,
	addOffcloudTorrentFile,
	isValidBtih,
	OffcloudError,
} from '@/services/offcloud';
import {
	createPremiumizeTransfer,
	listPremiumizeFolder,
	listPremiumizeTransfers,
	PremiumizeError,
	uploadPremiumizeTorrentFile,
} from '@/services/premiumize';
import {
	ADD_MULTI_CHUNK_SIZE,
	addPutioTransfer,
	addPutioTransfers,
	getPutioTransfer,
	listPutioTransfers,
	PutioError,
	putioTransferHash,
	uploadPutioTorrentFile,
	type PutioTransfer,
} from '@/services/putio';
import { rdLongRefusal } from '@/services/rdAddOutcomes';
import {
	addHashAsMagnet,
	addTorrentFile,
	getTorrentInfo,
	isRdThrottling,
	RD_BULK_ADD_SPACING_MS,
	rdAddPauseRemainingMs,
	recordRdAddPause,
	recordRdRateLimit,
	selectFiles,
} from '@/services/realDebrid';
import {
	checkCachedStatus,
	controlTorrent,
	createTorrent,
	createWebDownload,
	getTorrentList,
	getWebDownloadList,
	TorBoxRateLimitError,
} from '@/services/torbox';
import { TorBoxTorrentInfo, TorBoxWebDownload, TorrentInfoResponse } from '@/services/types';
import { UserTorrent, UserTorrentStatus } from '@/torrent/userTorrent';
import { delay } from '@/utils/delay';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import { fetchRdNamesOnRecord } from './availability';
import { ALLDEBRID_ACCOUNT_CODES } from './castAddonFailure';
import { handleDeleteRdTorrent } from './deleteTorrent';
import { extractTorrentInputs, isValidHash, toMagnetUri } from './extractHashes';
import {
	buildPremiumizeRowSources,
	convertToDlUserTorrent,
	convertToOffcloudUserTorrent,
	convertToPremiumizeUserTorrent,
	convertToPutioUserTorrent,
	convertToTbUserTorrent,
	convertToTbWebDownloadUserTorrent,
} from './fetchTorrents';
import {
	isRdAddRefusal,
	RD_ADD_INTERACTIVE_HOLDS_MS,
	RD_ADD_PAUSE_MS,
	RdAddPausedError,
	rdAddPauseRetryMessage,
	rdAddRefusedMessage,
	rdAddWaitMessage,
	RdNameRefusedError,
	retryRdAddThroughPause,
	type RdPauseRetryOptions,
} from './rdAddPause';
import { isVideo } from './selectable';
import { magnetToastOptions } from './toastOptions';
import { TorBoxNotCachedError } from './torboxCache';
import { isWebDownloadRowId, parseTorBoxRowId } from './torboxWebDownload';
import { getHashOfTorrent } from './torrentFile';

// Extract error message from API response based on service type
// RD: { error: "message" } or { error: "code", error_code: 34|35 }
// AD: { error: { code: "...", message: "..." } }
// TB: { detail: "message" } or { error: "message" }
const getRdError = (error: unknown, rdKey: string): string | null => {
	if (error instanceof AxiosError) {
		const data = error.response?.data;
		if (data?.error_code === 34) {
			recordRdRateLimit(rdKey);
		}
		return data?.error || null;
	}
	return null;
};

/**
 * Tells a user watching an RD add that it will be tried again after the pause,
 * or, given the account's token, that RD has been refusing it for hours.
 */
export const announceRdPauseRetry = (holdMs: number = RD_ADD_PAUSE_MS, rdKey?: string) =>
	toast(rdAddPauseRetryMessage(holdMs, rdKey ? rdLongRefusal(rdKey) : null), {
		...magnetToastOptions,
		duration: holdMs,
	});

/**
 * Retries for an RD add one user is watching: hold the account's adds and try
 * again for up to five minutes (`RD_ADD_INTERACTIVE_HOLDS_MS`), saying each
 * time how long the wait is. Holding the account, not just this add, keeps the
 * user's other clicks from being refused for nothing in the meantime.
 */
export const interactiveRdPauseRetries = (rdKey: string): RdPauseRetryOptions => ({
	holdsMs: RD_ADD_INTERACTIVE_HOLDS_MS,
	onPause: (holdMs) => {
		recordRdAddPause(rdKey, holdMs);
		announceRdPauseRetry(holdMs, rdKey);
	},
	token: rdKey,
});

/**
 * The refusal after a user waited through every hold is long and arrives
 * minutes after the click, when they may have looked away; the 4 s an error
 * toast gets by default is not enough to read it.
 */
const rdAddRefusedToastOptions = { ...magnetToastOptions, duration: 15_000 };

/** One retry after 30 s, for a run of adds that reports its own progress. */
const bulkRdPauseRetries: RdPauseRetryOptions = { onPause: announceRdPauseRetry };

const getTbError = (error: unknown): string | null => {
	if (error instanceof AxiosError) {
		const data = error.response?.data;
		return data?.detail || data?.error || null;
	}
	return null;
};

const retryDelay = process.env.VITEST_WORKER_ID ? 0 : 5000;
const infoRetryDelay = process.env.VITEST_WORKER_ID ? 0 : 2000;
const MAX_509_RETRIES = 5;
// Pacing for batch addMagnet. Not the published 250/min: `addMagnet` has its
// own budget of roughly 30 a minute per account (see `RD_ADDS_PER_MINUTE`), and
// 500ms between hashes was four times that, so a batch spent the user's whole
// allowance in the first fifteen seconds and then failed the rest of the run.
const BATCH_MAGNET_DELAY = process.env.VITEST_WORKER_ID ? 0 : RD_BULK_ADD_SPACING_MS;
const TB_BATCH_MAGNET_DELAY = process.env.VITEST_WORKER_ID ? 0 : 1000;
// A 451 the name does not explain is tried again after each of the
// account's holds (`RD_ADD_INTERACTIVE_HOLDS_MS`) — see `rdAddPause.ts` for
// the measurements.
const MAX_PAUSE_RETRIES = RD_ADD_INTERACTIVE_HOLDS_MS.length;

/**
 * - `infringing_file`: RD refused a release whose name it blocks.
 * - `paused`: RD answered 451 to a name it is not known to block, and the
 *   retry (interactive adds only) was refused too. Usually the account, not
 *   the release; never a verdict on the release.
 */
export type RdAddResult = 'success' | 'infringing_file' | 'paused' | 'error';

export const handleAddAsMagnetInRd = async (
	rdKey: string,
	hash: string,
	callback?: (info: TorrentInfoResponse) => Promise<void>,
	deleteIfNotInstant: boolean = false,
	retryCount: number = 0,
	silent: boolean = false,
	/** Row title, when the caller knows it — the only way to read a 451. */
	title: string = '',
	pauseRetryCount: number = 0,
	/**
	 * The torrent's own filenames, when the caller knows them. RD judges an add
	 * on the torrent's root name, which a display title can have lost the dots
	 * of while the paths inside still carry it — see `isRdBlockedName`.
	 */
	filenames: readonly string[] = [],
	/**
	 * Called with the torrent's id when it came back not instant, before it is deleted:
	 * the only moment DMM can still read the add from RD and see it downloading.
	 */
	onNotInstant?: (torrentId: string) => Promise<void>
): Promise<RdAddResult> => {
	try {
		if (!silent && pauseRetryCount === 0) {
			// Another add on this account ran into a pause; this one waits it out
			// inside `addHashAsMagnet` rather than being refused for nothing.
			const waitMs = rdAddPauseRemainingMs(rdKey);
			if (waitMs > 0) {
				toast(rdAddWaitMessage(waitMs), { ...magnetToastOptions, duration: waitMs });
			}
		}
		// A name RD blocks is refused every time, so its 451 is about the release
		// and must not hold the account's other adds (`RdNameRefusedError`).
		const id = await addHashAsMagnet(rdKey, hash, false, { names: [title, ...filenames] });
		await handleSelectFilesInRd(rdKey, `rd:${id}`);
		let response = await getTorrentInfo(rdKey, id);
		if (response.status !== 'downloaded') {
			for (let i = 0; i < 3; i++) {
				await delay(infoRetryDelay);
				response = await getTorrentInfo(rdKey, id);
				if (response.status === 'downloaded') break;
			}
		}
		if (response.status === 'downloaded') {
			if (!silent) toast.success('Torrent added.', magnetToastOptions);
			if (callback) await callback(response);
		} else if (deleteIfNotInstant) {
			await onNotInstant?.(id).catch(() => undefined);
			await handleDeleteRdTorrent(rdKey, `rd:${id}`, true);
			if (!silent) toast.error(`Torrent not instant; removed.`, magnetToastOptions);
		} else {
			if (!silent)
				toast.error(`Torrent added with status ${response.status}.`, magnetToastOptions);
			if (callback) await callback(response);
		}
		return 'success';
	} catch (error: unknown) {
		if (error instanceof AxiosError && error.response?.status === 509) {
			if (retryCount >= MAX_509_RETRIES) {
				if (!silent)
					toast.error(
						'RD slots full. Please free up a slot and try again.',
						magnetToastOptions
					);
				return 'error';
			}
			if (!silent)
				toast.error(
					`RD slots full. Retrying in 5s... (${retryCount + 1}/${MAX_509_RETRIES})`,
					{ ...magnetToastOptions, duration: 5000 }
				);
			await delay(retryDelay);
			return handleAddAsMagnetInRd(
				rdKey,
				hash,
				callback,
				deleteIfNotInstant,
				retryCount + 1,
				silent,
				title,
				pauseRetryCount,
				filenames,
				onNotInstant
			);
		}
		if (error instanceof RdNameRefusedError) {
			if (!silent) toast.error(error.message, magnetToastOptions);
			return isRdThrottling(rdKey) ? 'error' : 'infringing_file';
		}
		const rdError = getRdError(error, rdKey);
		console.error(
			'Error adding hash:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		// A 451 on a name RD does not block is, far more often than not, RD
		// refusing every add on the account for a while rather than refusing this
		// release. Measured 2026-10-04/05 on a test account: during such a pause
		// Big Buck Bunny and hashes the account had accepted minutes earlier were
		// refused too; it lasted 21 s to about five minutes; and E.T., refused
		// twice that evening, was accepted at 01:00:23. Nothing this session sees
		// predicts one either: it came after 2 to 9 adds of hashes new to the
		// account, and adds from zurg or another app on the same key count too.
		// This replaces the 2026-09-17 reading that, away from a burst, a 451 is a
		// refusal: those "37 of 48 refused" were sequential adds 30 s apart, the
		// very shape that trips a pause.
		//
		// `addHashAsMagnet` has already put the account on pause, so every other
		// add on it waits instead of being refused too. A user watching gets
		// another try after each longer hold, five minutes in all, since one try
		// after 30 s missed most measured pauses; a silent caller (an availability
		// check, a bulk run reporting its own progress) gets the answer at once
		// and decides for itself.
		if (isRdAddRefusal(error)) {
			if (!silent && pauseRetryCount < MAX_PAUSE_RETRIES) {
				const holdMs = RD_ADD_INTERACTIVE_HOLDS_MS[pauseRetryCount];
				recordRdAddPause(rdKey, holdMs);
				announceRdPauseRetry(holdMs, rdKey);
				return handleAddAsMagnetInRd(
					rdKey,
					hash,
					callback,
					deleteIfNotInstant,
					retryCount,
					silent,
					title,
					pauseRetryCount + 1,
					filenames,
					onNotInstant
				);
			}
			// Refused on every try for five minutes, the longest pause measured,
			// and still not a verdict: tell the user what it most likely is and
			// what to try.
			if (!silent)
				toast.error(
					rdAddRefusedMessage(
						RD_ADD_INTERACTIVE_HOLDS_MS.reduce((sum, ms) => sum + ms, 0),
						rdLongRefusal(rdKey)
					),
					rdAddRefusedToastOptions
				);
			return 'paused';
		}
		if (!silent)
			toast.error(
				rdError ? `RD error: ${rdError}` : 'Failed to add hash.',
				magnetToastOptions
			);
		return 'error';
	}
};

export const handleAddTorrentFileInRd = async (
	rdKey: string,
	file: File,
	callback?: (info: TorrentInfoResponse) => Promise<void>,
	retryCount: number = 0
) => {
	try {
		// `addTorrentFile` reads the torrent's own name: a 451 on a name RD
		// blocks is the release's, every other 451 gets the tries a paused
		// account is owed.
		const id = await retryRdAddThroughPause(
			() => addTorrentFile(rdKey, file),
			interactiveRdPauseRetries(rdKey)
		);
		await handleSelectFilesInRd(rdKey, `rd:${id}`);
		const response = await getTorrentInfo(rdKey, id);
		if (response.status === 'downloaded') {
			toast.success('Torrent file added.', magnetToastOptions);
		} else {
			toast.error(`Torrent file added with status ${response.status}.`, magnetToastOptions);
		}
		if (callback) await callback(response);
	} catch (error: unknown) {
		if (error instanceof AxiosError && error.response?.status === 509) {
			if (retryCount >= MAX_509_RETRIES) {
				toast.error(
					'RD slots full. Please free up a slot and try again.',
					magnetToastOptions
				);
				return;
			}
			toast.error(`RD slots full. Retrying in 5s... (${retryCount + 1}/${MAX_509_RETRIES})`, {
				...magnetToastOptions,
				duration: 5000,
			});
			await delay(retryDelay);
			await handleAddTorrentFileInRd(rdKey, file, callback, retryCount + 1);
			return;
		}
		if (error instanceof RdAddPausedError || error instanceof RdNameRefusedError) {
			toast.error(error.message, rdAddRefusedToastOptions);
			return;
		}
		const rdError = getRdError(error, rdKey);
		console.error(
			'Error adding torrent file:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		toast.error(
			rdError ? `RD error: ${rdError}` : 'Failed to add torrent file.',
			magnetToastOptions
		);
	}
};

/** Why a bulk RD add failed, in the words the toast uses. */
const describeRdBulkAddError = (error: unknown, fallback: string): string => {
	if (error instanceof RdAddPausedError || error instanceof RdNameRefusedError)
		return error.message;
	const rdError = error instanceof AxiosError ? error.response?.data?.error : null;
	return rdError ? `RD error: ${rdError}` : fallback;
};

/**
 * A spaced RD bulk add runs in this page for a minute per item (#645): say how
 * far it is and when the next one goes, and ask before a reload or tab close
 * ends it. Moving inside DMM keeps it running, so only unload is guarded.
 */
const runRdBulkAdd = async (noun: string, total: number, addOne: (i: number) => Promise<void>) => {
	const spacingS = Math.round(RD_BULK_ADD_SPACING_MS / 1000);
	const progress = { ...magnetToastOptions, id: 'rd-bulk-add-progress' };
	const holdPage = (event: BeforeUnloadEvent) => {
		event.preventDefault();
		// Safari and older Chrome only prompt on a non-empty returnValue.
		event.returnValue = `Adding ${noun} to Real-Debrid is still running.`;
	};
	toast.loading(`Adding ${noun} 1/${total}...`, progress);
	window.addEventListener('beforeunload', holdPage);
	try {
		for (let i = 0; i < total; i++) {
			if (i > 0) {
				toast.loading(
					`${i}/${total} ${noun} done, next in ~${spacingS} s (Real-Debrid pauses accounts that add faster). Keep this page open.`,
					progress
				);
				await delay(BATCH_MAGNET_DELAY);
				toast.loading(`Adding ${noun} ${i + 1}/${total}...`, progress);
			}
			await addOne(i);
		}
	} finally {
		window.removeEventListener('beforeunload', holdPage);
		toast.dismiss(progress.id);
	}
};

export const handleAddMultipleTorrentFilesInRd = async (
	rdKey: string,
	files: File[],
	callback?: () => Promise<void>
) => {
	let errorCount = 0;
	await runRdBulkAdd('torrent files', files.length, async (i) => {
		try {
			// A 451 holds the rest of the batch (inside `addTorrentFile`) and
			// earns this file one more try once the pause is over.
			const id = await retryRdAddThroughPause(
				() => addTorrentFile(rdKey, files[i]),
				bulkRdPauseRetries
			);
			await handleSelectFilesInRd(rdKey, `rd:${id}`);
		} catch (error) {
			errorCount++;
			console.error(
				'Error adding torrent file:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			toast.error(describeRdBulkAddError(error, 'Failed to add torrent file.'));
		}
	});
	if (callback) await callback();
	toast(`Added ${files.length - errorCount} torrent files.`, magnetToastOptions);
};

export const handleAddMultipleHashesInRd = async (
	rdKey: string,
	hashes: string[],
	callback?: () => Promise<void>
) => {
	let errorCount = 0;
	// A magnet names itself (`dn`); a bare hash goes by what DMM stores for it.
	const namesOnRecord = await fetchRdNamesOnRecord(
		hashes.flatMap((source) => extractTorrentInputs(source).map(({ hash }) => hash))
	);
	await runRdBulkAdd('hashes', hashes.length, async (i) => {
		try {
			const names = namesOnRecord.get(extractTorrentInputs(hashes[i])[0]?.hash ?? '');
			// A 451 holds the rest of the batch (inside `addHashAsMagnet`) and
			// earns this hash one more try once the pause is over, unless the
			// name explains it.
			const id = await retryRdAddThroughPause(
				() => addHashAsMagnet(rdKey, hashes[i], false, { names }),
				bulkRdPauseRetries
			);
			await handleSelectFilesInRd(rdKey, `rd:${id}`);
		} catch (error) {
			errorCount++;
			console.error(
				'Error adding hash:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			toast.error(describeRdBulkAddError(error, 'Failed to add hash.'));
		}
	});
	if (callback) await callback();
	toast(`Added ${hashes.length - errorCount} hashes.`, magnetToastOptions);
};

/** Selects the videos of an RD torrent, or every file when it has none. */
const selectDefaultFilesInRd = async (rdKey: string, id: string, bare: boolean = false) => {
	const response = await getTorrentInfo(rdKey, id.substring(3), bare);
	if (response.files.length === 0) throw new Error('no_files_for_selection');

	let selectedFiles = response.files.filter(isVideo).map((file) => `${file.id}`);
	if (selectedFiles.length === 0) {
		// select all files if no videos
		selectedFiles = response.files.map((file) => `${file.id}`);
	}

	await selectFiles(rdKey, id.substring(3), selectedFiles, bare);
};

export const handleSelectFilesInRd = async (rdKey: string, id: string, bare: boolean = false) => {
	try {
		await selectDefaultFilesInRd(rdKey, id, bare);
	} catch (error) {
		if (error instanceof Error && error.message !== 'no_files_for_selection') {
			// Pass a second string argument to align with test expectations while keeping TS happy
			toast.error(`File selection failed (${id}) - ${error}`, 'select-files' as any);
		}
	}
};

export const handleReinsertTorrentinRd = async (
	rdKey: string,
	torrent: UserTorrent,
	forceDeleteOld: boolean,
	selectedFileIds?: string[],
	/**
	 * `bulk`: one of many in a Library run. Its add is paced on the account and
	 * a 451 gets one more try after the hold rather than five minutes of them.
	 */
	{ bulk = false }: { bulk?: boolean } = {}
): Promise<string> => {
	const oldId = torrent.id;
	try {
		console.log('[rdReinsert] start', {
			rdKeyPresent: Boolean(rdKey),
			oldId,
			hash: torrent.hash,
			providedSelection: selectedFileIds,
			forceDeleteOld,
		});
		// If no selectedFileIds provided, fetch current selection from RD
		let fileIdsToSelect = selectedFileIds;
		if (!fileIdsToSelect || fileIdsToSelect.length === 0) {
			// Fetch current torrent info to preserve file selection
			const currentInfo = await getTorrentInfo(rdKey, torrent.id.substring(3));
			const currentlySelectedFiles = (currentInfo?.files ?? [])
				.filter((f: any) => f.selected === 1)
				.map((f: any) => String(f.id));

			if (currentlySelectedFiles.length > 0) {
				fileIdsToSelect = currentlySelectedFiles;
			}
		}

		// The hash is already in the account, so a 451 here is the account's
		// pause far more often than a verdict: try again through it. Unless its
		// name is one RD blocks now, which no wait changes.
		const newId = await retryRdAddThroughPause(
			() =>
				addHashAsMagnet(rdKey, torrent.hash, false, {
					names: [torrent.filename],
					...(bulk && { paced: true }),
				}),
			bulk ? bulkRdPauseRetries : interactiveRdPauseRetries(rdKey)
		);
		console.log('[rdReinsert] added magnet', {
			oldId,
			newId: `rd:${newId}`,
			selectionCount: fileIdsToSelect?.length ?? 0,
		});

		try {
			if (fileIdsToSelect && fileIdsToSelect.length > 0) {
				await selectFiles(rdKey, newId, fileIdsToSelect);
			} else {
				// Fallback to default video selection if no files were previously selected
				await selectDefaultFilesInRd(rdKey, `rd:${newId}`);
			}
		} catch (error) {
			if (!(error instanceof Error && error.message === 'no_files_for_selection')) {
				// The replacement is unusable without a selection; the original stays.
				await handleDeleteRdTorrent(rdKey, `rd:${newId}`, true);
				throw error;
			}
		}

		if (!forceDeleteOld) {
			const response = await getTorrentInfo(rdKey, newId);
			if (response.progress != 100) {
				toast.success(
					`Torrent reinserted (${newId}) but still processing.`,
					magnetToastOptions
				);
				return `rd:${newId}`;
			}
		} else if (selectedFileIds && selectedFileIds.length > 0) {
			// RD caches a torrent's whole file set, not each subset: narrowing a
			// finished torrent can start a fresh download. Keep the cached copy.
			const response = await getTorrentInfo(rdKey, newId);
			const oldInfo =
				response?.progress !== 100
					? await getTorrentInfo(rdKey, oldId.substring(3))
					: undefined;
			if (oldInfo?.progress === 100) {
				const cachedSelection = new Set<string>();
				for (const file of oldInfo.files) {
					if (file.selected === 1) cachedSelection.add(String(file.id));
				}
				const requestedSelection = new Set(selectedFileIds);
				const narrowsCachedSelection =
					requestedSelection.size < cachedSelection.size &&
					selectedFileIds.every((id) => cachedSelection.has(id));
				if (narrowsCachedSelection) {
					await handleDeleteRdTorrent(rdKey, `rd:${newId}`, true);
					throw new Error(
						'Real-Debrid has not cached this selection and would download it again; your torrent was left as it was'
					);
				}
			}
		}
		if (!(await handleDeleteRdTorrent(rdKey, oldId, true))) {
			throw new Error(`added as rd:${newId}, but the original could not be removed`);
		}
		console.log('[rdReinsert] old torrent removed', { oldId, newId: `rd:${newId}` });
		toast.success(`Torrent reinserted (${oldId} -> ${newId}).`, magnetToastOptions);
		return `rd:${newId}`;
	} catch (error: any) {
		console.error('[rdReinsert] failed', {
			oldId,
			error: error?.message || error,
		});
		toast.error(
			`Failed to reinsert torrent (${oldId}) ${error.response?.data?.error || error.message}`,
			magnetToastOptions
		);
		throw error;
	}
};

/**
 * The toast for a refused AllDebrid add. AllDebrid names trial and premium
 * refusals by code (Fizzy #363); any other code shows its own message.
 */
export const describeAdAddError = (error: unknown, fallback: string): string => {
	const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
	if (typeof code !== 'string' || !code) return fallback;
	if (ALLDEBRID_ACCOUNT_CODES.has(code))
		return "AllDebrid's free trial or expired plan does not allow this; it works once you subscribe.";
	return typeof message === 'string' && message ? `AllDebrid error: ${message}` : fallback;
};

// What became of the hash: only 'added' and 'downloading' leave it on the account.
export type AdAddOutcome = 'added' | 'downloading' | 'not_cached' | 'no_peers';

export const handleAddAsMagnetInAd = async (
	adKey: string,
	hash: string,
	callback?: (magnetStatus: MagnetStatus | null) => Promise<void>,
	deleteIfNotInstant: boolean = false,
	keepInLibrary: boolean = false,
	silent: boolean = false
): Promise<AdAddOutcome> => {
	try {
		// Uploading a held hash reuses its id, even for in-progress downloads.
		// Establish ownership before any probe that may delete its upload.
		const existingIds = new Set<number>();
		let existingHash = false;
		if (deleteIfNotInstant || !keepInLibrary) {
			const baseline = await getMagnetStatus(adKey);
			if (baseline.status !== 'success' || !Array.isArray(baseline.data?.magnets)) {
				throw new Error('Unable to check existing AllDebrid downloads');
			}
			for (const magnet of baseline.data.magnets) {
				if (!Number.isSafeInteger(magnet.id) || magnet.id <= 0) {
					throw new Error('Unable to check existing AllDebrid downloads');
				}
				existingIds.add(magnet.id);
				if (magnet.hash?.toLowerCase() === hash.toLowerCase()) existingHash = true;
			}
		}

		// Step 1: Upload magnet and check if it's instant
		const upload = await uploadMagnetAd(adKey, hash);

		if (upload.error) {
			// Handle "not available" errors gracefully (no peers, not cached, etc.)
			const notAvailableErrors = [
				'file not available due to no peer',
				'no peer',
				'not available',
				'no server',
			];

			const errorMsg = upload.error.message?.toLowerCase() || '';
			const isNotAvailableError = notAvailableErrors.some((msg) => errorMsg.includes(msg));

			if (isNotAvailableError) {
				if (!silent) {
					if (deleteIfNotInstant) {
						toast.error('Torrent not available (no peers).', magnetToastOptions);
					} else {
						toast.error('Torrent not cached in AllDebrid.', magnetToastOptions);
					}
				}

				if (callback) await callback(null);
				return 'no_peers';
			}

			// For other errors, throw
			throw Object.assign(new Error(upload.error.message || 'Upload failed'), {
				code: upload.error.code,
			});
		}

		if (!upload.id) {
			throw new Error('Upload succeeded but no magnet ID returned');
		}

		// Step 2: Check if magnet is instantly available
		const isInstant = isAdMagnetInstant(upload);
		const wasAlreadyOwned = existingHash || existingIds.has(upload.id);

		if (!isInstant) {
			if (deleteIfNotInstant) {
				// Clean up only a new probe, never the member's held download.
				if (!wasAlreadyOwned) await deleteMagnetAd(adKey, upload.id);
				if (!silent)
					toast.error(
						wasAlreadyOwned
							? 'Torrent not instant; kept existing download.'
							: 'Torrent not instant; removed.',
						magnetToastOptions
					);
				if (callback) await callback(null);
				return 'not_cached';
			}

			// User wants to download - keep magnet in AD for peer downloading
			if (!silent)
				toast.success(
					'Torrent added (not cached, downloading from peers).',
					magnetToastOptions
				);
			if (callback) await callback(null);
			return 'downloading';
		}

		// Step 3: Get full status with files (for instant torrents)
		const magnetStatus = await getMagnetStatusAd(adKey, upload.id);

		// Step 3.5: Fetch files separately (AllDebrid requires separate API call)
		// Only fetch files for cached/ready torrents (statusCode 4 + status "Ready")
		if (isAdStatusReady(magnetStatus)) {
			try {
				const filesResponse = await getMagnetFiles(adKey, [upload.id]);
				if (filesResponse.magnets && filesResponse.magnets.length > 0) {
					magnetStatus.files = filesResponse.magnets[0].files;
				}
			} catch (error) {
				console.error('Error fetching magnet files:', error);
			}
		}

		// Step 4: Call callback with status data (for storage/processing)
		if (callback) {
			await callback(magnetStatus);
		}

		// Step 5: Delete from AllDebrid after storing availability data (only for service checks)
		if (!keepInLibrary && !wasAlreadyOwned) {
			try {
				await delay(1000);
				await deleteMagnetAd(adKey, upload.id);
			} catch (deleteError) {
				console.warn('Failed to delete magnet from AllDebrid (non-fatal):', deleteError);
			}
		}

		if (!silent) {
			if (keepInLibrary) {
				toast.success('Torrent added to library.', magnetToastOptions);
			} else {
				toast.success('Torrent cached and available.', magnetToastOptions);
			}
		}
		return 'added';
	} catch (error) {
		console.error(
			'Error adding hash to AllDebrid:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		if (!silent) toast.error(describeAdAddError(error, 'Failed to add hash. Try again.'));
		throw error;
	}
};

export const handleAddMultipleHashesInAd = async (
	adKey: string,
	hashes: string[],
	callback?: () => Promise<void>
) => {
	try {
		const resp = await uploadMagnet(adKey, hashes);
		if (resp.magnets.length === 0) throw new Error('no_magnets');
		if (resp.magnets[0].error) throw resp.magnets[0].error;
		if (callback) await callback();
		toast(`Added ${resp.magnets.length} hashes.`, magnetToastOptions);
	} catch (error) {
		console.error(
			'Error adding hash:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		toast.error(describeAdAddError(error, 'Failed to add hash. Try again.'));
	}
};

export const handleAddMultipleTorrentFilesInAd = async (
	adKey: string,
	files: File[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	for (const file of files) {
		try {
			await uploadTorrentFile(adKey, file);
			success++;
		} catch (error) {
			console.error(
				'Error uploading torrent file to AllDebrid:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}
	if (callback) await callback();
	toast(
		`Added ${success} torrent file${success === 1 ? '' : 's'} to AllDebrid.`,
		magnetToastOptions
	);
};

export const handleRestartTorrent = async (adKey: string, id: string) => {
	try {
		await restartMagnet(adKey, id.substring(3));
		toast.success(`Torrent restarted (${id}).`, magnetToastOptions);
	} catch (error) {
		console.error(
			'Error restarting torrent:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		// The listing it was offered from can be stale: the magnet recovered or
		// was restarted since, and AllDebrid restarts only failed magnets.
		const notFailed = (error as { code?: string })?.code === 'MAGNET_PROCESSING';
		toast.error(
			notFailed
				? `AllDebrid restarts only failed torrents; ${id} is downloading or done.`
				: `Failed to restart torrent (${id}).`,
			magnetToastOptions
		);
		throw error;
	}
};

export const handleRestartTbTorrent = async (tbKey: string, id: string) => {
	// Reannounce is a swarm operation; a web download has no swarm to rejoin.
	if (isWebDownloadRowId(id)) {
		toast('Web downloads cannot be reannounced.', magnetToastOptions);
		return;
	}
	try {
		await controlTorrent(tbKey, {
			torrent_id: parseTorBoxRowId(id),
			operation: 'reannounce',
		});
		toast.success(`Torrent reannounced (${id}).`, magnetToastOptions);
	} catch (error) {
		console.error(
			'Error reannouncing TB torrent:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		if (error instanceof TorBoxRateLimitError) {
			toast.error(
				'TorBox rate limit exceeded. Please wait and try again.',
				magnetToastOptions
			);
		} else {
			toast.error(`Failed to reannounce torrent (${id}).`, magnetToastOptions);
		}
		throw error;
	}
};

export { TorBoxNotCachedError };

const isTbNotCached = (error: unknown) =>
	error instanceof AxiosError && error.response?.data?.error === 'DOWNLOAD_NOT_CACHED';

export const handleAddAsMagnetInTb = async (
	tbKey: string,
	hash: string,
	callback?: (torrent: UserTorrent) => Promise<void>,
	/** Suppress the per-add toasts; a bulk caller reports its own progress. */
	silent: boolean = false,
	/**
	 * `cacheOnly` asks TorBox to add the release only if it already holds it, so
	 * an uncached one starts no download on the account. A miss throws
	 * TorBoxNotCachedError and is never retried without the flag.
	 */
	{
		cacheOnly: onlyIfCached = false,
		accountCurrent = () => true,
		prechecked,
		onQueued,
	}: {
		cacheOnly?: boolean;
		accountCurrent?: () => boolean;
		prechecked?: ReadonlySet<string>;
		onQueued?: () => void;
	} = {}
) => {
	let failure = 'TorBox cache check failed. Nothing submitted.';
	try {
		if (onlyIfCached) {
			const key = /^magnet:/i.test(hash)
				? extractTorrentInputs(hash)[0]?.hash
				: /^[a-f0-9]{40}$/i.test(hash)
					? hash.toLowerCase()
					: undefined;
			if (!key) throw new Error(failure);
			// A restore has already checked a batch. Keep the final provider guard either way.
			if (!prechecked?.has(key)) {
				const reply = await checkCachedStatus(
					{ hash: key, format: 'object', list_files: false },
					tbKey
				);
				if (!reply.success || !reply.data || Array.isArray(reply.data))
					throw new Error(failure);
				if (reply.data[key]?.hash?.toLowerCase() !== key) {
					if (reply.data[key]) throw new Error(failure);
					throw new TorBoxNotCachedError();
				}
			}
			if (!accountCurrent()) {
				failure = 'TorBox account changed. Nothing submitted.';
				throw new Error(failure);
			}
			failure = 'TorBox cache-only add unconfirmed. Check your library before retrying.';
		}

		// TorBox requires a full magnet URI, not a bare info hash
		const magnet = /^magnet:/i.test(hash) ? hash : `magnet:?xt=urn:btih:${hash}`;
		const response = await createTorrent(tbKey, {
			magnet,
			...(onlyIfCached && { add_only_if_cached: true, seed: '3' as const }),
		});
		if (
			onlyIfCached &&
			(!response.success || (!response.data?.torrent_id && !response.data?.queued_id))
		)
			throw new Error(failure);
		if (response.data?.torrent_id) {
			const torrentInfo = await getTorrentList(tbKey, { id: response.data.torrent_id });
			const info = torrentInfo.data as TorBoxTorrentInfo;
			const userTorrent = convertToTbUserTorrent(info);
			if (onlyIfCached && !accountCurrent()) {
				if (!silent)
					toast.success(
						'Torrent added to your previous TorBox account.',
						magnetToastOptions
					);
				return;
			}
			if (callback) await callback(userTorrent);
			if (!silent) toast.success('Torrent added.', magnetToastOptions);
		} else if (response.data?.queued_id) {
			onQueued?.();
			// No torrent exists yet to read: mylist without an id answers with the whole
			// library. The next library refresh picks it up once TorBox starts it.
			if (!silent)
				toast.success('Queued on TorBox until a slot is free.', magnetToastOptions);
		} else if (!silent) {
			toast.error('Torrent added without an ID.', magnetToastOptions);
		}
	} catch (error: any) {
		if (
			isTbNotCached(error) ||
			error instanceof TorBoxNotCachedError ||
			error?.response?.data?.error === 'DOWNLOAD_NOT_CACHED'
		) {
			// TorBox's own detail tells the user to turn the flag off, which is
			// the one thing this add must not do on its own.
			if (!silent)
				toast.error(
					'TorBox does not have this cached, so nothing was added.',
					magnetToastOptions
				);
			throw new TorBoxNotCachedError();
		}
		if (onlyIfCached) {
			if (error instanceof TorBoxRateLimitError) {
				if (!silent)
					toast.error(
						'TorBox rate limit exceeded. Please wait and try again.',
						magnetToastOptions
					);
				throw error;
			}
			if (!silent) toast.error(failure, magnetToastOptions);
			throw new Error(failure);
		}
		console.error(
			'Error adding torrent:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		if (!silent) {
			if (error instanceof TorBoxRateLimitError) {
				toast.error(
					'TorBox rate limit exceeded. Please wait and try again.',
					magnetToastOptions
				);
			} else {
				const tbError = getTbError(error);
				toast.error(
					tbError ? `TorBox error: ${tbError}` : 'Failed to add torrent.',
					magnetToastOptions
				);
			}
		}
		throw error;
	}
};

export const handleAddMultipleHashesInTb = async (
	tbKey: string,
	hashes: string[],
	callback?: () => Promise<void>,
	cacheOnly = false
) => {
	let success = 0,
		queued = 0;

	let rateLimited = false;
	for (let i = 0; i < hashes.length; i++) {
		if (i > 0) await delay(TB_BATCH_MAGNET_DELAY);
		try {
			let isQueued = false;
			await handleAddAsMagnetInTb(tbKey, hashes[i], undefined, false, {
				cacheOnly,
				onQueued: () => {
					isQueued = true;
				},
			});
			if (isQueued) queued++;
			else success++;
		} catch (error) {
			console.error(
				'Error adding hash in TB:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			if (error instanceof TorBoxRateLimitError) {
				rateLimited = true;
				break; // Stop processing if rate limited
			}
			// The individual add already reported the reason.
		}
	}
	if (callback) await callback();
	if (queued) toast(`${queued} queued on TorBox until a slot is free.`, magnetToastOptions);
	if (rateLimited) {
		if (success > 0) {
			toast(
				`Added ${success} hash${success === 1 ? '' : 'es'} before rate limit.`,
				magnetToastOptions
			);
		}
	} else {
		toast(
			`Added ${success} ${success === 1 ? 'hash' : 'hashes'} to TorBox.`,
			magnetToastOptions
		);
	}
};

export const handleAddMultipleTorrentFilesInTb = async (
	tbKey: string,
	files: File[],
	callback?: () => Promise<void>,
	cacheOnly = false
) => {
	let success = 0,
		queued = 0;
	let errors = 0;
	let rateLimited = false;
	for (let i = 0; i < files.length; i++) {
		if (i > 0) await delay(TB_BATCH_MAGNET_DELAY);
		try {
			const resp = await createTorrent(tbKey, {
				file: files[i],
				...(cacheOnly && { add_only_if_cached: true, seed: '3' as const }),
			});
			if (!resp.data?.torrent_id && resp.data?.queued_id) {
				queued++;
				continue;
			}
			const id = resp?.data?.torrent_id;
			if (!id) throw new Error('no_id_returned');
			// Fetch info and convert to UserTorrent for cache/DB layers that may listen elsewhere
			try {
				const infoResp = await getTorrentList(tbKey, { id });
				const info = infoResp?.data as TorBoxTorrentInfo;
				if (info) {
					// No direct DB/cache here; library refresh will pick it up
					convertToTbUserTorrent(info);
				}
			} catch {
				// Swallow info fetch errors; the torrent is created anyway
			}
			success++;
		} catch (error) {
			errors++;
			console.error(
				'Error adding torrent file in TB:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			if (error instanceof TorBoxRateLimitError) {
				rateLimited = true;
				break; // Stop processing if rate limited
			}
			const tbError = isTbNotCached(error) ? 'Not cached. Nothing added.' : getTbError(error);
			toast.error(tbError ? `TorBox error: ${tbError}` : 'Failed to add torrent file.');
		}
	}
	if (callback) await callback();
	if (queued) toast(`${queued} queued on TorBox until a slot is free.`, magnetToastOptions);
	if (rateLimited) {
		toast.error('TorBox rate limit exceeded. Please wait and try again.', magnetToastOptions);
	} else {
		toast(
			`Added ${success} torrent file${success === 1 ? '' : 's'} to TorBox` +
				(errors ? ` (${errors} failed)` : ''),
			magnetToastOptions
		);
	}
};

// Direct/hoster links TorBox downloads on the user's behalf — the way to get
// media into the library when it was never released as a torrent.
export const handleAddWebDownloadInTb = async (
	tbKey: string,
	link: string,
	callback?: (torrent: UserTorrent) => Promise<void>
) => {
	try {
		const response = await createWebDownload(tbKey, { link });
		const id = response.data?.webdownload_id ?? response.data?.queued_id;
		if (!id) {
			toast.error('Web download added without an ID.', magnetToastOptions);
			return;
		}
		if (callback) {
			const listResp = await getWebDownloadList(tbKey, { id });
			const info = (
				Array.isArray(listResp.data) ? listResp.data[0] : listResp.data
			) as TorBoxWebDownload;
			if (info) await callback(convertToTbWebDownloadUserTorrent(info));
		}
		toast.success('Web download added.', magnetToastOptions);
	} catch (error) {
		console.error(
			'Error adding web download:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		if (error instanceof TorBoxRateLimitError) {
			toast.error(
				'TorBox rate limit exceeded. Please wait and try again.',
				magnetToastOptions
			);
		} else {
			const tbError = getTbError(error);
			toast.error(
				tbError ? `TorBox error: ${tbError}` : 'Failed to add web download.',
				magnetToastOptions
			);
		}
		throw error;
	}
};

export const handleAddMultipleWebDownloadsInTb = async (
	tbKey: string,
	links: string[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	let rateLimited = false;
	for (let i = 0; i < links.length; i++) {
		if (i > 0) await delay(TB_BATCH_MAGNET_DELAY);
		try {
			await handleAddWebDownloadInTb(tbKey, links[i]);
			success++;
		} catch (error) {
			if (error instanceof TorBoxRateLimitError) {
				rateLimited = true;
				break; // Stop processing if rate limited
			}
		}
	}
	if (callback) await callback();
	if (rateLimited) {
		if (success > 0) {
			toast(
				`Added ${success} web download${success === 1 ? '' : 's'} before rate limit.`,
				magnetToastOptions
			);
		}
	} else {
		toast(
			`Added ${success} web download${success === 1 ? '' : 's'} to TorBox.`,
			magnetToastOptions
		);
	}
};

const PM_BATCH_MAGNET_DELAY = process.env.VITEST_WORKER_ID ? 0 : 250;

/**
 * Adds a magnet to Premiumize's cloud.
 *
 * Cached content finishes immediately - there is no queue wait - so the transfer
 * is read back straight away to build the library row. Re-adding a hash that is
 * already in the transfer list returns the existing id and creates nothing,
 * which is where Premiumize differs from Real-Debrid: no duplicate to clean up.
 */
export const handleAddAsMagnetInPm = async (
	pmKey: string,
	hash: string,
	callback?: (torrent: UserTorrent) => Promise<void>,
	silent: boolean = false
) => {
	const sourceHash = extractTorrentInputs(hash)[0]?.hash ?? hash.toLowerCase();
	try {
		const created = await createPremiumizeTransfer(pmKey, toMagnetUri(hash));
		if (!created.id) throw new Error('Missing transfer ID');

		if (callback) {
			const [transfers, root] = await Promise.all([
				listPremiumizeTransfers(pmKey),
				listPremiumizeFolder(pmKey),
			]);
			const transfer = transfers.find((t) => t.id === created.id);
			if (transfer) {
				// Files come from the transfer's own folder rather than
				// `item/listall`, which would pull the whole account back for one
				// add.
				const folder = transfer.folder_id
					? await listPremiumizeFolder(pmKey, transfer.folder_id).catch(() => null)
					: null;
				const files = (folder?.content ?? [])
					.filter((entry) => entry.type === 'file')
					.map((entry) => ({
						id: entry.id,
						name: entry.name,
						created_at: entry.created_at ?? 0,
						size: entry.size ?? 0,
						path: `${transfer.name}/${entry.name}`,
					}));
				const [source] = buildPremiumizeRowSources([transfer], root.content ?? [], files);
				await callback(convertToPremiumizeUserTorrent(source, sourceHash));
			}
		}

		if (!silent) toast.success('Transfer added.', magnetToastOptions);
	} catch (error) {
		console.error(
			'Error adding transfer to Premiumize:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		if (!silent) {
			const message = error instanceof PremiumizeError ? error.message : null;
			toast.error(
				message ? `Premiumize error: ${message}` : 'Failed to add transfer.',
				magnetToastOptions
			);
		}
		throw error;
	}
};

export const handleAddMultipleHashesInPm = async (
	pmKey: string,
	hashes: string[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	for (let i = 0; i < hashes.length; i++) {
		if (i > 0) await delay(PM_BATCH_MAGNET_DELAY);
		try {
			await handleAddAsMagnetInPm(pmKey, hashes[i], undefined, true);
			success++;
		} catch (error) {
			console.error(
				'Error adding hash in Premiumize:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}
	if (callback) await callback();
	toast(
		`Added ${success} ${success === 1 ? 'hash' : 'hashes'} to Premiumize.`,
		magnetToastOptions
	);
};

export const handleAddMultipleTorrentFilesInPm = async (
	pmKey: string,
	files: File[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	for (let i = 0; i < files.length; i++) {
		if (i > 0) await delay(PM_BATCH_MAGNET_DELAY);
		try {
			await uploadPremiumizeTorrentFile(pmKey, files[i]);
			success++;
		} catch (error) {
			console.error(
				'Error uploading torrent file to Premiumize:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}
	if (callback) await callback();
	toast(
		`Added ${success} torrent file${success === 1 ? '' : 's'} to Premiumize.`,
		magnetToastOptions
	);
};

const OC_BATCH_MAGNET_DELAY = process.env.VITEST_WORKER_ID ? 0 : 250;

/**
 * Adds a magnet to Offcloud's cloud.
 *
 * Two measured behaviours shape this (`docs/providers/offcloud.md`):
 *
 *  - **A garbage magnet is accepted.** `magnet:?xt=urn:btih:zzzz` comes back
 *    `200` with a requestId and then sits in `created` / "Loading..."
 *    indefinitely - nothing upstream ever refuses it and nothing ever finishes
 *    it. `isValidBtih` is checked here so the user gets a sentence rather than a
 *    zombie row they then have to remove.
 *  - **A cached magnet finishes inside the add response**, `status:
 *    "downloaded"` synchronously, Premiumize-style. So the toast can tell the
 *    user whether they can play it now or have to wait, without a poll.
 *
 * Idempotent while the item lives: re-submitting the same magnet returns the
 * same `requestId` and creates nothing, so a double click is harmless. After a
 * removal the same magnet gets a new id.
 */
export const handleAddAsMagnetInOc = async (
	ocKey: string,
	hash: string,
	callback?: (torrent: UserTorrent) => Promise<void>,
	silent: boolean = false
) => {
	const sourceHash = extractTorrentInputs(hash)[0]?.hash ?? null;
	if (!sourceHash || !isValidBtih(sourceHash)) {
		// Refused before the request, not after: Offcloud would take it.
		if (!silent) toast.error('That is not a valid info hash.', magnetToastOptions);
		throw new OffcloudError(`"${hash}" is not a valid info hash.`, 'invalid_info_hash');
	}

	try {
		// Always the full magnet form. `/cloud` accepts a bare hash from us only
		// because we build the magnet here; its `/cache/info` sibling silently
		// reports cached content as uncached when handed a bare hash, so the
		// magnet form is the house rule for every Offcloud call that takes a url.
		const added = await addOffcloudCloud(ocKey, toMagnetUri(hash));
		if (!added.requestId) throw new Error('Missing transfer ID');

		// The hash is known here - it is what was just submitted - so the row is
		// built with it rather than re-derived from Offcloud's rewritten
		// `originalLink`.
		if (callback) await callback(convertToOffcloudUserTorrent(added, sourceHash.toLowerCase()));

		if (!silent) {
			toast.success(
				added.status === 'downloaded'
					? 'Cached on Offcloud — ready to play.'
					: 'Added to Offcloud — downloading.',
				magnetToastOptions
			);
		}
	} catch (error) {
		console.error(
			'Error adding magnet to Offcloud:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		if (!silent) {
			const message = error instanceof OffcloudError ? error.message : null;
			toast.error(
				message ? `Offcloud error: ${message}` : 'Failed to add to Offcloud.',
				magnetToastOptions
			);
		}
		throw error;
	}
};

export const handleAddMultipleHashesInOc = async (
	ocKey: string,
	hashes: string[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	for (let i = 0; i < hashes.length; i++) {
		if (i > 0) await delay(OC_BATCH_MAGNET_DELAY);
		try {
			await handleAddAsMagnetInOc(ocKey, hashes[i], undefined, true);
			success++;
		} catch (error) {
			console.error(
				'Error adding hash in Offcloud:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}
	if (callback) await callback();
	toast(`Added ${success} ${success === 1 ? 'hash' : 'hashes'} to Offcloud.`, magnetToastOptions);
};

export const handleAddMultipleTorrentFilesInOc = async (
	ocKey: string,
	files: File[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	for (let i = 0; i < files.length; i++) {
		if (i > 0) await delay(OC_BATCH_MAGNET_DELAY);
		try {
			await addOffcloudTorrentFile(ocKey, files[i]);
			success++;
		} catch (error) {
			console.error(
				'Error uploading torrent file to Offcloud:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}
	if (callback) await callback();
	toast(
		`Added ${success} torrent file${success === 1 ? '' : 's'} to Offcloud.`,
		magnetToastOptions
	);
};

const DL_BATCH_MAGNET_DELAY = process.env.VITEST_WORKER_ID ? 0 : 250;

/**
 * Debrid-Link's refusals, in the words a user can act on.
 *
 * The vendor publishes a 40-code taxonomy and these are the ones a search-page
 * add can actually hit. Each is a *different* action on the user's part - wait
 * for tomorrow's reset, free an active slot, pick a smaller release - so
 * collapsing them into "failed to add" throws away the only useful part of the
 * answer. The numbers come from `/seedbox/limits` on a premium account
 * (`docs/providers/debrid-link.md` §4).
 */
const DL_ERROR_MESSAGES: Record<string, string> = {
	maxTorrent: 'Daily Debrid-Link torrent quota (50) reached — try again after the daily reset.',
	maxData: "Debrid-Link's daily data quota is used up — try again after the daily reset.",
	torrentTooBig: 'Too big for Debrid-Link — its limit is 1 TiB per torrent.',
	maxTransfer: "Debrid-Link's 20 active transfers are full — wait for one to finish.",
	badTorrentFile: 'Debrid-Link could not read that magnet.',
	// Only a bare-hash add can answer this, which is the hash-list path: a bare
	// hash is accepted only when the content is already cached. The search page
	// sends the full magnet and never sees it.
	notAddTorrent: 'Not cached on Debrid-Link.',
	badToken: 'Debrid-Link sign-in expired — sign in again.',
	serverNotAllowed:
		'Debrid-Link refuses this network — its account gate blocks VPNs and servers.',
};

const dlErrorMessage = (error: unknown): string | null => {
	if (!(error instanceof DebridLinkError)) return null;
	if (error.code === 'floodDetected') {
		// The lockout is an hour long and applies to the endpoint, so telling the
		// user "try again" without a number invites them to spend the hour
		// finding out. The client tracks the remainder locally and answers
		// without a request once it knows.
		const minutes = error.retryAfterMs ? Math.ceil(error.retryAfterMs / 60_000) : 0;
		return minutes > 0
			? `Debrid-Link rate-limited this action — locked for about ${minutes} more minute${minutes === 1 ? '' : 's'}.`
			: 'Debrid-Link rate-limited this action — locked for an hour.';
	}
	return DL_ERROR_MESSAGES[error.code] ?? error.message ?? null;
};

/**
 * Adds a magnet to the user's Debrid-Link seedbox.
 *
 * **The full magnet, never the bare hash.** Debrid-Link accepts both, but a bare
 * hash is only accepted when the content is already cached — that is the whole
 * of its cache probe now that `/seedbox/cached` is disabled. On a search page
 * the button means "add this", so a magnet is what gets sent and an uncached
 * release downloads for real. `handleAddMultipleHashesInDl` is the one place
 * that wants the other behaviour.
 *
 * The response tells the whole story on its own: cached content comes back
 * synchronously complete (`status: 100`, live URLs, ~150 ms), so the toast can
 * say "ready" or "downloading" without a single poll.
 *
 * **A double click is harmless and there is no dedup code on purpose.** The add
 * is idempotent by hash and the torrent id is stable — a duplicate add, a bare
 * hash add and even a re-add after removal all return the same id — so a second
 * click costs one request and changes nothing.
 */
export const handleAddAsMagnetInDl = async (
	dlKey: string,
	hash: string,
	callback?: (torrent: UserTorrent, raw: DebridLinkTorrent) => Promise<void>,
	silent: boolean = false
) => {
	const sourceHash = extractTorrentInputs(hash)[0]?.hash ?? hash.toLowerCase();
	try {
		const torrent = await addSeedboxTorrent(dlKey, toMagnetUri(hash));
		if (!torrent?.id) {
			if (!silent) toast.error('Debrid-Link added it without an ID.', magnetToastOptions);
			return;
		}

		if (callback) await callback(convertToDlUserTorrent(torrent, sourceHash), torrent);

		if (!silent) {
			toast.success(
				// `>=`, never `=== 100`: the lower states are flags that combine,
				// and the vendor's own sample carries `status: 6`.
				isDlFinished(torrent.status)
					? 'Cached on Debrid-Link — ready to play.'
					: 'Added to Debrid-Link — downloading.',
				magnetToastOptions
			);
		}
	} catch (error) {
		console.error(
			'Error adding magnet to Debrid-Link:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		if (!silent) {
			const message = dlErrorMessage(error);
			toast.error(message ?? 'Failed to add to Debrid-Link.', magnetToastOptions);
		}
		throw error;
	}
};

/**
 * Adds a hash to Debrid-Link only if Debrid-Link already holds it whole: the "cached only" add
 * the season-pack adder runs. The bare hash is what makes it so - Debrid-Link refuses one it
 * does not hold (`notAddTorrent`, at no cost) - and an admission short of whole (seen at 27%
 * and 97%) is taken back, since it is not something the viewer can play now.
 */
export const handleAddCachedInDl = async (
	dlKey: string,
	hash: string,
	callback?: (torrent: UserTorrent, raw: DebridLinkTorrent) => Promise<void>
): Promise<'added' | 'not_cached' | 'partial'> => {
	const bare = (extractTorrentInputs(hash)[0]?.hash ?? hash).toLowerCase();
	let torrent: DebridLinkTorrent;
	try {
		torrent = await addSeedboxTorrent(dlKey, bare);
	} catch (error) {
		if (error instanceof DebridLinkError && error.code === 'notAddTorrent') return 'not_cached';
		throw error;
	}
	if (!(isDlFinished(torrent.status) || torrent.downloadPercent >= 100)) {
		try {
			await deleteSeedboxTorrents(dlKey, [torrent.id]);
		} catch {
			// left in the account; the viewer sees it in their library
		}
		return 'partial';
	}
	if (callback) await callback(convertToDlUserTorrent(torrent, bare), torrent);
	return 'added';
};

/**
 * Adds many hashes to Debrid-Link, **as bare hashes**.
 *
 * This is the one surface where "only land it if it is already cached" is the
 * right semantics. A hash list is hundreds of rows and the account's whole day
 * is 50 torrents, so sending magnets here would let one click start fifty real
 * downloads and exhaust the quota — the search page's per-row button is where a
 * user asks for that, one release at a time and knowingly.
 *
 * A miss answers `notAddTorrent` and costs nothing, so misses are counted into
 * the summary rather than toasted one by one. Two codes stop the sweep instead
 * of being counted: `maxTorrent` means every remaining add would be refused for
 * the rest of the day, and `floodDetected` means Debrid-Link has locked the
 * endpoint for an hour — carrying on either way is spending requests to collect
 * the same refusal.
 */
export const handleAddMultipleHashesInDl = async (
	dlKey: string,
	hashes: string[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	let notCached = 0;
	let refused = 0;
	let abortedBy: string | null = null;

	for (let i = 0; i < hashes.length; i++) {
		if (i > 0) await delay(DL_BATCH_MAGNET_DELAY);
		try {
			// A bare hash, deliberately - see above. `toMagnetUri` is not used
			// here, and this is the only caller that must not use it.
			const torrent = await addSeedboxTorrent(dlKey, hashes[i].trim());
			if (torrent?.id) success++;
		} catch (error) {
			const code = error instanceof DebridLinkError ? error.code : null;
			if (code === 'notAddTorrent') {
				notCached++;
				continue;
			}
			if (code === 'maxTorrent' || code === 'floodDetected') {
				abortedBy = code;
				break;
			}
			refused++;
			console.error(
				'Error adding hash in Debrid-Link:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}

	if (callback) await callback();

	const parts = [`Added ${success} ${success === 1 ? 'hash' : 'hashes'} to Debrid-Link`];
	if (notCached > 0) parts.push(`${notCached} not cached`);
	if (refused > 0) parts.push(`${refused} refused`);
	toast(`${parts.join(' — ')}.`, magnetToastOptions);

	if (abortedBy) {
		toast.error(
			abortedBy === 'maxTorrent'
				? DL_ERROR_MESSAGES.maxTorrent
				: 'Debrid-Link rate-limited this action — locked for an hour. Stopped early.',
			magnetToastOptions
		);
	}
};

/** Full magnets are intentional downloads; unlike bare hash lists they may consume quota. */
export const handleAddMultipleMagnetsInDl = async (
	dlKey: string,
	magnets: string[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	for (let i = 0; i < magnets.length; i++) {
		if (i > 0) await delay(DL_BATCH_MAGNET_DELAY);
		try {
			await handleAddAsMagnetInDl(dlKey, magnets[i], undefined, true);
			success++;
		} catch (error) {
			console.error(
				'Error adding magnet in Debrid-Link:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}
	if (callback) await callback();
	toast(`Added ${success} magnet${success === 1 ? '' : 's'} to Debrid-Link.`, magnetToastOptions);
};

export const handleAddMultipleTorrentFilesInDl = async (
	dlKey: string,
	files: File[],
	callback?: () => Promise<void>
) => {
	let success = 0;
	for (let i = 0; i < files.length; i++) {
		if (i > 0) await delay(DL_BATCH_MAGNET_DELAY);
		try {
			await addSeedboxTorrentFile(dlKey, files[i]);
			success++;
		} catch (error) {
			console.error(
				'Error uploading torrent file to Debrid-Link:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}
	if (callback) await callback();
	toast(
		`Added ${success} torrent file${success === 1 ? '' : 's'} to Debrid-Link.`,
		magnetToastOptions
	);
};

const PT_BATCH_DELAY = process.env.VITEST_WORKER_ID ? 0 : 250;
/** A known torrent was COMPLETED about 1.4 s after its add (recorded 2026-11-15). */
const PT_REFETCH_DELAY = process.env.VITEST_WORKER_ID ? 0 : 1500;

/**
 * The account's transfers by hash, asked of put.io itself: put.io does not dedupe
 * (the same magnet twice made a second transfer and folder, recorded), and this
 * browser's copy of the library is empty or stale on a fresh load. A failed
 * transfer does not count as held.
 */
const putioTransfersByHash = async (ptKey: string): Promise<Map<string, PutioTransfer>> => {
	const byHash = new Map<string, PutioTransfer>();
	for (const transfer of await listPutioTransfers(ptKey)) {
		const hash = putioTransferHash(transfer);
		if (hash && transfer.status !== 'ERROR') byHash.set(hash, transfer);
	}
	return byHash;
};

/** Hashes with a put.io add under way in this tab, so a second click cannot add twice. */
const ptAddsInFlight = new Set<string>();

/** put.io's refusals are already readable (see `PutioError`); anything else is not. */
const ptErrorMessage = (error: unknown): string | null =>
	error instanceof PutioError ? error.message : null;

/**
 * Adds a magnet to put.io. There is no cache check to ask first, so every add
 * spends the account's storage; `addPutioTransfer` validates the hash and
 * checks the size against free space before it asks. Logs carry the error
 * code only: put.io asks apps to keep names and URLs out of logs.
 */
export const handleAddAsMagnetInPt = async (
	ptKey: string,
	hash: string,
	callback?: (torrent: UserTorrent) => Promise<void>,
	silent: boolean = false
) => {
	const sourceHash = extractTorrentInputs(hash)[0]?.hash ?? null;
	if (!sourceHash || !isValidHash(sourceHash)) {
		if (!silent) toast.error('That is not a valid info hash.', magnetToastOptions);
		throw new PutioError('That is not a valid info hash.', 'invalid_info_hash');
	}
	const claim = `${ptKey}:${sourceHash}`;
	if (ptAddsInFlight.has(claim)) return;
	ptAddsInFlight.add(claim);
	try {
		const held = (await putioTransfersByHash(ptKey)).get(sourceHash);
		if (held) {
			// Handed back like an add, so the page shows the row it already has.
			if (callback) await callback(convertToPutioUserTorrent(held, sourceHash));
			if (!silent) toast('Already in your put.io.', magnetToastOptions);
			return;
		}
		const added = await addPutioTransfer(ptKey, toMagnetUri(hash));
		// The add answers before put.io has read the magnet: no name, hash, size or
		// files yet (recorded). One more look a moment later finds most of them.
		await delay(PT_REFETCH_DELAY);
		const fresh = await getPutioTransfer(ptKey, added.id).catch(() => added);
		const row = convertToPutioUserTorrent(fresh, sourceHash);
		if (callback) await callback(row);
		if (!silent) {
			toast.success(
				row.status === UserTorrentStatus.finished
					? 'On put.io — ready.'
					: 'Added to put.io — downloading.',
				magnetToastOptions
			);
		}
	} catch (error) {
		console.error(
			'Error adding magnet to put.io:',
			error instanceof PutioError ? error.code : 'unknown'
		);
		if (!silent)
			toast.error(ptErrorMessage(error) ?? 'Failed to add to put.io.', magnetToastOptions);
		throw error;
	} finally {
		ptAddsInFlight.delete(claim);
	}
};

/**
 * Adds many magnets or hashes to put.io, `ADD_MULTI_CHUNK_SIZE` per request.
 *
 * Each chunk is checked against free space before it is sent. A thrown error is
 * about the account or the request, never one URL (those come back in
 * `errors`): no plan, no space, rate limited, signed out. Every later chunk
 * would collect the same answer, so the sweep stops there and says why.
 */
export const handleAddMultipleHashesInPt = async (
	ptKey: string,
	sources: string[],
	callback?: () => Promise<void>
) => {
	// Claimed before the first await, so a second sweep started meanwhile skips them.
	const mine: string[] = [];
	const valid: string[] = [];
	let invalid = 0;
	for (const source of sources) {
		const hash = extractTorrentInputs(source)[0]?.hash;
		if (!hash || !isValidHash(hash)) {
			invalid++;
			continue;
		}
		const claim = `${ptKey}:${hash}`;
		if (!ptAddsInFlight.has(claim)) {
			ptAddsInFlight.add(claim);
			mine.push(claim);
			valid.push(source);
		}
	}
	let added = 0;
	let refused = invalid;
	let stoppedBy: string | null = null;
	let skipped = sources.length - invalid - valid.length;
	try {
		// One listing per sweep, for the same reason as a single add.
		const held = await putioTransfersByHash(ptKey);
		const fresh = valid.filter((source) => !held.has(extractTorrentInputs(source)[0].hash));
		skipped += valid.length - fresh.length;
		valid.splice(0, valid.length, ...fresh);
	} catch (error) {
		stoppedBy = ptErrorMessage(error) ?? 'Could not read your put.io transfers.';
		valid.length = 0;
	}
	for (let i = 0; i < valid.length; i += ADD_MULTI_CHUNK_SIZE) {
		if (i > 0) await delay(PT_BATCH_DELAY);
		try {
			const result = await addPutioTransfers(
				ptKey,
				valid.slice(i, i + ADD_MULTI_CHUNK_SIZE).map(toMagnetUri)
			);
			added += result.transfers.length;
			refused += result.errors.length;
		} catch (error) {
			console.error(
				'Error adding magnets to put.io:',
				error instanceof PutioError ? error.code : 'unknown'
			);
			stoppedBy = ptErrorMessage(error) ?? 'put.io refused the request.';
			break;
		}
	}
	mine.forEach((claim) => ptAddsInFlight.delete(claim));
	if (callback) await callback();
	const parts = [`Added ${added} to put.io`];
	if (skipped > 0) parts.push(`${skipped} already there`);
	if (refused > 0) parts.push(`${refused} refused`);
	toast(`${parts.join(' — ')}.`, magnetToastOptions);
	if (stoppedBy) toast.error(`${stoppedBy} Stopped early.`, magnetToastOptions);
};

/** Skip held or pending hashes, then upload the remaining files one at a time. */
export const handleAddMultipleTorrentFilesInPt = async (
	ptKey: string,
	files: File[],
	callback?: () => Promise<void>
) => {
	const claims: string[] = [];
	const candidates: { file: File; hash?: string }[] = [];
	let added = 0;
	let duplicate = 0;
	let alreadyHeld = 0;
	let stoppedBy: string | null = null;
	try {
		for (const file of files) {
			const hash = await getHashOfTorrent(file);
			if (hash) {
				const claim = `${ptKey}:${hash}`;
				if (ptAddsInFlight.has(claim)) {
					duplicate++;
					continue;
				}
				ptAddsInFlight.add(claim);
				claims.push(claim);
			}
			candidates.push({ file, hash });
		}
		const held = claims.length ? await putioTransfersByHash(ptKey) : undefined;
		let attempted = false;
		for (const { file, hash } of candidates) {
			if (hash && held?.has(hash)) {
				alreadyHeld++;
				continue;
			}
			if (attempted) await delay(PT_BATCH_DELAY);
			attempted = true;
			try {
				await uploadPutioTorrentFile(ptKey, file);
				added++;
			} catch (error) {
				console.error(
					'Error uploading torrent file to put.io:',
					error instanceof PutioError ? error.code : 'unknown'
				);
				if (error instanceof PutioError && [401, 402, 429].includes(error.status)) {
					stoppedBy = error.message + ' Stopped early.';
					break;
				}
				toast.error(
					ptErrorMessage(error) ?? 'Failed to upload a .torrent file to put.io.',
					magnetToastOptions
				);
			}
		}
	} catch (error) {
		stoppedBy =
			(ptErrorMessage(error) ?? 'Could not read your put.io transfers.') +
			' No files were uploaded.';
	} finally {
		claims.forEach((claim) => ptAddsInFlight.delete(claim));
	}
	if (callback) await callback();
	const summary = [`Added ${added} torrent file${added === 1 ? '' : 's'} to put.io`];
	if (alreadyHeld) summary.push(`${alreadyHeld} already there`);
	if (duplicate) summary.push(`${duplicate} duplicate${duplicate === 1 ? '' : 's'} skipped`);
	toast(`${summary.join(' — ')}.`, magnetToastOptions);
	if (stoppedBy) toast.error(stoppedBy, magnetToastOptions);
};
