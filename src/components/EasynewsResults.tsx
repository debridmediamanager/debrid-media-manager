import { ReleaseSection } from '@/components/ReleaseSection';
import useLocalStorage from '@/hooks/localStorage';
import { sponsorHeaders, useSponsor } from '@/hooks/useSponsor';
import type { WantedItemResponse, WantedListResponse } from '@/pages/api/wanted';
import type { EasynewsCredentials, EasynewsResult } from '@/services/easynews';
import { getLocalStorageItemOrDefault } from '@/utils/browserStorage';
import { handleCastEasynews } from '@/utils/easynewsCastApiClient';
import { easynewsCastKey } from '@/utils/easynewsCastKey';
import { filenameFromDisposition, saveBlob } from '@/utils/nzbDownload';
import { safeNzbName } from '@/utils/nzbName';
import { defaultPlayer } from '@/utils/settings';
import { getStremioDetailUrl } from '@/utils/stremioLinks';
import { castToastOptions } from '@/utils/toastOptions';
import { openWatchWith } from '@/utils/watchService';
import { Cast, Eye, FileDown, Loader2, Send } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import toast from 'react-hot-toast';

type EasynewsResultsProps = {
	/** The title searched for, and the wanted-list title "Send to zurg" files a pin under. */
	title?: string;
	imdbId: string;
	kind: 'movie' | 'show';
	/** A film's year; absent for a show. */
	year?: string;
	/** Present for a show season, absent for a movie. */
	seasonNum?: number;
	/** A show's origin countries, so another country's version (The.Office.PL) stays off. */
	countries?: string[];
	/** Keeps only the rows whose title passes, e.g. the season page's episode chip. */
	rowFilter?: (title: string) => boolean;
	/** Inside the Usenet tab's merged table, which says itself when nothing was found. */
	merged?: boolean;
};

export async function postEasynews<T>(
	url: string,
	body: object,
	headers: Record<string, string> = {}
): Promise<T> {
	const response = await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', ...headers },
		body: JSON.stringify(body),
	});
	const data = await response.json().catch(() => null);
	if (!response.ok)
		throw new Error(data?.error || `Easynews request failed (${response.status})`);
	return data as T;
}

// Easynews beside the shared indexers, searched with the visitor's own account
// (signed in under Settings): Easynews forbids sharing one. Download NZB fetches
// a row's NZB with that login; Watch and Cast play the file straight from
// Easynews, so unlike the rows above nothing goes through nzb2rd or Real-Debrid. "Send to zurg" pins a row on a sponsor's wanted list instead,
// for their zurg to grab that exact release. A zurg with no Usenet account cannot
// play an NZB and takes a torrent of the title in its place (measured 2026-11-23),
// so the button is off where the sponsor's zurg said it takes no NZB, and a pin
// their zurg answered with another release says so instead of "zurg took it".

/** Whether what zurg said it took is the pinned file: an NZB grab is named `<file>.nzb`. */
export const tookThePin = (took: string, release: string) =>
	took.toLowerCase().replace(/\.nzb$/, '') === release.toLowerCase();
const ICON_BUTTON =
	'haptic flex shrink-0 items-center rounded border border-gray-500 bg-gray-800/60 px-2 text-gray-100 hover:bg-gray-700/50 disabled:opacity-60';
const MAIN_BUTTON =
	'haptic flex flex-1 items-center gap-1 rounded border border-gray-500 bg-gray-800/60 px-2 py-1 text-gray-100 hover:bg-gray-700/50 disabled:opacity-60';

const hashOf = (path: string) => path.slice(0, path.indexOf('.'));

export function useEasynewsResults({
	title,
	imdbId,
	kind,
	year,
	seasonNum,
	countries,
	rowFilter,
	merged = false,
}: EasynewsResultsProps) {
	const { isSponsor } = useSponsor();
	const downloadHintId = useId();
	const [wanted, setWanted] = useState<WantedItemResponse | null>(null);
	// What the sponsor's zurg said it can take; null until it says, or for a zurg that does not.
	const [takes, setTakes] = useState<WantedListResponse['takes']>(null);
	const noNzb = takes !== null && !takes.includes('nzb');
	const [sending, setSending] = useState<string | null>(null);
	const [account] = useLocalStorage<EasynewsCredentials>('en:account');
	// Settings' "Show Send to zurg" box: on unless switched off, and off makes Download NZB the main button.
	const [sendToZurg] = useLocalStorage<boolean>('en:sendToZurg');
	const showSend = sendToZurg !== false;
	const [results, setResults] = useState<EasynewsResult[] | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [linking, setLinking] = useState<string | null>(null);
	const [fetchingNzb, setFetchingNzb] = useState<string | null>(null);
	const [casting, setCasting] = useState<string | null>(null);

	const search = useCallback(
		async (credentials: EasynewsCredentials) => {
			// The season page reads its number off the route, NaN on the first render.
			if (!title || (seasonNum !== undefined && !Number.isInteger(seasonNum))) return;
			setIsLoading(true);
			setError(null);
			try {
				const data = await postEasynews<{ results: EasynewsResult[] }>(
					'/api/easynews/search',
					{
						...credentials,
						title,
						year,
						seasonNum,
						countries,
					}
				);
				setResults(Array.isArray(data?.results) ? data.results : []);
			} catch (e) {
				setError(e instanceof Error ? e.message : 'Easynews search failed');
				setResults(null);
			} finally {
				setIsLoading(false);
			}
		},
		[title, year, seasonNum, countries]
	);

	useEffect(() => {
		if (account) search(account);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [account?.username, account?.password, title, year, seasonNum, countries?.join()]);

	// Once per section, as WantedButton does: which rows are pinned already.
	useEffect(() => {
		if (!isSponsor || !account) return;
		let cancelled = false;
		fetch('/api/wanted', { headers: sponsorHeaders() })
			.then((res) => (res.ok ? res.json() : { items: [], takes: null }))
			.then((data: WantedListResponse) => {
				if (cancelled) return;
				setWanted(data.items.find((i) => i.imdbId === imdbId) ?? null);
				setTakes(Array.isArray(data.takes) ? data.takes : null);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [isSponsor, !!account, imdbId]); // eslint-disable-line react-hooks/exhaustive-deps

	const send = async (result: EasynewsResult) => {
		if (!account || !title || sending) return;
		setSending(result.path);
		try {
			const { item } = await postEasynews<{ item: WantedItemResponse }>(
				'/api/easynews/send',
				{
					...account,
					path: result.path,
					sig: result.sig,
					size: result.size,
					imdbId,
					kind,
					title,
				},
				sponsorHeaders()
			);
			setWanted(item);
			toast.success('Sent to zurg');
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'Could not send to zurg');
		} finally {
			setSending(null);
		}
	};

	const shown = useMemo(
		() => (results && rowFilter ? results.filter((r) => rowFilter(r.title)) : (results ?? [])),
		[results, rowFilter]
	);

	// What the server needs to keep this row's NZB for the title's Usenet table.
	const keepNzb = (result: EasynewsResult) => ({
		path: result.path,
		sig: result.sig,
		size: result.size,
		imdbId,
		kind,
	});

	// The row's NZB, cleaned on the server like the indexer rows' download, for the
	// visitor's own SABnzbd or NZBGet.
	const downloadNzb = async (result: EasynewsResult) => {
		if (!account || fetchingNzb) return;
		setFetchingNzb(result.path);
		try {
			const response = await fetch('/api/easynews/nzb', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ ...account, ...keepNzb(result) }),
			});
			if (!response.ok) {
				const failure = await response.json().catch(() => null);
				throw new Error(failure?.error || `NZB download failed (${response.status})`);
			}
			const name =
				filenameFromDisposition(response.headers.get('Content-Disposition')) ??
				safeNzbName(result.title);
			saveBlob(await response.blob(), name);
			toast.success(`${name} saved`);
		} catch (e) {
			toast.error(`Easynews: ${e instanceof Error ? e.message : 'no NZB'}`);
		} finally {
			setFetchingNzb(null);
		}
	};

	// The torrent rows' Watch, fed a fresh signed link: the server builds the
	// player intent, so the link never sits in a page URL.
	const watch = async (result: EasynewsResult) => {
		if (!account || linking) return;
		const player = getLocalStorageItemOrDefault('settings:player', defaultPlayer);
		setLinking(result.path);
		try {
			await openWatchWith(player, 'Easynews', async () => {
				const { intent } = await postEasynews<{ intent: string }>('/api/easynews/link', {
					...account,
					...keepNzb(result),
					player,
				});
				return intent;
			});
		} finally {
			setLinking(null);
		}
	};

	// DMM Cast for Easynews, as the torrent rows' Cast buttons: keep the file for
	// Stremio, then open Stremio on the film or the episode it was filed under.
	const cast = async (result: EasynewsResult) => {
		if (!account || casting) return;
		setCasting(result.path);
		let key: string;
		try {
			({ key } = await toast.promise(
				handleCastEasynews(kind, imdbId, easynewsCastKey(account), result),
				{
					loading: 'Starting Easynews cast in Stremio...',
					success: 'Cast started in Stremio',
					error: (e) => (e instanceof Error && e.message) || 'Easynews cast failed',
				},
				castToastOptions
			));
		} catch {
			return;
		} finally {
			setCasting(null);
		}
		const [, season, episode] = key.split(':');
		// After the await the tap no longer counts as a gesture, and iOS Safari
		// silently blocks window.open; navigating to the deep link still works (#472)
		window.location.href = getStremioDetailUrl(
			imdbId,
			season && episode ? { season, episode } : undefined
		);
	};

	// Without a login there is nothing to search, only the way to add one.
	const prompt = !account ? (
		<p className="px-2 py-2 text-sm text-gray-400">
			Have an Easynews account?{' '}
			<Link href="/settings" className="text-blue-400 hover:underline">
				Add it in Settings
			</Link>{' '}
			to search it here too.
		</p>
	) : null;

	return {
		account,
		results,
		shown,
		error,
		prompt,
		downloadHintId,
		count:
			results === null
				? null
				: rowFilter && shown.length !== results.length
					? `(${shown.length} of ${results.length})`
					: `(${results.length})`,
		isLoading: isLoading,
		status: (
			<>
				{error && (
					<div className="flex items-center gap-3 px-2 py-3 text-sm text-red-300">
						<span>{error}</span>
						<button
							type="button"
							onClick={() => account && search(account)}
							className="haptic rounded border border-gray-500 px-2 py-1 text-gray-100 hover:bg-gray-700/50"
						>
							Retry
						</button>
						<Link href="/settings" className="text-blue-400 hover:underline">
							Easynews login
						</Link>
					</div>
				)}

				{!isLoading && !error && shown.length > 0 && (
					<p id={downloadHintId} className="px-2 py-3 text-sm text-gray-300">
						When you choose Download NZB, your browser saves the .nzb file to your
						device. Open it in SABnzbd or NZBGet to download the video.
					</p>
				)}

				{!merged && !isLoading && !error && results?.length === 0 && (
					<p className="px-2 py-3 text-sm text-gray-400">No Easynews results found.</p>
				)}

				{!merged && !isLoading && !error && !!results?.length && shown.length === 0 && (
					<p className="px-2 py-3 text-sm text-gray-400">
						None of the {results.length} Easynews results match the episode picked
						above.
					</p>
				)}
			</>
		),
		rows: !isLoading && !error ? shown : [],
		/**
		 * The row's Easynews buttons. `withNzb` false leaves out Download NZB, for a row
		 * whose indexer posting already offers the same post's NZB.
		 */
		actions: (result: EasynewsResult, withNzb = true) => {
			const hash = hashOf(result.path);
			const pin = wanted?.pins?.find((p) => p.id === hash);
			const sent = !!pin;
			const took = wanted?.fulfilled?.release ?? '';
			const answered = sent && kind === 'movie' && !!wanted?.fulfilledAt;
			const taken = answered && !!took && tookThePin(took, pin.release);
			// zurg acknowledged the film with a release that is not the pin: it could
			// not take the file and searched instead (its history on /wanted says why).
			const other = answered && !taken;
			return (
				<>
					{!showSend ? null : isSponsor ? (
						<button
							type="button"
							onClick={() => send(result)}
							disabled={sending !== null || taken || noNzb}
							title={
								noNzb
									? 'Your zurg has no Usenet account, so it cannot take an NZB'
									: taken
										? 'Your zurg grabbed this release'
										: other
											? `Your zurg could not take this file and took ${took || 'another release'} instead; its history on the wanted page says why`
											: 'Your zurg grabs this exact release'
							}
							className={MAIN_BUTTON}
						>
							{sending === result.path ? (
								<Loader2 className="h-3 w-3 shrink-0 animate-spin" />
							) : (
								<Send className="h-3 w-3 shrink-0" />
							)}
							{taken ? (
								'zurg took it'
							) : other ? (
								'zurg took another release'
							) : sent ? (
								'Sent to zurg'
							) : (
								<>
									{/* "zurg" alone on phones, where the row's four buttons share 192px. */}
									<span className="max-sm:sr-only">Send to</span> zurg
								</>
							)}
						</button>
					) : (
						<Link
							href="/wanted"
							title="Sponsors' zurg fetches titles from their wanted list"
							className={MAIN_BUTTON}
						>
							<Send className="h-3 w-3 shrink-0" />
							<span className="max-sm:sr-only">Send to</span> zurg
						</Link>
					)}
					{withNzb && (
						<button
							type="button"
							onClick={() => downloadNzb(result)}
							disabled={fetchingNzb !== null}
							title="Download NZB"
							aria-describedby={downloadHintId}
							aria-label={`Download NZB for ${result.title}`}
							className={showSend ? ICON_BUTTON : MAIN_BUTTON}
						>
							{fetchingNzb === result.path ? (
								<Loader2 className="h-3.5 w-3.5 animate-spin" />
							) : (
								<FileDown className="h-3.5 w-3.5" />
							)}
							{!showSend && 'Download NZB'}
						</button>
					)}
					{/* The video player chosen under Settings, as the torrent rows' Watch opens it. */}
					<button
						type="button"
						onClick={() => watch(result)}
						disabled={linking !== null}
						title="Watch in your video player"
						aria-label={`Watch ${result.title}`}
						className={ICON_BUTTON}
					>
						<Eye className="h-3.5 w-3.5" />
					</button>
					<button
						type="button"
						onClick={() => cast(result)}
						disabled={casting !== null}
						title="Cast to Stremio (DMM Cast for Easynews)"
						aria-label={`Cast ${result.title} to Stremio`}
						className={ICON_BUTTON}
					>
						{casting === result.path ? (
							<Loader2 className="h-3.5 w-3.5 animate-spin" />
						) : (
							<Cast className="h-3.5 w-3.5 text-blue-400" />
						)}
					</button>
				</>
			);
		},
	};
}

export type EasynewsResultsState = ReturnType<typeof useEasynewsResults>;

// Easynews on its own, as a section: the Usenet tab merges it with the indexers'
// postings in UsenetReleases.
const EasynewsResults = (props: EasynewsResultsProps) => {
	const easynews = useEasynewsResults(props);
	if (!props.title) return null;
	if (easynews.prompt) return <div className="mx-2 my-2">{easynews.prompt}</div>;
	return (
		<ReleaseSection
			heading="Download from Easynews"
			count={easynews.count}
			isLoading={easynews.isLoading}
			status={easynews.status}
			rows={easynews.rows}
			rowKey={(result) => result.path}
			actions={(result) => easynews.actions(result)}
		/>
	);
};

export default EasynewsResults;
