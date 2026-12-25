import { accountAction, loginAction, loginField, LoginLayout } from '@/components/LoginLayout';
import { SavedAccountsPicker } from '@/components/SavedAccountsPicker';
import useLocalStorage from '@/hooks/localStorage';
import { getUserData } from '@/services/torbox';
import { getSafeRedirectPath } from '@/utils/router';
import { FREE_PLAN, FREE_TORBOX_PLAN_MESSAGE } from '@/utils/torboxPlan';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useState } from 'react';

export default function TorboxLoginPage() {
	const router = useRouter();
	const [, setApiKey] = useLocalStorage<string>('tb:apiKey');
	const [inputApiKey, setInputApiKey] = useState('');
	const [error, setError] = useState('');

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError('');
		console.log('[TorboxLogin] validating api key', {
			redirect: router.query.redirect,
		});
		try {
			// Verify the API key works by attempting to get user info
			const userData = await getUserData(inputApiKey);
			console.log('[TorboxLogin] user data received', {
				success: userData?.success ?? false,
			});
			// /user/me answers a free plan, but the library and every action after it are refused
			if (userData?.data?.plan === FREE_PLAN) {
				setError(FREE_TORBOX_PLAN_MESSAGE);
				return;
			}

			// If successful, save the API key
			setApiKey(inputApiKey);
			const redirectPath = getSafeRedirectPath(router.query.redirect, '/');
			console.log('[TorboxLogin] redirecting after login', { redirectPath });
			await router.replace(redirectPath);
		} catch (err: any) {
			console.error(
				'Failed to validate API key:',
				err instanceof Error ? err.message : 'Unknown error'
			);
			console.error('[TorboxLogin] validation failed', err);
			setError(
				`API Error: ${err.response?.data?.message || err.message || 'Could not validate API key'}. Status: ${err.response?.status || 'unknown'}`
			);
		}
	};

	const handleGetApiKey = () => {
		console.log('[TorboxLogin] opening torbox settings for api key');
		window.open('https://torbox.app/settings', '_blank');
	};

	return (
		<>
			<Head>
				<title>Debrid Media Manager - Torbox Login</title>
			</Head>
			<LoginLayout title="Connect Torbox" error={error}>
				<SavedAccountsPicker
					prefix="tb:"
					current={null}
					afterSwitch={() =>
						window.location.assign(getSafeRedirectPath(router.query.redirect, '/'))
					}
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
							placeholder="Enter your Torbox API key"
							required
						/>
					</div>
					<div className="sibling-space-y-2 flex flex-col">
						<button type="submit" className={loginAction('tb')}>
							Save API Key
						</button>
						<button
							type="button"
							onClick={handleGetApiKey}
							className={accountAction('tb')}
						>
							Get API Key from Torbox
						</button>
					</div>
				</form>
			</LoginLayout>
		</>
	);
}
