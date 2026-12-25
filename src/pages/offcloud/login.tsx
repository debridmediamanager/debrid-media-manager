import { accountAction, loginAction, loginField, LoginLayout } from '@/components/LoginLayout';
import { SavedAccountsPicker } from '@/components/SavedAccountsPicker';
import useLocalStorage from '@/hooks/localStorage';
import { getOffcloudAccountInfo, isOffcloudPremium } from '@/services/offcloud';
import { getSafeRedirectPath } from '@/utils/router';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useState } from 'react';

/**
 * Offcloud has no OAuth of any kind - the key from the account page is the only
 * credential, and it is the whole account (no scoping, no per-app keys). So
 * this page is the paste form alone, with none of the device-code half the
 * Premiumize page carries.
 */
export default function OffcloudLoginPage() {
	const router = useRouter();
	const [, setApiKey] = useLocalStorage<string>('oc:apiKey');
	const [inputApiKey, setInputApiKey] = useState('');
	const [error, setError] = useState('');
	const [checking, setChecking] = useState(false);
	const redirectPath = getSafeRedirectPath(router.query.redirect, '/');

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError('');
		setChecking(true);
		try {
			// Offcloud answers a missing, malformed and revoked key with the same
			// 401 `NOAUTH`, so there is nothing more specific to tell the user
			// than "it did not work".
			const info = await getOffcloudAccountInfo(inputApiKey.trim());
			if (!isOffcloudPremium(info)) {
				setError(
					'That key works, but the account is not premium. Offcloud only serves cached torrents to a premium account.'
				);
				setChecking(false);
				return;
			}
			setApiKey(inputApiKey.trim());
			await router.replace(redirectPath);
		} catch (err: any) {
			setError(
				err?.code === 'NOAUTH'
					? 'Offcloud rejected that key.'
					: `Could not validate API key: ${err?.message || 'unknown error'}`
			);
			setChecking(false);
		}
	};

	return (
		<>
			<Head>
				<title>Debrid Media Manager - Offcloud Login</title>
			</Head>
			<LoginLayout title="Connect Offcloud" error={error}>
				{/* A full load, as the service card's switch does, so nothing loaded before the swap survives it. */}
				<SavedAccountsPicker
					prefix="oc:"
					current={null}
					afterSwitch={() => window.location.assign(redirectPath)}
				/>

				<form onSubmit={handleSubmit} className="sibling-space-y-4">
					<div>
						<label htmlFor="apiKey" className="block text-sm font-medium">
							API Key
						</label>
						<input
							type="text"
							id="apiKey"
							value={inputApiKey}
							onChange={(e) => setInputApiKey(e.target.value)}
							className={loginField}
							placeholder="Enter your Offcloud API key"
							required
						/>
					</div>
					<div className="sibling-space-y-2 flex flex-col">
						<button type="submit" disabled={checking} className={loginAction('oc')}>
							{checking ? 'Checking...' : 'Save API Key'}
						</button>
						<button
							type="button"
							onClick={() => window.open('https://offcloud.com/#/account', '_blank')}
							className={accountAction('oc')}
						>
							Get API Key from Offcloud
						</button>
					</div>
				</form>
				<p className="text-center text-xs text-gray-400">
					Your Offcloud key is stored in this browser only. It is the whole account, so
					treat it like a password: anyone holding it can spend the account.
				</p>
			</LoginLayout>
		</>
	);
}
