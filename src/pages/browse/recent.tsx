import { PageHeader } from '@/components/PageHeader';
import Poster from '@/components/poster';
import { useCachedList } from '@/hooks/useCachedList';
import { toasterPosition } from '@/utils/toastOptions';
import { withAuth } from '@/utils/withAuth';
import getConfig from 'next/config';
import Head from 'next/head';
import Link from 'next/link';
import { Toaster } from 'react-hot-toast';

function RecentlyUpdated() {
	const { publicRuntimeConfig: config } = getConfig();

	const { data, loading, error } = useCachedList<string[]>('browse:recent', async () => {
		let path = 'api/browse/recent';
		if (config.externalSearchApiHostname) {
			path = encodeURIComponent(path);
		}
		const endpoint = `${config.externalSearchApiHostname || ''}/${path}`;
		const res = await fetch(endpoint);
		return res.json();
	});

	const searchResults = data ?? [];

	return (
		<div className="dmm-page">
			<Head>
				<title>Debrid Media Manager - Recently Updated</title>
			</Head>
			<Toaster position={toasterPosition()} />
			<PageHeader className="mb-3" title="Recently Updated" />
			{loading && searchResults.length === 0 && (
				<div className="mt-4 flex items-center justify-center">
					<div className="h-10 w-10 animate-spin rounded-full border-t-2 border-b-2 border-blue-500"></div>
				</div>
			)}
			{error && (
				<div className="relative mt-4 rounded border border-red-400 bg-red-900 px-4 py-3">
					<strong className="font-bold">Error:</strong>
					<span className="block sm:inline"> {error.message}</span>
				</div>
			)}
			{searchResults.length > 0 && (
				<div className="dmm-poster-grid">
					{searchResults.map((key: string, idx: number) => {
						const match = key.match(/^(movie|tv):(.+)/);
						if (match) {
							const mediaType = match[1] === 'movie' ? 'movie' : 'show';
							const imdbid = match[2];

							return (
								<Link key={idx} href={`/${mediaType}/${imdbid}`} className="">
									<Poster imdbId={imdbid} />
								</Link>
							);
						}
						return null;
					})}
				</div>
			)}
		</div>
	);
}

export default withAuth(RecentlyUpdated);
