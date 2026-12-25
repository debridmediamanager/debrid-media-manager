import FollowListButton from '@/components/FollowListButton';
import { PageHeader } from '@/components/PageHeader';
import Poster from '@/components/poster';
import { useTraktAccessToken } from '@/hooks/auth';
import useLocalStorage from '@/hooks/localStorage';
import { useCachedList } from '@/hooks/useCachedList';
import { TraktWatchlistItem, getWatchlistMovies, getWatchlistShows } from '@/services/trakt';
import { toasterPosition } from '@/utils/toastOptions';
import { withAuth } from '@/utils/withAuth';
import { Eye } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { Toaster } from 'react-hot-toast';

function TraktWatchlist() {
	const { token: traktToken } = useTraktAccessToken();
	const [traktUserSlug] = useLocalStorage<string>('trakt:userSlug');
	const sectionTitle = traktUserSlug ? `${traktUserSlug}'s Watchlist` : 'Watchlist';

	const { data, loading } = useCachedList<TraktWatchlistItem[]>(
		traktToken && traktUserSlug ? `trakt:watchlist:${traktUserSlug}` : null,
		async () => {
			const movies = await getWatchlistMovies(traktToken!);
			const shows = await getWatchlistShows(traktToken!);
			return [...movies, ...shows].sort((a, b) => a.rank - b.rank);
		}
	);

	const watchlistItems = data ?? [];

	return (
		<div className="dmm-page">
			<Head>
				<title>Debrid Media Manager - Trakt - {sectionTitle}</title>
			</Head>
			<Toaster position={toasterPosition()} />

			<PageHeader
				className="mb-3"
				title={
					<>
						Trakt - <Eye className="mr-1 inline-block h-5 w-5 text-purple-400" />{' '}
						{sectionTitle}
					</>
				}
				actions={
					traktUserSlug && (
						<FollowListButton
							url={`https://trakt.tv/users/${traktUserSlug}/watchlist`}
						/>
					)
				}
			/>

			<div className="dmm-poster-grid">
				{watchlistItems.map((item: TraktWatchlistItem) => {
					const imdbid = item.movie?.ids?.imdb || item.show?.ids?.imdb;
					if (!imdbid) {
						return null;
					}
					const mediaType = item.type;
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

export default withAuth(TraktWatchlist);
