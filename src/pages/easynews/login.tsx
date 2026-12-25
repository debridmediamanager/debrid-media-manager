import { EasynewsAccountPanel } from '@/components/EasynewsAccountPanel';
import { LoginLayout } from '@/components/LoginLayout';
import useLocalStorage from '@/hooks/localStorage';
import type { EasynewsCredentials } from '@/services/easynews';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useEffect } from 'react';

/**
 * Login with Easynews alone, for someone with no debrid account. The panel
 * checks the login with Easynews and turns on guest mode, which opens search
 * and DMM Cast for Easynews; once the login is stored, this page sends them home.
 */
export default function EasynewsLoginPage() {
	const router = useRouter();
	const [account] = useLocalStorage<EasynewsCredentials>('en:account');

	useEffect(() => {
		if (account) router.replace('/');
	}, [account, router]);

	return (
		<>
			<Head>
				<title>Debrid Media Manager - Easynews login</title>
			</Head>
			<LoginLayout title="Log in with Easynews">
				<EasynewsAccountPanel />
			</LoginLayout>
		</>
	);
}
