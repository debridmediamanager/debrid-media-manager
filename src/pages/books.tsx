import BookCounts from '@/components/BookCounts';
import { SponsorStrip } from '@/components/IndexerSetup';
import OpenAlexPdf from '@/components/OpenAlexPdf';
import { PageHeader } from '@/components/PageHeader';
import {
	useAllDebridApiKey,
	usePremiumizeCredential,
	useRealDebridAccessToken,
	useTorBoxAccessToken,
} from '@/hooks/auth';
import { sponsorHeaders, useSponsor } from '@/hooks/useSponsor';
import { audioBookMagnet } from '@/services/books/audiobookMagnet';
import type { AudioBookResult } from '@/services/books/audiobooks';
import type { BookResult } from '@/services/books/catalog';
import { parseDoi } from '@/services/books/doi';
import { downloadLocalBook, ExtensionRequired } from '@/services/books/localDownload';
import type { BookProvider } from '@/services/books/providers';
import { accountRefusal } from '@/services/books/refusal';
import { handleAddAsMagnetInPm, handleAddAsMagnetInTb } from '@/utils/addMagnet';
import { getLocalStorageBoolean } from '@/utils/browserStorage';
import { toasterPosition } from '@/utils/toastOptions';
import { md5 } from '@noble/hashes/legacy';
import { bytesToHex } from '@noble/hashes/utils';
import { BookOpen, Download, Headphones, Loader2, Plus, Search, Zap } from 'lucide-react';
import Head from 'next/head';
import { FormEvent, useRef, useState } from 'react';
import { toast, Toaster } from 'react-hot-toast';

// Books from Anna's Archive torrents and audiobooks from AudiobookBay, for
// sponsors. The search and download endpoints check the sponsorship and the
// user's own debrid key; the badge check here only decides what to show.
// An ebook nobody was seen holding is listed without a button (its torrent is a
// whole collection); an audiobook is added to the user's own library as a
// magnet, cached or not, and marked by whether the daily check saw it cached.

type Kind = 'ebook' | 'audio';

const PROVIDER_LABEL: Record<BookProvider, string> = {
	tb: 'TorBox',
	pm: 'Premiumize',
	ad: 'AllDebrid',
	rd: 'Real-Debrid',
};
const PROVIDER_STYLE: Record<BookProvider, string> = {
	tb: 'border-emerald-500 bg-emerald-900/30 text-emerald-100 hover:bg-emerald-800/50',
	pm: 'border-amber-500 bg-amber-900/30 text-amber-100 hover:bg-amber-800/50',
	rd: 'border-violet-500 bg-violet-900/30 text-violet-100 hover:bg-violet-800/50',
	ad: 'border-sky-500 bg-sky-900/30 text-sky-100 hover:bg-sky-800/50',
};
const COLLECTION_LABEL: Record<string, string> = {
	libgen: 'LibGen',
	zlib: 'Z-Library',
	zlib3: 'Z-Library 3',
	ia: 'Internet Archive',
	scihub: 'Sci-Hub',
	upload: "Anna's Archive uploads",
	duxiu: 'DuXiu',
};

const formatSize = (bytes: number) =>
	bytes >= 1e9
		? `${(bytes / 1e9).toFixed(1)} GB`
		: bytes >= 1e6
			? `${(bytes / 1e6).toFixed(1)} MB`
			: `${Math.max(1, Math.round(bytes / 1e3))} KB`;

// Compare the finished file with the original search result. Hash in slices
// so large books never need a second complete copy in JavaScript memory.
async function saveBook(blob: Blob, filename: string, book: BookResult) {
	if (blob.size !== book.size) throw new Error('The download size does not match the catalog.');
	const hash = md5.create();
	const chunkSize = 1024 * 1024;
	for (let offset = 0; offset < blob.size; offset += chunkSize) {
		hash.update(new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer()));
	}
	if (bytesToHex(hash.digest()) !== book.md5) {
		throw new Error(
			'The download does not match this book. Nothing was saved. Try another copy.'
		);
	}

	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A book's bytes straight from the debrid service's CDN, one range request per part. */
async function fetchRanges(ranges: { url: string; start: number; end: number }[]): Promise<Blob> {
	const chunks: Blob[] = [];
	for (const r of ranges) {
		const res = await fetch(r.url, { headers: { Range: `bytes=${r.start}-${r.end}` } });
		if (res.status !== 206) throw new Error(`The service answered ${res.status}`);
		const blob = await res.blob();
		if (blob.size !== r.end - r.start + 1) throw new Error('The service sent a short read');
		chunks.push(blob);
	}
	return new Blob(chunks, { type: 'application/octet-stream' });
}

const filenameOf = (disposition: string | null) => {
	const star = disposition?.match(/filename\*=UTF-8''([^;]+)/);
	if (star) return decodeURIComponent(star[1]);
	return disposition?.match(/filename="([^"]+)"/)?.[1] ?? 'book';
};

/** One place a book can be had: a copy of the file on one service. */
type BookSource = { copy: BookResult; provider: BookProvider; number: number };

const sourceId = ({ copy, provider }: BookSource) => `${copy.id}:${provider}`;
const sourceName = ({ provider, number }: BookSource) =>
	PROVIDER_LABEL[provider] + (number > 1 ? ` ${number}` : '');

// The services that need the extension, and put a collection in the library for a moment, come last.
const FALLBACK_ORDER: BookProvider[] = ['tb', 'pm', 'ad', 'rd'];

/** The chosen source, then the book's other copies on that service, then the other services. */
function sourceOrder(sources: BookSource[], chosen: BookSource): BookSource[] {
	const rank = (s: BookSource) =>
		s === chosen
			? -2
			: s.provider === chosen.provider
				? -1
				: FALLBACK_ORDER.indexOf(s.provider);
	return [...sources].sort((a, b) => rank(a) - rank(b));
}

/** DMM itself refused, so another source would be refused too. */
class NoSourceHelps extends Error {}
class AccountRefused extends Error {}

// Group after pagination, so a second source on the next page joins the
// existing card. Keep its own row ID in case the first torrent has expired.
function groupCopies(results: BookResult[]) {
	const groups = new Map<string, BookResult[]>();
	for (const book of results) {
		const key = book.md5 ? book.md5 + ':' + book.size : String(book.id);
		const copies = groups.get(key);
		if (copies) copies.push(book);
		else groups.set(key, [book]);
	}
	return [...groups.values()].map((copies) => {
		const counts = new Map<BookProvider, number>();
		const sources: BookSource[] = copies.flatMap((copy) =>
			copy.providers.map((provider) => {
				const number = (counts.get(provider) ?? 0) + 1;
				counts.set(provider, number);
				return { copy, provider, number };
			})
		);
		return { book: copies[0], sources };
	});
}

function NotCached() {
	return (
		<span
			className="inline-flex items-center rounded border border-gray-700 px-2 py-0.5 text-xs text-gray-500"
			title="No downloadable copy was found on the supported services"
		>
			Not cached
		</span>
	);
}

export default function BooksPage() {
	const { isSponsor } = useSponsor();
	const keys: Record<BookProvider, string | null | undefined> = {
		tb: useTorBoxAccessToken(),
		pm: usePremiumizeCredential(),
		ad: useAllDebridApiKey(),
		rd: useRealDebridAccessToken()[0],
	};
	const [needsExtension, setNeedsExtension] = useState(false);
	const [kind, setKind] = useState<Kind>('ebook');
	// The kind the shown results were searched as, for More.
	const [searchedKind, setSearchedKind] = useState<Kind>('ebook');
	// Only the newest search may write results: a slower answer to an earlier one
	// (another query or the other kind) is dropped.
	const generation = useRef(0);
	const [audio, setAudio] = useState<AudioBookResult[]>([]);
	const [query, setQuery] = useState('');
	const [searched, setSearched] = useState('');
	const [results, setResults] = useState<BookResult[]>([]);
	const [hasMore, setHasMore] = useState(false);
	const [page, setPage] = useState(0);
	const [loading, setLoading] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);

	async function runSearch(q: string, nextPage: number, searchKind: Kind = kind) {
		const gen = ++generation.current;
		setLoading(true);
		try {
			const res = await fetch(
				`/api/books/search?q=${encodeURIComponent(q)}&page=${nextPage}${searchKind === 'audio' ? '&kind=audio' : ''}`,
				{
					headers: sponsorHeaders(),
				}
			);
			const body = await res.json();
			if (gen !== generation.current) return;
			if (!res.ok) throw new Error(body.error || 'Search failed');
			setSearchedKind(searchKind);
			if (searchKind === 'audio') {
				setAudio(nextPage === 0 ? body.results : [...audio, ...body.results]);
				setResults([]);
			} else {
				setResults(nextPage === 0 ? body.results : [...results, ...body.results]);
				setAudio([]);
			}
			setHasMore(body.hasMore);
			setPage(nextPage);
			setSearched(q);
		} catch (error) {
			if (gen === generation.current) toast.error((error as Error).message);
		} finally {
			if (gen === generation.current) setLoading(false);
		}
	}

	function onSubmit(e: FormEvent) {
		e.preventDefault();
		const q = query.trim();
		if (q) runSearch(q, 0);
	}

	/** The book's bytes from one source, checked and saved, or an error saying why not. */
	async function downloadFrom({ copy: book, provider }: BookSource) {
		const key = keys[provider]!;
		const local = provider === 'ad' || provider === 'rd';
		const ask = async (stream: boolean) => {
			const res = await fetch('/api/books/download', {
				method: 'POST',
				headers: {
					...sponsorHeaders(),
					...(local ? {} : { Authorization: `Bearer ${key}` }),
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({ id: book.id, md5: book.md5, provider, stream }),
			}).catch((error) => {
				// DMM is out of reach. A stream it had begun breaks when the service fails it.
				throw stream ? error : new NoSourceHelps((error as Error).message);
			});
			if (res.ok) return res;
			const body = await res.json().catch(() => ({}));
			const message = body.error || `Download failed (${res.status})`;
			if (body.accountRefused) throw new AccountRefused(message);
			// Gone from the service, or the service or the proxy failed. The rest is DMM's
			// own no: the sponsorship, the pace, or a search older than the catalog.
			if (res.status === 410 || res.status === 502 || res.status === 504)
				throw new Error(message);
			throw new NoSourceHelps(message);
		};
		const body = await (await ask(false)).json();
		if (local) {
			if (
				body.kind !== 'local' ||
				body.book?.md5 !== book.md5 ||
				body.book?.size !== book.size
			)
				throw new NoSourceHelps('Reload Books and search again.');
			const file = await downloadLocalBook(provider, key, body.book, body.ip, () =>
				toast.error(
					'Check your ' +
						PROVIDER_LABEL[provider] +
						' library. The temporary collection may still be there.'
				)
			).catch((error) => {
				const refusal = accountRefusal(error, PROVIDER_LABEL[provider]);
				throw refusal ? new AccountRefused(refusal) : error;
			});
			await saveBook(file.blob, file.filename, book);
			return;
		}
		let blob: Blob;
		let filename = body.filename;
		try {
			blob = await fetchRanges(body.ranges);
		} catch {
			// The service's CDN would not answer this browser directly: let DMM read it.
			const streamed = await ask(true);
			blob = await streamed.blob();
			filename = filenameOf(streamed.headers.get('content-disposition'));
		}
		// Integrity failures must not retry the same file through a second path.
		await saveBook(blob, filename, book);
	}

	/** Downloads from the chosen source, then from the book's others while they fail. */
	async function download(sources: BookSource[], chosen: BookSource) {
		setNeedsExtension(false);
		let left = sourceOrder(sources, chosen).filter((s) => keys[s.provider]);
		// One toast, updated in place: a phone has no room for one per source.
		const id = 'book-source';
		const failures: string[] = [];
		const refusals: string[] = [];
		let message = '';
		try {
			while (left.length > 0) {
				const [source] = left;
				left = left.slice(1);
				setBusy(sourceId(source));
				try {
					await downloadFrom(source);
					setNeedsExtension(false);
					// The book came from elsewhere, but the reader should still fix the login.
					refusals.forEach((refusal) => toast.error(refusal));
					return;
				} catch (error) {
					message = (error as Error).message;
					if (error instanceof NoSourceHelps)
						return void (failures.length
							? toast.error(message, { id })
							: toast.error(message));
					if (error instanceof ExtensionRequired) {
						setNeedsExtension(true);
						message = `Install or update the DMM extension and allow access to ${PROVIDER_LABEL[source.provider]}.`;
					}
					// Every copy on a service that refused the account or lacks the extension fails alike.
					if (error instanceof AccountRefused || error instanceof ExtensionRequired)
						left = left.filter((s) => s.provider !== source.provider);
					if (error instanceof AccountRefused) refusals.push(message);
					failures.push(
						message.includes(PROVIDER_LABEL[source.provider])
							? message
							: `${sourceName(source)}: ${message}`
					);
					if (left.length > 0)
						toast(`${sourceName(source)} failed, trying ${sourceName(left[0])}`, {
							id,
						});
				}
			}
			if (failures.length === 1) toast.error(message);
			else
				toast.error(['No source worked.', ...new Set(failures)].join('\n'), {
					id,
					duration: 10_000,
					style: { whiteSpace: 'pre-line' },
				});
		} finally {
			setBusy(null);
		}
	}

	function switchKind(next: Kind) {
		if (next === kind) return;
		generation.current++;
		setKind(next);
		setLoading(false);
		setResults([]);
		setAudio([]);
		setHasMore(false);
		setSearched('');
		const q = query.trim();
		if (q && isSponsor) runSearch(q, 0, next);
	}

	async function addAudioBook(book: AudioBookResult, provider: 'tb' | 'pm') {
		const key = keys[provider];
		if (!key) return;
		const id = `audio:${book.id}:${provider}`;
		setBusy(id);
		try {
			const magnet = audioBookMagnet(book);
			// Honour Settings' cache-only TorBox adds here too, so a stale badge never starts a download.
			if (provider === 'tb')
				await handleAddAsMagnetInTb(key, magnet, undefined, false, {
					cacheOnly: getLocalStorageBoolean('settings:tbCacheOnly', false),
				});
			else await handleAddAsMagnetInPm(key, magnet);
		} catch {
			// The add handlers already told the user what went wrong.
		} finally {
			setBusy(null);
		}
	}

	const linked = keys.tb || keys.pm || (kind === 'ebook' && (keys.ad || keys.rd));
	const doi = kind === 'ebook' && query.trim() === searched ? parseDoi(searched) : null;
	const shown = kind === 'audio' ? audio.length : results.length;
	// Read on render (it is only in this browser); the add reads it again on click.
	const tbCacheOnly =
		typeof window !== 'undefined' && getLocalStorageBoolean('settings:tbCacheOnly', false);

	return (
		<div className="dmm-page mx-auto flex w-full max-w-4xl flex-col gap-4">
			<Head>
				<title>Debrid Media Manager - Books</title>
			</Head>
			<Toaster position={toasterPosition()} />
			<PageHeader
				title={
					<span className="flex items-center gap-2">
						<BookOpen className="h-5 w-5 shrink-0 text-rose-400" /> Books
					</span>
				}
			/>
			<div className="flex gap-1.5" role="group" aria-label="What to search">
				{(
					[
						['ebook', 'Ebooks', BookOpen],
						['audio', 'Audiobooks', Headphones],
					] as const
				).map(([k, label, Icon]) => (
					<button
						key={k}
						type="button"
						aria-pressed={kind === k}
						onClick={() => switchKind(k)}
						data-testid={`books-kind-${k}`}
						className={`inline-flex min-h-6 items-center gap-1 rounded border px-2 py-0.5 text-xs ${
							kind === k
								? 'border-rose-500 bg-rose-900/40 text-rose-100'
								: 'border-gray-600 text-gray-300 hover:bg-gray-800'
						}`}
					>
						<Icon className="h-3 w-3" />
						{label}
					</button>
				))}
			</div>
			{!isSponsor && <SponsorStrip sponsorRef="books" />}
			{isSponsor && !linked && (
				<p className="rounded border border-gray-700 bg-gray-800/60 px-3 py-2 text-sm text-gray-300">
					{kind === 'audio'
						? 'Log in to TorBox or Premiumize to add audiobooks.'
						: 'Log in to TorBox, Premiumize, AllDebrid or Real-Debrid to download books.'}
				</p>
			)}
			<form onSubmit={onSubmit} className="flex gap-2">
				<input
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					placeholder={
						kind === 'audio' ? 'Title, author or narrator' : 'Title, author or DOI'
					}
					className="min-w-0 flex-1 rounded border border-gray-600 bg-gray-800 px-3 py-1.5 text-sm focus:border-rose-400 focus:outline-none"
					data-testid="books-query"
				/>
				<button
					type="submit"
					disabled={loading || !isSponsor}
					className="inline-flex items-center gap-1 rounded border border-rose-500 bg-rose-900/30 px-3 py-1.5 text-sm text-rose-100 hover:bg-rose-800/50 disabled:opacity-50"
				>
					{loading ? (
						<Loader2 className="h-4 w-4 animate-spin" />
					) : (
						<Search className="h-4 w-4" />
					)}
					Search
				</button>
			</form>
			{!searched && !loading && <BookCounts kind={kind} />}
			{searched && !loading && shown === 0 && (
				<p className="text-sm break-words text-gray-400">
					Nothing found for &ldquo;{searched}&rdquo;.
				</p>
			)}
			{kind === 'ebook' &&
				isSponsor &&
				(keys.ad || keys.rd) &&
				(needsExtension ||
					results.some((b) =>
						b.providers.some((p) => (p === 'rd' || p === 'ad') && keys[p])
					)) && (
					<p
						role={needsExtension ? 'alert' : undefined}
						className={
							needsExtension ? 'text-sm text-amber-200' : 'text-xs text-gray-400'
						}
					>
						{needsExtension
							? 'Install or update the DMM extension, then reload Books and try again. '
							: ''}
						Real-Debrid and AllDebrid need the{' '}
						<a
							className="underline"
							href="https://github.com/debridmediamanager/browser-extension#books"
							target="_blank"
							rel="noreferrer"
						>
							DMM extension 1.8.23 or later
						</a>{' '}
						to read just this book on your connection.
					</p>
				)}
			{isSponsor && doi && !loading && <OpenAlexPdf key={doi} doi={doi} />}
			<ul className="flex flex-col gap-2" data-testid="books-results">
				{groupCopies(results).map(({ book, sources }) => (
					<li
						key={book.id}
						className="min-w-0 rounded border border-gray-700 bg-gray-800/60 px-3 py-2 break-words"
					>
						<div className="text-sm font-medium text-gray-100">{book.title}</div>
						<div className="text-xs text-gray-400">
							{[
								book.author,
								book.year,
								book.ext.toUpperCase() || 'PDF/EPUB',
								formatSize(book.size),
								COLLECTION_LABEL[book.collection] ?? book.collection,
							]
								.filter(Boolean)
								.join(' · ')}
						</div>
						<div className="mt-1.5 flex flex-wrap gap-1.5">
							{sources.map((source) => {
								const p = source.provider;
								const id = sourceId(source);
								return (
									<button
										key={id}
										type="button"
										disabled={!keys[p] || busy !== null}
										title={
											keys[p]
												? `Download from your ${PROVIDER_LABEL[p]}`
												: `Log in to ${PROVIDER_LABEL[p]} first`
										}
										onClick={() => download(sources, source)}
										className={`inline-flex min-h-6 items-center gap-1 rounded border px-2 py-0.5 text-xs disabled:opacity-40 ${PROVIDER_STYLE[p]}`}
									>
										{busy === id ? (
											<Loader2 className="h-3 w-3 animate-spin" />
										) : (
											<Download className="h-3 w-3" />
										)}
										{sourceName(source)}
									</button>
								);
							})}
							{sources.length === 0 && <NotCached />}
						</div>
					</li>
				))}
			</ul>
			{audio.length > 0 && (
				<ul className="flex flex-col gap-2" data-testid="audiobooks-results">
					{audio.map((book) => (
						<li
							key={`audio:${book.id}`}
							className="min-w-0 rounded border border-gray-700 bg-gray-800/60 px-3 py-2 break-words"
						>
							<div className="text-sm font-medium text-gray-100">{book.title}</div>
							<div className="text-xs text-gray-400">
								{[
									book.authors,
									book.narrators && `read by ${book.narrators}`,
									[book.format, book.bitrate].filter(Boolean).join(' '),
									book.size > 0 && formatSize(book.size),
									book.fileCount > 1 && `${book.fileCount} files`,
									book.published.slice(0, 4),
								]
									.filter(Boolean)
									.join(' · ')}
							</div>
							<div className="mt-1.5 flex flex-wrap gap-1.5">
								{(['tb', 'pm'] as const).map((p) => {
									const id = `audio:${book.id}:${p}`;
									const cached = book.cached.includes(p);
									return (
										<button
											key={id}
											type="button"
											disabled={!keys[p] || busy !== null}
											title={
												!keys[p]
													? `Log in to ${PROVIDER_LABEL[p]} first`
													: cached
														? `Cached on ${PROVIDER_LABEL[p]}: add it to your library`
														: p === 'tb' && tbCacheOnly
															? `${book.checked ? 'Not seen cached' : 'Not checked'} on TorBox: your Settings add only cached releases, so TorBox may refuse it`
															: book.checked
																? `Not seen cached on ${PROVIDER_LABEL[p]}: adding it starts a download there`
																: `Not checked on ${PROVIDER_LABEL[p]} yet: adding it may start a download there`
											}
											onClick={() => addAudioBook(book, p)}
											className={`inline-flex min-h-6 items-center gap-1 rounded border px-2 py-0.5 text-xs disabled:opacity-40 ${
												cached
													? PROVIDER_STYLE[p]
													: 'border-gray-600 text-gray-300 hover:bg-gray-700'
											}`}
										>
											{busy === id ? (
												<Loader2 className="h-3 w-3 animate-spin" />
											) : cached ? (
												<Zap className="h-3 w-3" />
											) : (
												<Plus className="h-3 w-3" />
											)}
											{PROVIDER_LABEL[p]}
										</button>
									);
								})}
								{book.checked && book.cached.length === 0 && <NotCached />}
							</div>
						</li>
					))}
				</ul>
			)}
			{hasMore && (
				<button
					type="button"
					onClick={() => runSearch(searched, page + 1, searchedKind)}
					disabled={loading}
					className="self-center rounded border border-gray-600 px-3 py-1 text-sm text-gray-300 hover:bg-gray-800"
				>
					More
				</button>
			)}
		</div>
	);
}
