import { animeTypeLabel } from '@/components/AnimeEntryLinks';
import { PageHeader } from '@/components/PageHeader';
import Poster from '@/components/poster';
import { useCachedList } from '@/hooks/useCachedList';
import type { AnimeSearchResult } from '@/services/database/anime';
import { animePagePath } from '@/utils/anidbId';
import { getLocalStorageBoolean } from '@/utils/browserStorage';
import { showTitleOfQuery } from '@/utils/search';
import { toasterPosition } from '@/utils/toastOptions';
import { withAuth } from '@/utils/withAuth';
import getConfig from 'next/config';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useState } from 'react';
import { Toaster } from 'react-hot-toast';
import { SearchResult } from './api/search/title';

function Search() {
	const { publicRuntimeConfig: config } = getConfig();
	const [typedQuery, setTypedQuery] = useState('');
	const router = useRouter();

	const rawQuery = router.query.query;
	const query = typeof rawQuery === 'string' ? rawQuery : '';

	useEffect(() => {
		if (query && typedQuery !== query) setTypedQuery(query);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [query]);

	const { data, loading, error, reset } = useCachedList<SearchResult[]>(
		query ? `search:${query}` : null,
		async () => {
			const titlesOf = async (keyword: string): Promise<SearchResult[]> => {
				let path = `api/search/title?keyword=${encodeURIComponent(keyword)}`;
				if (config.externalSearchApiHostname) {
					path = encodeURIComponent(path);
				}
				const endpoint = `${config.externalSearchApiHostname || ''}/${path}`;
				const res = await fetch(endpoint);
				const body = await res.json();
				if (body.errorMessage) throw new Error(body.errorMessage);
				// a refusal (429 past 90 searches a minute) is no empty result
				if (!res.ok) throw new Error(`Search answered ${res.status}`);
				return body.results ?? [];
			};
			try {
				const results = await titlesOf(query);
				if (results.length > 0) return results;
				const show = showTitleOfQuery(query);
				return show ? await titlesOf(show) : results;
			} catch (err) {
				console.error('[Search] fetchData failed', { query, error: err });
				throw err;
			}
		}
	);

	const searchResults = data ?? [];

	// AniDB entries matching the query, each its own anime page. A season or
	// OVA with no IMDb id of its own is reachable only this way. A row with no
	// AniDB id (`anime:mal-N`) has its page at `/anime/mal-N`.
	const [hideAnime] = useState(() => getLocalStorageBoolean('settings:hideAnime', false));
	const { data: animeData, loading: animeLoading } = useCachedList<AnimeSearchResult[]>(
		query && !hideAnime ? `animesearch:${query}` : null,
		async () => {
			const res = await fetch(`/api/search/anime?keyword=${encodeURIComponent(query)}`);
			if (!res.ok) return [];
			const body = await res.json();
			return Array.isArray(body?.results) ? body.results : [];
		}
	);
	const animeResults = (animeData ?? []).filter((r) => animePagePath(r.id) !== null);
	const errorMessage = error
		? error.message.includes('Failed to fetch search results')
			? error.message
			: 'Failed to fetch search results; try again soon.'
		: '';

	const handleSubmit = useCallback(
		(e?: React.FormEvent<HTMLFormElement>) => {
			if (e) e.preventDefault();
			if (!typedQuery) return;
			reset();
			if (/(tt\d{7,})/.test(typedQuery)) {
				const imdbid = typedQuery.match(/(tt\d{7,})/)?.[1];
				router.push(`/x/${imdbid}/`);
				return;
			}
			router.push({
				query: { query: typedQuery },
			});
		},
		[router, typedQuery, reset]
	);

	return (
		<div className="dmm-page">
			<Head>
				<title>{`Debrid Media Manager - Search: ${query}`}</title>
			</Head>
			<Toaster position={toasterPosition()} />
			<PageHeader className="mb-3" title="Search" />
			{/* Main content */}
			<div className="w-full">
				{/* Search form - keep reasonable width for usability */}
				<div className="max-w-3xl">
					<form onSubmit={handleSubmit}>
						<div className="mb-3 flex items-stretch gap-2">
							<input
								className="dmm-search-field"
								type="text"
								id="query"
								aria-label="Search titles"
								placeholder="e.g. breaking bad show, tt1234567, etc."
								value={typedQuery}
								onChange={(e) => setTypedQuery(e.target.value)}
							/>
							<button className="haptic-sm dmm-search-action" type="submit">
								Search
							</button>
						</div>
					</form>
				</div>
				{/* Display loading indicator */}
				{loading && searchResults.length === 0 && (
					<div className="mt-4 flex items-center justify-center">
						<div
							className="h-10 w-10 animate-spin rounded-full border-t-2 border-b-2 border-blue-500"
							data-testid="loading-spinner"
						></div>
					</div>
				)}
				{/* Display error message */}
				{errorMessage && (
					<div className="relative mt-4 max-w-3xl rounded border border-red-400 bg-red-900 px-4 py-3">
						<strong className="font-bold">Error:</strong>
						<span className="block sm:inline"> {errorMessage}</span>
					</div>
				)}
				{/* Update search results display */}
				{searchResults.length > 0 && (
					<>
						<div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
							{searchResults.map((result: SearchResult) => (
								<Link
									key={result.imdbid}
									className="haptic flex flex-col items-center justify-start gap-1 rounded border-2 border-cyan-500 bg-cyan-900/30 p-1.5 text-cyan-100 transition-colors hover:bg-cyan-800/50"
									href={
										result.type === 'movie'
											? `/movie/${result.imdbid}`
											: `/show/${result.imdbid}`
									}
								>
									<Poster imdbId={result.imdbid} title={result.title} />
									<h3
										className="line-clamp-2 text-center text-sm font-bold [overflow-wrap:anywhere] text-slate-300"
										title={result.title}
									>
										{result.title}
									</h3>
									<div className="text-xs text-gray-400">{result.year}</div>
								</Link>
							))}
						</div>
					</>
				)}
				{animeResults.length > 0 && (
					<div data-testid="anime-search-results">
						<h2 className="my-4 text-lg font-semibold [overflow-wrap:anywhere]">
							Anime entries for <span className="text-yellow-500">{query}</span>
						</h2>
						<div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
							{animeResults.map((result) => {
								const type = animeTypeLabel(result.type);
								return (
									<Link
										key={result.id}
										className="haptic flex flex-col items-center justify-start gap-1 rounded border-2 border-fuchsia-500 bg-fuchsia-900/30 p-1.5 text-fuchsia-100 transition-colors hover:bg-fuchsia-800/50"
										href={animePagePath(result.id)!}
									>
										{/* oxlint-disable-next-line nextjs/no-img-element */}
										<img
											src={result.poster_url}
											alt={`${result.title} poster`}
											loading="lazy"
											className="aspect-[2/3] w-full rounded object-cover"
											// A third of the old Kitsu posters are gone from both of
											// Kitsu's hosts; keep the card's shape, not the alt text.
											onError={(e) => {
												e.currentTarget.style.visibility = 'hidden';
											}}
										/>
										<h3
											className="line-clamp-2 text-center text-sm font-bold [overflow-wrap:anywhere] text-slate-300"
											title={result.title}
										>
											{result.title}
										</h3>
										{type && (
											<div className="text-xs text-fuchsia-300">{type}</div>
										)}
									</Link>
								);
							})}
						</div>
					</div>
				)}
				{/* No results found message */}
				{!loading &&
					!animeLoading &&
					searchResults.length === 0 &&
					animeResults.length === 0 &&
					query && (
						<h2 className="my-4 text-lg font-semibold [overflow-wrap:anywhere]">
							No results found for &quot;{query}&quot;
						</h2>
					)}
			</div>
		</div>
	);
}

export default withAuth(Search);
