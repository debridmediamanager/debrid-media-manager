import FollowListButton from '@/components/FollowListButton';
import { HomeLink, PageHeader } from '@/components/PageHeader';
import Poster from '@/components/poster';
import { useTraktAccessToken } from '@/hooks/auth';
import useLocalStorage from '@/hooks/localStorage';
import { useCachedList } from '@/hooks/useCachedList';
import {
	TraktMediaItem,
	fetchListItems,
	getLikedLists,
	getUsersPersonalLists,
} from '@/services/trakt';
import { toasterPosition } from '@/utils/toastOptions';
import { withAuth } from '@/utils/withAuth';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Toaster } from 'react-hot-toast';

function TraktMyLists() {
	const { token: traktToken } = useTraktAccessToken();
	const [traktUserSlug] = useLocalStorage<string>('trakt:userSlug');

	const router = useRouter();
	const listName =
		typeof router.query.listName === 'string' ? decodeURIComponent(router.query.listName) : '';

	// `url` is the list's trakt.tv page, which "Follow with Want" hands to DMM.
	const { data, loading } = useCachedList<{
		items: Record<string, TraktMediaItem[]>;
		url: string | null;
	}>(
		traktToken && traktUserSlug && listName
			? `trakt:mylist:${traktUserSlug}:${listName}`
			: null,
		async () => {
			const [personalLists, likedLists] = await Promise.all([
				getUsersPersonalLists(traktToken!, traktUserSlug!),
				getLikedLists(traktToken!, traktUserSlug!),
			]);

			const personal = personalLists.find((l) => l.name === listName);
			if (personal) {
				const items = await fetchListItems(traktToken!, traktUserSlug!, personal.ids.trakt);
				return {
					items: { [listName]: items },
					url: `https://trakt.tv/users/${traktUserSlug}/lists/${personal.ids.slug}`,
				};
			}

			const liked = likedLists.find((lc) => lc.list.name === listName);
			if (liked) {
				const items = await fetchListItems(
					traktToken!,
					liked.list.user.ids.slug,
					liked.list.ids.trakt
				);
				return {
					items: { [listName]: items },
					url: `https://trakt.tv/users/${liked.list.user.ids.slug}/lists/${liked.list.ids.slug}`,
				};
			}

			return { items: {}, url: null };
		}
	);

	const arrayOfResults = data?.items ?? {};
	const pageTitle = ['Trakt', traktUserSlug, listName || 'Lists'].filter(Boolean).join(' - ');

	return (
		<div className="dmm-page">
			<Head>
				<title>Debrid Media Manager - {pageTitle}</title>
			</Head>
			<Toaster position={toasterPosition()} />

			<PageHeader
				className="mb-3"
				title={pageTitle}
				actions={data?.url && <FollowListButton url={data.url} />}
				navigation={
					<>
						<Link href="/trakt/mylists" className="dmm-nav-link">
							All lists
						</Link>
						<HomeLink compact />
					</>
				}
			/>

			<div className="flex w-full flex-col items-center gap-6">
				{Object.keys(arrayOfResults)
					.sort()
					.map((listName: string) => (
						<div key={listName} className="w-full">
							<div className="dmm-poster-grid">
								{arrayOfResults[listName].map((item: TraktMediaItem) => {
									const imdbid =
										item.movie?.ids?.imdb ||
										item.show?.ids?.imdb ||
										(item as any).ids?.imdb;
									if (!imdbid) {
										return null;
									}
									const mediaType = item.movie ? 'movie' : 'show';
									const title =
										item.movie?.title ||
										item.show?.title ||
										(item as any).title;
									return (
										<Link
											key={imdbid}
											href={`/${mediaType}/${imdbid}`}
											className=""
										>
											<Poster imdbId={imdbid} title={title} />
										</Link>
									);
								})}
							</div>
						</div>
					))}

				{loading && (
					<div className="mt-4 flex items-center justify-center">
						<div className="h-10 w-10 animate-spin rounded-full border-t-2 border-b-2 border-blue-500"></div>
					</div>
				)}
			</div>
		</div>
	);
}

export default withAuth(TraktMyLists);
