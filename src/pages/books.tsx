import { BackToDashboard, SponsorStrip } from '@/components/IndexerSetup';
import { useAllDebridApiKey, usePremiumizeCredential, useTorBoxAccessToken } from '@/hooks/auth';
import { sponsorHeaders, useSponsor } from '@/hooks/useSponsor';
import type { BookResult } from '@/services/books/catalog';
import type { BookProvider } from '@/services/books/providers';
import { toasterPosition } from '@/utils/toastOptions';
import { BookOpen, Download, Loader2, Search } from 'lucide-react';
import Head from 'next/head';
import { FormEvent, useState } from 'react';
import { toast, Toaster } from 'react-hot-toast';

// Books from Anna's Archive torrents that a debrid service holds cached, for
// sponsors. The search and download endpoints check the sponsorship and the
// user's own debrid key; the badge check here only decides what to show.

const PROVIDER_LABEL: Record<BookProvider, string> = {
	tb: 'TorBox',
	pm: 'Premiumize',
	ad: 'AllDebrid',
};
const PROVIDER_STYLE: Record<BookProvider, string> = {
	tb: 'border-emerald-500 bg-emerald-900/30 text-emerald-100 hover:bg-emerald-800/50',
	pm: 'border-amber-500 bg-amber-900/30 text-amber-100 hover:bg-amber-800/50',
	ad: 'border-sky-500 bg-sky-900/30 text-sky-100 hover:bg-sky-800/50',
};
const COLLECTION_LABEL: Record<string, string> = {
	libgen: 'LibGen',
	zlib: 'Z-Library',
	ia: 'Internet Archive',
	scihub: 'Sci-Hub',
};

const formatSize = (bytes: number) =>
	bytes >= 1e9
		? `${(bytes / 1e9).toFixed(1)} GB`
		: bytes >= 1e6
			? `${(bytes / 1e6).toFixed(1)} MB`
			: `${Math.max(1, Math.round(bytes / 1e3))} KB`;

function saveBlob(blob: Blob, filename: string) {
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

export default function BooksPage() {
	const { isSponsor } = useSponsor();
	const keys: Record<BookProvider, string | null | undefined> = {
		tb: useTorBoxAccessToken(),
		pm: usePremiumizeCredential(),
		ad: useAllDebridApiKey(),
	};
	const [query, setQuery] = useState('');
	const [searched, setSearched] = useState('');
	const [results, setResults] = useState<BookResult[]>([]);
	const [hasMore, setHasMore] = useState(false);
	const [page, setPage] = useState(0);
	const [loading, setLoading] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);

	async function runSearch(q: string, nextPage: number) {
		setLoading(true);
		try {
			const res = await fetch(
				`/api/books/search?q=${encodeURIComponent(q)}&page=${nextPage}`,
				{
					headers: sponsorHeaders(),
				}
			);
			const body = await res.json();
			if (!res.ok) throw new Error(body.error || 'Search failed');
			setResults(nextPage === 0 ? body.results : [...results, ...body.results]);
			setHasMore(body.hasMore);
			setPage(nextPage);
			setSearched(q);
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setLoading(false);
		}
	}

	function onSubmit(e: FormEvent) {
		e.preventDefault();
		const q = query.trim();
		if (q) runSearch(q, 0);
	}

	async function download(book: BookResult, provider: BookProvider) {
		const key = keys[provider];
		if (!key) return;
		const id = `${book.id}:${provider}`;
		setBusy(id);
		try {
			const ask = (stream: boolean) =>
				fetch('/api/books/download', {
					method: 'POST',
					headers: {
						...sponsorHeaders(),
						Authorization: `Bearer ${key}`,
						'Content-Type': 'application/json',
					},
					body: JSON.stringify({ id: book.id, provider, stream }),
				});
			const res = await ask(false);
			const body = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(body.error || `Download failed (${res.status})`);
			if (body.kind === 'direct') {
				window.location.assign(body.url);
				return;
			}
			try {
				saveBlob(await fetchRanges(body.ranges), body.filename);
			} catch {
				// The service's CDN would not answer this browser directly: let DMM read it.
				const streamed = await ask(true);
				if (!streamed.ok) {
					const err = await streamed.json().catch(() => ({}));
					throw new Error(err.error || `Download failed (${streamed.status})`);
				}
				saveBlob(
					await streamed.blob(),
					filenameOf(streamed.headers.get('content-disposition'))
				);
			}
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setBusy(null);
		}
	}

	const linked = (Object.keys(keys) as BookProvider[]).filter((p) => keys[p]);

	return (
		<div className="mx-auto flex min-h-screen max-w-4xl flex-col gap-4 bg-gray-900 px-4 py-6 text-gray-100">
			<Head>
				<title>Debrid Media Manager - Books</title>
			</Head>
			<Toaster position={toasterPosition()} />
			<BackToDashboard />
			<h1 className="flex items-center gap-2 text-xl font-bold">
				<BookOpen className="h-5 w-5 text-rose-400" /> Books
			</h1>
			{!isSponsor && <SponsorStrip sponsorRef="books" />}
			{isSponsor && linked.length === 0 && (
				<p className="rounded border border-gray-700 bg-gray-800/60 px-3 py-2 text-sm text-gray-300">
					Books download through your own TorBox, Premiumize or AllDebrid account. Log in
					to one of them to get the download buttons.
				</p>
			)}
			<form onSubmit={onSubmit} className="flex gap-2">
				<input
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					placeholder="Title, author or DOI"
					className="flex-1 rounded border border-gray-600 bg-gray-800 px-3 py-1.5 text-sm focus:border-rose-400 focus:outline-none"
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
			{searched && !loading && results.length === 0 && (
				<p className="text-sm text-gray-400">Nothing found for &ldquo;{searched}&rdquo;.</p>
			)}
			<ul className="flex flex-col gap-2" data-testid="books-results">
				{results.map((book) => (
					<li
						key={book.id}
						className="rounded border border-gray-700 bg-gray-800/60 px-3 py-2"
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
							{book.providers.map((p) => {
								const id = `${book.id}:${p}`;
								return (
									<button
										key={p}
										type="button"
										disabled={!keys[p] || busy !== null}
										title={
											keys[p]
												? `Download from your ${PROVIDER_LABEL[p]}`
												: `Log in to ${PROVIDER_LABEL[p]} first`
										}
										onClick={() => download(book, p)}
										className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs disabled:opacity-40 ${PROVIDER_STYLE[p]}`}
									>
										{busy === id ? (
											<Loader2 className="h-3 w-3 animate-spin" />
										) : (
											<Download className="h-3 w-3" />
										)}
										{PROVIDER_LABEL[p]}
									</button>
								);
							})}
						</div>
					</li>
				))}
			</ul>
			{hasMore && (
				<button
					type="button"
					onClick={() => runSearch(searched, page + 1)}
					disabled={loading}
					className="self-center rounded border border-gray-600 px-3 py-1 text-sm text-gray-300 hover:bg-gray-800"
				>
					More
				</button>
			)}
		</div>
	);
}
