import { FulfillerPanel, Leaderboard } from '@/components/FulfillerPanel';
import { useRealDebridAccessToken, useTorBoxAccessToken } from '@/hooks/auth';
import { failureNote, type PublicRequest } from '@/utils/contentRequest';
import {
	cancelContentRequest,
	fetchContentRequests,
	fetchMyContentRequests,
	fileContentRequest,
	fulfillContentRequest,
	thankContentRequest,
	UncachedError,
} from '@/utils/contentRequestsApi';
import { timeAgo } from '@/utils/timeAgo';
import { toasterPosition } from '@/utils/toastOptions';
import {
	CheckCircle2,
	HandHeart,
	Heart,
	Home,
	Loader2,
	RefreshCw,
	Send,
	Trash2,
	XCircle,
} from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast, Toaster } from 'react-hot-toast';

/**
 * The request board, and each asker's own requests.
 *
 * A Real-Debrid user files an ask from a search result. Here a TorBox user
 * picks one up: fulfilling fetches the release with *their* quota and lands it
 * in the asker's Real-Debrid library. The server marks each row with whether
 * TorBox has it cached, asked with the viewer's own key, because the uploader
 * can only move what TorBox already has. The asker's section above the board
 * shows every request of theirs and what became of it.
 *
 * It pages the board 25 at a time and loads the next page as the last one
 * scrolls into view, because the board grows without bound and nobody scrolls
 * three thousand rows.
 *
 * **TorBox is the only source.** AllDebrid was withdrawn on 2026-09-01 with
 * the one uploader host whose IP it permitted, and Premiumize,
 * Offcloud and Debrid-Link were never sources. None of those keys buys a viewer
 * anything here, so none of them is offered the board on the home page
 * (`MainActions`) unless the viewer also asks with Real-Debrid.
 */

const PAGE_SIZE = 25;

const STATUS_STYLES: Record<string, string> = {
	open: 'border-cyan-500 bg-cyan-900/30 text-cyan-100',
	failed: 'border-amber-500 bg-amber-900/30 text-amber-100',
	claimed: 'border-violet-500 bg-violet-900/30 text-violet-100',
	fulfilled: 'border-green-500 bg-green-900/30 text-green-100',
	cancelled: 'border-gray-500 bg-gray-900/30 text-gray-400',
	stalled: 'border-amber-500 bg-amber-900/30 text-amber-100',
	expired: 'border-gray-500 bg-gray-900/30 text-gray-400',
};

const STATUS_LABELS: Record<string, string> = {
	open: 'Open',
	// Not "Failed": the row is back on the board and can be taken again, so the
	// word has to describe the request rather than the attempt that missed.
	failed: 'Open — last try failed',
	claimed: 'Being sent',
	fulfilled: 'Sent',
	cancelled: 'Withdrawn',
	stalled: 'Paused',
	expired: 'Expired',
};

/** The movie or show page a request belongs to. */
const titleHref = (row: PublicRequest) =>
	row.mediaType === 'show' ? `/show/${row.imdbId}` : `/movie/${row.imdbId}`;

/**
 * A missed try because TorBox had not cached it is the commonest failure by far,
 * and says nothing a chip cannot, so it reads in the chip instead of a line.
 */
const lastTryUncached = (row: PublicRequest) => row.status === 'failed' && row.error === 'uncached';

/** The failure reason under a row, two lines at most with the whole text on hover. */
function FailureLine({ error }: { error: string | null }) {
	const note = failureNote(error);
	if (!note) return null;
	return (
		<div
			className="mt-1 line-clamp-2 text-xs break-words text-amber-200"
			title={error ?? undefined}
		>
			{note}
		</div>
	);
}

/** Age of a request, with the exact time on hover. */
function Age({ at }: { at: string | Date }) {
	return <span title={new Date(at).toLocaleString()}>{timeAgo(at)}</span>;
}

/** Only these can be taken, matching `isClaimable` on the server. */
const CLAIMABLE = new Set(['open', 'failed']);

/**
 * What each state means to the person who asked, which is not what it means to
 * a fulfiller: `claimed` is a transfer on its way to them, and a failure is
 * something they should hear about rather than a row somebody can retry.
 */
const MINE_LABELS: Record<string, string> = {
	open: 'Waiting for someone to send it',
	failed: 'Waiting. The last try failed',
	claimed: 'On its way to your library',
	fulfilled: 'Sent to your library',
	cancelled: 'Withdrawn',
	stalled: 'Paused. Sign in to Real-Debrid on DMM again, then request it again',
	expired: 'Expired. Nobody sent it in 60 days',
};

function MyRequests({
	rows,
	busyIds,
	onCancel,
	onThank,
	onReask,
}: {
	rows: PublicRequest[];
	busyIds: Set<string>;
	onCancel: (row: PublicRequest) => void;
	onThank: (row: PublicRequest) => void;
	onReask: (row: PublicRequest) => void;
}) {
	if (rows.length === 0) return null;
	return (
		<section className="mb-6">
			<h2 className="mb-2 text-sm font-bold text-white">Your requests</h2>
			<div className="sibling-space-y-2">
				{rows.map((row) => {
					const style = STATUS_STYLES[row.status] ?? STATUS_STYLES.cancelled;
					const busy = busyIds.has(row.id);
					return (
						<div
							key={row.id}
							className="flex items-start justify-between gap-2 rounded-lg border-2 border-gray-700 bg-gray-800/30 p-3"
						>
							<div className="min-w-0 flex-1">
								<Link
									href={titleHref(row)}
									className="line-clamp-2 text-sm font-bold [overflow-wrap:anywhere] text-white hover:underline"
								>
									{row.title || row.hash}
								</Link>
								<div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
									<span
										className={`inline-flex items-center rounded border-2 px-1.5 py-0.5 font-medium ${style}`}
									>
										{row.status === 'fulfilled' && (
											<CheckCircle2 className="mr-1 h-3 w-3" />
										)}
										{row.status === 'claimed' && (
											<Loader2 className="mr-1 h-3 w-3 animate-spin" />
										)}
										{lastTryUncached(row)
											? 'Waiting. Last try: not cached'
											: (MINE_LABELS[row.status] ?? row.status)}
									</span>
									<Age at={row.createdAt} />
									{row.status === 'claimed' && (
										<Link
											href="/transfers"
											className="text-indigo-300 underline hover:text-indigo-200"
										>
											Follow it on Transfers
										</Link>
									)}
								</div>
								{(row.status === 'failed' || row.status === 'stalled') && (
									<FailureLine error={row.error} />
								)}
							</div>
							{row.status === 'expired' && (
								<button
									onClick={() => onReask(row)}
									disabled={busy}
									className={`haptic-sm inline-flex shrink-0 items-center rounded border-2 border-cyan-500 bg-cyan-900/30 px-2 py-1.5 text-xs text-cyan-100 transition-colors hover:bg-cyan-800/50 ${busy ? 'cursor-not-allowed opacity-50' : ''}`}
									title="Put it back on the board"
								>
									{busy ? (
										<Loader2 className="mr-1 h-3 w-3 animate-spin" />
									) : (
										<RefreshCw className="mr-1 h-3 w-3" />
									)}
									Ask again
								</button>
							)}
							{row.canThank && (
								<button
									onClick={() => onThank(row)}
									disabled={busy}
									className={`haptic-sm inline-flex shrink-0 items-center rounded border-2 border-pink-500 bg-pink-900/30 px-2 py-1.5 text-xs text-pink-100 transition-colors hover:bg-pink-800/50 ${busy ? 'cursor-not-allowed opacity-50' : ''}`}
									title="Thank whoever sent this"
								>
									{busy ? (
										<Loader2 className="mr-1 h-3 w-3 animate-spin" />
									) : (
										<Heart className="mr-1 h-3 w-3" />
									)}
									Say thanks
								</button>
							)}
							{row.thanked && (
								<span className="inline-flex shrink-0 items-center text-xs text-pink-300">
									<Heart className="mr-1 h-3 w-3 fill-current" />
									Thanked
								</span>
							)}
							{(CLAIMABLE.has(row.status) || row.status === 'stalled') && (
								<button
									onClick={() => onCancel(row)}
									disabled={busy}
									className={`haptic-sm shrink-0 rounded border-2 border-red-500 bg-red-900/30 p-1.5 text-red-100 transition-colors hover:bg-red-800/50 ${busy ? 'cursor-not-allowed opacity-50' : ''}`}
									title="Withdraw this request"
								>
									{busy ? (
										<Loader2 className="h-4 w-4 animate-spin" />
									) : (
										<Trash2 className="h-4 w-4" />
									)}
								</button>
							)}
						</div>
					);
				})}
			</div>
		</section>
	);
}

export default function RequestsPage() {
	const [requests, setRequests] = useState<PublicRequest[]>([]);
	const [myRequests, setMyRequests] = useState<PublicRequest[]>([]);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [hasMore, setHasMore] = useState(false);
	const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

	const [rdKey] = useRealDebridAccessToken();
	const torboxKey = useTorBoxAccessToken();
	const torboxKeyRef = useRef(torboxKey);
	torboxKeyRef.current = torboxKey;
	// Most of the board is releases TorBox does not have, which nobody can send,
	// so a fulfiller starts on the ones they can. Off shows the whole board.
	const [onlyServable, setOnlyServable] = useState(true);
	const onlyServableRef = useRef(onlyServable);
	onlyServableRef.current = onlyServable;

	const rdKeyRef = useRef(rdKey);
	rdKeyRef.current = rdKey;
	// How many rows are loaded, so the next page starts after them without a
	// stale closure snapshotting the count.
	const offsetRef = useRef(0);
	// A single in-flight guard shared by the scroll trigger and the buttons.
	const loadingRef = useRef(false);

	// TorBox is the only source the uploader can pull from, so it is the only key
	// the board cares about. AllDebrid was withdrawn on 2026-09-01 with the one
	// uploader host whose IP it permitted; offering fulfil to an AD-only
	// holder would now only earn them a 400. (Premiumize is not one either: the
	// uploader cannot source from it, which is why a Premiumize user is not sent
	// here in the first place.) A Real-Debrid login is not needed to fulfil: the
	// release lands in the asker's Real-Debrid, never the fulfiller's.
	const canFulfil = Boolean(torboxKey);

	/**
	 * Load one page. `reset` starts the board over from the top — used by the
	 * refresh button and whenever the identity changes — while the scroll trigger
	 * calls it to append the next page.
	 */
	const loadPage = useCallback(async (reset: boolean) => {
		if (loadingRef.current) return;
		loadingRef.current = true;
		if (!reset) setLoadingMore(true);
		const offset = reset ? 0 : offsetRef.current;
		try {
			const { requests: rows, hasMore: more } = await fetchContentRequests(rdKeyRef.current, {
				offset,
				limit: PAGE_SIZE,
				tbKey: torboxKeyRef.current,
				servable: onlyServableRef.current,
			});
			offsetRef.current = offset + rows.length;
			setHasMore(more);
			setErrorText(null);
			if (reset) {
				setRequests(rows);
				const key = rdKeyRef.current;
				if (key) {
					fetchMyContentRequests(key)
						.then(setMyRequests)
						.catch(() => setMyRequests([]));
				} else {
					setMyRequests([]);
				}
			} else {
				setRequests((prev) => {
					const seen = new Set(prev.map((r) => r.id));
					return [...prev, ...rows.filter((r) => !seen.has(r.id))];
				});
			}
		} catch (error) {
			setErrorText(error instanceof Error ? error.message : 'unreachable');
		} finally {
			setLoaded(true);
			setLoadingMore(false);
			loadingRef.current = false;
		}
	}, []);

	// Reload from the top whenever the RD identity or the TorBox key changes.
	// The board itself is readable signed out, so this runs with or without one.
	useEffect(() => {
		loadPage(true);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [rdKey, torboxKey, onlyServable]);

	// Infinite scroll: when the sentinel at the end of the list comes into view
	// and there is another page, fetch it.
	const sentinelRef = useRef<HTMLDivElement | null>(null);
	useEffect(() => {
		const el = sentinelRef.current;
		if (!el || !hasMore) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries[0]?.isIntersecting && hasMore && !loadingRef.current) {
					loadPage(false);
				}
			},
			{ rootMargin: '400px' }
		);
		observer.observe(el);
		return () => observer.disconnect();
	}, [hasMore, loadPage]);

	const handleRefresh = async () => {
		if (isRefreshing) return;
		setIsRefreshing(true);
		try {
			await loadPage(true);
		} finally {
			setIsRefreshing(false);
		}
	};

	const withBusy = async (id: string, work: () => Promise<void>) => {
		if (busyIds.has(id)) return;
		setBusyIds((prev) => new Set(prev).add(id));
		try {
			await work();
		} finally {
			setBusyIds((prev) => {
				const next = new Set(prev);
				next.delete(id);
				return next;
			});
		}
	};

	/**
	 * Take a request and pay for it.
	 *
	 * Confirmed rather than immediate because the cost lands on the person
	 * clicking: the transfer spends *their* TorBox quota, and what
	 * it produces goes into somebody else's Real-Debrid library. Nothing about
	 * it comes back to them.
	 */
	const handleFulfil = (row: PublicRequest) =>
		withBusy(row.id, async () => {
			if (!torboxKey) return;
			if (
				!window.confirm(
					'Send this with your TorBox account?\n\n' +
						`${row.title || row.hash}\n\n` +
						"It is fetched with your TorBox quota and lands in the asker's " +
						'Real-Debrid library, not yours. It usually takes about half an hour, ' +
						'sometimes a couple of hours. It shows up in your TorBox while it is ' +
						'being sent and is removed afterwards. It counts as a send once it ' +
						'lands. You can close this page.'
				)
			)
				return;
			try {
				const { jobId, delivered } = await fulfillContentRequest(rdKeyRef.current, row.id, {
					tbKey: torboxKey,
				});
				if (delivered) {
					toast.success(
						'Real-Debrid already had this, so it went straight to the asker. Your TorBox was not used.'
					);
					setRequests((prev) => prev.filter((r) => r.id !== row.id));
					return;
				}
				toast.success('Sending. Thank you! Your sends above will say how it went.');
				// Reflect it in place rather than reloading, so the scroll position
				// and the rest of the loaded pages survive. `claimed`, not
				// `fulfilled`: it is only sent once the transfer completes, and it
				// comes back to the board if it fails.
				setRequests((prev) =>
					prev.map((r) =>
						r.id === row.id ? { ...r, status: 'claimed', jobId, sendingByMe: true } : r
					)
				);
			} catch (error) {
				toast.error(
					`Could not fulfil: ${error instanceof Error ? error.message : 'unreachable'}`
				);
				if (error instanceof UncachedError) {
					// Nothing changed on the server; just stop offering it.
					setRequests((prev) =>
						prev.map((r) => (r.id === row.id ? { ...r, tbCached: false } : r))
					);
					return;
				}
				// Somebody else may have taken it a second ago, so start the board
				// over rather than leave a row that is no longer takeable.
				await loadPage(true);
			}
		});

	/** Put an expired ask back on the board: the same call that filed it. */
	const handleReask = (row: PublicRequest) =>
		withBusy(row.id, async () => {
			const key = rdKeyRef.current;
			if (!key) return;
			try {
				const filed = await fileContentRequest(key, {
					hash: row.hash,
					imdbId: row.imdbId,
					title: row.title,
					mediaType: row.mediaType === 'show' ? 'show' : 'movie',
				});
				if (filed.delivered) {
					toast.success('Real-Debrid already had this. It is in your library now.');
					setMyRequests((prev) =>
						prev.map((r) => (r.id === row.id ? { ...r, status: 'fulfilled' } : r))
					);
					return;
				}
				setMyRequests((prev) => prev.map((r) => (r.id === row.id ? filed.request : r)));
				toast.success('Back on the board.');
			} catch (error) {
				toast.error(
					`Could not ask again: ${error instanceof Error ? error.message : 'unreachable'}`
				);
			}
		});

	const handleThank = (row: PublicRequest) =>
		withBusy(row.id, async () => {
			const key = rdKeyRef.current;
			if (!key) return;
			try {
				await thankContentRequest(key, row.id);
				setMyRequests((prev) =>
					prev.map((r) =>
						r.id === row.id ? { ...r, thanked: true, canThank: false } : r
					)
				);
				toast.success('Thanks sent.');
			} catch (error) {
				toast.error(
					`Could not send thanks: ${error instanceof Error ? error.message : 'unreachable'}`
				);
			}
		});

	const handleCancel = (row: PublicRequest) =>
		withBusy(row.id, async () => {
			const key = rdKeyRef.current;
			if (!key) return;
			if (!window.confirm('Withdraw this request?')) return;
			try {
				await cancelContentRequest(key, row.id);
				setRequests((prev) => prev.filter((r) => r.id !== row.id));
				setMyRequests((prev) =>
					prev.map((r) => (r.id === row.id ? { ...r, status: 'cancelled' } : r))
				);
				toast.success('Request withdrawn.');
			} catch (error) {
				toast.error(
					`Could not withdraw: ${error instanceof Error ? error.message : 'unreachable'}`
				);
				await loadPage(true);
			}
		});

	return (
		<div className="flex min-h-screen flex-col items-center bg-gray-900 p-4">
			<Head>
				<title>Debrid Media Manager - Requests</title>
			</Head>
			<Toaster position={toasterPosition()} />

			<div className="w-full max-w-3xl">
				<div className="mb-4 flex items-center justify-between">
					<h1 className="flex items-center text-xl font-bold text-white">
						<HandHeart className="mr-2 h-5 w-5 text-cyan-400" />
						Requests
					</h1>
					<div className="flex items-center gap-2">
						<button
							onClick={handleRefresh}
							disabled={isRefreshing || !loaded}
							className={`haptic-sm rounded border-2 border-indigo-500 bg-indigo-900/30 p-2 text-indigo-100 transition-colors hover:bg-indigo-800/50 ${isRefreshing || !loaded ? 'cursor-not-allowed opacity-50' : ''}`}
							title="Refresh"
						>
							<RefreshCw
								className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`}
							/>
						</button>
						<Link
							href="/"
							className="haptic-sm rounded border-2 border-cyan-500 bg-cyan-900/30 p-2 text-cyan-100 transition-colors hover:bg-cyan-800/50"
							title="Go Home"
						>
							<Home className="h-4 w-4" />
						</Link>
					</div>
				</div>

				<p className="mb-4 text-xs text-gray-400">
					Releases people want in their{' '}
					<span className="text-emerald-300">Real-Debrid</span>: send one with your{' '}
					<span className="text-indigo-300">TorBox</span> quota and it lands in theirs.
				</p>

				{errorText && (
					<div className="mb-3 rounded border-2 border-red-600 bg-red-900/20 p-3 text-xs text-red-200">
						Could not load the board: {errorText}
					</div>
				)}

				{/*
				 * `loaded` is tested before anything key-dependent, and the order is
				 * load-bearing: the server renders with no key, the client reads one
				 * from localStorage on its first paint, and branching on the key first
				 * makes the two disagree and fails hydration.
				 */}
				{loaded && (
					<MyRequests
						rows={myRequests}
						busyIds={busyIds}
						onCancel={handleCancel}
						onThank={handleThank}
						onReask={handleReask}
					/>
				)}

				{loaded && torboxKey && <FulfillerPanel rdKey={rdKey} tbKey={torboxKey} />}
				{loaded && canFulfil && <Leaderboard />}

				{loaded && canFulfil && (
					<label
						className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-300"
						title="Checked against TorBox's cache, not your library. A release a real send found TorBox unable to serve is left out for a week."
					>
						<input
							type="checkbox"
							checked={onlyServable}
							onChange={(e) => setOnlyServable(e.target.checked)}
						/>
						Only releases TorBox has cached
						<span className="text-gray-500">(its cache, not your library)</span>
					</label>
				)}

				{!loaded ? (
					<div className="flex items-center justify-center gap-2 rounded border-2 border-gray-700 bg-gray-800/30 p-6 text-sm text-gray-300">
						<Loader2 className="h-4 w-4 animate-spin" />
						Loading the board...
					</div>
				) : requests.length === 0 ? (
					<div className="rounded border-2 border-gray-700 bg-gray-800/30 p-6 text-center text-sm text-gray-300">
						{canFulfil && onlyServable ? (
							<>
								Nothing on the board is on TorBox right now. Untick the box above to
								see every request.
							</>
						) : (
							<>
								Nothing requested right now. Real-Debrid users leave asks here with
								the <span className="text-cyan-300">Request</span> button on a
								search result they cannot fetch themselves.
							</>
						)}
					</div>
				) : (
					<>
						<div className="sibling-space-y-2">
							{requests.map((row) => {
								const busy = busyIds.has(row.id);
								const claimable = CLAIMABLE.has(row.status);
								const style = STATUS_STYLES[row.status] ?? STATUS_STYLES.cancelled;

								return (
									<div
										key={row.id}
										className="rounded-lg border-2 border-gray-700 bg-gray-800/30 p-3"
									>
										<div className="flex items-start justify-between gap-2">
											<div className="min-w-0 flex-1">
												<h2 className="line-clamp-2 text-sm font-bold [overflow-wrap:anywhere] text-white">
													<Link
														href={titleHref(row)}
														className="hover:underline"
													>
														{row.title || row.hash}
													</Link>
												</h2>
												<div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
													<span
														className={`inline-flex items-center rounded border-2 px-1.5 py-0.5 font-medium ${style}`}
													>
														{row.status === 'fulfilled' && (
															<CheckCircle2 className="mr-1 h-3 w-3" />
														)}
														{row.status === 'claimed' && (
															<Loader2 className="mr-1 h-3 w-3 animate-spin" />
														)}
														{row.sendingByMe
															? 'Sending — you'
															: lastTryUncached(row)
																? 'Open — last try: not cached'
																: (STATUS_LABELS[row.status] ??
																	row.status)}
													</span>
													{/* A real send found TorBox listing it but unable to serve it. */}
													{row.tbUnservable && (
														<span
															title="TorBox lists this release but could not serve it when it was last sent. It is offered again after a week."
															className="inline-flex items-center rounded border-2 border-amber-600 bg-amber-900/20 px-1.5 py-0.5 font-medium text-amber-200"
														>
															TorBox can&apos;t serve it yet
														</span>
													)}
													{/* Every row is TorBox-cached while the filter is on. */}
													{row.tbCached === true &&
														!row.tbUnservable &&
														!(canFulfil && onlyServable) && (
															<span
																title="You can send it now: TorBox has it cached."
																className="inline-flex items-center rounded border-2 border-indigo-500 bg-indigo-900/30 px-1.5 py-0.5 font-medium text-indigo-100"
															>
																TB cached
															</span>
														)}
													{row.tbCached === false && (
														<span
															title="Nobody can send it until TorBox has it cached."
															className="inline-flex items-center rounded border-2 border-gray-600 bg-gray-800/30 px-1.5 py-0.5 font-medium text-gray-400"
														>
															Not on TorBox yet
														</span>
													)}
													{row.wantedBy > 1 && (
														<span className="inline-flex items-center rounded border-2 border-pink-500 bg-pink-900/30 px-1.5 py-0.5 font-medium text-pink-100">
															Wanted by {row.wantedBy}
														</span>
													)}
													{row.mine && (
														<span className="inline-flex items-center rounded border-2 border-emerald-500 bg-emerald-900/30 px-1.5 py-0.5 font-medium text-emerald-100">
															Yours
														</span>
													)}
													<Age at={row.createdAt} />
													{row.tries > 0 && (
														<span title="Sends started for this release so far">
															tried {row.tries}×
														</span>
													)}
												</div>
												{row.status === 'failed' && (
													<FailureLine error={row.error} />
												)}
											</div>
											<div className="flex shrink-0 items-center gap-1">
												{canFulfil &&
													claimable &&
													!row.mine &&
													!row.tbUnservable &&
													row.tbCached !== false && (
														<button
															onClick={() => handleFulfil(row)}
															disabled={busy}
															className={`haptic-sm inline-flex items-center rounded border-2 border-indigo-500 bg-indigo-900/30 px-2 py-1.5 text-xs text-indigo-100 transition-colors hover:bg-indigo-800/50 ${busy ? 'cursor-not-allowed opacity-50' : ''}`}
															title="Send this to the asker using your TorBox account"
														>
															{busy ? (
																<Loader2 className="mr-1 h-3 w-3 animate-spin" />
															) : (
																<Send className="mr-1 h-3 w-3" />
															)}
															Fulfil
														</button>
													)}
												{row.mine && claimable && (
													<button
														onClick={() => handleCancel(row)}
														disabled={busy}
														className={`haptic-sm rounded border-2 border-red-500 bg-red-900/30 p-1.5 text-red-100 transition-colors hover:bg-red-800/50 ${busy ? 'cursor-not-allowed opacity-50' : ''}`}
														title="Withdraw this request"
													>
														{busy ? (
															<Loader2 className="h-4 w-4 animate-spin" />
														) : (
															<Trash2 className="h-4 w-4" />
														)}
													</button>
												)}
												{row.status === 'cancelled' && (
													<XCircle className="h-4 w-4 text-gray-500" />
												)}
											</div>
										</div>
									</div>
								);
							})}
						</div>

						{/* The scroll sentinel. Kept in the tree whenever another page
						    exists so the observer has something to watch. */}
						{hasMore && (
							<div
								ref={sentinelRef}
								className="flex items-center justify-center gap-2 py-4 text-xs text-gray-400"
							>
								{loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
								{loadingMore ? 'Loading more...' : 'Scroll for more'}
							</div>
						)}
					</>
				)}
			</div>
		</div>
	);
}

// Nothing here reads the library, and the provider holds the whole cached library
// in memory: 31.5 of a 42 MB heap with a mid-sized TorBox library (2026-11-04),
// more for a big one, which is how this page ran a reporter's tab out of memory.
RequestsPage.disableLibraryProvider = true;
