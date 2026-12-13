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
import { List } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Toaster } from 'react-hot-toast';

function TraktMyLists() {
	const { token: traktToken } = useTraktAccessToken();
	const [traktUserSlug] = useLocalStorage<string>('trakt:userSlug');
	return (
		<ListPicker
			key={traktToken ? traktUserSlug : null}
			token={traktToken}
			slug={traktUserSlug}
		/>
	);
}

type ListRef = { name: string; owner: string; id: number };

function ListPicker({ token, slug: traktUserSlug }: { token: string | null; slug: string | null }) {
	const router = useRouter();
	const selectedList = typeof router.query.list === 'string' ? router.query.list : '';
	const {
		data: lists = [],
		loading,
		error,
		refetch,
	} = useCachedList(
		token && traktUserSlug ? `trakt:mylists:${traktUserSlug}` : null,
		async () => {
			const [personal, liked] = await Promise.all([
				getUsersPersonalLists(token!, traktUserSlug!),
				getLikedLists(token!, traktUserSlug!),
			]);
			const refs: ListRef[] = [
				...personal.map((list) => ({
					name: list.name,
					owner: traktUserSlug!,
					id: list.ids.trakt,
				})),
				...liked.map(({ list }) => ({
					name: list.name,
					owner: list.user.ids.slug,
					id: list.ids.trakt,
				})),
			];
			const unique = [...new Map(refs.map((ref) => [ref.id, ref])).values()];
			const counts = new Map<string, number>();
			for (const { name } of unique) counts.set(name, (counts.get(name) ?? 0) + 1);
			return unique
				.map((ref) => ({
					...ref,
					label: counts.get(ref.name) === 1 ? ref.name : `${ref.name} (${ref.owner})`,
				}))
				.sort((a, b) => a.label.localeCompare(b.label));
		}
	);
	const selected =
		lists.find((list) => list.label === selectedList) ??
		lists.find((list) => list.name === selectedList);

	return (
		<div className="mx-2 my-1 min-h-screen bg-gray-900">
			<Head>
				<title>Debrid Media Manager - Trakt - {traktUserSlug}&apos;s lists</title>
			</Head>
			<Toaster position={toasterPosition()} />

			<div className="mb-4 flex flex-wrap items-center justify-between gap-2">
				<h1 className="min-w-0 text-xl font-bold [overflow-wrap:anywhere] text-white">
					Trakt - <List className="mr-1 inline-block h-5 w-5 text-green-400" />{' '}
					{traktUserSlug}&apos;s lists
				</h1>
				<Link
					href="/"
					className="shrink-0 rounded border-2 border-cyan-500 bg-cyan-900/30 px-2 py-1 text-sm whitespace-nowrap text-cyan-100 transition-colors hover:bg-cyan-800/50"
				>
					Go Home
				</Link>
			</div>

			<div className="mb-6">
				<select
					aria-label="Trakt list"
					value={selected?.label ?? ''}
					onChange={(e) => {
						const query = { ...router.query };
						if (e.target.value) {
							query.list = e.target.value;
						} else {
							delete query.list;
						}
						void router.replace({ pathname: router.pathname, query }, undefined, {
							shallow: true,
							scroll: false,
						});
					}}
					className="w-full rounded bg-gray-800 p-2 text-white"
				>
					<option value="">Select a list</option>
					{lists.map((list) => (
						<option key={list.id} value={list.label}>
							{list.label}
						</option>
					))}
				</select>
			</div>

			<div className="flex w-full max-w-7xl flex-col items-center gap-6">
				{loading && <p role="status">Loading lists…</p>}
				{error && <ListError message="Could not load your Trakt lists." retry={refetch} />}
				{selected && token && traktUserSlug && (
					<ListContents
						key={selected.id}
						list={selected}
						token={token}
						viewer={traktUserSlug}
					/>
				)}
				{!selected && !loading && !error && (
					<div className="text-center text-white">
						{selectedList
							? 'List unavailable. Select another list.'
							: 'Please select a list to view its contents'}
					</div>
				)}
			</div>
		</div>
	);
}

function ListError({ message, retry }: { message: string; retry: () => void }) {
	return (
		<div role="alert">
			{message}{' '}
			<button type="button" className="p-2 text-cyan-300 underline" onClick={retry}>
				Retry
			</button>
		</div>
	);
}

// Remount per selection so a slow response cannot replace a newer list.
function ListContents({ list, token, viewer }: { list: ListRef; token: string; viewer: string }) {
	const {
		data: selectedItems,
		loading,
		error,
		refetch,
	} = useCachedList(`trakt:items:${viewer}:${list.owner}:${list.id}`, () =>
		fetchListItems(token, list.owner, list.id)
	);
	if (loading) return <p role="status">Loading {list.name}…</p>;
	if (error || !selectedItems)
		return <ListError message="Could not load this list." retry={refetch} />;
	return (
		<div className="w-full">
			<h2 className="mb-4 text-xl font-bold text-white">{list.name}</h2>
			{selectedItems.length === 0 && <p>This list is empty.</p>}
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10">
				{selectedItems.map((item: TraktMediaItem) => {
					const imdbid =
						item.movie?.ids?.imdb || item.show?.ids?.imdb || (item as any).ids?.imdb;
					if (!imdbid) {
						return null;
					}
					const mediaType = item.movie ? 'movie' : 'show';
					const title = item.movie?.title || item.show?.title || (item as any).title;
					return (
						<Link key={imdbid} href={`/${mediaType}/${imdbid}`} className="">
							<Poster imdbId={imdbid} title={title} />
						</Link>
					);
				})}
			</div>
		</div>
	);
}

export default withAuth(TraktMyLists);
