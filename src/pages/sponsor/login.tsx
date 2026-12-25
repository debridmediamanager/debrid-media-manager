import { accountAction, loginAction, loginField, LoginLayout } from '@/components/LoginLayout';
import { useSponsor } from '@/hooks/useSponsor';
import { sponsorUrl } from '@/utils/gatekeeper';
import { enableGuestMode } from '@/utils/guestMode';
import { getSafeRedirectPath } from '@/utils/router';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { FormEvent, useState } from 'react';

/**
 * Login with the DMM API key alone, for a sponsor with no debrid account (an
 * NZB-only zurg user, say). The key links the sponsorship exactly as Settings
 * does; guest mode is what opens the site without a debrid login, and it
 * switches itself off the moment a debrid account is connected.
 */
export default function SponsorLoginPage() {
	const router = useRouter();
	const { link } = useSponsor();
	const [apiKey, setApiKey] = useState('');
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		setError('');
		setBusy(true);
		const result = await link(apiKey);
		setBusy(false);
		if (!result.ok) {
			setError(result.error ?? 'Could not verify that key');
			return;
		}
		enableGuestMode();
		await router.replace(getSafeRedirectPath(router.query.redirect, '/'));
	};

	return (
		<>
			<Head>
				<title>Debrid Media Manager - DMM key login</title>
			</Head>
			<LoginLayout title="Log in with your DMM key" error={error}>
				<p className="text-center text-sm text-gray-400">
					For sponsors without a debrid account. Everything a sponsorship opens works from
					this key alone; your library, casting and transfers need a debrid account, which
					you can connect at any time.
				</p>
				<form onSubmit={handleSubmit} className="sibling-space-y-4">
					<div>
						<label htmlFor="apiKey" className="block text-sm font-medium">
							DMM API key
						</label>
						<input
							type="text"
							id="apiKey"
							value={apiKey}
							onChange={(e) => setApiKey(e.target.value)}
							autoComplete="off"
							spellCheck={false}
							className={`${loginField} font-mono`}
							placeholder="64-character DMM API key"
							required
						/>
					</div>
					<div className="sibling-space-y-2 flex flex-col">
						<button
							type="submit"
							disabled={busy || !apiKey.trim()}
							className={loginAction('dmm')}
						>
							{busy ? 'Checking...' : 'Save API Key'}
						</button>
						<a
							href={sponsorUrl('sponsor-login')}
							target="_blank"
							rel="noopener noreferrer"
							className={accountAction('dmm')}
						>
							Get a key by sponsoring on gatekeeper
						</a>
					</div>
				</form>
			</LoginLayout>
		</>
	);
}
