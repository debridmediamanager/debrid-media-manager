import { PageHeader } from '@/components/PageHeader';
import { SettingsSection } from '@/components/SettingsSection';
import { toasterPosition } from '@/utils/toastOptions';
import { withAuth } from '@/utils/withAuth';
import Head from 'next/head';
import { Toaster } from 'react-hot-toast';

function SettingsPage() {
	return (
		<div className="dmm-page flex flex-col items-center">
			<Head>
				<title>Debrid Media Manager - Settings</title>
				<meta name="robots" content="noindex, nofollow" />
			</Head>
			<Toaster position={toasterPosition()} />
			{/* Two columns of groups from 1024px, so the container widens there. */}
			<div className="flex w-full max-w-md flex-col gap-4 lg:max-w-4xl">
				<PageHeader title="Settings" />
				<SettingsSection />
			</div>
		</div>
	);
}

export default withAuth(SettingsPage);
