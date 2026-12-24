/**
 * Enhanced Library Cache Context implementing Zurg's efficient patterns
 * Provides centralized library management with multi-level caching,
 * parallel fetching, and automatic state monitoring
 */

import {
	useAllDebridApiKey,
	useDebridLinkCredential,
	useOffcloudApiKey,
	usePremiumizeCredential,
	usePutioAccessToken,
	useRealDebridAccessToken,
	useTorBoxAccessToken,
} from '@/hooks/auth';
import { CacheManager, getGlobalCache } from '@/services/cache/CacheManager';
import {
	FetchOptions,
	LibraryService,
	UnifiedLibraryFetcher,
} from '@/services/library/UnifiedLibraryFetcher';
import { UnifiedRateLimiter, getGlobalRateLimiter } from '@/services/rateLimit/UnifiedRateLimiter';
import UserTorrentDB from '@/torrent/db';
import { UserTorrent } from '@/torrent/userTorrent';
import { getTypeByNameAndFileCount } from '@/utils/mediaType';
import {
	ReactNode,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import toast from 'react-hot-toast';

const LIBRARY_SERVICES: LibraryService[] = [
	'realdebrid',
	'alldebrid',
	'torbox',
	'premiumize',
	'offcloud',
	'debridlink',
	'putio',
];

/** Newest sync across every provider - what the floating indicator labels. */
const LAST_SYNC_STORAGE_KEY = 'library:lastSync';
/** Set once the shared key above has been split into the per-provider keys. */
const LAST_SYNC_MIGRATED_KEY = 'library:lastSync:migrated';
const serviceLastSyncKey = (service: LibraryService) => `${LAST_SYNC_STORAGE_KEY}:${service}`;
// Matches the staleness threshold the floating indicator already shows in yellow
const LIBRARY_STALE_AFTER_MS = 30 * 60 * 1000;
// focus and visibilitychange both fire when a tab comes forward - treat the
// pair as one wake-up rather than two evaluations
const WAKE_COALESCE_MS = 1000;

const parseStoredDate = (stored: string | null): Date | null => {
	if (!stored) return null;
	const parsed = new Date(stored);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * One-shot split of the single shared `library:lastSync` into one timestamp per
 * provider. Every provider inherits the old value, so upgrading does not refetch
 * all six libraries at once.
 *
 * The shared key is never consulted for staleness again. Leaving it as a
 * fallback would re-create the defect this replaced: Real-Debrid renews its
 * access token roughly hourly and refreshes on its own, and that one sync kept
 * bumping the shared timestamp, so an AllDebrid or TorBox library could sit
 * untouched for days and still read as "synced a minute ago".
 */
const migrateSharedLastSync = () => {
	if (typeof window === 'undefined') return;
	if (window.localStorage.getItem(LAST_SYNC_MIGRATED_KEY)) return;
	const shared = parseStoredDate(window.localStorage.getItem(LAST_SYNC_STORAGE_KEY));
	if (shared) {
		for (const service of LIBRARY_SERVICES) {
			if (!window.localStorage.getItem(serviceLastSyncKey(service))) {
				window.localStorage.setItem(serviceLastSyncKey(service), shared.toISOString());
			}
		}
	}
	window.localStorage.setItem(LAST_SYNC_MIGRATED_KEY, '1');
};

const readServiceLastSync = (service: LibraryService): Date | null => {
	if (typeof window === 'undefined') return null;
	return parseStoredDate(window.localStorage.getItem(serviceLastSyncKey(service)));
};

/**
 * A cached library that nobody refreshes goes stale silently: torrents added or
 * removed from another device, the debrid site, or Stremio never showed up,
 * because any cached rows at all satisfied the "already fetched" check.
 *
 * Asked per provider, because one provider syncing says nothing about whether
 * any of the others did.
 */
const isServiceStale = (service: LibraryService): boolean => {
	const lastSync = readServiceLastSync(service);
	if (!lastSync) return true;
	return Date.now() - lastSync.getTime() > LIBRARY_STALE_AFTER_MS;
};

const persistServiceLastSync = (service: LibraryService, when: Date) => {
	if (typeof window === 'undefined') return;
	window.localStorage.setItem(serviceLastSyncKey(service), when.toISOString());
	// The indicator shows one time for the whole library, so keep the shared key
	// as the newest sync across providers - display only, never staleness
	const newest = parseStoredDate(window.localStorage.getItem(LAST_SYNC_STORAGE_KEY));
	if (!newest || when.getTime() > newest.getTime()) {
		window.localStorage.setItem(LAST_SYNC_STORAGE_KEY, when.toISOString());
	}
};

const reportDbWriteFailure = (operation: string) => (error: unknown) =>
	console.error(`[LibraryCache] IndexedDB ${operation} failed`, error);

const torrentSnapshotReplacer = (_key: string, value: unknown) => {
	if (value instanceof Date) {
		return value.toISOString();
	}
	return value;
};

const buildTorrentSignature = (torrent: UserTorrent): string =>
	JSON.stringify(torrent, torrentSnapshotReplacer);

/**
 * Whether IndexedDB already holds this row. The object last read from or written to it
 * settles most rows by identity (rows are replaced, never edited in place). Only a new
 * object for a known id, as every refresh brings, is compared by content, and nothing of
 * that comparison is kept: a signature per row, stored twice, was over half of what a
 * 10,000-row library held in memory on every page.
 */
const isPersisted = (persisted: UserTorrent | undefined, torrent: UserTorrent): boolean =>
	persisted === torrent ||
	(persisted !== undefined &&
		buildTorrentSignature(persisted) === buildTorrentSignature(torrent));

const upsertTorrentById = (torrents: UserTorrent[], torrent: UserTorrent): UserTorrent[] => {
	const existingIndex = torrents.findIndex((item) => item.id === torrent.id);
	if (existingIndex === -1) {
		return [...torrents, torrent];
	}

	const next = torrents.slice();
	next[existingIndex] = torrent;
	return next;
};

// An RD listing has no files, so a refresh typed rows from their name alone and
// turned rows retyped from their files on opening, or by hand, back into movies
// (#356). Where the fresh type is only that name guess, keep the settled one.
// TorBox and AllDebrid listings do have files, and until 2026-12-24 a row whose files
// settled nothing was stored as a movie whatever its name said, so there a stored
// "movie" gives way to a name that reads as a show.
const keepKnownTypes = (prev: UserTorrent[], fresh: UserTorrent[]): UserTorrent[] => {
	const known = new Map(prev.map((t) => [t.id, t]));
	return fresh.map((t) => {
		const old = known.get(t.id);
		if (!old) return t;
		const kept = { ...t, mediaType: old.mediaType, info: old.info, title: old.title };
		if (old.typeSetByHand) {
			// a renamed row, or one whose type now agrees, takes its new title
			const same = old.filename === t.filename && old.mediaType !== t.mediaType;
			return { ...(same ? kept : t), mediaType: old.mediaType, typeSetByHand: true };
		}
		if (
			old.mediaType === t.mediaType ||
			t.mediaType !== getTypeByNameAndFileCount(t.filename) ||
			(old.mediaType === 'movie' && /^(tb|ad):/.test(t.id))
		) {
			return t;
		}
		return kept;
	});
};

const normalizeToken = (token: string | null | undefined): string | null => {
	if (typeof token !== 'string') {
		return null;
	}
	const trimmed = token.trim();
	return trimmed.length > 0 ? trimmed : null;
};

const logTokenTransition = (
	label: string,
	current: string | null,
	previous: string | null,
	meta: Record<string, unknown> = {}
) => {
	// Never the token itself: people paste their console into public support threads.
	console.log(`[LibraryCache] ${label} token transition`, {
		signedIn: current !== null,
		wasSignedIn: previous !== null,
		changed: current !== previous,
		...meta,
	});
};

interface LibraryStats {
	totalItems: number;
	rdItems: number;
	adItems: number;
	tbItems: number;
	pmItems: number;
	ocItems: number;
	dlItems: number;
	ptItems: number;
	lastSync: Date | null;
	cacheHitRate: number;
	averageFetchTime: number;
}

interface SyncStatus {
	isLoading: boolean;
	isSyncing: boolean;
	service: string | null;
	progress: number;
	total: number;
	error: string | null;
}

interface EnhancedLibraryCacheContextType {
	// Library data
	libraryItems: UserTorrent[];
	rdLibrary: UserTorrent[];
	adLibrary: UserTorrent[];
	tbLibrary: UserTorrent[];
	pmLibrary: UserTorrent[];
	ocLibrary: UserTorrent[];
	dlLibrary: UserTorrent[];
	ptLibrary: UserTorrent[];

	// Status and stats
	syncStatus: SyncStatus;
	stats: LibraryStats;

	// Actions
	refreshLibrary: (service?: LibraryService, force?: boolean) => Promise<void>;
	refreshAll: (force?: boolean) => Promise<void>;
	clearCache: (service?: string) => Promise<void>;

	// Individual item operations
	addTorrent: (torrent: UserTorrent) => void;
	removeTorrent: (torrentId: string) => void;
	removeTorrents: (torrentIds: string[]) => void;
	updateTorrent: (torrentId: string, updates: Partial<UserTorrent>) => void;
	/** swap the whole library in one pass - see the shim in LibraryCacheContext */
	replaceLibrary: (torrents: UserTorrent[]) => void;
}

const EnhancedLibraryCacheContext = createContext<EnhancedLibraryCacheContextType | undefined>(
	undefined
);

// Database instance
const torrentDB = new UserTorrentDB();

// Service instances (singletons)
let cacheManager: CacheManager;
let rateLimiter: UnifiedRateLimiter;
let libraryFetcher: UnifiedLibraryFetcher;

// Initialize services
function initializeServices() {
	if (!cacheManager) {
		cacheManager = getGlobalCache();
		rateLimiter = getGlobalRateLimiter();
		libraryFetcher = new UnifiedLibraryFetcher(cacheManager, rateLimiter);
	}
}

export function EnhancedLibraryCacheProvider({ children }: { children: ReactNode }) {
	// Authentication tokens
	const [rdKey, rdLoading] = useRealDebridAccessToken();
	const adKey = useAllDebridApiKey();
	const tbKey = useTorBoxAccessToken();
	const pmKey = usePremiumizeCredential();
	const ocKey = useOffcloudApiKey();
	const dlKey = useDebridLinkCredential();
	const ptKey = usePutioAccessToken();

	// Library state
	const [libraryItems, setLibraryItems] = useState<UserTorrent[]>([]);
	const [rdLibrary, setRdLibrary] = useState<UserTorrent[]>([]);
	const [adLibrary, setAdLibrary] = useState<UserTorrent[]>([]);
	const [tbLibrary, setTbLibrary] = useState<UserTorrent[]>([]);
	const [pmLibrary, setPmLibrary] = useState<UserTorrent[]>([]);
	const [ocLibrary, setOcLibrary] = useState<UserTorrent[]>([]);
	const [dlLibrary, setDlLibrary] = useState<UserTorrent[]>([]);
	const [ptLibrary, setPtLibrary] = useState<UserTorrent[]>([]);

	// Auth state helper
	const hasAnyAuth = Boolean(rdKey || adKey || tbKey || pmKey || ocKey || dlKey || ptKey);

	// Sync status
	const [syncStatus, setSyncStatus] = useState<SyncStatus>({
		isLoading: true,
		isSyncing: false,
		service: null,
		progress: 0,
		total: 0,
		error: null,
	});

	// Statistics
	const [stats, setStats] = useState<LibraryStats>({
		totalItems: 0,
		rdItems: 0,
		adItems: 0,
		tbItems: 0,
		pmItems: 0,
		ocItems: 0,
		dlItems: 0,
		ptItems: 0,
		lastSync: null,
		cacheHitRate: 0,
		averageFetchTime: 0,
	});
	const [hasLoadedInitialData, setHasLoadedInitialData] = useState(false);
	// Bumped when the tab comes back to the foreground, purely to re-run the
	// per-provider refresh rule below. See the listener effect for why.
	const [wakeTick, setWakeTick] = useState(0);

	// Performance tracking
	const fetchTimesRef = useRef<number[]>([]);
	const cacheHitsRef = useRef({ hits: 0, misses: 0 });
	const dbSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const libraryItemsRef = useRef<UserTorrent[]>([]);
	const syncInFlightRef = useRef(0);
	const lastWakeRef = useRef(0);
	// id -> the row as IndexedDB has it; see isPersisted
	const persistedRowsRef = useRef<Map<string, UserTorrent>>(new Map());
	const previousTokenStateRef = useRef({
		rd: normalizeToken(rdKey),
		ad: normalizeToken(adKey),
		tb: normalizeToken(tbKey),
		pm: normalizeToken(pmKey),
		oc: normalizeToken(ocKey),
		dl: normalizeToken(dlKey),
		pt: normalizeToken(ptKey),
	});
	const initialRefreshDoneRef = useRef({
		rd: false,
		ad: false,
		tb: false,
		pm: false,
		oc: false,
		dl: false,
		pt: false,
	});

	// Update statistics
	const updateStats = useCallback((torrents: UserTorrent[]) => {
		const rd = torrents.filter((t) => t.id.startsWith('rd:')).length;
		const ad = torrents.filter((t) => t.id.startsWith('ad:')).length;
		const tb = torrents.filter((t) => t.id.startsWith('tb:')).length;
		const pm = torrents.filter((t) => t.id.startsWith('pm:')).length;
		const oc = torrents.filter((t) => t.id.startsWith('oc:')).length;
		const dl = torrents.filter((t) => t.id.startsWith('dl:')).length;
		const pt = torrents.filter((t) => t.id.startsWith('pt:')).length;

		const cacheHitRate =
			cacheHitsRef.current.hits + cacheHitsRef.current.misses > 0
				? cacheHitsRef.current.hits /
					(cacheHitsRef.current.hits + cacheHitsRef.current.misses)
				: 0;

		const avgFetchTime =
			fetchTimesRef.current.length > 0
				? fetchTimesRef.current.reduce((a, b) => a + b, 0) / fetchTimesRef.current.length
				: 0;

		setStats((prev) => ({
			totalItems: torrents.length,
			rdItems: rd,
			adItems: ad,
			tbItems: tb,
			pmItems: pm,
			ocItems: oc,
			dlItems: dl,
			ptItems: pt,
			lastSync: prev.lastSync,
			cacheHitRate: Math.round(cacheHitRate * 100),
			averageFetchTime: Math.round(avgFetchTime),
		}));
	}, []);

	// Load existing data from IndexedDB to display while monitor initializes
	const loadExistingData = useCallback(async () => {
		try {
			// A queued TorBox add used to store this row, with no torrent behind it. It threw on
			// every library render, and no refresh removes it once the page is down.
			await torrentDB.deleteById('tb:undefined');
			// Load any existing data to show while monitor initializes
			const cachedTorrents = await torrentDB.all();
			if (cachedTorrents.length > 0) {
				setLibraryItems(cachedTorrents);

				// Separate by service
				const rd = cachedTorrents.filter((t) => t.id.startsWith('rd:'));
				const ad = cachedTorrents.filter((t) => t.id.startsWith('ad:'));
				const tb = cachedTorrents.filter((t) => t.id.startsWith('tb:'));
				const pm = cachedTorrents.filter((t) => t.id.startsWith('pm:'));
				const oc = cachedTorrents.filter((t) => t.id.startsWith('oc:'));
				const dl = cachedTorrents.filter((t) => t.id.startsWith('dl:'));
				const pt = cachedTorrents.filter((t) => t.id.startsWith('pt:'));

				setRdLibrary(rd);
				setAdLibrary(ad);
				setTbLibrary(tb);
				setPmLibrary(pm);
				setOcLibrary(oc);
				setDlLibrary(dl);
				setPtLibrary(pt);

				initialRefreshDoneRef.current.rd = rd.length > 0;
				initialRefreshDoneRef.current.ad = ad.length > 0;
				initialRefreshDoneRef.current.tb = tb.length > 0;
				initialRefreshDoneRef.current.pm = pm.length > 0;
				initialRefreshDoneRef.current.oc = oc.length > 0;
				initialRefreshDoneRef.current.dl = dl.length > 0;
				initialRefreshDoneRef.current.pt = pt.length > 0;

				updateStats(cachedTorrents);

				persistedRowsRef.current = new Map(cachedTorrents.map((t) => [t.id, t]));
			}
		} catch (error) {
			console.error('Failed to load cached data:', error);
		} finally {
			setHasLoadedInitialData(true);
			setSyncStatus((prev) => ({ ...prev, isLoading: false }));
		}
	}, [updateStats]);

	// Initialize services on mount and restore cached data for display
	useEffect(() => {
		migrateSharedLastSync();
		initializeServices();
		loadExistingData();

		return () => {
			if (dbSaveTimerRef.current !== null) {
				clearTimeout(dbSaveTimerRef.current);
				dbSaveTimerRef.current = null;
			}
		};
	}, [loadExistingData]);

	/**
	 * Re-evaluate the per-provider refresh rule when the tab comes back to the
	 * foreground.
	 *
	 * Not a poll: nothing runs while the tab is hidden or idle, and waking only
	 * reads a localStorage timestamp - a provider that is still fresh makes no
	 * request. Without it the 30-minute branch is unreachable for AllDebrid,
	 * TorBox, Premiumize and Offcloud, whose keys never expire and so never
	 * change to re-trigger the effects; only Real-Debrid and Debrid-Link, which
	 * renew their own tokens, would ever refresh in a tab left open.
	 */
	useEffect(() => {
		if (typeof window === 'undefined') return;
		const wake = () => {
			if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
			const now = Date.now();
			// focus and visibilitychange both fire when a tab comes forward
			if (now - lastWakeRef.current < WAKE_COALESCE_MS) return;
			lastWakeRef.current = now;
			setWakeTick((tick) => tick + 1);
		};
		window.addEventListener('focus', wake);
		document.addEventListener('visibilitychange', wake);
		return () => {
			window.removeEventListener('focus', wake);
			document.removeEventListener('visibilitychange', wake);
		};
	}, []);

	// Reset per-service libraries when tokens are cleared
	useEffect(() => {
		if (!rdKey || rdLoading) {
			setRdLibrary([]);
		}
	}, [rdKey, rdLoading]);

	useEffect(() => {
		if (!adKey) {
			setAdLibrary([]);
		}
	}, [adKey]);

	useEffect(() => {
		if (!tbKey) {
			setTbLibrary([]);
		}
	}, [tbKey]);

	useEffect(() => {
		if (!pmKey) {
			setPmLibrary([]);
		}
	}, [pmKey]);

	useEffect(() => {
		if (!ocKey) {
			setOcLibrary([]);
		}
	}, [ocKey]);

	useEffect(() => {
		if (!dlKey) {
			setDlLibrary([]);
		}
	}, [dlKey]);

	useEffect(() => {
		if (!ptKey) {
			setPtLibrary([]);
		}
	}, [ptKey]);

	// Update combined library
	const updateCombinedLibrary = useCallback(() => {
		const combined = [
			...rdLibrary,
			...adLibrary,
			...tbLibrary,
			...pmLibrary,
			...ocLibrary,
			...dlLibrary,
			...ptLibrary,
		];

		const shouldLogAndPersist = hasAnyAuth || combined.length > 0;
		if (shouldLogAndPersist) {
			console.log(
				`[LibraryCache] Updating combined library: RD:${rdLibrary.length}, AD:${adLibrary.length}, TB:${tbLibrary.length}, PM:${pmLibrary.length}, OC:${ocLibrary.length}, DL:${dlLibrary.length}, PT:${ptLibrary.length}, Total:${combined.length}`
			);
		}

		setLibraryItems(combined);
		libraryItemsRef.current = combined;

		if (dbSaveTimerRef.current !== null) {
			clearTimeout(dbSaveTimerRef.current);
			dbSaveTimerRef.current = null;
		}

		if (shouldLogAndPersist) {
			const persistedRows = persistedRowsRef.current;
			const nextRows = new Map<string, UserTorrent>();
			const toUpsert: UserTorrent[] = [];
			const toRemove: string[] = [];

			for (const torrent of combined) {
				nextRows.set(torrent.id, torrent);
				if (!isPersisted(persistedRows.get(torrent.id), torrent)) {
					toUpsert.push(torrent);
				}
			}

			for (const id of persistedRows.keys()) {
				if (!nextRows.has(id)) {
					toRemove.push(id);
				}
			}

			if (toUpsert.length === 0 && toRemove.length === 0) {
				persistedRowsRef.current = nextRows;
			} else {
				const combinedCopy = combined.map((torrent) => torrent);
				const upserts = toUpsert.slice();
				const removals = toRemove.slice();
				const bulkThreshold = 400;
				const shouldBulkReplace = upserts.length + removals.length > bulkThreshold;

				dbSaveTimerRef.current = setTimeout(() => {
					dbSaveTimerRef.current = null;
					void (async () => {
						const dbStart = Date.now();
						try {
							if (shouldBulkReplace) {
								console.log(
									`[LibraryCache] Saving ${combinedCopy.length} items to IndexedDB (bulk replace)...`
								);
								await torrentDB.replaceAll(combinedCopy);
							} else {
								console.log(
									`[LibraryCache] Saving updates to IndexedDB (upsert=${upserts.length}, remove=${removals.length})...`
								);
								// Use optimized batch operations
								if (upserts.length === 1) {
									// Use dedicated single upsert for better performance
									await torrentDB.upsert(upserts[0]);
								} else if (upserts.length > 1) {
									await torrentDB.addAll(upserts);
								}
								if (removals.length === 1) {
									await torrentDB.deleteById(removals[0]);
								} else if (removals.length > 1) {
									await torrentDB.deleteMany(removals);
								}
							}
							persistedRowsRef.current = nextRows;
							console.log(
								`[LibraryCache] IndexedDB save completed in ${Date.now() - dbStart}ms`
							);
						} catch (error) {
							console.error('[LibraryCache] IndexedDB save failed', error);
						}
					})();
				}, 1000); // Increased debounce time from 500ms to 1s for better batching
			}
		}

		updateStats(combined);
	}, [
		rdLibrary,
		adLibrary,
		tbLibrary,
		pmLibrary,
		ocLibrary,
		dlLibrary,
		ptLibrary,
		updateStats,
		hasAnyAuth,
	]);

	// Trigger combined library update when any service library changes
	useEffect(() => {
		updateCombinedLibrary();
	}, [
		rdLibrary,
		adLibrary,
		tbLibrary,
		pmLibrary,
		ocLibrary,
		dlLibrary,
		ptLibrary,
		updateCombinedLibrary,
	]);

	// Refresh library for a specific service or all
	const refreshLibrary = useCallback(
		async (service?: LibraryService, force: boolean = false, announce = true) => {
			type Service = LibraryService;
			const tokens: Record<Service, string | undefined> = {
				realdebrid:
					typeof rdKey === 'string' && rdKey.trim().length > 0 ? rdKey : undefined,
				alldebrid: typeof adKey === 'string' && adKey.trim().length > 0 ? adKey : undefined,
				torbox: typeof tbKey === 'string' && tbKey.trim().length > 0 ? tbKey : undefined,
				premiumize:
					typeof pmKey === 'string' && pmKey.trim().length > 0 ? pmKey : undefined,
				offcloud: typeof ocKey === 'string' && ocKey.trim().length > 0 ? ocKey : undefined,
				debridlink:
					typeof dlKey === 'string' && dlKey.trim().length > 0 ? dlKey : undefined,
				putio: typeof ptKey === 'string' && ptKey.trim().length > 0 ? ptKey : undefined,
			};

			const runSingle = async (target: Service, token: string | undefined) => {
				if (!token) {
					throw new Error(`No token for ${target}`);
				}

				console.log(`[LibraryCache] Starting refresh for ${target}, force: ${force}`);

				console.log('[LibraryCache] runSingle sync starting', {
					target,
					force,
					tokenPresent: Boolean(token),
				});

				syncInFlightRef.current += 1;
				setSyncStatus({
					isLoading: false,
					isSyncing: true,
					service: target,
					progress: 0,
					total: 0,
					error: null,
				});

				const startTime = Date.now();

				try {
					const options: FetchOptions = {
						forceRefresh: force,
						onProgress: (progress, total) => {
							console.log('[LibraryCache] runSingle onProgress', {
								target,
								progress,
								total,
							});
							setSyncStatus((prev) => ({
								...prev,
								progress,
								total,
							}));
						},
					};

					const torrents = await libraryFetcher.fetchLibrary(target, token, options);
					const syncCompletedAt = new Date();

					const fetchTime = Date.now() - startTime;
					console.log('[LibraryCache] runSingle completed', {
						target,
						count: torrents.length,
						fetchTime,
						force,
					});
					fetchTimesRef.current.push(fetchTime);
					if (fetchTimesRef.current.length > 100) {
						fetchTimesRef.current.shift();
					}

					if (force) {
						cacheHitsRef.current.misses++;
					} else {
						cacheHitsRef.current.hits++;
					}

					switch (target) {
						case 'realdebrid':
							setRdLibrary((prev) => keepKnownTypes(prev, torrents));
							break;
						case 'alldebrid':
							setAdLibrary((prev) => keepKnownTypes(prev, torrents));
							break;
						case 'torbox':
							setTbLibrary((prev) => keepKnownTypes(prev, torrents));
							break;
						case 'premiumize':
							setPmLibrary((prev) => keepKnownTypes(prev, torrents));
							break;
						case 'offcloud':
							setOcLibrary((prev) => keepKnownTypes(prev, torrents));
							break;
						case 'debridlink':
							setDlLibrary((prev) => keepKnownTypes(prev, torrents));
							break;
						case 'putio':
							setPtLibrary((prev) => keepKnownTypes(prev, torrents));
							break;
					}

					setStats((prev) => ({ ...prev, lastSync: syncCompletedAt }));
					persistServiceLastSync(target, syncCompletedAt);

					if (announce)
						toast.success(`${target} library refreshed (${torrents.length}).`);
				} catch (error: any) {
					const errorTime = Date.now() - startTime;
					console.error(
						`[LibraryCache] Failed to refresh ${target} after ${errorTime}ms:`,
						error
					);
					setSyncStatus((prev) => ({
						...prev,
						error: error.message,
					}));
					toast.error(`Failed to refresh ${target}: ${error.message}`);
				} finally {
					console.log(`[LibraryCache] Refresh completed for ${target}`);
					syncInFlightRef.current = Math.max(0, syncInFlightRef.current - 1);
					// services run concurrently - only the last one out clears the flag
					if (syncInFlightRef.current === 0) {
						setSyncStatus((prev) => ({
							...prev,
							isSyncing: false,
							service: null,
						}));
					}
				}
			};

			if (!service) {
				const active = LIBRARY_SERVICES.filter((target) => Boolean(tokens[target]));
				console.log('[LibraryCache] refreshLibrary multi-service start', {
					force,
					services: active,
				});
				// Fetched together - these are independent APIs, and running them
				// one after another made a multi-service user wait for the sum
				await Promise.all(active.map((target) => runSingle(target, tokens[target])));
				return;
			}

			console.log('[LibraryCache] refreshLibrary single-service start', {
				service,
				force,
				tokenPresent: Boolean(tokens[service]),
			});
			await runSingle(service, tokens[service]);
		},
		[rdKey, adKey, tbKey, pmKey, ocKey, dlKey, ptKey]
	);

	const refreshAll = useCallback(
		async (force: boolean = false) => {
			await refreshLibrary(undefined, force);
		},
		[refreshLibrary]
	);

	const scheduleServiceRefresh = useCallback(
		async (target: LibraryService, reason: 'tokenChanged' | 'initialEmpty' | 'stale') => {
			console.log('[LibraryCache] scheduling service refresh', { target, reason });
			try {
				// A staleness sweep goes through the fetcher's short-lived cache, so
				// several tabs or mounts waking at once collapse into one fetch. A new
				// token, or an explicit user refresh, always bypasses it.
				await refreshLibrary(target, reason !== 'stale', false);
			} catch (error) {
				console.error('[LibraryCache] Auto refresh failed', { target, error });
				initialRefreshDoneRef.current[
					target === 'realdebrid'
						? 'rd'
						: target === 'alldebrid'
							? 'ad'
							: target === 'torbox'
								? 'tb'
								: target === 'premiumize'
									? 'pm'
									: target === 'offcloud'
										? 'oc'
										: target === 'debridlink'
											? 'dl'
											: 'pt'
				] = false;
			}
		},
		[refreshLibrary]
	);

	useEffect(() => {
		if (!hasLoadedInitialData) {
			return;
		}

		const currentToken = normalizeToken(rdKey);
		const previousToken = previousTokenStateRef.current.rd;
		const tokenChanged = currentToken !== previousToken;
		logTokenTransition('RealDebrid', currentToken, previousToken, {
			rdLoading,
			librarySize: rdLibrary.length,
			hasFetched: initialRefreshDoneRef.current.rd,
		});

		if (rdLoading) {
			return;
		}

		if (!currentToken) {
			previousTokenStateRef.current.rd = null;
			initialRefreshDoneRef.current.rd = false;
			return;
		}

		if (tokenChanged) {
			initialRefreshDoneRef.current.rd = false;
		}

		previousTokenStateRef.current.rd = currentToken;

		const hasFetched = initialRefreshDoneRef.current.rd;
		const shouldRefresh =
			tokenChanged || (!hasFetched && rdLibrary.length === 0) || isServiceStale('realdebrid');

		if (!shouldRefresh) {
			console.log('[LibraryCache] Auto refresh skipped for RealDebrid', {
				tokenChanged,
				hasFetched,
				librarySize: rdLibrary.length,
			});
			return;
		}

		initialRefreshDoneRef.current.rd = true;
		const refreshReason = tokenChanged
			? ('tokenChanged' as const)
			: hasFetched
				? ('stale' as const)
				: ('initialEmpty' as const);
		console.log('[LibraryCache] Auto refresh triggered for RealDebrid', {
			reason: refreshReason,
		});
		void scheduleServiceRefresh('realdebrid', refreshReason);
	}, [
		rdKey,
		rdLoading,
		rdLibrary.length,
		scheduleServiceRefresh,
		hasLoadedInitialData,
		wakeTick,
	]);

	useEffect(() => {
		if (!hasLoadedInitialData) {
			return;
		}

		const currentToken = normalizeToken(adKey);
		const previousToken = previousTokenStateRef.current.ad;
		const tokenChanged = currentToken !== previousToken;
		logTokenTransition('AllDebrid', currentToken, previousToken, {
			librarySize: adLibrary.length,
			hasFetched: initialRefreshDoneRef.current.ad,
		});

		if (!currentToken) {
			previousTokenStateRef.current.ad = null;
			initialRefreshDoneRef.current.ad = false;
			return;
		}

		if (tokenChanged) {
			initialRefreshDoneRef.current.ad = false;
		}

		previousTokenStateRef.current.ad = currentToken;

		const hasFetched = initialRefreshDoneRef.current.ad;
		const shouldRefresh =
			tokenChanged || (!hasFetched && adLibrary.length === 0) || isServiceStale('alldebrid');

		if (!shouldRefresh) {
			console.log('[LibraryCache] Auto refresh skipped for AllDebrid', {
				tokenChanged,
				hasFetched,
				librarySize: adLibrary.length,
			});
			return;
		}

		initialRefreshDoneRef.current.ad = true;
		const refreshReason = tokenChanged
			? ('tokenChanged' as const)
			: hasFetched
				? ('stale' as const)
				: ('initialEmpty' as const);
		console.log('[LibraryCache] Auto refresh triggered for AllDebrid', {
			reason: refreshReason,
		});
		void scheduleServiceRefresh('alldebrid', refreshReason);
	}, [adKey, adLibrary.length, scheduleServiceRefresh, hasLoadedInitialData, wakeTick]);

	useEffect(() => {
		if (!hasLoadedInitialData) {
			return;
		}

		const currentToken = normalizeToken(tbKey);
		const previousToken = previousTokenStateRef.current.tb;
		const tokenChanged = currentToken !== previousToken;
		logTokenTransition('TorBox', currentToken, previousToken, {
			librarySize: tbLibrary.length,
			hasFetched: initialRefreshDoneRef.current.tb,
		});

		if (!currentToken) {
			previousTokenStateRef.current.tb = null;
			initialRefreshDoneRef.current.tb = false;
			return;
		}

		if (tokenChanged) {
			initialRefreshDoneRef.current.tb = false;
		}

		previousTokenStateRef.current.tb = currentToken;

		const hasFetched = initialRefreshDoneRef.current.tb;
		const shouldRefresh =
			tokenChanged || (!hasFetched && tbLibrary.length === 0) || isServiceStale('torbox');

		if (!shouldRefresh) {
			console.log('[LibraryCache] Auto refresh skipped for TorBox', {
				tokenChanged,
				hasFetched,
				librarySize: tbLibrary.length,
			});
			return;
		}

		initialRefreshDoneRef.current.tb = true;
		const refreshReason = tokenChanged
			? ('tokenChanged' as const)
			: hasFetched
				? ('stale' as const)
				: ('initialEmpty' as const);
		console.log('[LibraryCache] Auto refresh triggered for TorBox', {
			reason: refreshReason,
		});
		void scheduleServiceRefresh('torbox', refreshReason);
	}, [tbKey, tbLibrary.length, scheduleServiceRefresh, hasLoadedInitialData, wakeTick]);

	useEffect(() => {
		if (!hasLoadedInitialData) {
			return;
		}

		const currentToken = normalizeToken(pmKey);
		const previousToken = previousTokenStateRef.current.pm;
		const tokenChanged = currentToken !== previousToken;
		logTokenTransition('Premiumize', currentToken, previousToken, {
			librarySize: pmLibrary.length,
			hasFetched: initialRefreshDoneRef.current.pm,
		});

		if (!currentToken) {
			previousTokenStateRef.current.pm = null;
			initialRefreshDoneRef.current.pm = false;
			return;
		}

		if (tokenChanged) {
			initialRefreshDoneRef.current.pm = false;
		}

		previousTokenStateRef.current.pm = currentToken;

		const hasFetched = initialRefreshDoneRef.current.pm;
		const shouldRefresh =
			tokenChanged || (!hasFetched && pmLibrary.length === 0) || isServiceStale('premiumize');

		if (!shouldRefresh) {
			return;
		}

		initialRefreshDoneRef.current.pm = true;
		void scheduleServiceRefresh(
			'premiumize',
			tokenChanged ? 'tokenChanged' : hasFetched ? 'stale' : 'initialEmpty'
		);
	}, [pmKey, pmLibrary.length, scheduleServiceRefresh, hasLoadedInitialData, wakeTick]);

	useEffect(() => {
		if (!hasLoadedInitialData) {
			return;
		}

		const currentToken = normalizeToken(ocKey);
		const previousToken = previousTokenStateRef.current.oc;
		const tokenChanged = currentToken !== previousToken;
		logTokenTransition('Offcloud', currentToken, previousToken, {
			librarySize: ocLibrary.length,
			hasFetched: initialRefreshDoneRef.current.oc,
		});

		if (!currentToken) {
			previousTokenStateRef.current.oc = null;
			initialRefreshDoneRef.current.oc = false;
			return;
		}

		if (tokenChanged) {
			initialRefreshDoneRef.current.oc = false;
		}

		previousTokenStateRef.current.oc = currentToken;

		const hasFetched = initialRefreshDoneRef.current.oc;
		const shouldRefresh =
			tokenChanged || (!hasFetched && ocLibrary.length === 0) || isServiceStale('offcloud');

		if (!shouldRefresh) {
			return;
		}

		initialRefreshDoneRef.current.oc = true;
		void scheduleServiceRefresh(
			'offcloud',
			tokenChanged ? 'tokenChanged' : hasFetched ? 'stale' : 'initialEmpty'
		);
	}, [ocKey, ocLibrary.length, scheduleServiceRefresh, hasLoadedInitialData, wakeTick]);

	useEffect(() => {
		if (!hasLoadedInitialData) {
			return;
		}

		const currentToken = normalizeToken(dlKey);
		const previousToken = previousTokenStateRef.current.dl;
		const tokenChanged = currentToken !== previousToken;
		logTokenTransition('Debrid-Link', currentToken, previousToken, {
			librarySize: dlLibrary.length,
			hasFetched: initialRefreshDoneRef.current.dl,
		});

		if (!currentToken) {
			previousTokenStateRef.current.dl = null;
			initialRefreshDoneRef.current.dl = false;
			return;
		}

		if (tokenChanged) {
			initialRefreshDoneRef.current.dl = false;
		}

		previousTokenStateRef.current.dl = currentToken;

		const hasFetched = initialRefreshDoneRef.current.dl;
		const shouldRefresh =
			tokenChanged || (!hasFetched && dlLibrary.length === 0) || isServiceStale('debridlink');

		if (!shouldRefresh) {
			return;
		}

		initialRefreshDoneRef.current.dl = true;
		void scheduleServiceRefresh(
			'debridlink',
			tokenChanged ? 'tokenChanged' : hasFetched ? 'stale' : 'initialEmpty'
		);
	}, [dlKey, dlLibrary.length, scheduleServiceRefresh, hasLoadedInitialData, wakeTick]);

	// put.io's copy of the effect above, without logTokenTransition: that logs the
	// token itself, which put.io asks apps to keep out of logs.
	useEffect(() => {
		if (!hasLoadedInitialData) {
			return;
		}

		const currentToken = normalizeToken(ptKey);
		const tokenChanged = currentToken !== previousTokenStateRef.current.pt;

		if (!currentToken) {
			previousTokenStateRef.current.pt = null;
			initialRefreshDoneRef.current.pt = false;
			return;
		}

		if (tokenChanged) {
			initialRefreshDoneRef.current.pt = false;
		}

		previousTokenStateRef.current.pt = currentToken;

		const hasFetched = initialRefreshDoneRef.current.pt;
		const shouldRefresh =
			tokenChanged || (!hasFetched && ptLibrary.length === 0) || isServiceStale('putio');

		if (!shouldRefresh) {
			return;
		}

		initialRefreshDoneRef.current.pt = true;
		void scheduleServiceRefresh(
			'putio',
			tokenChanged ? 'tokenChanged' : hasFetched ? 'stale' : 'initialEmpty'
		);
	}, [ptKey, ptLibrary.length, scheduleServiceRefresh, hasLoadedInitialData, wakeTick]);

	// Clear cache
	const clearCache = useCallback(async (service?: string) => {
		if (service) {
			await libraryFetcher.clearCache(service);
		} else {
			await cacheManager.clear();
		}
		toast.success('Cache cleared.');
	}, []);

	// Individual item operations
	const addTorrent = useCallback((torrent: UserTorrent) => {
		setLibraryItems((prev) => upsertTorrentById(prev, torrent));
		// Adapt to current DB API
		torrentDB.add(torrent).catch(reportDbWriteFailure('add'));

		// Add to service-specific library
		if (torrent.id.startsWith('rd:')) {
			setRdLibrary((prev) => upsertTorrentById(prev, torrent));
		} else if (torrent.id.startsWith('ad:')) {
			setAdLibrary((prev) => upsertTorrentById(prev, torrent));
		} else if (torrent.id.startsWith('tb:')) {
			setTbLibrary((prev) => upsertTorrentById(prev, torrent));
		} else if (torrent.id.startsWith('pm:')) {
			setPmLibrary((prev) => upsertTorrentById(prev, torrent));
		} else if (torrent.id.startsWith('oc:')) {
			setOcLibrary((prev) => upsertTorrentById(prev, torrent));
		} else if (torrent.id.startsWith('dl:')) {
			setDlLibrary((prev) => upsertTorrentById(prev, torrent));
		} else if (torrent.id.startsWith('pt:')) {
			setPtLibrary((prev) => upsertTorrentById(prev, torrent));
		}
	}, []);

	const removeTorrent = useCallback((torrentId: string) => {
		setLibraryItems((prev) => prev.filter((t) => t.id !== torrentId));
		// Adapt to current DB API
		torrentDB.deleteById(torrentId).catch(reportDbWriteFailure('deleteById'));

		// Remove from service-specific library
		if (torrentId.startsWith('rd:')) {
			setRdLibrary((prev) => prev.filter((t) => t.id !== torrentId));
		} else if (torrentId.startsWith('ad:')) {
			setAdLibrary((prev) => prev.filter((t) => t.id !== torrentId));
		} else if (torrentId.startsWith('tb:')) {
			setTbLibrary((prev) => prev.filter((t) => t.id !== torrentId));
		} else if (torrentId.startsWith('pm:')) {
			setPmLibrary((prev) => prev.filter((t) => t.id !== torrentId));
		} else if (torrentId.startsWith('oc:')) {
			setOcLibrary((prev) => prev.filter((t) => t.id !== torrentId));
		} else if (torrentId.startsWith('dl:')) {
			setDlLibrary((prev) => prev.filter((t) => t.id !== torrentId));
		} else if (torrentId.startsWith('pt:')) {
			setPtLibrary((prev) => prev.filter((t) => t.id !== torrentId));
		}
	}, []);

	const removeTorrents = useCallback((torrentIds: string[]) => {
		if (torrentIds.length === 0) return;
		const idSet = new Set(torrentIds);
		setLibraryItems((prev) => prev.filter((t) => !idSet.has(t.id)));
		torrentDB.deleteMany(torrentIds).catch(reportDbWriteFailure('deleteMany'));

		const rdIds = torrentIds.filter((id) => id.startsWith('rd:'));
		const adIds = torrentIds.filter((id) => id.startsWith('ad:'));
		const tbIds = torrentIds.filter((id) => id.startsWith('tb:'));
		const pmIds = torrentIds.filter((id) => id.startsWith('pm:'));
		const ocIds = torrentIds.filter((id) => id.startsWith('oc:'));
		const dlIds = torrentIds.filter((id) => id.startsWith('dl:'));
		const ptIds = torrentIds.filter((id) => id.startsWith('pt:'));
		if (rdIds.length > 0) {
			const rdSet = new Set(rdIds);
			setRdLibrary((prev) => prev.filter((t) => !rdSet.has(t.id)));
		}
		if (adIds.length > 0) {
			const adSet = new Set(adIds);
			setAdLibrary((prev) => prev.filter((t) => !adSet.has(t.id)));
		}
		if (tbIds.length > 0) {
			const tbSet = new Set(tbIds);
			setTbLibrary((prev) => prev.filter((t) => !tbSet.has(t.id)));
		}
		if (pmIds.length > 0) {
			const pmSet = new Set(pmIds);
			setPmLibrary((prev) => prev.filter((t) => !pmSet.has(t.id)));
		}
		if (ocIds.length > 0) {
			const ocSet = new Set(ocIds);
			setOcLibrary((prev) => prev.filter((t) => !ocSet.has(t.id)));
		}
		if (dlIds.length > 0) {
			const dlSet = new Set(dlIds);
			setDlLibrary((prev) => prev.filter((t) => !dlSet.has(t.id)));
		}
		if (ptIds.length > 0) {
			const ptSet = new Set(ptIds);
			setPtLibrary((prev) => prev.filter((t) => !ptSet.has(t.id)));
		}
	}, []);

	/**
	 * Replace the whole library in a single pass. Callers that hand over a new
	 * array (a .map() over every torrent, say) used to be fanned out into one
	 * updateTorrent per item, which is O(n^2) plus one IndexedDB write each.
	 * The combined-library effect below still diffs and persists exactly what
	 * changed, so nothing is lost by setting the lists directly.
	 */
	const replaceLibrary = useCallback((torrents: UserTorrent[]) => {
		const rd: UserTorrent[] = [];
		const ad: UserTorrent[] = [];
		const tb: UserTorrent[] = [];
		const pm: UserTorrent[] = [];
		const oc: UserTorrent[] = [];
		const dl: UserTorrent[] = [];
		const pt: UserTorrent[] = [];
		for (const torrent of torrents) {
			if (torrent.id.startsWith('rd:')) rd.push(torrent);
			else if (torrent.id.startsWith('ad:')) ad.push(torrent);
			else if (torrent.id.startsWith('tb:')) tb.push(torrent);
			else if (torrent.id.startsWith('pm:')) pm.push(torrent);
			else if (torrent.id.startsWith('oc:')) oc.push(torrent);
			else if (torrent.id.startsWith('dl:')) dl.push(torrent);
			else if (torrent.id.startsWith('pt:')) pt.push(torrent);
		}
		setRdLibrary(rd);
		setAdLibrary(ad);
		setTbLibrary(tb);
		setPmLibrary(pm);
		setOcLibrary(oc);
		setDlLibrary(dl);
		setPtLibrary(pt);
	}, []);

	const updateTorrent = useCallback((torrentId: string, updates: Partial<UserTorrent>) => {
		const updateFn = (prev: UserTorrent[]) =>
			prev.map((t) => (t.id === torrentId ? { ...t, ...updates } : t));

		setLibraryItems(updateFn);

		// Update service-specific library
		if (torrentId.startsWith('rd:')) {
			setRdLibrary(updateFn);
		} else if (torrentId.startsWith('ad:')) {
			setAdLibrary(updateFn);
		} else if (torrentId.startsWith('tb:')) {
			setTbLibrary(updateFn);
		} else if (torrentId.startsWith('pm:')) {
			setPmLibrary(updateFn);
		} else if (torrentId.startsWith('oc:')) {
			setOcLibrary(updateFn);
		} else if (torrentId.startsWith('dl:')) {
			setDlLibrary(updateFn);
		} else if (torrentId.startsWith('pt:')) {
			setPtLibrary(updateFn);
		}

		// Update in database. Read from the latest committed library rather than
		// rebuilding a throwaway array from render-scoped state, which lost the
		// first of two updates issued in the same tick.
		const torrent = libraryItemsRef.current.find((t) => t.id === torrentId);
		if (torrent) {
			// No explicit update method; re-add to replace existing
			torrentDB.add({ ...torrent, ...updates }).catch(reportDbWriteFailure('update'));
		}
	}, []);

	// The provider renders again for reasons no reader of the library cares about (auth
	// hooks settling, a wake with nothing stale). A fresh object each time rendered every
	// reader, the library page and the results grid included, along with it.
	const contextValue = useMemo<EnhancedLibraryCacheContextType>(
		() => ({
			libraryItems,
			rdLibrary,
			adLibrary,
			tbLibrary,
			pmLibrary,
			ocLibrary,
			dlLibrary,
			ptLibrary,
			syncStatus,
			stats,
			refreshLibrary,
			refreshAll,
			clearCache,
			addTorrent,
			removeTorrent,
			removeTorrents,
			updateTorrent,
			replaceLibrary,
		}),
		[
			libraryItems,
			rdLibrary,
			adLibrary,
			tbLibrary,
			pmLibrary,
			ocLibrary,
			dlLibrary,
			ptLibrary,
			syncStatus,
			stats,
			refreshLibrary,
			refreshAll,
			clearCache,
			addTorrent,
			removeTorrent,
			removeTorrents,
			updateTorrent,
			replaceLibrary,
		]
	);

	return (
		<EnhancedLibraryCacheContext.Provider value={contextValue}>
			{children}
		</EnhancedLibraryCacheContext.Provider>
	);
}

export function useEnhancedLibraryCache() {
	const context = useContext(EnhancedLibraryCacheContext);
	if (!context) {
		throw new Error('useEnhancedLibraryCache must be used within EnhancedLibraryCacheProvider');
	}
	return context;
}
