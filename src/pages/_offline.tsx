import { Logo } from '@/components/Logo';
import { HomeLink } from '@/components/PageHeader';
import Head from 'next/head';

const OfflinePage = () => (
	<>
		<Head>
			<title>Offline | Debrid Media Manager</title>
		</Head>
		<main className="dmm-page flex flex-col items-center justify-center gap-3 text-center">
			<Logo className="h-11 w-11" />
			<h1 className="text-xl font-bold text-white">Looks like you are offline</h1>
			<p className="max-w-md text-sm text-gray-300">
				Debrid Media Manager needs a connection to sync the latest catalog. When you are
				back online, refresh any page to continue.
			</p>
			<HomeLink />
		</main>
	</>
);

export default OfflinePage;
