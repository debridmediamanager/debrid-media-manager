import LibraryActionButtons from '@/components/LibraryActionButtons';
import LibraryMenuButtons from '@/components/LibraryMenuButtons';
import LibrarySize from '@/components/LibrarySize';
import LibraryTableHeader from '@/components/LibraryTableHeader';
import LibraryTorrentRow from '@/components/LibraryTorrentRow';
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
import { useRelativeTimeLabel } from '@/hooks/useRelativeTimeLabel';
import { getMagnetStatus, uploadMagnet } from '@/services/allDebrid';
import { getTorrentInfo, proxyUnrestrictLink, RD_BULK_ADD_SPACING_MS } from '@/services/realDebrid';
import { checkCachedStatus } from '@/services/torbox';
import UserTorrentDB from '@/torrent/db';
import type { UserTorrent } from '@/torrent/userTorrent';
import { UserTorrentStatus } from '@/torrent/userTorrent';
import {
	handleAddAsMagnetInAd,
	handleAddAsMagnetInDl,
	handleAddAsMagnetInOc,
	handleAddAsMagnetInPm,
	handleAddAsMagnetInPt,
	handleAddAsMagnetInRd,
	handleAddAsMagnetInTb,
	handleAddMultipleHashesInAd,
	handleAddMultipleHashesInDl,
	handleAddMultipleHashesInOc,
	handleAddMultipleHashesInPm,
	handleAddMultipleHashesInPt,
	handleAddMultipleHashesInRd,
	handleAddMultipleHashesInTb,
	handleAddMultipleMagnetsInDl,
	handleAddMultipleTorrentFilesInAd,
	handleAddMultipleTorrentFilesInDl,
	handleAddMultipleTorrentFilesInOc,
	handleAddMultipleTorrentFilesInPm,
	handleAddMultipleTorrentFilesInPt,
	handleAddMultipleTorrentFilesInRd,
	handleAddMultipleTorrentFilesInTb,
	handleAddMultipleWebDownloadsInTb,
	handleReinsertTorrentinRd,
	handleRestartTbTorrent,
	handleRestartTorrent,
} from '@/utils/addMagnet';
import { checkAvailabilityByHashes, fetchRdNamesOnRecord } from '@/utils/availability';
import type { AsyncFunction } from '@/utils/batch';
import { runConcurrentFunctions } from '@/utils/batch';
import { getLocalStorageBoolean } from '@/utils/browserStorage';
import { canReinsert, NOT_REINSERTABLE } from '@/utils/canReinsert';
import { deleteFilteredTorrents } from '@/utils/deleteList';
import {
	handleDeleteAdTorrent,
	handleDeleteDlTorrent,
	handleDeleteOcTorrent,
	handleDeletePmTorrent,
	handleDeletePtTorrent,
	handleDeleteRdTorrent,
	handleDeleteTbTorrent,
} from '@/utils/deleteTorrent';
import type { TorrentInput } from '@/utils/extractHashes';
import { extractDownloadLinks, extractTorrentInputs } from '@/utils/extractHashes';
import {
	convertToAllDebridUserTorrent,
	convertToUserTorrent,
	getRdStatus,
} from '@/utils/fetchTorrents';
import { generateHashList, shareableTorrents } from '@/utils/hashList';
import { reportLibraryAvailability } from '@/utils/libraryAvailability';
import { filterLibraryItems, isRdBlockedFilename } from '@/utils/libraryFilters';
import {
	buildLibraryGrouping,
	duplicateLibraryTorrents,
	sameHashMergeGroups,
} from '@/utils/libraryGrouping';
import {
	identifiable,
	identifiedTitle,
	identifyLibrary,
	withIdentifiedTypes,
	type LibraryIdentification,
} from '@/utils/libraryIdentify';
import { handleSelectTorrent, resetSelection, selectShown } from '@/utils/librarySelection';
import { handleChangeType } from '@/utils/libraryTypeManagement';
import { magnetTargets, pickMagnetProvider, type MagnetProvider } from '@/utils/magnetProviderPick';
import { clearedToAdd } from '@/utils/programGuard';
import { quickSearchLibrary } from '@/utils/quickSearch';
import { getRdExportLinks } from '@/utils/rdExportLinks';
import { isFailed, isInProgress, isSlowOrNoLinks } from '@/utils/slow';
import { libraryToastOptions, magnetToastOptions, toasterPosition } from '@/utils/toastOptions';
import { generateTokenAndHash } from '@/utils/token';
import { TorBoxNotCachedError } from '@/utils/torboxCache';
import {
	handleShowInfoForAD,
	handleShowInfoForDL,
	handleShowInfoForOC,
	handleShowInfoForPM,
	handleShowInfoForPT,
	handleShowInfoForRD,
	handleShowInfoForTB,
} from '@/utils/torrentInfo';
import { withAuth } from '@/utils/withAuth';
import { saveAs } from 'file-saver';
import { BookOpen, Home } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
	useCallback,
	useDeferredValue,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { toast, Toaster } from 'react-hot-toast';
import Modal from '../components/modals/modal';

const ITEMS_PER_PAGE = 100;

const ALREADY_REINSERTING = 'These torrents are already being reinserted.';

const tbCacheOnly = () => getLocalStorageBoolean('settings:tbCacheOnly', false);

// Keep confirmed batches if a later request fails. An unanswered hash must not
// be described as a cache miss, or submitted in a cached-only restore.
async function checkTbRestore(hashes: string[], key: string) {
	const cached = new Set<string>();
	const unknown = new Set<string>();
	for (let i = 0; i < hashes.length; i += 100) {
		const batch = hashes.slice(i, i + 100).map((hash) => hash.toLowerCase());
		try {
			const { success, data } = await checkCachedStatus(
				{ hash: batch, format: 'object' },
				key
			);
			if (!success || !data || Array.isArray(data))
				throw new Error('Invalid TorBox cache response');
			for (const hash of batch) {
				if (!data[hash]) continue;
				if (data[hash].hash?.toLowerCase() === hash) cached.add(hash);
				else unknown.add(hash);
			}
		} catch {
			for (const hash of batch) unknown.add(hash);
		}
	}
	return { cached, unknown };
}

const torrentAdders = {
	rd: { files: handleAddMultipleTorrentFilesInRd, sources: handleAddMultipleHashesInRd },
	ad: { files: handleAddMultipleTorrentFilesInAd, sources: handleAddMultipleHashesInAd },
	tb: { files: handleAddMultipleTorrentFilesInTb, sources: handleAddMultipleHashesInTb },
	pm: { files: handleAddMultipleTorrentFilesInPm, sources: handleAddMultipleHashesInPm },
	oc: { files: handleAddMultipleTorrentFilesInOc, sources: handleAddMultipleHashesInOc },
	dl: { files: handleAddMultipleTorrentFilesInDl, sources: handleAddMultipleHashesInDl },
	pt: { files: handleAddMultipleTorrentFilesInPt, sources: handleAddMultipleHashesInPt },
};

const TIPS = [
	'Tip: You can use hash lists to share your library with others anonymously. Click on the button, wait for the page to finish processing, and share the link to your friends.',
	'Tip: You can make a local backup of your library by using the "Local backup" button. This will generate a file containing your whole library that you can use to restore your library later.',
	'Tip: You can restore a local backup by using the "Local restore" button. It will only restore the torrents that are not already in your library.',
	'Tip: The quick search box will filter the list by filename and id. You can use multiple words or even regex to filter your library. This way, you can select multiple torrents and delete them at once, or share them as a hash list.',
	'Have you tried clicking on a torrent? You can see the links, the progress, and the status of the torrent. You can also select the files you want to download.',
	'I don\'t know what to put here, so here\'s a random tip: "The average person walks the equivalent of five times around the world in a lifetime."',
];

const getValidPage = (page: string | string[] | undefined) => {
	const rawPage = Array.isArray(page) ? page[0] : page;
	const parsedPage = rawPage ? Number.parseInt(rawPage, 10) : 1;
	return Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
};

interface SortBy {
	column: 'id' | 'filename' | 'title' | 'bytes' | 'progress' | 'status' | 'added';
	direction: 'asc' | 'desc';
}

interface RDFileInfo {
	id: number;
	path: string;
	bytes: number;
	selected: number;
}

const torrentDB = new UserTorrentDB();

function TorrentsPage() {
	const router = useRouter();
	const {
		title: titleFilter,
		tvTitle: tvTitleFilter,
		hash: hashFilter,
		mediaType,
		status,
		service,
	} = router.query;
	const [query, setQuery] = useState('');
	// The box keeps up with typing; the list follows when the browser has time
	const shownQuery = useDeferredValue(query);
	const [currentPage, setCurrentPage] = useState(1);

	// Use cached library data
	const {
		libraryItems: cachedLibraryItems,
		isLoading: cacheLoading,
		isFetching,
		refreshLibrary,
		setLibraryItems: setCachedLibraryItems,
		addTorrent,
		removeTorrent: removeFromCache,
		removeTorrents: removeMultipleFromCache,
		updateTorrent: updateInCache,
		error: cacheError,
		lastFetchTime,
	} = useLibraryCache();

	const lastFetchLabel = useRelativeTimeLabel(lastFetchTime, 'Just now');

	// Name the movies and shows once every provider has finished loading. Each item is asked
	// about once per visit; the server keeps answers per release, so later visits
	// cost the identifier only the releases it has never seen.
	const [identifications, setIdentifications] = useState<Record<string, LibraryIdentification>>(
		{}
	);
	const askedIdentify = useRef(new Set<string>());
	// one report at a time: each identified batch waits for the one before
	const reporting = useRef<Promise<void>>(Promise.resolve());
	// Real-Debrid rows a Reinsert or Merge run has taken and not yet finished
	const reinsertingIds = useRef(new Set<string>());
	const [rdKey] = useRealDebridAccessToken();
	const adKey = useAllDebridApiKey();
	const dlKey = useDebridLinkCredential();
	useEffect(() => {
		if (cacheLoading || isFetching) return;
		const todo = cachedLibraryItems.filter(
			(t) => identifiable(t) && !askedIdentify.current.has(t.id)
		);
		if (todo.length === 0) return;
		todo.forEach((t) => askedIdentify.current.add(t.id));
		identifyLibrary(todo, (found) => {
			setIdentifications((prev) => ({ ...prev, ...found }));
			// what the library holds finished is cached: share it with DMM's availability
			reporting.current = reporting.current.then(() =>
				reportLibraryAvailability(todo, found, { rd: rdKey, ad: adKey, dl: dlKey })
			);
		});
	}, [cacheLoading, isFetching, cachedLibraryItems, rdKey, adKey, dlKey]);

	// The cached items, each filed as what it was identified as
	const userTorrentsList = useMemo(
		() => withIdentifiedTypes(cachedLibraryItems, identifications),
		[cachedLibraryItems, identifications]
	);
	const loading = cacheLoading;
	const setUserTorrentsList = setCachedLibraryItems;
	const [sortBy, setSortBy] = useState<SortBy>({ column: 'added', direction: 'desc' });
	const [helpText, setHelpText] = useState('');
	const [selectedTorrents, setSelectedTorrents] = useState<Set<string>>(() => new Set());

	// keys
	const tbKey = useTorBoxAccessToken();
	const pmKey = usePremiumizeCredential();
	const ocKey = useOffcloudApiKey();
	const ptKey = usePutioAccessToken();

	const grouping = useMemo(
		() => buildLibraryGrouping(userTorrentsList, identifications),
		[userTorrentsList, identifications]
	);

	const [shouldDownloadMagnets] = useState(
		() =>
			typeof window !== 'undefined' &&
			window.localStorage.getItem('settings:downloadMagnets') === 'true'
	);

	// generate STRM files for each video in torrent
	useEffect(() => {
		if (typeof window !== 'undefined' && rdKey) {
			(window as any).generateStrmFiles = async (filename: string, links: string[]) => {
				let playLinks: string[];
				try {
					playLinks = await getRdExportLinks(rdKey, links);
				} catch {
					toast.error(
						'Failed to prepare Real-Debrid playback profile.',
						magnetToastOptions
					);
					return;
				}
				for (const [index, link] of links.entries()) {
					try {
						// Get unrestricted link first
						const resp = await proxyUnrestrictLink(rdKey, link);

						// Get filename from Real-Debrid response
						const nameWithoutExt = resp.filename.substring(
							0,
							resp.filename.lastIndexOf('.')
						);

						// If streamable, use just the name without extension
						// If not streamable, keep the original extension
						const strmName = resp.streamable
							? `${nameWithoutExt}.strm`
							: `${resp.filename}.strm`;

						// Re-resolve through the saved profile on every playback.
						const blob = new Blob([playLinks[index]], { type: 'text/plain' });
						const strmLink = document.createElement('a');
						strmLink.href = URL.createObjectURL(blob);
						strmLink.download = strmName;
						strmLink.click();
						URL.revokeObjectURL(strmLink.href);
					} catch (e) {
						console.error(e);
					}
				}
			};

			// Cleanup function to remove global window function
			return () => {
				delete (window as any).generateStrmFiles;
			};
		}
	}, [rdKey]);

	// export download links list
	useEffect(() => {
		if (typeof window !== 'undefined' && rdKey) {
			(window as any).exportLinks = async (filename: string, links: string[]) => {
				try {
					const textContent = (await getRdExportLinks(rdKey, links)).join('\n') + '\n';
					const blob = new Blob([textContent], { type: 'text/plain' });
					const link = document.createElement('a');
					link.href = URL.createObjectURL(blob);
					link.download = `${filename}.txt`;
					link.click();
					URL.revokeObjectURL(link.href);
				} catch {
					toast.error('Failed to export playback links.', magnetToastOptions);
				}
			};

			// Cleanup function to remove global window function
			return () => {
				delete (window as any).exportLinks;
			};
		}
	}, [rdKey]);

	// Set up global refresh function for dialogs
	useEffect(() => {
		if (typeof window !== 'undefined') {
			(window as any).triggerFetchLatestRDTorrents = async () => {
				await refreshLibrary();
			};

			// Cleanup function to remove global window function
			return () => {
				delete (window as any).triggerFetchLatestRDTorrents;
			};
		}
	}, [refreshLibrary]);

	// add hash to library
	const processingHashRef = useRef<string | null>(null);

	useEffect(() => {
		const { addMagnet } = router.query;
		if (!addMagnet) return;

		const torrentInputs = extractTorrentInputs(addMagnet as string);
		if (torrentInputs.length !== 1) return;

		const [{ hash, source }] = torrentInputs;

		if (processingHashRef.current === hash) return;

		processingHashRef.current = hash;
		router.replace('/library?page=1', undefined, { shallow: true });

		const signedIn = (
			[
				['rd', rdKey],
				['ad', adKey],
				['tb', tbKey],
				['pm', pmKey],
				['oc', ocKey],
				['dl', dlKey],
				['pt', ptKey],
			] as const
		)
			.filter(([, key]) => key)
			.map(([provider]) => provider);
		void (async () => {
			// Several sign-ins ask first; a cancelled picker adds nowhere.
			const choice = signedIn.length > 1 ? await pickMagnetProvider(signedIn) : null;
			await addMagnetTo(new Set(magnetTargets(signedIn, choice)), hash, source);
			processingHashRef.current = null;
		})();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [router.query.addMagnet]);

	const addMagnetTo = async (targets: Set<MagnetProvider>, hash: string, source: string) => {
		const promises: Promise<void>[] = [];

		if (rdKey && targets.has('rd')) {
			promises.push(
				(async () => {
					try {
						// The extension sends the bare hash: the names DMM stores for it
						// are what tell RD refusing the release from the account's pause.
						const names = (await fetchRdNamesOnRecord([hash])).get(hash) ?? [];
						await handleAddAsMagnetInRd(
							rdKey,
							source,
							async (info) => {
								addTorrent(convertToUserTorrent(info));
							},
							false,
							0,
							false,
							'',
							0,
							names
						);
					} catch (error) {
						console.error('Error adding magnet to RealDebrid:', error);
					}
				})()
			);
		}
		if (adKey && targets.has('ad')) {
			promises.push(
				(async () => {
					try {
						const resp = await uploadMagnet(adKey, [source]);
						if (
							resp.magnets.length > 0 &&
							!resp.magnets[0].error &&
							resp.magnets[0].id
						) {
							const statusResp = await getMagnetStatus(
								adKey,
								String(resp.magnets[0].id)
							);
							if (statusResp.data?.magnets?.[0]) {
								addTorrent(
									convertToAllDebridUserTorrent(statusResp.data.magnets[0])
								);
							}
						}
					} catch (error) {
						console.error('Error adding magnet to AllDebrid:', error);
					}
				})()
			);
		}
		if (tbKey && targets.has('tb')) {
			promises.push(
				(async () => {
					try {
						await handleAddAsMagnetInTb(
							tbKey,
							source,
							async (userTorrent) => {
								addTorrent(userTorrent);
							},
							false,
							{ cacheOnly: tbCacheOnly() }
						);
					} catch (error) {
						console.error('Error adding magnet to TorBox:', error);
					}
				})()
			);
		}

		if (pmKey && targets.has('pm')) {
			promises.push(
				(async () => {
					try {
						if (!(await clearedToAdd('pm', pmKey, hash, { askAgain: false }))) return;
						await handleAddAsMagnetInPm(pmKey, source, async (userTorrent) => {
							addTorrent(userTorrent);
						});
					} catch (error) {
						console.error('Error adding magnet to Premiumize:', error);
					}
				})()
			);
		}

		if (ocKey && targets.has('oc')) {
			promises.push(
				(async () => {
					try {
						if (!(await clearedToAdd('oc', ocKey, hash, { askAgain: false }))) return;
						await handleAddAsMagnetInOc(ocKey, source, async (userTorrent) => {
							addTorrent(userTorrent);
						});
					} catch (error) {
						console.error('Error adding magnet to Offcloud:', error);
					}
				})()
			);
		}

		if (dlKey && targets.has('dl')) {
			promises.push(
				(async () => {
					try {
						// The full magnet, not the bare hash: on this surface the
						// button means "add this", and a bare hash only lands when
						// Debrid-Link already holds the content.
						await handleAddAsMagnetInDl(dlKey, source, async (userTorrent) => {
							addTorrent(userTorrent);
						});
					} catch (error) {
						console.error('Error adding magnet to Debrid-Link:', error);
					}
				})()
			);
		}

		if (ptKey && targets.has('pt')) {
			promises.push(
				(async () => {
					try {
						await handleAddAsMagnetInPt(ptKey, source, async (userTorrent) => {
							addTorrent(userTorrent);
						});
					} catch {
						// handleAddAsMagnetInPt reports its own failure
					}
				})()
			);
		}

		await Promise.all(promises);
	};

	const hasNoQueryParamsBut = (...params: string[]) =>
		Object.keys(router.query).filter((p) => !params.includes(p)).length === 0;

	// what the row shows as its title, so searching for that finds it
	const titleOf = useCallback(
		(t: UserTorrent) =>
			identifications[t.id] ? identifiedTitle(identifications[t.id], t.title) : t.title,
		[identifications]
	);

	// filter the list - derived, so turning a page doesn't refilter the whole library
	const { list: filteredList, helpText: filterHelpText } = useMemo(() => {
		if (hasNoQueryParamsBut('page')) {
			return {
				list: quickSearchLibrary(shownQuery, userTorrentsList, titleOf),
				helpText: null,
			};
		}
		const { list: filteredItems, helpText: nextHelpText } = filterLibraryItems({
			torrents: userTorrentsList,
			status,
			titleFilter,
			tvTitleFilter,
			hashFilter,
			mediaType,
			service,
			selectedTorrents,
			grouping,
		});
		return {
			list: quickSearchLibrary(shownQuery, filteredItems, titleOf),
			helpText: nextHelpText,
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [
		userTorrentsList,
		shownQuery,
		titleOf,
		status,
		titleFilter,
		tvTitleFilter,
		hashFilter,
		mediaType,
		service,
		selectedTorrents,
		grouping,
	]);

	const maxPages = useMemo(
		() => Math.max(1, Math.ceil(filteredList.length / ITEMS_PER_PAGE)),
		[filteredList.length]
	);

	const handlePrevPage = useCallback(() => {
		if (currentPage <= 1) return;
		// Searching goes to page 1 without touching the URL, so the URL can already say
		// the page asked for, and pushing it alone would change nothing
		setCurrentPage(currentPage - 1);
		router.push({
			query: { ...router.query, page: currentPage - 1 },
		});
	}, [currentPage, router]);

	const handleNextPage = useCallback(() => {
		if (currentPage >= maxPages) return;
		// Searching goes to page 1 without touching the URL, so the URL can already say
		// the page asked for, and pushing it alone would change nothing
		setCurrentPage(currentPage + 1);
		router.push({
			query: { ...router.query, page: currentPage + 1 },
		});
	}, [currentPage, maxPages, router]);

	// pagination query params
	useEffect(() => {
		setCurrentPage(getValidPage(router.query.page));
	}, [router.query.page]);

	// pressing arrow keys to navigate
	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			// Check if modal is open (custom modal uses fixed inset-0 z-50 classes)
			const modalContainer = document.querySelector('.fixed.inset-0.z-50');
			const activeElement = document.activeElement;
			const isInputFocused =
				activeElement &&
				(activeElement.tagName === 'INPUT' ||
					activeElement.tagName === 'TEXTAREA' ||
					activeElement.id === 'magnetInput' ||
					activeElement.id === 'torrentFile');

			// Don't handle keyboard shortcuts when modal is open or input is focused
			if (modalContainer || isInputFocused) {
				return;
			}

			if (e.key === 'ArrowLeft') {
				handlePrevPage();
			}
			if (e.key === 'ArrowRight') {
				handleNextPage();
			}
			const queryBox = document.getElementById('query');
			// Also check for Ctrl/Cmd key to avoid interfering with paste
			if (
				!queryBox?.matches(':focus') &&
				/^[a-zA-Z]$/.test(e.key) &&
				!e.ctrlKey &&
				!e.metaKey
			) {
				document.getElementById('query')?.focus();
			}
		};
		document.addEventListener('keydown', handleKeyDown);
		return () => document.removeEventListener('keydown', handleKeyDown);
	}, [handlePrevPage, handleNextPage]);

	const timeBasedTip = useMemo(() => TIPS[new Date().getMinutes() % TIPS.length], []);

	// Memoize counts to avoid recalculating on every render
	const {
		slowCount: memoSlowCount,
		inProgressCount: memoInProgressCount,
		failedCount: memoFailedCount,
		rdBlockedCount: memoRdBlockedCount,
	} = useMemo(() => {
		let slow = 0,
			inProgress = 0,
			failed = 0,
			rdBlocked = 0;
		for (const torrent of userTorrentsList) {
			if (isSlowOrNoLinks(torrent)) slow++;
			if (isInProgress(torrent)) inProgress++;
			if (isFailed(torrent)) failed++;
			if (torrent.id.startsWith('rd:') && isRdBlockedFilename(torrent.filename)) rdBlocked++;
		}
		return {
			slowCount: slow,
			inProgressCount: inProgress,
			failedCount: failed,
			rdBlockedCount: rdBlocked,
		};
	}, [userTorrentsList]);

	useEffect(() => {
		setHelpText(filterHelpText ?? timeBasedTip);
	}, [filterHelpText, timeBasedTip]);

	function handleSort(column: typeof sortBy.column) {
		setSortBy({
			column,
			direction: sortBy.column === column && sortBy.direction === 'asc' ? 'desc' : 'asc',
		});
	}

	const sortedData = useMemo(() => {
		return [...filteredList].sort((a, b) => {
			const isAsc = sortBy.direction === 'asc';
			let comparison = 0;

			if (sortBy.column === 'title') {
				const titleA = a[sortBy.column] as string;
				const titleB = b[sortBy.column] as string;
				const lowerA = titleA.toLowerCase();
				const lowerB = titleB.toLowerCase();

				if (lowerA === lowerB) {
					comparison = titleA < titleB ? -1 : 1; // Uppercase first
				} else {
					comparison = lowerA < lowerB ? -1 : 1;
				}
			} else {
				if (a[sortBy.column] > b[sortBy.column]) {
					comparison = 1;
				} else if (a[sortBy.column] < b[sortBy.column]) {
					comparison = -1;
				}
			}

			return isAsc ? comparison : comparison * -1;
		});
	}, [filteredList, sortBy]);

	const currentPageData = useMemo(() => {
		return sortedData.slice(
			(currentPage - 1) * ITEMS_PER_PAGE,
			(currentPage - 1) * ITEMS_PER_PAGE + ITEMS_PER_PAGE
		);
	}, [sortedData, currentPage]);

	useEffect(() => {
		if (!router.isReady || loading || currentPage <= maxPages) return;
		setCurrentPage(maxPages);
		router.replace(
			{
				pathname: router.pathname,
				query: { ...router.query, page: maxPages },
			},
			undefined,
			{ shallow: true }
		);
	}, [currentPage, loading, maxPages, router]);

	const relevantList = selectedTorrents.size
		? userTorrentsList.filter((t) => selectedTorrents.has(t.id))
		: sortedData;

	// The rows stay visible until the batch settles. Reserve the entire merge
	// group, including the duplicates whose deletion depends on its replacement.
	function claimReinsert(rows: UserTorrent[], claimedIds: string[]) {
		if (!rows.length) return false;
		if (!rdKey || !rows[0].id.startsWith('rd:')) return true;
		if (rows.some((t) => reinsertingIds.current.has(t.id))) return false;
		for (const { id } of rows) {
			reinsertingIds.current.add(id);
			claimedIds.push(id);
		}
		return true;
	}

	function releaseReinserts(ids: string[]) {
		for (const id of ids) reinsertingIds.current.delete(id);
	}

	async function handleReinsertTorrents() {
		const isRunning = (t: UserTorrent) => reinsertingIds.current.has(t.id);
		const inFlight = relevantList.filter(isRunning).length;
		const reinsertable = relevantList.filter((t) => canReinsert(t) && !isRunning(t));
		const skipped = relevantList.length - reinsertable.length - inFlight;
		if (reinsertable.length === 0) {
			if (inFlight > 0) toast(ALREADY_REINSERTING, magnetToastOptions);
			else if (relevantList.length > 0) toast(NOT_REINSERTABLE, magnetToastOptions);
			return;
		}
		if (
			!(
				await Modal.fire({
					title: 'Reinsert shown',
					text:
						`This will reinsert ${reinsertable.length} of the ${relevantList.length} torrents shown.` +
						(inFlight ? ` ${inFlight} are already being reinserted.` : '') +
						(skipped
							? ` ${skipped} cannot be reinserted and will be left alone.`
							: '') +
						' Are you sure?',
					icon: 'warning',
					showCancelButton: true,
					confirmButtonColor: '#0891b2',
					cancelButtonColor: '#374151',
					confirmButtonText: 'Yes, reinsert!',
					background: '#111827',
					color: '#f3f4f6',
					customClass: {
						popup: 'bg-gray-900',
						htmlContainer: 'text-gray-100',
					},
				})
			).isConfirmed
		)
			return;
		// Another run may have taken some of these while the dialog was open.
		const claimedIds: string[] = [];
		const claimed = reinsertable.filter((t) => claimReinsert([t], claimedIds));
		if (claimed.length === 0) {
			toast(ALREADY_REINSERTING, magnetToastOptions);
			return;
		}
		const toReinsert = claimed.map(wrapReinsertFn);

		const progressToast = toast.loading(
			`Reinserting 0/${toReinsert.length} torrents...`,
			magnetToastOptions
		);

		const [results, errors] = await runConcurrentFunctions(
			toReinsert,
			4,
			0,
			(completed, total, errorCount) => {
				const message =
					errorCount > 0
						? `Reinserting ${completed}/${total} torrents (${errorCount} errors)...`
						: `Reinserting ${completed}/${total} torrents...`;
				toast.loading(message, { id: progressToast });
			}
		).finally(() => releaseReinserts(claimedIds));

		const removedIds = results.filter((id): id is string => !!id);
		if (removedIds.length > 0) {
			removeMultipleFromCache(removedIds);
			setSelectedTorrents((prev) => {
				const newSet = new Set(prev);
				for (const id of removedIds) newSet.delete(id);
				return newSet;
			});
		}

		// Update the progress toast to show final result
		if (errors.length && results.length) {
			toast.error(`Reinserted ${results.length}; ${errors.length} failed.`, {
				id: progressToast,
				...magnetToastOptions,
			});
			await refreshLibrary();
		} else if (errors.length) {
			toast.error(`Failed to reinsert ${errors.length} torrents.`, {
				id: progressToast,
				...magnetToastOptions,
			});
		} else if (results.length) {
			toast.success(`Reinserted ${results.length} torrents.`, {
				id: progressToast,
				...magnetToastOptions,
			});
			await refreshLibrary();
		} else {
			toast.dismiss(progressToast);
		}
	}

	async function handleGenerateHashlist() {
		// get title from input popup
		const { value: title } = await Modal.fire({
			title: 'Enter a title for the hash list',
			input: 'text',
			inputPlaceholder: 'Enter a title',
			inputAttributes: {
				autocapitalize: 'off',
			},
			showCancelButton: true,
			confirmButtonColor: '#0891b2',
			cancelButtonColor: '#374151',
			background: '#111827',
			color: '#f3f4f6',
			customClass: {
				popup: 'bg-gray-900',
				htmlContainer: 'text-gray-100',
				input: 'bg-gray-800 text-gray-100 border border-gray-700 rounded p-2 placeholder-gray-500 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500',
			},
		});
		if (!title) return;
		generateHashList(title, relevantList);
	}

	async function handleDeleteShownTorrents() {
		if (
			relevantList.length > 0 &&
			!(
				await Modal.fire({
					title: 'Delete shown',
					text: `This will delete the ${relevantList.length} torrents filtered. Are you sure?`,
					icon: 'warning',
					showCancelButton: true,
					confirmButtonColor: '#0891b2',
					cancelButtonColor: '#374151',
					confirmButtonText: 'Yes, delete!',
					background: '#111827',
					color: '#f3f4f6',
					customClass: {
						popup: 'bg-gray-900',
						htmlContainer: 'text-gray-100',
					},
				})
			).isConfirmed
		)
			return;
		const deletedIds = await deleteFilteredTorrents(relevantList, wrapDeleteFn);
		if (deletedIds.length > 0) {
			removeMultipleFromCache(deletedIds);
		}
		resetSelection(setSelectedTorrents);
	}

	const wrapDeleteFn = useCallback(
		(t: UserTorrent) => {
			return async (): Promise<string> => {
				let success = false;
				if (rdKey && t.id.startsWith('rd:')) {
					success = await handleDeleteRdTorrent(rdKey, t.id);
				}
				if (adKey && t.id.startsWith('ad:')) {
					success = await handleDeleteAdTorrent(adKey, t.id);
				}
				if (tbKey && t.id.startsWith('tb:')) {
					success = await handleDeleteTbTorrent(tbKey, t.id);
				}
				if (pmKey && t.id.startsWith('pm:')) {
					success = await handleDeletePmTorrent(pmKey, t.id);
				}
				if (ocKey && t.id.startsWith('oc:')) {
					success = await handleDeleteOcTorrent(ocKey, t.id);
				}
				if (dlKey && t.id.startsWith('dl:')) {
					success = await handleDeleteDlTorrent(dlKey, t.id);
				}
				if (ptKey && t.id.startsWith('pt:')) {
					success = await handleDeletePtTorrent(ptKey, t.id);
				}
				if (!success) throw new Error(`Failed to delete ${t.id}`);
				return t.id;
			};
		},
		[rdKey, adKey, tbKey, pmKey, ocKey, dlKey, ptKey]
	);

	const wrapReinsertFn = useCallback(
		(t: UserTorrent) => {
			return async (): Promise<string | undefined> => {
				const oldId = t.id;
				if (rdKey && t.id.startsWith('rd:')) {
					await handleReinsertTorrentinRd(rdKey, t, true, undefined, { bulk: true });
					await torrentDB.deleteById(oldId);
					return oldId;
				}
				if (adKey && t.id.startsWith('ad:')) {
					await handleRestartTorrent(adKey, t.id);
					return oldId;
				}
				if (tbKey && t.id.startsWith('tb:')) {
					// A reannounce keeps the torrent and its id.
					await handleRestartTbTorrent(tbKey, t.id);
					return undefined;
				}
				throw new Error(`No key to reinsert ${t.id}`);
			};
		},
		[rdKey, adKey, tbKey]
	);

	async function deleteDuplicateRows(duplicates: UserTorrent[]) {
		const removed = await deleteFilteredTorrents(duplicates, wrapDeleteFn, 'duplicates');
		if (removed.length) removeMultipleFromCache(removed);
	}

	async function dedupeBySize() {
		const deletePreference = await Modal.fire({
			title: 'Delete by size',
			text: 'Choose which duplicate torrents to delete based on size:',
			icon: 'question',
			showCancelButton: true,
			confirmButtonColor: '#0891b2',
			cancelButtonColor: '#374151',
			denyButtonColor: '#059669',
			confirmButtonText: 'Delete Smaller',
			denyButtonText: 'Delete Bigger',
			showDenyButton: true,
			cancelButtonText: `Cancel`,
			background: '#111827',
			color: '#f3f4f6',
			customClass: {
				popup: 'bg-gray-900',
				htmlContainer: 'text-gray-100',
			},
		});

		// If the user cancels the operation, return without doing anything
		if (deletePreference.isDismissed) return;

		// Determine the preference for deletion
		const deleteBigger = deletePreference.isDenied;

		const dupes = duplicateLibraryTorrents(filteredList, grouping, (retained, candidate) =>
			deleteBigger ? retained.bytes > candidate.bytes : retained.bytes < candidate.bytes
		);

		await deleteDuplicateRows(dupes);
	}

	async function dedupeByRecency() {
		// New dialog to select whether to delete newer or older torrents
		const deletePreference = await Modal.fire({
			title: 'Delete by date',
			text: 'Choose which duplicate torrents to delete:',
			icon: 'question',
			showCancelButton: true,
			confirmButtonColor: '#0891b2',
			cancelButtonColor: '#374151',
			denyButtonColor: '#059669',
			confirmButtonText: 'Delete Older',
			denyButtonText: 'Delete Newer',
			showDenyButton: true,
			cancelButtonText: `Cancel`,
			background: '#111827',
			color: '#f3f4f6',
			customClass: {
				popup: 'bg-gray-900',
				htmlContainer: 'text-gray-100',
			},
		});

		// If the user cancels the operation, return without doing anything
		if (deletePreference.isDismissed) return;

		// Determine the preference for deletion
		const deleteOlder = deletePreference.isConfirmed;

		const dupes = duplicateLibraryTorrents(filteredList, grouping, (retained, candidate) =>
			deleteOlder ? retained.added < candidate.added : retained.added > candidate.added
		);

		await deleteDuplicateRows(dupes);
	}

	async function combineSameHash() {
		const dupeHashes = sameHashMergeGroups(
			filteredList.filter(
				(row) =>
					canReinsert(row) &&
					((rdKey && row.id.startsWith('rd:')) ||
						(adKey && row.id.startsWith('ad:')) ||
						(tbKey && row.id.startsWith('tb:')))
			)
		);
		let dupeHashesCount = 0;
		dupeHashes.forEach((hashes) => {
			dupeHashesCount += hashes.length;
		});
		if (
			dupeHashesCount > 0 &&
			!(
				await Modal.fire({
					title: 'Merge same hash',
					text: `This will combine the ${dupeHashesCount} completed torrents with identical hashes into ${dupeHashes.size} and select all streamable files. Make sure to backup before doing this. Do you want to proceed?`,
					icon: 'question',
					showCancelButton: true,
					confirmButtonColor: '#0891b2',
					cancelButtonColor: '#374151',
					confirmButtonText: 'Yes, proceed!',
					background: '#111827',
					color: '#f3f4f6',
					customClass: {
						popup: 'bg-gray-900',
						htmlContainer: 'text-gray-100',
					},
				})
			).isConfirmed
		)
			return;
		const toReinsertAndDelete: AsyncFunction<string | undefined>[] = [];
		const claimedIds: string[] = [];
		let alreadyRunning = 0;
		dupeHashes.forEach((sameHashTorrents: UserTorrent[]) => {
			if (!claimReinsert(sameHashTorrents, claimedIds)) {
				alreadyRunning++;
				return;
			}
			const reinsert = sameHashTorrents.pop();
			if (reinsert) {
				// Each deletion depends on its own group's replacement succeeding.
				let replacement: Promise<string | undefined>;
				toReinsertAndDelete.push(() => (replacement = wrapReinsertFn(reinsert)()));
				for (const row of sameHashTorrents) {
					toReinsertAndDelete.push(async () => {
						await replacement;
						return wrapDeleteFn(row)();
					});
				}
			}
		});
		if (toReinsertAndDelete.length === 0) {
			toast(
				alreadyRunning
					? ALREADY_REINSERTING
					: 'No completed copies can be reinserted with your connected providers. You can compare duplicates by size or date instead.',
				libraryToastOptions
			);
			return;
		}

		const progressToast = toast.loading(
			`Merging 0/${toReinsertAndDelete.length} operations...`,
			libraryToastOptions
		);

		const [results, errors] = await runConcurrentFunctions(
			toReinsertAndDelete,
			4,
			0,
			(completed, total, errorCount) => {
				const message =
					errorCount > 0
						? `Merging ${completed}/${total} operations (${errorCount} errors)...`
						: `Merging ${completed}/${total} operations...`;
				toast.loading(message, { id: progressToast });
			}
		).finally(() => releaseReinserts(claimedIds));

		const removedIds = results.filter((id): id is string => !!id);
		if (removedIds.length > 0) {
			removeMultipleFromCache(removedIds);
		}

		// Update the progress toast to show final result
		if (errors.length && results.length) {
			toast.error(`Merged ${results.length}; ${errors.length} hash merges failed.`, {
				id: progressToast,
				...libraryToastOptions,
			});
			await refreshLibrary();
		} else if (errors.length) {
			toast.error(`Failed to merge ${errors.length} hash operations.`, {
				id: progressToast,
				...libraryToastOptions,
			});
		} else if (results.length) {
			toast.success(`Merged ${results.length} hash duplicates.`, {
				id: progressToast,
				...libraryToastOptions,
			});
			await refreshLibrary();
		} else {
			toast.dismiss(progressToast);
		}
	}

	async function localBackup() {
		const backupChoice = await Modal.fire({
			title: 'Backup Library',
			text: 'Choose which torrents to backup:',
			icon: 'question',
			showCancelButton: true,
			confirmButtonColor: '#0891b2',
			cancelButtonColor: '#374151',
			denyButtonColor: '#059669',
			confirmButtonText: 'All Torrents',
			denyButtonText: 'Filtered List',
			showDenyButton: true,
			cancelButtonText: 'Cancel',
			background: '#111827',
			color: '#f3f4f6',
			customClass: {
				popup: 'bg-gray-900',
				htmlContainer: 'text-gray-100',
			},
		});

		if (backupChoice.isDismissed) return;

		// Apply the current sort to all torrents or use already sorted filtered data
		const listToBackup = backupChoice.isConfirmed
			? [...userTorrentsList].sort((a, b) => {
					const isAsc = sortBy.direction === 'asc';
					let comparison = 0;

					if (sortBy.column === 'title') {
						const titleA = a[sortBy.column] as string;
						const titleB = b[sortBy.column] as string;
						const lowerA = titleA.toLowerCase();
						const lowerB = titleB.toLowerCase();

						if (lowerA === lowerB) {
							comparison = titleA < titleB ? -1 : 1; // Uppercase first
						} else {
							comparison = lowerA < lowerB ? -1 : 1;
						}
					} else {
						if (a[sortBy.column] > b[sortBy.column]) {
							comparison = 1;
						} else if (a[sortBy.column] < b[sortBy.column]) {
							comparison = -1;
						}
					}

					return isAsc ? comparison : comparison * -1;
				})
			: sortedData;
		const backupType = backupChoice.isConfirmed ? 'full' : 'filtered';

		toast('Creating local backup...', libraryToastOptions);
		try {
			// Restore re-adds each entry as a magnet, which a web download's md5
			// can never be. Its source link isn't recoverable from TorBox either,
			// so there is nothing to back up.
			const backupable = shareableTorrents(listToBackup);
			const skipped = listToBackup.length - backupable.length;
			if (skipped > 0) {
				toast(
					`Skipping ${skipped} web download${skipped === 1 ? '' : 's'} — they cannot be restored from a hash.`,
					libraryToastOptions
				);
			}
			const hashList = backupable.map((t) => ({
				filename: t.filename,
				hash: t.hash,
			}));
			const blob = new Blob([JSON.stringify(hashList, null, 2)], {
				type: 'application/json',
			});
			saveAs(blob, `backup-${backupType}-${Date.now()}.dmm.json`);
		} catch (error) {
			toast.error('Failed to create local backup.', libraryToastOptions);
			console.error(error);
		}
	}

	// Hidden function to backup non-current week table data
	async function backupOldWeekData() {
		try {
			const torrentDB = new UserTorrentDB();

			// Get all tables data for inspection
			const allTablesData = await torrentDB.getAllTablesData();
			console.log('All tables data:');
			allTablesData.forEach(({ table, torrents }) => {
				console.log(`  ${table}: ${torrents.length} torrents`);
			});

			// Try to get backup data (non-current week)
			const backupData = await torrentDB.getBackupTableData();
			console.log('Backup data retrieved:', backupData.length, 'torrents');

			// If no backup data, offer to backup all data instead
			if (backupData.length === 0) {
				const allData = await torrentDB.all();
				console.log('Current week data:', allData.length, 'torrents');

				// Check if there's data in any table
				const hasAnyData = allTablesData.some(({ torrents }) => torrents.length > 0);

				if (!hasAnyData) {
					toast('No torrents found to back up.', libraryToastOptions);
					return;
				}

				// Offer to backup current week instead
				const confirmBackup = await Modal.fire({
					title: 'Backup Current Week',
					text: `No data in backup table. Current week has ${allData.length} torrents. Backup current week instead?`,
					icon: 'question',
					showCancelButton: true,
					confirmButtonColor: '#0891b2',
					cancelButtonColor: '#374151',
					confirmButtonText: 'Yes, backup current week',
					background: '#111827',
					color: '#f3f4f6',
				});

				if (!confirmBackup.isConfirmed) return;

				// Backup current week data
				const hashList = allData.map((t) => ({
					filename: t.filename,
					hash: t.hash,
					added: t.added,
					id: t.id,
				}));

				const blob = new Blob([JSON.stringify(hashList, null, 2)], {
					type: 'application/json',
				});

				saveAs(blob, `backup-current-week-${Date.now()}.dmm.json`);
				toast(`Current-week backup saved (${allData.length}).`, libraryToastOptions);
				return;
			}

			// Backup the old week data
			const hashList = backupData.map((t) => ({
				filename: t.filename,
				hash: t.hash,
				added: t.added,
				id: t.id,
			}));

			const blob = new Blob([JSON.stringify(hashList, null, 2)], {
				type: 'application/json',
			});

			saveAs(blob, `backup-oldweek-${Date.now()}.dmm.json`);
			toast(`Old-week backup saved (${backupData.length}).`, libraryToastOptions);
		} catch (error) {
			toast.error('Old-week backup failed.', libraryToastOptions);
			console.error(error);
		}
	}

	async function wrapLocalRestoreFn(debridService: string) {
		const serviceHashes = new Set(
			userTorrentsList
				.filter((t) => t.id.startsWith(`${debridService}:`))
				.map((t) => t.hash.toLowerCase())
		);

		const result = await Modal.fire({
			title: `Restore to your ${debridService.toUpperCase()} library`,
			html: `
				<div class="bg-gray-900 p-4 rounded-lg">
					<label class="block text-sm text-gray-300 mb-2">Select backup .json file</label>
					<input
						type="file"
						id="restoreFile"
						accept=".json"
						class="block w-full text-sm text-gray-300
							file:mr-4 file:py-2 file:px-4
							file:rounded file:border-0
							file:text-sm file:font-medium
							file:bg-cyan-900 file:text-cyan-100
							hover:file:bg-cyan-800
							cursor-pointer
							border border-gray-700 rounded
						"
					/>
					<div id="restore-stats" class="mt-4 text-sm text-gray-400 hidden">
						<p>Total hashes: <strong id="restore-total" class="text-gray-200">0</strong></p>
						<p>Already in ${debridService.toUpperCase()} library (will be skipped): <strong id="restore-skipped" class="text-yellow-400">0</strong></p>
						<p>New hashes to restore: <strong id="restore-new" class="text-green-400">0</strong></p>
					</div>
					${
						debridService === 'tb' || debridService === 'ad'
							? `
					<label class="flex items-center gap-2 text-gray-300 cursor-pointer mt-4">
						<input type="checkbox" id="${debridService}-cached-only" checked
							class="w-4 h-4 rounded accent-cyan-500" />
						Only restore cached (available) items
						<span id="cached-status" class="text-gray-500 text-xs"></span>
					</label>
					`
							: ''
					}
				</div>
			`,
			confirmButtonText: 'Restore',
			showCancelButton: true,
			didOpen: () => {
				const fileInput = document.getElementById('restoreFile') as HTMLInputElement;
				fileInput?.addEventListener('change', () => {
					const file = fileInput.files?.[0];
					if (!file) return;
					const reader = new FileReader();
					reader.onload = async (evt) => {
						try {
							const files: { hash: string }[] = JSON.parse(
								evt.target?.result as string
							);
							const total = files.length;
							const skipped = files.filter((f) =>
								serviceHashes.has(f.hash.toLowerCase())
							).length;
							const newCount = total - skipped;
							document.getElementById('restore-stats')?.classList.remove('hidden');
							document.getElementById('restore-total')!.textContent = String(total);
							document.getElementById('restore-skipped')!.textContent =
								String(skipped);
							document.getElementById('restore-new')!.textContent = String(newCount);

							const newHashes = files
								.map((f) => f.hash)
								.filter((h) => !serviceHashes.has(h.toLowerCase()));
							if (newHashes.length === 0) return;

							// Only TorBox can check availability before adding, so only it fills #cached-status.
							if (debridService === 'tb' && tbKey) {
								const statusEl = document.getElementById('cached-status');
								if (statusEl) statusEl.textContent = '(checking availability...)';

								const { cached, unknown } = await checkTbRestore(newHashes, tbKey);
								const uncachedCount = newHashes.length - cached.size - unknown.size;
								if (statusEl)
									statusEl.textContent = `(${cached.size} cached, ${uncachedCount} uncached${unknown.size ? ', ' + unknown.size + ' unchecked' : ''})`;
							}
						} catch {
							document.getElementById('restore-stats')?.classList.remove('hidden');
							document.getElementById('restore-total')!.textContent = 'Invalid file';
						}
					};
					reader.readAsText(file, 'UTF-8');
				});
			},
			preConfirm: () => {
				const fileInput = document.getElementById('restoreFile') as HTMLInputElement;
				const file = fileInput?.files?.[0];
				if (!file) {
					Modal.showValidationMessage('Please select a backup file');
					return false;
				}
				return new Promise((resolve) => {
					const reader = new FileReader();
					reader.onload = (evt) => {
						try {
							const files: { hash: string; filename: string }[] = JSON.parse(
								evt.target?.result as string
							);
							const cachedOnly =
								debridService === 'tb' || debridService === 'ad'
									? ((
											document.getElementById(
												`${debridService}-cached-only`
											) as HTMLInputElement
										)?.checked ?? true)
									: false;
							resolve({ files, cachedOnly });
						} catch {
							resolve(false);
						}
					};
					reader.readAsText(file, 'UTF-8');
				});
			},
		});

		if (!result.isConfirmed || !result.value) return;

		const { files, cachedOnly } = result.value as {
			files: { hash: string; filename: string }[];
			cachedOnly: boolean;
		};

		const backupNames = new Map(files.map((f) => [f.hash, f.filename]));
		// The names DMM's availability rows record, filled by the RD check below:
		// RD refuses some releases by name, and only the name tells that 451 from
		// the account's pause.
		const recordedNames = new Map<string, string[]>();
		let checkedTb: ReadonlySet<string> | undefined;
		let queued = 0;
		const addMagnet = (hash: string) => {
			if (rdKey && debridService === 'rd')
				return handleAddAsMagnetInRd(
					rdKey,
					hash,
					undefined,
					false,
					0,
					false,
					backupNames.get(hash) ?? '',
					0,
					recordedNames.get(hash.toLowerCase()) ?? []
				);
			if (adKey && debridService === 'ad')
				return handleAddAsMagnetInAd(adKey, hash, undefined, cachedOnly, true, true);
			if (tbKey && debridService === 'tb')
				return handleAddAsMagnetInTb(tbKey, hash.toLowerCase(), undefined, true, {
					cacheOnly: cachedOnly,
					prechecked: checkedTb,
					onQueued: () => {
						queued++;
					},
				}).catch((error) => {
					if (error instanceof TorBoxNotCachedError) return 'not_cached';
					throw error;
				});
			if (pmKey && debridService === 'pm')
				return handleAddAsMagnetInPm(pmKey, hash, undefined, true);
			if (ocKey && debridService === 'oc')
				return handleAddAsMagnetInOc(ocKey, hash, undefined, true);
			if (dlKey && debridService === 'dl')
				return handleAddAsMagnetInDl(dlKey, hash, undefined, true);
		};

		function wrapAddMagnetFn(hash: string) {
			return async () => {
				const result = await addMagnet(hash);
				if (debridService === 'rd' && result !== 'success') {
					throw new Error(`Real-Debrid did not restore ${hash}: ${result}`);
				}
				return result;
			};
		}

		const processingPromise = (async (): Promise<{
			success: number;
			notCached: number;
			queued?: number;
			error: number;
		}> => {
			const newHashes = files
				.map((f) => f.hash)
				.filter((h) => !serviceHashes.has(h.toLowerCase()));

			if (newHashes.length === 0) {
				return { success: 0, notCached: 0, error: 0 };
			}

			let skipped = 0,
				unchecked = 0;
			let availableHashes: string[] = [];
			let unavailableHashes: string[] = [];

			if ((rdKey && debridService === 'rd') || (tbKey && debridService === 'tb')) {
				toast.loading(`Checking database for ${newHashes.length} torrents...`, {
					id: 'database-check',
				});

				try {
					if (rdKey && debridService === 'rd') {
						// check2 answers 403 without a token from /api/challenge.
						const [dmmProblemKey, solution] = await generateTokenAndHash();
						for (let i = 0; i < newHashes.length; i += 100) {
							const batch = newHashes.slice(i, i + 100);
							const resp = await checkAvailabilityByHashes(
								dmmProblemKey,
								solution,
								batch
							);
							for (const row of resp?.available ?? []) {
								recordedNames.set(String(row.hash).toLowerCase(), [
									row.originalFilename,
									row.filename,
								]);
							}
						}

						availableHashes = newHashes.filter((h) =>
							recordedNames.has(h.toLowerCase())
						);
						unavailableHashes = newHashes.filter(
							(h) => !recordedNames.has(h.toLowerCase())
						);
					} else if (tbKey && debridService === 'tb') {
						const { cached, unknown } = await checkTbRestore(newHashes, tbKey);
						checkedTb = cached;
						availableHashes = newHashes.filter((h) => cached.has(h.toLowerCase()));
						unavailableHashes = newHashes.filter((h) => !cached.has(h.toLowerCase()));
						if (cachedOnly) {
							unchecked = unavailableHashes.filter((h) =>
								unknown.has(h.toLowerCase())
							).length;
							skipped = unavailableHashes.length - unchecked;
							unavailableHashes = [];
						}
					}

					toast.dismiss('database-check');
					if (availableHashes.length > 0) {
						toast.success(
							`${availableHashes.length} cached torrents queued first.`,
							libraryToastOptions
						);
					}
					if (unavailableHashes.length > 0) {
						toast(
							`${unavailableHashes.length} torrents must download before restore.`,
							libraryToastOptions
						);
					}
				} catch (error) {
					console.error('Error checking database availability:', error);
					toast.dismiss('database-check');
					unavailableHashes = newHashes;
					availableHashes = [];
				}
			} else {
				unavailableHashes = newHashes;
			}

			if (debridService === 'tb' && cachedOnly) {
				unchecked += unavailableHashes.length;
				unavailableHashes = [];
			}

			const toAddAvailable = availableHashes.map(wrapAddMagnetFn);
			const toAddUnavailable = unavailableHashes.map(wrapAddMagnetFn);

			let totalCompleted = 0;
			const totalToAdd = toAddAvailable.length + toAddUnavailable.length;

			if (totalToAdd === 0) {
				return { success: 0, notCached: skipped, error: unchecked };
			}

			// RD pauses an account's adds after a few in a row, so a restore to RD
			// goes one at a time, spaced
			const rdPaced = debridService === 'rd';
			let availableResults: any[] = [];
			let availableErrors: any[] = [];
			if (toAddAvailable.length > 0) {
				[availableResults, availableErrors] = await runConcurrentFunctions(
					toAddAvailable,
					rdPaced ? 1 : 4,
					rdPaced ? RD_BULK_ADD_SPACING_MS : 0,
					(completed, total, errorCount) => {
						totalCompleted = completed;
						const message =
							errorCount > 0
								? `Restoring cached torrents ${completed}/${total} (${errorCount} errors)...`
								: `Restoring cached torrents ${completed}/${total}...`;
						toast.loading(message, { id: 'restore-progress' });
					}
				);
			}

			let unavailableResults: any[] = [];
			let unavailableErrors: any[] = [];
			if (toAddUnavailable.length > 0) {
				[unavailableResults, unavailableErrors] = await runConcurrentFunctions(
					toAddUnavailable,
					1,
					rdPaced ? RD_BULK_ADD_SPACING_MS : 0,
					(completed, total, errorCount) => {
						const actualCompleted = totalCompleted + completed;
						const message =
							errorCount > 0
								? `Restoring ${actualCompleted}/${totalToAdd} downloads (${availableErrors.length + errorCount} errors)...`
								: `Restoring ${actualCompleted}/${totalToAdd} downloads...`;
						toast.loading(message, { id: 'restore-progress' });
					}
				);
			}

			toast.dismiss('restore-progress');
			const allResults = [...availableResults, ...unavailableResults];
			const allErrors = [...availableErrors, ...unavailableErrors];

			if (allResults.length) {
				// The torrents are already on the account and the page reloads in 10s,
				// so a failed listing must not report the restore itself as failed.
				try {
					await refreshLibrary();
				} catch (error) {
					console.error(error);
				}
			}
			// Both AD and TB can report a miss after submission.
			const notCached = allResults.filter(
				(r) => r === 'not_cached' || r === 'no_peers'
			).length;
			return {
				success: allResults.length - notCached - queued,
				...(queued ? { queued } : {}),
				notCached: notCached + skipped,
				error: allErrors.length + unchecked,
			};
		})().finally(() => {
			toast.dismiss('restore-progress');
			toast.dismiss('database-check');
		});

		toast.promise(
			processingPromise,
			{
				loading: `Restoring ${files.length} downloads...`,
				success: ({ success, notCached, error, queued }) => {
					setTimeout(() => location.reload(), 10000);
					const skipped = notCached
						? `, ${notCached} not cached on ${debridService === 'tb' ? 'TorBox' : 'AllDebrid'} (skipped)`
						: '';
					return `Restored ${success}${queued ? ', ' + queued + ' queued' : ''}${skipped}; ${error} failed in ${debridService.toUpperCase()} library. Refreshing in 10s.`;
				},
				error: 'Restore failed. Refresh your library before trying again.',
			},
			{
				...libraryToastOptions,
				duration: 10000,
			}
		);
	}

	async function handleAddMagnet(debridService: string) {
		// TorBox can also fetch plain download links, which is the only route
		// into the library for media that was never released as a torrent.
		const supportsWebDownloads = debridService === 'tb';
		const { value: input, dismiss } = await Modal.fire({
			title: `Add to your ${debridService.toUpperCase()} library`,
			html: `
				<div class="bg-gray-900 p-4 rounded-lg">
					<textarea
						id="magnetInput"
						class="w-full h-32 bg-gray-800 text-gray-100 border border-gray-700 rounded p-2 placeholder-gray-500 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500"
						placeholder="Paste your Magnet link(s) here"
					></textarea>
					<div class="mt-4">
						<label class="block text-sm text-gray-300 mb-2">Or upload .torrent file(s)</label>
						<input
							type="file"
							id="torrentFile"
							accept=".torrent"
							multiple
							class="block w-full text-sm text-gray-300
								file:mr-4 file:py-2 file:px-4
								file:rounded file:border-0
								file:text-sm file:font-medium
								file:bg-cyan-900 file:text-cyan-100
								hover:file:bg-cyan-800
								cursor-pointer
								border border-gray-700 rounded
							"
						/>
					</div>
					${
						supportsWebDownloads
							? `<div class="mt-4">
						<label class="block text-sm text-gray-300 mb-2">Or paste direct download link(s) — TorBox will fetch them as web downloads</label>
						<textarea
							id="webDownloadInput"
							class="w-full h-24 bg-gray-800 text-gray-100 border border-gray-700 rounded p-2 placeholder-gray-500 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500"
							placeholder="https://example.com/movie.mkv"
						></textarea>
					</div>`
							: ''
					}
				</div>
			`,
			background: '#111827',
			color: '#f3f4f6',
			confirmButtonColor: '#0891b2',
			cancelButtonColor: '#374151',
			showCancelButton: true,
			customClass: {
				popup: 'bg-gray-900',
				htmlContainer: 'text-gray-100',
			},
			preConfirm: async () => {
				const magnetInput = (document.getElementById('magnetInput') as HTMLTextAreaElement)
					.value;
				const fileInput = document.getElementById('torrentFile') as HTMLInputElement;
				const files = fileInput.files;
				const webDownloadInput = (
					document.getElementById('webDownloadInput') as HTMLTextAreaElement | null
				)?.value;

				let torrentInputs: TorrentInput[] = [];
				let torrentFiles: File[] = [];
				let webDownloadLinks: string[] = [];

				// Process magnet links
				if (magnetInput) {
					torrentInputs = extractTorrentInputs(magnetInput);
				}

				// Collect torrent files (don't convert to hashes)
				if (files && files.length > 0) {
					torrentFiles = Array.from(files);
				}

				if (webDownloadInput) {
					webDownloadLinks = extractDownloadLinks(webDownloadInput);
					if (webDownloadInput.trim() && webDownloadLinks.length === 0) {
						// Modal.showValidationMessage only logs in this modal
						// implementation, so say it where the user can see it
						toast.error(
							'Direct download links must start with http:// or https://',
							magnetToastOptions
						);
						return false;
					}
				}

				if (
					torrentInputs.length === 0 &&
					torrentFiles.length === 0 &&
					webDownloadLinks.length === 0
				) {
					toast.error(
						supportsWebDownloads
							? 'Please provide magnet links, hashes, torrent files, or direct download links'
							: 'Please provide magnet links, hashes, or torrent files',
						magnetToastOptions
					);
					return false;
				}

				return { torrentInputs, torrentFiles, webDownloadLinks };
			},
		});

		if (dismiss === Modal.DismissReason.cancel || !input) return;

		const { torrentInputs, torrentFiles, webDownloadLinks } = input as {
			torrentInputs: TorrentInput[];
			torrentFiles: File[];
			webDownloadLinks: string[];
		};
		const torrentSources = torrentInputs.map(({ source }) => source);
		const pastedMagnets = torrentInputs
			.filter(({ kind }) => kind === 'magnet')
			.map(({ source }) => source);
		const standaloneHashes = torrentInputs
			.filter(({ kind }) => kind === 'hash')
			.map(({ hash }) => hash);

		if (!Object.hasOwn(torrentAdders, debridService)) return;
		const service = debridService as keyof typeof torrentAdders;
		const key = { rd: rdKey, ad: adKey, tb: tbKey, pm: pmKey, oc: ocKey, dl: dlKey, pt: ptKey }[
			service
		];
		if (!key) return;
		const adders = torrentAdders[service];
		const refresh = async () => {
			await refreshLibrary();
		};

		// Keep one account's batches sequential so native uploads and magnets
		// cannot bypass each other's provider pacing.
		const guarded = service === 'tb' && tbCacheOnly();
		if (torrentFiles.length > 0) {
			if (guarded) await handleAddMultipleTorrentFilesInTb(key, torrentFiles, refresh, true);
			else await adders.files(key, torrentFiles, refresh);
		}
		if (service === 'dl') {
			if (pastedMagnets.length > 0) {
				await handleAddMultipleMagnetsInDl(key, pastedMagnets, refresh);
			}
			// Standalone hash lists remain cached-only to protect the daily quota.
			if (standaloneHashes.length > 0) {
				await adders.sources(key, standaloneHashes, refresh);
			}
		} else if (torrentSources.length > 0) {
			if (guarded) await handleAddMultipleHashesInTb(key, torrentSources, refresh, true);
			else await adders.sources(key, torrentSources, refresh);
		}
		if (service === 'tb' && webDownloadLinks.length > 0) {
			await handleAddMultipleWebDownloadsInTb(key, webDownloadLinks, refresh);
		}
	}

	// What a row can do. The rows are memoized, so they get functions that never change and
	// read the latest closure: inline ones re-rendered all 100 rows on every key typed.
	const showInfo = async (t: UserTorrent) => {
		const found = identifications[t.id];
		const poster = found
			? {
					imdbId: found.imdbId,
					title: found.title,
				}
			: undefined;
		if (t.id.startsWith('rd:') && rdKey) {
			const info = await getTorrentInfo(rdKey, t.id.substring(3));
			if (
				t.status === UserTorrentStatus.waiting ||
				t.status === UserTorrentStatus.downloading
			) {
				const selectedFiles = info.files.filter((f: RDFileInfo) => f.selected === 1);
				updateInCache(t.id, {
					progress: info.progress,
					seeders: info.seeders,
					speed: info.speed,
					status: getRdStatus(info),
					serviceStatus: info.status,
					links: info.links,
					selectedFiles: selectedFiles.map((f: RDFileInfo, idx: number) => ({
						fileId: f.id,
						filename: f.path,
						filesize: f.bytes,
						link: selectedFiles.length === info.links.length ? info.links[idx] : '',
					})),
				});
				await torrentDB.add(t);
			}
			// Show the info dialog
			await handleShowInfoForRD(
				t,
				rdKey,
				setUserTorrentsList,
				torrentDB,
				setSelectedTorrents,
				poster
			);
		} else if (t.id.startsWith('ad:') && adKey) {
			await handleShowInfoForAD(t, adKey, poster);
		} else if (t.id.startsWith('tb:') && tbKey) {
			await handleShowInfoForTB(t, tbKey, setUserTorrentsList, setSelectedTorrents, poster);
		} else if (t.id.startsWith('pm:') && pmKey) {
			await handleShowInfoForPM(
				t,
				pmKey,
				setUserTorrentsList,
				setSelectedTorrents,
				shouldDownloadMagnets,
				poster
			);
		} else if (t.id.startsWith('oc:') && ocKey) {
			await handleShowInfoForOC(
				t,
				ocKey,
				setUserTorrentsList,
				setSelectedTorrents,
				shouldDownloadMagnets,
				poster
			);
		} else if (t.id.startsWith('pt:') && ptKey) {
			await handleShowInfoForPT(
				t,
				ptKey,
				setUserTorrentsList,
				setSelectedTorrents,
				shouldDownloadMagnets,
				poster
			);
		} else if (t.id.startsWith('dl:') && dlKey) {
			await handleShowInfoForDL(
				t,
				dlKey,
				setUserTorrentsList,
				setSelectedTorrents,
				shouldDownloadMagnets,
				poster
			);
		} else {
			console.error('Cannot show info: missing debrid service key');
		}
	};
	const rowActions = {
		select: (id: string) => handleSelectTorrent(id, selectedTorrents, setSelectedTorrents),
		remove: (id: string) => {
			// Use optimistic update from cache
			removeFromCache(id);
			setSelectedTorrents((prev) => {
				const newSet = new Set(prev);
				newSet.delete(id);
				return newSet;
			});
		},
		refresh: refreshLibrary,
		showInfo,
		changeType: (t: UserTorrent) => handleChangeType(t, setUserTorrentsList, torrentDB),
	};
	const latestRowActions = useRef(rowActions);
	useLayoutEffect(() => {
		latestRowActions.current = rowActions;
	});
	const onRowSelect = useCallback((id: string) => latestRowActions.current.select(id), []);
	const onRowDelete = useCallback((id: string) => latestRowActions.current.remove(id), []);
	const onRowRefresh = useCallback(() => latestRowActions.current.refresh(), []);
	const onRowShowInfo = useCallback(
		(t: UserTorrent) => void latestRowActions.current.showInfo(t),
		[]
	);
	const onRowTypeChange = useCallback(
		(t: UserTorrent) => void latestRowActions.current.changeType(t),
		[]
	);

	const resetFilters = () => {
		setQuery('');
		setSortBy({ column: 'added', direction: 'desc' });
		router.push(`/library?page=1`);
	};

	// Remove the initialize function as we're using cached data now

	return (
		<div className="mx-1 my-0 flex min-h-screen flex-col bg-gray-900 text-gray-100">
			<Head>
				<title>Debrid Media Manager - Library</title>
			</Head>
			<Toaster position={toasterPosition()} />
			<div className="flex flex-1 flex-col">
				{/* On a phone held sideways the heading and search scroll away and the two rows of
				    buttons stay: pinned whole, this took nearly half the screen. */}
				<div className="sticky top-0 z-20 bg-gray-900 pb-2 short:contents">
					<div className="mb-1 flex items-center justify-between pt-2">
						<div className="flex items-center gap-2">
							<h1
								className="text-xl font-bold text-white"
								onDoubleClick={backupOldWeekData}
								style={{ cursor: 'default' }}
							>
								<BookOpen className="mr-1 inline-block h-5 w-5 text-cyan-400" />
								Library{' '}
								<LibrarySize
									torrentCount={userTorrentsList.length}
									totalBytes={grouping.totalBytes}
									isLoading={isFetching}
								/>
							</h1>
							<div className="flex items-center gap-2">
								<button
									onClick={refreshLibrary}
									disabled={isFetching}
									className={`rounded-full p-1.5 transition-all ${
										isFetching
											? 'cursor-not-allowed bg-gray-700 text-gray-300'
											: cacheError
												? 'bg-red-900/50 text-red-400 hover:bg-red-800/50'
												: 'bg-cyan-900/50 text-cyan-400 hover:bg-cyan-800/50 hover:text-cyan-300'
									}`}
									title={
										cacheError
											? `Retry (${cacheError})`
											: `Refresh library (fetched ${lastFetchLabel.toLowerCase()})`
									}
									aria-label="Refresh library"
								>
									<svg
										className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`}
										fill="none"
										stroke="currentColor"
										viewBox="0 0 24 24"
									>
										<path
											strokeLinecap="round"
											strokeLinejoin="round"
											strokeWidth={2}
											d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
										/>
									</svg>
								</button>
							</div>
						</div>
						<Link
							href="/"
							className="rounded border-2 border-cyan-500 bg-cyan-900/30 p-1 text-cyan-100 transition-colors hover:bg-cyan-800/50"
							title="Go Home"
							aria-label="Go Home"
						>
							<Home className="h-4 w-4" />
						</Link>
					</div>
					{cacheError && (
						<div className="mb-2 flex items-center gap-2 rounded border border-red-500/50 bg-red-900/20 px-3 py-1.5 text-xs text-red-300">
							<span>Failed to load library: {cacheError}</span>
							<button
								onClick={refreshLibrary}
								className="ml-auto rounded bg-red-800/50 px-2 py-0.5 text-red-200 hover:bg-red-700/50"
							>
								Retry
							</button>
						</div>
					)}
					<div className="mb-2 flex items-center border-b-2 border-gray-600 py-0">
						<input
							className="mr-3 w-full appearance-none border-none bg-transparent px-2 py-0.5 text-xs leading-tight text-gray-100 focus:outline-hidden"
							type="text"
							id="query"
							aria-label="Search by title, filename, hash or ID. Supports regex."
							placeholder="search by title/filename/hash/id, supports regex"
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							value={query}
							onChange={(e) => {
								setCurrentPage(1);
								setQuery(e.target.value);
							}}
						/>
					</div>
					<div className="short:sticky short:top-0 short:z-20 short:bg-gray-900 short:pt-1 short:pb-2">
						<LibraryMenuButtons
							currentPage={currentPage}
							maxPages={maxPages}
							onPrevPage={handlePrevPage}
							onNextPage={handleNextPage}
							onResetFilters={resetFilters}
							sameHashSize={grouping.duplicateHashes}
							sameTitleSize={grouping.duplicateTitleGroups}
							selectedTorrentsSize={selectedTorrents.size}
							inProgressCount={memoInProgressCount}
							slowCount={memoSlowCount}
							failedCount={memoFailedCount}
							rdBlockedCount={memoRdBlockedCount}
							activeMediaType={mediaType as string | undefined}
							activeStatus={status as string | undefined}
							activeService={service as string | undefined}
							searchQuery={query}
							hasUrlFilter={!!titleFilter || !!tvTitleFilter || !!hashFilter}
							hasRd={!!rdKey}
							hasAd={!!adKey}
							hasTb={!!tbKey}
							hasPm={!!pmKey}
							hasOc={!!ocKey}
							hasDl={!!dlKey}
							hasPt={!!ptKey}
						/>
						{/* Until the list has caught up with the box, these would act on the last search's rows */}
						<div
							className="contents"
							onClickCapture={(e) => {
								if (shownQuery !== query) e.stopPropagation();
							}}
						>
							<LibraryActionButtons
								onSelectShown={() =>
									selectShown(currentPageData, setSelectedTorrents)
								}
								onResetSelection={() => resetSelection(setSelectedTorrents)}
								onReinsertTorrents={handleReinsertTorrents}
								onGenerateHashlist={handleGenerateHashlist}
								onDeleteShownTorrents={handleDeleteShownTorrents}
								onAddMagnet={handleAddMagnet}
								onLocalRestore={wrapLocalRestoreFn}
								onLocalBackup={localBackup}
								onDedupeBySize={dedupeBySize}
								onDedupeByRecency={dedupeByRecency}
								onCombineSameHash={combineSameHash}
								selectedTorrentsSize={selectedTorrents.size}
								rdKey={rdKey}
								adKey={adKey}
								tbKey={tbKey}
								pmKey={pmKey}
								ocKey={ocKey}
								dlKey={dlKey}
								ptKey={ptKey}
								showDedupe={
									router.query.status === 'sametitle' ||
									(!!titleFilter && filteredList.length > 1)
								}
								showHashCombine={
									router.query.status === 'samehash' ||
									(!!hashFilter && filteredList.length > 1)
								}
							/>
						</div>
					</div>
				</div>
				<div className="flex-1 overflow-hidden">
					<div className="h-full overflow-y-auto pb-6">
						<div className="overflow-x-auto">
							{loading ? (
								<div className="mt-2 flex items-center justify-center">
									<div className="h-10 w-10 animate-spin rounded-full border-t-2 border-b-2 border-blue-500"></div>
								</div>
							) : (
								<table className="w-full max-lg:block">
									<thead className="max-lg:block">
										<LibraryTableHeader
											sortBy={sortBy}
											onSort={handleSort}
											filteredListLength={filteredList.length}
											selectedTorrentsSize={selectedTorrents.size}
										/>
									</thead>
									<tbody className="max-lg:block">
										{currentPageData.length === 0 && (
											<tr>
												<td
													colSpan={5}
													className="py-8 text-center text-sm text-gray-400"
												>
													{query || mediaType || status || service
														? 'No torrents match your filters.'
														: 'Your library is empty.'}
												</td>
											</tr>
										)}
										{currentPageData.map((torrent) => (
											<LibraryTorrentRow
												key={torrent.id}
												torrent={torrent}
												rdKey={rdKey}
												adKey={adKey}
												tbKey={tbKey}
												pmKey={pmKey}
												ocKey={ocKey}
												dlKey={dlKey}
												ptKey={ptKey}
												shouldDownloadMagnets={shouldDownloadMagnets}
												grouping={grouping}
												hashFilter={hashFilter as string}
												titleFilter={titleFilter as string}
												tvTitleFilter={tvTitleFilter as string}
												isSelected={selectedTorrents.has(torrent.id)}
												onSelect={onRowSelect}
												onDelete={onRowDelete}
												onRefreshLibrary={onRowRefresh}
												identification={identifications[torrent.id]}
												onShowInfo={onRowShowInfo}
												onTypeChange={onRowTypeChange}
											/>
										))}
									</tbody>
								</table>
							)}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

// The library lists the torrents on a provider account, so it is the one page
// guest mode does not open - there is no account behind it to read.
export default withAuth(TorrentsPage, { allowGuest: false });
