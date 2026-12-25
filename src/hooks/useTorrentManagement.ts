import { useLibraryCache } from '@/contexts/LibraryCacheContext';
import { flattenMagnetFiles } from '@/services/allDebrid';
import type { DebridLinkTorrent } from '@/services/debridLink';
import { SearchResult } from '@/services/mediasearch';
import { rdAddPauseRemainingMs } from '@/services/realDebrid';
import { TorrentInfoResponse } from '@/services/types';
import UserTorrentDB from '@/torrent/db';
import { UserTorrent, UserTorrentStatus } from '@/torrent/userTorrent';
import {
	handleAddAsMagnetInAd,
	handleAddAsMagnetInDl,
	handleAddAsMagnetInOc,
	handleAddAsMagnetInPm,
	handleAddAsMagnetInPt,
	handleAddAsMagnetInRd,
	handleAddAsMagnetInTb,
	handleAddCachedInDl,
	TorBoxNotCachedError,
} from '@/utils/addMagnet';
import {
	removeAvailability,
	reportAdNotCached,
	submitAvailability,
	submitAvailabilityAd,
} from '@/utils/availability';
import { getLocalStorageBoolean, getLocalStorageString } from '@/utils/browserStorage';
import {
	createDebridUploaderJob,
	findJoinableTransfer,
	followTransferToRd,
	isDuplicateResponse,
	needsRdHandoff,
	settleCompletedTransfer,
	trackDebridUploaderJob,
	transferContextFromPath,
	updateTrackedDebridUploaderJob,
} from '@/utils/debridUploader';
import { isRdBlockedName } from '@/utils/deInfringe';
import {
	handleDeleteAdTorrent,
	handleDeleteDlTorrent,
	handleDeleteOcTorrent,
	handleDeletePmTorrent,
	handleDeletePtTorrent,
	handleDeleteRdTorrent,
	handleDeleteTbTorrent,
} from '@/utils/deleteTorrent';
import { shareDlAnswer } from '@/utils/dlAvailability';
import { convertToUserTorrent } from '@/utils/fetchTorrents';
import { clearedToAdd } from '@/utils/programGuard';
import { removeProviderRows } from '@/utils/removeProviderRows';
import { tbHeldUnderAnotherHash } from '@/utils/tbHeldElsewhere';
import { generateTokenAndHash } from '@/utils/token';
import { TRANSFER_LABELS, TRANSFER_STEP_TOAST_MS, TRANSFER_TOAST_MS } from '@/utils/transferPhase';
import { exceedsTransferSizeCap, tooLargeMessage } from '@/utils/transferSize';
import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';

const torrentDB = new UserTorrentDB();

const SERVICE_LABELS = { tb: 'TorBox', pm: 'Premiumize', oc: 'Offcloud' } as const;

/**
 * Extras for an `addRd` call that the page's own state cannot answer.
 *
 * Both exist for the same caller: a run that adds releases for seasons other
 * than the one on screen. Such a run has the row in hand but `searchResults`
 * does not hold it, and it reports its own progress rather than letting each
 * add narrate itself.
 */
export type AddTbOptions = {
	onlyIfCached?: boolean;
	/** The row being added, when it is not in `searchResults`. */
	row?: SearchResult;
	/** Suppress the per-add toasts; the caller is reporting progress itself. */
	silent?: boolean;
};

export type AddRdOptions = {
	/** The row being added, when it is not in `searchResults`. */
	row?: SearchResult;
	/** Suppress the per-add toasts; the caller is reporting progress itself. */
	silent?: boolean;
	/**
	 * Called when RD answered the add with a 451 its name does not explain:
	 * most likely the whole account is paused, not this release refused (see
	 * `rdAddPause.ts`). A bulk run uses it to try the same release again once
	 * the pause is over, instead of reporting it missing. Only RD calls it.
	 */
	onPaused?: () => void;
};

export type AddAdOptions = AddRdOptions & {
	/**
	 * Keep the magnet only when AllDebrid serves it at once, and answer whether
	 * it did. Without it an uncached add stays in the account downloading from
	 * peers, which is right for a click on one row and wrong for a bulk run that
	 * promised cached releases only.
	 */
	onlyIfCached?: boolean;
};

/** The services `addCached` can judge. Debrid-Link's is its bare-hash add, which takes only what it holds. */
export type CachedAddService = 'rd' | 'ad' | 'tb' | 'pm' | 'oc' | 'dl';

export function useTorrentManagement(
	rdKey: string | null,
	adKey: string | null,
	torboxKey: string | null,
	premiumizeKey: string | null,
	offcloudKey: string | null,
	debridLinkKey: string | null,
	imdbId: string,
	searchResults: SearchResult[],
	setSearchResults: React.Dispatch<React.SetStateAction<SearchResult[]>>,
	putioKey: string | null = null
) {
	const [hashAndProgress, setHashAndProgress] = useState<Record<string, number>>({});
	const {
		addTorrent: addToCache,
		removeTorrent: removeFromCache,
		libraryItems,
	} = useLibraryCache();

	// Hashes whose `tb:` key comes only from another TorBox row's alternatives (tbHeldElsewhere).
	const [tbHeldElsewhere, setTbHeldElsewhere] = useState<ReadonlySet<string>>(new Set());
	const tbHeldElsewhereRef = useRef<ReadonlySet<string>>(new Set());

	/**
	 * Shows releases TorBox holds under another hash, from a read of the whole
	 * library, and stops showing ones it no longer does. `records` are the exact
	 * keys that read set, which an alternative never replaces.
	 */
	const showTbHeldElsewhere = useCallback(
		(torrents: UserTorrent[], records: Record<string, number>) => {
			const held = tbHeldUnderAnotherHash(torrents);
			const dropped = [...tbHeldElsewhereRef.current].filter(
				(h) => !held.has(h) && !(`tb:${h}` in records)
			);
			const heldHashes = new Set(held.keys());
			tbHeldElsewhereRef.current = heldHashes;
			setTbHeldElsewhere(heldHashes);
			setHashAndProgress((prev) => {
				const next = { ...prev };
				for (const h of dropped) delete next[`tb:${h}`];
				for (const [h, progress] of held) next[`tb:${h}`] = progress;
				return next;
			});
		},
		[]
	);

	const fetchHashAndProgress = useCallback(
		async (hash?: string) => {
			const torrents = await torrentDB.all();
			const records: Record<string, number> = {};
			for (const t of torrents) {
				if (hash && t.hash !== hash) continue;
				records[`${t.id.substring(0, 3)}${t.hash}`] = t.progress;
			}
			setHashAndProgress((prev) => ({ ...prev, ...records }));
			if (!hash) showTbHeldElsewhere(torrents, records);
		},
		[showTbHeldElsewhere]
	);

	/**
	 * Rereads the library for TorBox alone: its `tb:` keys, exact and held under
	 * another hash, replace the ones shown. Every other service's keys stay as
	 * they are. For the end of a TorBox bulk add.
	 */
	const refreshTbKeys = useCallback(async () => {
		const torrents = await torrentDB.all();
		const records: Record<string, number> = {};
		for (const t of torrents) {
			if (t.id.startsWith('tb:')) records[`tb:${t.hash}`] = t.progress;
		}
		setHashAndProgress((prev) => {
			const next: Record<string, number> = {};
			for (const [key, value] of Object.entries(prev)) {
				if (!key.startsWith('tb:')) next[key] = value;
			}
			return Object.assign(next, records);
		});
		showTbHeldElsewhere(torrents, records);
	}, [showTbHeldElsewhere]);

	// A page opened before the library finished loading read no put.io rows from the
	// local copy, so every release it holds offered "Add" (and put.io does not
	// dedupe). Filled in here once the library has them.
	useEffect(() => {
		const rows = (libraryItems ?? []).filter((t) => t.id.startsWith('pt:') && t.hash);
		if (rows.length === 0) return;
		setHashAndProgress((prev) => ({
			...prev,
			...Object.fromEntries(rows.map((t) => [`pt:${t.hash}`, t.progress])),
		}));
	}, [libraryItems]);

	const addRd = useCallback(
		async (
			hash: string,
			isCheckingAvailability = false,
			deleteIfNotInstant = false,
			opts?: AddRdOptions
		): Promise<any> => {
			if (!rdKey) return;

			// An availability check never waits for the account's pause: it is a
			// probe, and a probe fired into the pause is refused whatever the
			// answer would have been. Unanswered (null) is what it is; the caller
			// reads it as "RD did not say" through `isRdThrottling`.
			if (isCheckingAvailability && rdAddPauseRemainingMs(rdKey) > 0) return null;

			// Read searchResults at call time via closure - no need for dependency.
			// A bulk run over seasons the page never rendered has no row to find,
			// so it passes the one it is working from: without it the blocked-name
			// test below reads an empty title and takes a blocked name's 451 for
			// the account's pause.
			const torrentResult = opts?.row ?? searchResults.find((r) => r.hash === hash);
			const wasMarkedAvailable = torrentResult?.rdAvailable || false;
			let torrentInfo: TorrentInfoResponse | null = null;

			// Every path DMM has heard of for this torrent. RD judges an add on the
			// torrent's root name, and the row title is often the space-separated
			// display form that has lost the dots the block keys on, while a path's
			// leading folder still carries the real root name. RD also refuses to
			// stream a file whose own name matches. Reading the title alone takes
			// a real block for the account's pause and waits it out for nothing.
			// The lists disagree only on `fileId`, never on filenames, so all
			// three are worth reading.
			const knownFilenames = [
				...(torrentResult?.files ?? []),
				...(torrentResult?.tbFiles ?? []),
				...(torrentResult?.rdFiles ?? []),
			].map((f) => f.filename);

			const addResult = await handleAddAsMagnetInRd(
				rdKey,
				hash,
				async (info: TorrentInfoResponse) => {
					torrentInfo = info;
					const [tokenWithTimestamp, tokenHash] = await generateTokenAndHash();

					// Only handle false positives for actual usage, not service checks
					if (!isCheckingAvailability && wasMarkedAvailable) {
						// Check for false positive conditions
						const isFalsePositive =
							info.status !== 'downloaded' ||
							info.progress !== 100 ||
							info.files?.filter((f) => f.selected === 1).length === 0;

						if (isFalsePositive) {
							// Remove false positive from availability database
							// DMM reads this add from RD itself before it forgets the row
							try {
								await removeAvailability(
									tokenWithTimestamp,
									tokenHash,
									hash,
									`Status: ${info.status}, Progress: ${info.progress}%, Selected files: ${
										info.files?.filter((f) => f.selected === 1).length || 0
									}`,
									{ rdKey, torrentId: info.id }
								);
							} catch {
								// the row stays; the next add tries again
							}

							// Update UI
							setSearchResults((prev) =>
								prev.map((r) =>
									r.hash === hash ? { ...r, rdAvailable: false } : r
								)
							);

							if (!opts?.silent) toast.error('Torrent misflagged as RD available.');
						}
					}

					// Only submit availability for truly available torrents, and only
					// under an IMDb id: the first title a row is filed under stays, so an
					// anime page filing one under anything else would keep a shared row
					// off the show page it belongs to.
					if (
						info.status === 'downloaded' &&
						info.progress === 100 &&
						/^tt\d+$/.test(imdbId)
					) {
						try {
							await submitAvailability(
								tokenWithTimestamp,
								tokenHash,
								rdKey,
								info.id,
								imdbId
							);
						} catch {
							// DMM refused it (not mostly video, expired) or RD did not answer
						}
					}

					const userTorrent = convertToUserTorrent(info);
					await torrentDB.add(userTorrent);
					addToCache(userTorrent); // Update global cache

					// Immediately update hashAndProgress state for this torrent
					setHashAndProgress((prev) => ({
						...prev,
						[`${userTorrent.id.substring(0, 3)}${userTorrent.hash}`]:
							userTorrent.progress,
					}));

					await fetchHashAndProgress(hash);
				},
				deleteIfNotInstant,
				0,
				// `silent` suppresses the per-add toasts. An availability check has
				// always been silent; a bulk run must be too, or one progress
				// notice competes with three toasts per season.
				isCheckingAvailability || !!opts?.silent,
				torrentResult?.title ?? '',
				0,
				knownFilenames,
				// Shown cached but not instant: DMM checks the add with RD while it still exists
				!isCheckingAvailability && wasMarkedAvailable
					? async (torrentId: string) => {
							const [key, solution] = await generateTokenAndHash();
							const removed = await removeAvailability(
								key,
								solution,
								hash,
								'Torrent not instant; deleted from RD',
								{ rdKey, torrentId }
							);
							if (removed?.success) {
								setSearchResults((prev) =>
									prev.map((r) =>
										r.hash === hash ? { ...r, rdAvailable: false } : r
									)
								);
							}
						}
					: undefined
			);

			if (addResult === 'paused') opts?.onPaused?.();

			// Clean up false positives: when the torrent wasn't instant (deleteIfNotInstant)
			// or when RD rejected it as infringing, remove from availability database.
			//
			// A 451 `infringing_file` only counts as a rejection when the name is
			// one RD actually blocks. RD answers that same status whenever it is
			// refusing every add on the account for a while — Big Buck Bunny
			// included, measured 2026-10-04/05 — and a single "Check RD" sweep
			// over a season page is exactly the run of adds that brings one on.
			// Since a row here only exists because RD once served the torrent at
			// 100%, and the row is shared by every user, trusting the raw status
			// evicted 285 working hashes in one day. So the name gates the
			// eviction, and a `paused` add — a 451 the name did not explain —
			// never evicts at all, not even through the not-instant branch: it was
			// never added, so it was never shown not to be instant. Telling one
			// user "try again in a few minutes" costs them a click; evicting the
			// row costs everybody the release.
			//
			// A not-instant add is reported through `onNotInstant` above, while RD can still
			// be asked about it; what is left here is the blocked name, which DMM checks
			// against the row's own recorded name.
			const shouldRemoveAvailability =
				torrentInfo === null &&
				wasMarkedAvailable &&
				addResult === 'infringing_file' &&
				isRdBlockedName(torrentResult?.title ?? '', knownFilenames);
			if (shouldRemoveAvailability) {
				const [tokenWithTimestamp, tokenHash] = await generateTokenAndHash();
				try {
					await removeAvailability(
						tokenWithTimestamp,
						tokenHash,
						hash,
						'RD infringing_file'
					);
				} catch {
					// the row stays
				}
				setSearchResults((prev) =>
					prev.map((r) => (r.hash === hash ? { ...r, rdAvailable: false } : r))
				);
			}

			if (isCheckingAvailability) return torrentInfo;
			// When deleteIfNotInstant, return whether the add succeeded (torrent was instant)
			if (deleteIfNotInstant) return torrentInfo !== null;
			return undefined;
		},
		[rdKey, setSearchResults, imdbId, fetchHashAndProgress, addToCache, searchResults]
	);

	const addAd = useCallback(
		async (hash: string, isCheckingAvailability = false, opts?: AddAdOptions): Promise<any> => {
			if (!adKey) return;

			// Read searchResults at call time via closure. A bulk run over other
			// seasons has the row in hand instead - see `AddRdOptions`.
			const torrentResult = opts?.row ?? searchResults.find((r) => r.hash === hash);
			const silent = isCheckingAvailability || !!opts?.silent;
			const wasMarkedAvailable = torrentResult?.adAvailable || false;
			let magnetStatusInfo: any = null;

			console.log('[TorrentManagement] addAd start', { hash, isCheckingAvailability });
			const adResult = await handleAddAsMagnetInAd(
				adKey,
				hash,
				async (magnetStatus) => {
					magnetStatusInfo = magnetStatus;

					// If magnetStatus is null, the torrent is not instant
					if (!magnetStatus) {
						console.log('[TorrentManagement] addAd not instant', { hash });

						// If it was marked as available, it's a false positive
						if (!isCheckingAvailability && wasMarkedAvailable) {
							setSearchResults((prev) =>
								prev.map((r) =>
									r.hash === hash ? { ...r, adAvailable: false } : r
								)
							);
							if (!silent) toast.error('Torrent misflagged as AD available.');
						}

						return;
					}

					const [tokenWithTimestamp, tokenHash] = await generateTokenAndHash();

					// Only handle false positives for actual usage, not service checks
					if (!isCheckingAvailability && wasMarkedAvailable) {
						// Check for false positive conditions
						const isFalsePositive =
							magnetStatus.statusCode !== 4 || magnetStatus.status !== 'Ready';

						if (isFalsePositive) {
							// Update UI to remove false positive
							setSearchResults((prev) =>
								prev.map((r) =>
									r.hash === hash ? { ...r, adAvailable: false } : r
								)
							);

							if (!silent) toast.error('Torrent misflagged as AD available.');
						}
					}

					const flatFiles = flattenMagnetFiles(magnetStatus.files || []);

					if (magnetStatus.statusCode !== 4) {
						await submitAvailabilityAd(tokenWithTimestamp, tokenHash, {
							hash: hash.toLowerCase(),
							imdbId,
							filename: magnetStatus.filename,
							size: magnetStatus.size,
							status: magnetStatus.status,
							statusCode: magnetStatus.statusCode,
							completionDate: magnetStatus.completionDate || 0,
							files: [],
						});
					}

					// Only submit availability for truly cached torrents (statusCode 4 = Ready)
					if (magnetStatus.statusCode === 4 && magnetStatus.status === 'Ready') {
						const validFiles = flatFiles
							.filter((f) => f.n && f.s !== undefined)
							.map((f) => ({
								n: f.n,
								s: f.s!,
								l: f.l || '',
							}));

						// Only submit if we have valid files (name and size required),
						// under an IMDb id the route accepts - see addRd above.
						if (validFiles.length > 0) {
							if (/^tt\d+$/.test(imdbId)) {
								await submitAvailabilityAd(tokenWithTimestamp, tokenHash, {
									hash: hash.toLowerCase(),
									imdbId,
									filename: magnetStatus.filename,
									size: magnetStatus.size,
									status: magnetStatus.status,
									statusCode: magnetStatus.statusCode,
									completionDate: magnetStatus.completionDate || 0,
									files: validFiles,
								});
							}
						} else {
							console.warn(
								'[TorrentManagement] addAd: No valid files found, skipping availability submission',
								{
									hash,
									magnetId: magnetStatus.id,
									filesCount: magnetStatus.files?.length || 0,
								}
							);
						}
					}

					// For actual torrent additions (not service checks), store the torrent immediately
					if (!isCheckingAvailability) {
						// Convert magnet status to UserTorrent and store in database
						const userTorrent: UserTorrent = {
							id: `ad:${magnetStatus.id}`,
							filename: magnetStatus.filename,
							title: magnetStatus.filename,
							hash: hash.toLowerCase(),
							bytes: magnetStatus.size,
							progress: magnetStatus.statusCode === 4 ? 100 : 0,
							status: magnetStatus.status as any,
							serviceStatus: magnetStatus.status,
							added: new Date(magnetStatus.uploadDate || Date.now()),
							mediaType: 'other',
							links: magnetStatus.links?.map((l) => l.link) || [],
							selectedFiles: flatFiles.map((f) => ({
								filename: f.n,
								filesize: f.s || 0,
								link: f.l || '',
							})),
							seeders: magnetStatus.seeders || 0,
							speed: magnetStatus.downloadSpeed || 0,
							adData: magnetStatus,
						};

						await torrentDB.add(userTorrent);
						addToCache(userTorrent);

						// Immediately update hashAndProgress state for this torrent
						setHashAndProgress((prev) => ({
							...prev,
							[`${userTorrent.id.substring(0, 3)}${userTorrent.hash}`]:
								userTorrent.progress,
						}));

						console.log('[TorrentManagement] addAd: Stored torrent in database', {
							id: userTorrent.id,
							hash: userTorrent.hash,
							progress: userTorrent.progress,
						});
					}
				},
				// deleteIfNotInstant: a service check never keeps a miss, and
				// neither does a cached-only add.
				isCheckingAvailability || !!opts?.onlyIfCached,
				!isCheckingAvailability, // keepInLibrary parameter - keep if not checking service
				silent
			);

			// Shown cached, and AllDebrid took the magnet but did not have it ready: the row is
			// wrong for everybody. `not_cached` (a probe, deleted) and `downloading` (a plain add,
			// kept) both say so; a `no_peers` callback also covers AD refusing this user's
			// address (NO_SERVER), which says nothing about the release.
			if (
				(adResult === 'not_cached' || adResult === 'downloading') &&
				wasMarkedAvailable &&
				!isCheckingAvailability
			) {
				try {
					const [key, solution] = await generateTokenAndHash();
					await reportAdNotCached(key, solution, hash);
				} catch {
					// the row stays; the next add tries again
				}
			}

			console.log('[TorrentManagement] addAd end', { hash });
			if (isCheckingAvailability) return magnetStatusInfo;
			// The callback only ever sees a status for a magnet AD served at once;
			// a miss arrives as null and has already been deleted.
			if (opts?.onlyIfCached) return magnetStatusInfo !== null;
			return undefined;
		},
		[adKey, setSearchResults, imdbId, fetchHashAndProgress, addToCache, searchResults]
	);

	const currentTbKey = useRef<string | null | undefined>(torboxKey);
	useEffect(() => {
		currentTbKey.current = torboxKey;
		return () => {
			// Navigation stops storage notifications for this hook. A pending
			// add must still verify the signed-in account after the page closes.
			currentTbKey.current = undefined;
		};
	}, [torboxKey]);
	const sameTbAccount = useCallback((key: string) => {
		const current = currentTbKey.current;
		return (current === undefined ? getLocalStorageString('tb:apiKey') : current) === key;
	}, []);
	const addTb = useCallback(
		async (hash: string, opts?: AddTbOptions) => {
			if (!torboxKey) return;

			// Read searchResults at call time via closure. A bulk run over other
			// seasons has the row in hand instead - see `AddRdOptions`.
			const torrentResult = opts?.row ?? searchResults.find((r) => r.hash === hash);
			const wasMarkedAvailable = torrentResult?.tbAvailable || false;
			// Opt-in (Settings): TorBox refuses the add unless it already holds the
			// release, so nothing this button does can start a download.
			const cacheOnly =
				!!opts?.onlyIfCached || getLocalStorageBoolean('settings:tbCacheOnly', false);

			try {
				await handleAddAsMagnetInTb(
					torboxKey,
					hash,
					async (userTorrent: UserTorrent) => {
						await torrentDB.add(userTorrent);
						addToCache(userTorrent); // Update global cache

						// Immediately update hashAndProgress state for this torrent
						setHashAndProgress((prev) => ({
							...prev,
							[`${userTorrent.id.substring(0, 3)}${userTorrent.hash}`]:
								(wasMarkedAvailable && !cacheOnly) ||
								userTorrent.status === UserTorrentStatus.finished
									? 100
									: userTorrent.progress,
						}));

						await fetchHashAndProgress();
					},
					!!opts?.silent,
					{ cacheOnly, accountCurrent: () => sameTbAccount(torboxKey) }
				);
			} catch (error) {
				// The handler has already said so; a miss is an answer, not a failure.
				if (error instanceof TorBoxNotCachedError) {
					if (sameTbAccount(torboxKey)) {
						const at = Date.now();
						setSearchResults((rows) =>
							rows.map((row) =>
								row.hash === hash
									? {
											...row,
											tbAvailable: false,
											tbFiles: undefined,
											cacheChecks: {
												...row.cacheChecks,
												tb: { state: 'miss', at },
											},
										}
									: row
							)
						);
					}
					if (!opts?.onlyIfCached) return;
				}
				throw error;
			}
		},
		[
			torboxKey,
			fetchHashAndProgress,
			addToCache,
			searchResults,
			sameTbAccount,
			setSearchResults,
		]
	);

	const addPm = useCallback(
		async (hash: string) => {
			if (!premiumizeKey) return;
			if (!(await clearedToAdd('pm', premiumizeKey, hash))) return;

			await handleAddAsMagnetInPm(premiumizeKey, hash, async (userTorrent: UserTorrent) => {
				await torrentDB.add(userTorrent);
				addToCache(userTorrent);

				setHashAndProgress((prev) => ({
					...prev,
					[`${userTorrent.id.substring(0, 3)}${userTorrent.hash}`]: userTorrent.progress,
				}));

				await fetchHashAndProgress();
			});
		},
		[premiumizeKey, fetchHashAndProgress, addToCache]
	);

	const addOc = useCallback(
		async (hash: string) => {
			if (!offcloudKey) return;
			if (!(await clearedToAdd('oc', offcloudKey, hash))) return;

			await handleAddAsMagnetInOc(offcloudKey, hash, async (userTorrent: UserTorrent) => {
				await torrentDB.add(userTorrent);
				addToCache(userTorrent);

				setHashAndProgress((prev) => ({
					...prev,
					[`${userTorrent.id.substring(0, 3)}${userTorrent.hash}`]: userTorrent.progress,
				}));

				await fetchHashAndProgress();
			});
		},
		[offcloudKey, fetchHashAndProgress, addToCache]
	);

	/**
	 * Adds a hash to Debrid-Link.
	 *
	 * No availability gate and none possible: Debrid-Link publishes no cache
	 * probe, so the add is the probe. It sends the full magnet, so an uncached
	 * release downloads for real rather than being refused — see
	 * `handleAddAsMagnetInDl`.
	 */
	const addDl = useCallback(
		async (hash: string) => {
			if (!debridLinkKey) return;

			await handleAddAsMagnetInDl(
				debridLinkKey,
				hash,
				async (userTorrent: UserTorrent, raw: DebridLinkTorrent) => {
					await torrentDB.add(userTorrent);
					addToCache(userTorrent);

					setHashAndProgress((prev) => ({
						...prev,
						[`${userTorrent.id.substring(0, 3)}${userTorrent.hash}`]:
							userTorrent.progress,
					}));

					// Debrid-Link's add is its only cache answer: share what it said
					shareDlAnswer(
						imdbId,
						hash,
						raw,
						Boolean(searchResults.find((r) => r.hash === hash)?.dlAvailable)
					).catch(() => undefined);

					await fetchHashAndProgress();
				}
			);
		},
		[debridLinkKey, imdbId, searchResults, fetchHashAndProgress, addToCache]
	);

	/**
	 * Adds a hash to put.io. No cache check exists, so this always downloads and
	 * spends the account's storage; the handler has already said why on failure.
	 */
	const addPt = useCallback(
		async (hash: string) => {
			if (!putioKey) return;
			try {
				await handleAddAsMagnetInPt(putioKey, hash, async (userTorrent: UserTorrent) => {
					await torrentDB.add(userTorrent);
					addToCache(userTorrent);
					setHashAndProgress((prev) => ({
						...prev,
						[`${userTorrent.id.substring(0, 3)}${userTorrent.hash}`]:
							userTorrent.progress,
					}));
					await fetchHashAndProgress();
				});
			} catch {
				// handleAddAsMagnetInPt reports its own failure
			}
		},
		[putioKey, fetchHashAndProgress, addToCache]
	);

	// Sends a TorBox-cached search-result torrent into the user's RD account via
	// the debrid uploader service, which rewrites the torrent with de-infringed
	// filenames so RD accepts it — which is why this works even on RD-blocked
	// names. The RD torrent gets a different info hash than the search result, so
	// the original hash is never RD-cached and neither the row nor the
	// availability DB is marked here; the Transfers page (and the server-side
	// registration) is where it surfaces.
	//
	// **AllDebrid was the other source and is withdrawn**, along with the AD key
	// this used to send on every transfer. AllDebrid answers `NO_SERVER` to the
	// uploader hosts' addresses (debrid02 has 0 AllDebrid completions in its
	// entire history) and `AUTH_BLOCKED` to most submitters' keys, which only the
	// account owner can clear from an email they receive — so the path could not
	// work for the people using it. The Transfers page still labels older
	// AllDebrid-served jobs; only the way to start a new one is gone.
	//
	// The loading state resolves as soon as RD's own download is underway
	// ('uploading' in the service's pipeline): from there the transfer no longer
	// needs the browser, so holding a spinner for the whole RD pull is noise.
	const sendToRd = useCallback(
		async (hash: string) => {
			const sourceKey = torboxKey;
			const label = TRANSFER_LABELS.tb;
			if (!rdKey || !sourceKey) return;
			if (!/^tt\d+$/.test(imdbId)) {
				toast.error(`${label} needs an IMDB id for this title.`);
				return;
			}

			const transferContext = transferContextFromPath(window.location.pathname);

			// Size (in bytes) lets the server keep big torrents off weak hosts. The
			// biggest single file is the "remux" signal; sizes on the row are in MB.
			const row = searchResults.find((r) => r.hash === hash);
			const sizeMb = row?.biggestFileSize || row?.fileSize || 0;
			const sizeBytes = sizeMb > 0 ? Math.round(sizeMb * 1024 * 1024) : undefined;

			// Refuse an oversize release here rather than letting it travel to the
			// uploader to be refused there. `fileSize` and not `sizeBytes` above:
			// that one is `biggestFileSize` first, which is the right routing signal
			// but badly understates a season pack — the cap is about the whole
			// release, which is what the uploader sums its files to.
			const totalBytes = row?.fileSize ? Math.round(row.fileSize * 1024 * 1024) : undefined;
			if (exceedsTransferSizeCap(totalBytes)) {
				toast.error(`${label}: ${tooLargeMessage(totalBytes as number)}`, {
					duration: TRANSFER_TOAST_MS,
				});
				return;
			}

			const toastId = toast.loading(`${label}: submitting transfer...`, {
				duration: TRANSFER_STEP_TOAST_MS,
			});
			try {
				let jobId: string;
				// Whether the finished torrent still has to be put into this user's RD.
				let rdHandoff: boolean;

				// One transfer per magnet — and the magnet is the whole of it, so
				// TB → RD and AD → RD join the same transfer rather than running two
				// pipelines for identical content. An existing transfer is joined,
				// never resubmitted: only a failed or vanished job is retried.
				const joinable = await findJoinableTransfer(hash, transferContext);
				if (joinable) {
					jobId = joinable.tracked.id;
					rdHandoff = needsRdHandoff(joinable.tracked);
					setSearchResults((prev) =>
						prev.map((r) => (r.hash === hash ? { ...r, tbTransferred: true } : r))
					);

					if (joinable.job.status === 'completed') {
						await settleCompletedTransfer({
							rdKey,
							jobId,
							infoHash: joinable.job.info_hash,
							needsHandoff: rdHandoff,
							label,
							toastId,
						});
						return;
					}
					toast.loading(
						`${label}: transfer already in progress — waiting for completion...`,
						{ id: toastId, duration: TRANSFER_STEP_TOAST_MS }
					);
				} else {
					const job = await createDebridUploaderJob({
						hash,
						imdbId,
						rdKey,
						tbKey: torboxKey ?? undefined,
						sizeBytes,
					});

					if (isDuplicateResponse(job)) {
						jobId = job.jobId;
						rdHandoff = true;

						trackDebridUploaderJob({
							id: job.jobId,
							hash,
							imdbId,
							title: row?.title,
							returnPath: window.location.pathname,
							createdAt: Date.now(),
							adopted: true,
						});
						setSearchResults((prev) =>
							prev.map((r) => (r.hash === hash ? { ...r, tbTransferred: true } : r))
						);

						if (job.duplicate === 'completed') {
							// The server adds a finished duplicate to the caller's RD
							// itself; retry from here when that leg failed.
							if (job.addedToRd) {
								updateTrackedDebridUploaderJob(job.jobId, { rdAdded: true });
							}
							await settleCompletedTransfer({
								rdKey,
								jobId,
								infoHash: job.rewrittenHash,
								needsHandoff: !job.addedToRd,
								label,
								toastId,
							});
							return;
						}

						// in_progress: fall through to poll and add to RD on completion
						toast.loading(
							`${label}: transfer in progress — waiting for completion...`,
							{
								id: toastId,
								duration: TRANSFER_STEP_TOAST_MS,
							}
						);
					} else {
						jobId = job.id;
						// Created with this user's RD key, so the service hands it over.
						rdHandoff = false;

						trackDebridUploaderJob({
							id: job.id,
							hash,
							imdbId,
							title: row?.title,
							returnPath: window.location.pathname,
							createdAt: Date.now(),
							adopted: false,
						});
						toast.loading(
							`${label}: transfer started — track it on the Transfers page.`,
							{ id: toastId, duration: TRANSFER_STEP_TOAST_MS }
						);
					}
				}

				const outcome = await followTransferToRd({
					jobId,
					rdKey,
					label,
					toastId,
					rdHandoff,
					context: transferContext,
				});
				// Joining marks the row transferred before the outcome is known, which
				// swaps the TB → RD button for an "In RD" badge. A transfer that then
				// fails delivered nothing, and leaving the badge took away the one
				// way to send the release again until a reload (card 109).
				if (outcome === 'failed') {
					setSearchResults((prev) =>
						prev.map((r) =>
							r.hash === hash
								? { ...r, tbTransferred: false, tbTransferredHash: undefined }
								: r
						)
					);
				}
			} catch (error) {
				toast.error(
					`${label}: ${error instanceof Error ? error.message : 'failed to submit'}`,
					{ id: toastId, duration: TRANSFER_TOAST_MS }
				);
			}
		},
		[rdKey, torboxKey, imdbId, searchResults, setSearchResults]
	);

	const sendTbToRd = useCallback((hash: string) => sendToRd(hash), [sendToRd]);

	const deleteRd = useCallback(
		async (hash: string) => {
			if (!rdKey) return;

			await removeProviderRows(
				torrentDB,
				'rd',
				hash,
				(id) => handleDeleteRdTorrent(rdKey, id),
				removeFromCache,
				setHashAndProgress
			);
		},
		[rdKey, removeFromCache]
	);

	const deleteAd = useCallback(
		async (hash: string) => {
			if (!adKey) return;

			await removeProviderRows(
				torrentDB,
				'ad',
				hash,
				(id) => handleDeleteAdTorrent(adKey, id),
				removeFromCache,
				setHashAndProgress
			);
		},
		[adKey, removeFromCache]
	);

	const deleteTb = useCallback(
		async (hash: string) => {
			if (!torboxKey) return;

			await removeProviderRows(
				torrentDB,
				'tb',
				hash,
				(id) => handleDeleteTbTorrent(torboxKey, id),
				removeFromCache,
				setHashAndProgress
			);
		},
		[torboxKey, removeFromCache]
	);

	const deletePm = useCallback(
		async (hash: string) => {
			if (!premiumizeKey) return;

			await removeProviderRows(
				torrentDB,
				'pm',
				hash,
				(id) => handleDeletePmTorrent(premiumizeKey, id),
				removeFromCache,
				setHashAndProgress
			);
		},
		[premiumizeKey, removeFromCache]
	);

	const deleteOc = useCallback(
		async (hash: string) => {
			if (!offcloudKey) return;

			await removeProviderRows(
				torrentDB,
				'oc',
				hash,
				(id) => handleDeleteOcTorrent(offcloudKey, id),
				removeFromCache,
				setHashAndProgress
			);
		},
		[offcloudKey, removeFromCache]
	);

	const deleteDl = useCallback(
		async (hash: string) => {
			if (!debridLinkKey) return;

			await removeProviderRows(
				torrentDB,
				'dl',
				hash,
				(id) => handleDeleteDlTorrent(debridLinkKey, id),
				removeFromCache,
				setHashAndProgress
			);
		},
		[debridLinkKey, removeFromCache]
	);

	/** Removes the put.io rows for a hash; a row put.io did not let go of stays. */
	const deletePt = useCallback(
		async (hash: string) => {
			if (!putioKey) return;

			const torrents = await torrentDB.getAllByHash(hash);
			for (const t of torrents) {
				if (!t.id.startsWith('pt:')) continue;
				if (!(await handleDeletePtTorrent(putioKey, t.id))) continue;
				await torrentDB.deleteById(t.id);
				removeFromCache(t.id);
				setHashAndProgress((prev) => {
					const newHashAndProgress = { ...prev };
					delete newHashAndProgress[`pt:${hash}`];
					return newHashAndProgress;
				});
			}
		},
		[putioKey, removeFromCache]
	);

	/**
	 * Adds to TorBox, Premiumize or Offcloud and keeps the result only if the
	 * service already had it.
	 *
	 * Each of them has a cache probe, and a bulk run uses it to choose what to
	 * add, but a probe answers for the service's cache rather than for what this
	 * account ends up holding. The row the add itself returns is the verdict: a
	 * cached add comes back finished on all three (TorBox marks it
	 * `download_finished` and present, Premiumize and Offcloud finish inside the
	 * add), so anything short of 100% was a miss and is removed again rather than
	 * left downloading in an account that was promised cached releases.
	 */
	const addVerified = useCallback(
		async (
			service: 'tb' | 'pm' | 'oc',
			hash: string,
			opts?: { silent?: boolean }
		): Promise<boolean> => {
			const key =
				service === 'tb' ? torboxKey : service === 'pm' ? premiumizeKey : offcloudKey;
			if (!key) return false;

			const label = SERVICE_LABELS[service];
			let added: UserTorrent | null = null;
			const capture = async (userTorrent: UserTorrent) => {
				added = userTorrent;
			};
			if (
				service !== 'tb' &&
				!(await clearedToAdd(service, key, hash, {
					askAgain: false,
					silent: opts?.silent,
				}))
			)
				return false;
			// The handlers always run silent: their "added" toast would land
			// before the verdict below, and then the add may be removed again.
			// Their failure toasts are lost with it, so this says it instead.
			try {
				// TorBox refuses an uncached add outright when asked, so a miss never
				// becomes a download on the account (the first fetch TorBox's notice
				// process counts) that this then has to remove.
				if (service === 'tb')
					await handleAddAsMagnetInTb(key, hash, capture, true, {
						cacheOnly: true,
						accountCurrent: () => sameTbAccount(key),
					});
				else if (service === 'pm') await handleAddAsMagnetInPm(key, hash, capture, true);
				else await handleAddAsMagnetInOc(key, hash, capture, true);
			} catch (error) {
				if (error instanceof TorBoxNotCachedError) {
					if (!opts?.silent) toast.error(`Not cached on ${label}; nothing was added.`);
					return false;
				}
				if (!opts?.silent) toast.error(`${label} refused the add.`);
				throw error;
			}

			const row = added as UserTorrent | null;
			// No row means the add came back without an id to read (a TorBox
			// add that only queued), so there is nothing to judge or remove.
			if (!row || !row.id) return false;

			if (!(row.progress >= 100)) {
				if (service === 'tb') await handleDeleteTbTorrent(key, row.id, true);
				else if (service === 'pm') await handleDeletePmTorrent(key, row.id, true);
				else await handleDeleteOcTorrent(key, row.id, true);
				if (!opts?.silent) toast.error(`Not cached on ${label}; removed.`);
				return false;
			}

			await torrentDB.add(row);
			addToCache(row);
			setHashAndProgress((prev) => ({
				...prev,
				[`${row.id.substring(0, 3)}${row.hash}`]: row.progress,
			}));
			if (!opts?.silent) toast.success(`Added to ${label}.`);
			return true;
		},
		[torboxKey, premiumizeKey, offcloudKey, addToCache, sameTbAccount]
	);

	/**
	 * Adds a release only if the service serves it at once, and says whether it
	 * did. The one entry point the bulk actions (whole season, every episode,
	 * every season) use, so each of them works on every service with a cache
	 * signal rather than on the one it was first written for.
	 *
	 * A release already in the library answers true without an add. That is
	 * what the bulk actions mean by it, and it keeps the verified path from
	 * removing a user's own unfinished transfer: Premiumize and Offcloud hand
	 * back the existing item when the same magnet is added twice.
	 */
	/** A Debrid-Link add that lands only if Debrid-Link holds the release whole (`handleAddCachedInDl`). */
	const addDlCached = useCallback(
		async (hash: string): Promise<boolean> => {
			if (!debridLinkKey) return false;
			const outcome = await handleAddCachedInDl(
				debridLinkKey,
				hash,
				async (userTorrent: UserTorrent, raw: DebridLinkTorrent) => {
					await torrentDB.add(userTorrent);
					addToCache(userTorrent);
					setHashAndProgress((prev) => ({
						...prev,
						[`dl:${userTorrent.hash}`]: userTorrent.progress,
					}));
					shareDlAnswer(imdbId, hash, raw, false).catch(() => undefined);
				}
			);
			return outcome === 'added';
		},
		[debridLinkKey, imdbId, addToCache]
	);

	const addCached = useCallback(
		async (service: CachedAddService, hash: string, opts?: AddRdOptions): Promise<boolean> => {
			if (`${service}:${hash.toLowerCase()}` in hashAndProgress) return true;
			if (`${service}:${hash}` in hashAndProgress) return true;
			try {
				if (service === 'rd') return (await addRd(hash, false, true, opts)) === true;
				if (service === 'ad') {
					return (await addAd(hash, false, { ...opts, onlyIfCached: true })) === true;
				}
				if (service === 'dl') return await addDlCached(hash);
				return await addVerified(service, hash, opts);
			} catch {
				// Every handler has already said why, unless the caller asked for
				// silence and is counting failures itself.
				return false;
			}
		},
		[hashAndProgress, addRd, addAd, addVerified, addDlCached]
	);

	return {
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
		addPt,
		addCached,
		sendTbToRd,
		deleteRd,
		deleteAd,
		deleteTb,
		deletePm,
		deleteOc,
		deleteDl,
		deletePt,
	};
}
