import FollowListButton from '@/components/FollowListButton';
import { HomeLink, PageHeader } from '@/components/PageHeader';
import Poster from '@/components/poster';
import { SimklAuthNotice } from '@/components/SimklAuthNotice';
import { SimklPremiumNotice } from '@/components/SimklPremiumNotice';
import { SimklSourceLink } from '@/components/SimklSourceLink';
import { useSimklAuth } from '@/hooks/auth';
import { useCachedList } from '@/hooks/useCachedList';
import type { SimklList } from '@/services/simkl';
import { SimklError, getSimklList, simklItemHref } from '@/services/simkl';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Toaster } from 'react-hot-toast';

function ListNavigation() {
	return (
		<>
			<Link href="/simkl/mylists" className="dmm-nav-link">
				All lists
			</Link>
			<HomeLink compact />
		</>
	);
}

function SimklListPage() {
	const { cacheKey, user, loading, error, hasAuth } = useSimklAuth();
	const router = useRouter();
	const rawId = router.query.id;
	const listId =
		typeof rawId === 'string' && /^[1-9]\d*$/.test(rawId) ? Number(rawId) : Number.NaN;
	const hasListId = Number.isSafeInteger(listId) && listId > 0;
	if (!router.isReady || loading || !hasListId || !hasAuth || !cacheKey || !user) {
		return (
			<div className="dmm-page">
				<Toaster position="bottom-right" />
				<PageHeader className="mb-3" title="Simkl - list" navigation={<ListNavigation />} />
				{!router.isReady || loading ? (
					<SimklAuthNotice loading />
				) : !hasListId ? (
					<p>Invalid Simkl list ID.</p>
				) : (
					<SimklAuthNotice error={error} />
				)}
			</div>
		);
	}
	return (
		<SimklListContent
			key={`${user.account.id}:${cacheKey}:${listId}`}
			cacheKey={cacheKey}
			userId={user.account.id}
			listId={listId}
		/>
	);
}

function SimklListContent({
	cacheKey,
	userId,
	listId,
}: {
	cacheKey: string;
	userId: number;
	listId: number;
}) {
	const { data, loading, error } = useCachedList<SimklList>(
		`simkl:list:${userId}:${cacheKey}:${listId}`,
		() => getSimklList(listId)
	);

	const items = error ? [] : (data?.items ?? []);
	// Every DMM media page is keyed by IMDb id, so an item Simkl carries no IMDb
	// id for has nowhere to link. Counting them beats dropping them silently:
	// a list that renders eight of its twenty titles otherwise looks broken.
	const linkable = items
		.map((item) => ({ item, href: simklItemHref(item) }))
		.filter((entry): entry is { item: (typeof items)[number]; href: string } => !!entry.href);
	const withoutImdb = items.length - linkable.length;
	const premiumOnly = error instanceof SimklError && error.isPremiumOnly;
	const unauthorized = error instanceof SimklError && error.isUnauthorized;
	const privateList = error instanceof SimklError && error.code === 'private_list';
	const notFound = error instanceof SimklError && error.status === 404;

	return (
		<div className="dmm-page">
			<Head>
				<title>Debrid Media Manager - Simkl - {data?.name ?? 'list'}</title>
			</Head>
			<Toaster position="bottom-right" />

			<PageHeader
				className="mb-3"
				title={<>Simkl - {data?.name ?? 'list'}</>}
				actions={
					data?.user?.id && (
						<FollowListButton
							url={`https://simkl.com/${data.user.id}/list/${data.id}`}
						/>
					)
				}
				navigation={<ListNavigation />}
			/>
			<div className="mb-3">
				<SimklSourceLink />
			</div>

			{premiumOnly && <SimklPremiumNotice />}
			{unauthorized && <SimklAuthNotice error={error} />}
			{privateList && (
				<SimklAuthNotice message="This Simkl list is private. Sign in with an account that has access." />
			)}
			{notFound && <div className="p-3 text-white">This Simkl list was not found.</div>}

			{error && !premiumOnly && !unauthorized && !privateList && !notFound && (
				<div className="rounded border-2 border-red-500 bg-red-900/30 p-3 text-sm text-red-100">
					Simkl did not return this list: {error.message}
				</div>
			)}

			{withoutImdb > 0 && (
				<p className="mb-2 text-xs text-gray-400">
					{withoutImdb} of {items.length} titles have no IMDb id on Simkl and cannot be
					opened here.
				</p>
			)}

			<div className="flex w-full flex-col items-center gap-6">
				{linkable.length > 0 && (
					<div className="dmm-poster-grid">
						{linkable.map(({ item, href }) => {
							const section =
								item.type === 'movie'
									? 'movies'
									: item.type === 'anime'
										? 'anime'
										: 'tv';
							const sourceHref = `https://simkl.com/${section}/${item.ids.simkl_id}/${item.ids.slug ? encodeURIComponent(item.ids.slug) : ''}`;
							return (
								<div
									key={item.ids.simkl_id}
									className="flex min-w-0 flex-col gap-1"
								>
									<Link href={href}>
										<Poster imdbId={item.ids.imdb!} title={item.title} />
									</Link>
									<SimklSourceLink href={sourceHref} label="View on Simkl" />
								</div>
							);
						})}
					</div>
				)}

				{!loading && !error && items.length === 0 && (
					<div className="text-center text-white">This list is empty.</div>
				)}

				{loading && (
					<div className="mt-4 flex items-center justify-center">
						<div className="h-10 w-10 animate-spin rounded-full border-t-2 border-b-2 border-blue-500"></div>
					</div>
				)}
			</div>
		</div>
	);
}

export default SimklListPage;
