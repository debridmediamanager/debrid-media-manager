import Poster from '@/components/poster';
import { useTraktAccessToken } from '@/hooks/auth';
import useLocalStorage from '@/hooks/localStorage';
import { useCachedList } from '@/hooks/useCachedList';
import { TraktCollectionItem, getCollectionMovies, getCollectionShows } from '@/services/trakt';
import { toasterPosition } from '@/utils/toastOptions';
import { withAuth } from '@/utils/withAuth';
import { Archive } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { Toaster } from 'react-hot-toast';

function TraktCollection() {
	const { token: traktToken } = useTraktAccessToken();
	const [traktUserSlug] = useLocalStorage<string>('trakt:userSlug');

	const { data, loading } = useCachedList<TraktCollectionItem[]>(
		traktToken && traktUserSlug ? `trakt:collection:${traktUserSlug}` : null,
		async () => {
			const movies = await getCollectionMovies(traktToken!);
			const shows = await getCollectionShows(traktToken!);
			return [...movies, ...shows].sort(
				(a, b) =>
					new Date(b.last_collected_at).getTime() -
					new Date(a.last_collected_at).getTime()
			);
		}
	);

	const collectionItems = data ?? [];

	return (
		<div className="mx-2 my-1 min-h-screen bg-gray-900">
			<Head>
				<title>Debrid Media Manager - Trakt - {traktUserSlug}&apos;s Collection</title>
			</Head>
			<Toaster position={toasterPosition()} />

			<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
				<h1 className="min-w-0 text-xl font-bold [overflow-wrap:anywhere] text-white">
					Trakt - <Archive className="mr-1 inline-block h-5 w-5 text-blue-400" />{' '}
					{traktUserSlug}&apos;s Collection
				</h1>
				<Link
					href="/"
					className="shrink-0 rounded border-2 border-cyan-500 bg-cyan-900/30 px-2 py-1 text-sm whitespace-nowrap text-cyan-100 transition-colors hover:bg-cyan-800/50"
				>
					Go Home
				</Link>
			</div>

			<div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10">
				{collectionItems.map((item: TraktCollectionItem) => {
					const imdbid = item.movie?.ids?.imdb || item.show?.ids?.imdb;
					if (!imdbid) {
						return null;
					}
					const mediaType = item.movie ? 'movie' : 'show';
					const title = item.movie?.title || item.show?.title || '';
					return (
						<Link key={imdbid} href={`/${mediaType}/${imdbid}`} className="">
							<Poster imdbId={imdbid} title={title} />
						</Link>
					);
				})}
			</div>

			{loading && (
				<div className="mt-4 flex items-center justify-center">
					<div className="h-10 w-10 animate-spin rounded-full border-t-2 border-b-2 border-blue-500"></div>
				</div>
			)}
		</div>
	);
}

export default withAuth(TraktCollection);
