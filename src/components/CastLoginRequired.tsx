import { PageHeader } from '@/components/PageHeader';
import type { CastProvider } from '@/utils/castAddonResponses';
import { providerColors } from '@/utils/providerColors';
import { AlertTriangle } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';

// Cast setup and management use the same sign-in destination. Easynews
// returns to Cast through its account panel in Settings.
const LOGIN_PATHS: Record<CastProvider, string> = {
	rd: '/realdebrid/login',
	ad: '/alldebrid/login',
	tb: '/torbox/login',
	pm: '/premiumize/login',
	oc: '/offcloud/login',
	dl: '/debridlink/login',
	en: '/settings',
};

export function CastLoginRequired({
	service,
	name,
	returnPath,
	title,
	description,
}: {
	service: CastProvider;
	name: string;
	returnPath: string;
	title: string;
	description: string;
}) {
	const colors = providerColors[service];
	return (
		<main className="dmm-page flex flex-col items-center justify-center">
			<Head>
				<title>{title}</title>
			</Head>
			<div className={`w-full max-w-md rounded-lg border p-3 sm:p-4 ${colors.panel}`}>
				<PageHeader title={<span className={colors.accent}>{name} Required</span>} />
				<p className="my-3 flex items-start gap-2 text-sm text-gray-200">
					<AlertTriangle className="h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
					{description}
				</p>
				<Link
					href={`${LOGIN_PATHS[service]}?redirect=${encodeURIComponent(returnPath)}`}
					className={`haptic-sm block rounded border px-3 py-2 text-center text-sm font-medium transition-colors ${colors.button}`}
				>
					Login with {name}
				</Link>
			</div>
		</main>
	);
}
