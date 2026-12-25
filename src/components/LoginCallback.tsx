import { Logo } from '@/components/Logo';
import { HomeLink } from '@/components/PageHeader';
import Head from 'next/head';

export function LoginCallback({ service, error }: { service: string; error: string }) {
	return (
		<main className="dmm-page flex flex-col items-center justify-center gap-3 text-center">
			<Head>
				<title>{`Debrid Media Manager - ${error ? service + ' sign-in failed' : 'Connecting ' + service}`}</title>
			</Head>
			<Logo className="h-11 w-11" />
			{error ? (
				<>
					<h1 className="text-xl font-bold text-white">{service} sign-in failed</h1>
					<p
						role="alert"
						className="max-w-md text-sm [overflow-wrap:anywhere] text-red-300"
					>
						{error}
					</p>
					<HomeLink />
				</>
			) : (
				<h1 className="text-xl font-bold text-white">
					<span role="status">Signing in to {service}…</span>
				</h1>
			)}
		</main>
	);
}
