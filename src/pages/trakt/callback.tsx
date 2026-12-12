import useLocalStorage from '@/hooks/localStorage';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';

export default function TraktCallbackPage() {
	const {
		isReady,
		query: { code, error },
		push,
	} = useRouter();
	const [, setRefreshToken] = useLocalStorage<string>('trakt:refreshToken');
	const [, setAccessToken] = useLocalStorage<string>('trakt:accessToken');
	const [errorMessage, setErrorMessage] = useState('');
	const exchanged = useRef(false);

	useEffect(() => {
		// Next hydrates this page before it supplies the query. A code is single use.
		if (!isReady || exchanged.current) return;
		if (error || typeof code !== 'string' || !code.trim()) {
			setErrorMessage(
				error === 'access_denied'
					? 'Trakt sign-in was cancelled.'
					: 'Trakt did not return a valid sign-in code. Please try again.'
			);
			return;
		}
		exchanged.current = true;
		const query = new URLSearchParams({
			code,
			redirect: window.location.origin + '/trakt/callback',
		});
		fetch('/api/trakt/exchange?' + query)
			.then(async (res) => {
				const data = await res.json();
				if (data?.error) {
					setErrorMessage(
						`Error: ${data.error}${data.error_description ? ', ' + data.error_description : ''}`
					);
					return;
				}
				if (
					!res.ok ||
					typeof data?.access_token !== 'string' ||
					!data.access_token ||
					typeof data.refresh_token !== 'string' ||
					!data.refresh_token ||
					!Number.isFinite(data.expires_in) ||
					data.expires_in <= 0
				) {
					setErrorMessage('Trakt did not return a valid session. Please try again.');
					return;
				}
				setAccessToken(data.access_token, data.expires_in);
				setRefreshToken(data.refresh_token);
				return push('/');
			})
			.catch(() => setErrorMessage('Could not complete Trakt sign-in. Please try again.'));
	}, [isReady, code, error, push, setAccessToken, setRefreshToken]);

	return (
		<main className="mx-auto max-w-lg p-6 text-center">
			{errorMessage ? (
				<>
					<p role="alert" className="mb-4">
						{errorMessage}
					</p>
					<Link href="/" className="underline">
						Back to dashboard
					</Link>
				</>
			) : (
				<p role="status">Signing in to Trakt…</p>
			)}
		</main>
	);
}
