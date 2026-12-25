import { PageHeader } from '@/components/PageHeader';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import type { ReactNode } from 'react';

export const loginField =
	'mt-1 block w-full rounded border border-gray-600 bg-gray-800 px-3 py-2 text-sm text-gray-100 placeholder-gray-400 focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 focus:outline-hidden';
export const loginAction =
	'inline-flex items-center justify-center rounded border border-cyan-500 bg-cyan-900/40 px-2 py-2 text-center text-sm font-medium text-cyan-100 transition-colors hover:bg-cyan-800/60 disabled:opacity-50';
export const accountAction =
	'inline-flex items-center justify-center rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-2 text-center text-sm font-medium text-emerald-100 transition-colors hover:bg-emerald-800/50';

export function LoginLayout({
	title,
	error,
	children,
}: {
	title: string;
	error?: string | null;
	children: ReactNode;
}) {
	// The account picker redirects signed-in visitors home. Give people linking
	// another provider a way back to their own settings or Cast page instead.
	const redirect = useRouter().query?.redirect;
	const cast =
		typeof redirect === 'string' && /^\/stremio(?:-[a-z]+)?(?:\/manage)?$/.test(redirect);
	const back = cast
		? { href: redirect, label: 'Cast' }
		: redirect === '/settings'
			? { href: '/settings', label: 'Settings' }
			: { href: '/start', label: 'All logins' };
	return (
		<main className="dmm-page">
			<div className="mx-auto sibling-space-y-4 w-full max-w-md rounded-lg border border-gray-700 bg-gray-800/30 p-3 [overflow-wrap:anywhere] sm:p-4 tall:mt-[8vh]">
				<PageHeader
					title={title}
					navigation={
						<Link href={back.href} className="dmm-nav-link">
							<ArrowLeft className="h-4 w-4" aria-hidden="true" />
							{back.label}
						</Link>
					}
				/>
				{error && (
					<p role="alert" className="text-center text-sm text-red-300">
						{error}
					</p>
				)}
				{children}
			</div>
		</main>
	);
}
