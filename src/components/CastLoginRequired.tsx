import { PageHeader } from '@/components/PageHeader';
import { AlertTriangle } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';

// Each provider's Stremio index page shows this card, in these colours, when
// its credential is missing. The manage pages used to show "loading..."
// forever instead, since a key that is absent from localStorage never arrives.
const STYLES = {
	realdebrid: {
		card: 'border-red-500 bg-red-900/20',
		accent: 'text-red-400',
		button: 'border-green-500 bg-green-800/30 text-green-100 hover:bg-green-700/50',
	},
	alldebrid: {
		card: 'border-red-500 bg-red-900/20',
		accent: 'text-red-400',
		button: 'border-yellow-500 bg-yellow-800/30 text-yellow-100 hover:bg-yellow-700/50',
	},
	torbox: {
		card: 'border-red-500 bg-red-900/20',
		accent: 'text-red-400',
		button: 'border-purple-500 bg-purple-800/30 text-purple-100 hover:bg-purple-700/50',
	},
	premiumize: {
		card: 'border-red-500 bg-red-900/20',
		accent: 'text-red-400',
		button: 'border-red-500 bg-red-800/30 text-red-100 hover:bg-red-700/50',
	},
	offcloud: {
		card: 'border-orange-500 bg-orange-900/20',
		accent: 'text-orange-400',
		button: 'border-orange-500 bg-orange-800/30 text-orange-100 hover:bg-orange-700/50',
	},
	debridlink: {
		card: 'border-sky-500 bg-sky-900/20',
		accent: 'text-sky-400',
		button: 'border-sky-500 bg-sky-800/30 text-sky-100 hover:bg-sky-700/50',
	},
	easynews: {
		card: 'border-blue-500 bg-blue-900/20',
		accent: 'text-blue-400',
		button: 'border-blue-500 bg-blue-800/30 text-blue-100 hover:bg-blue-700/50',
	},
} as const;

// Easynews returns to Cast through the account panel in Settings.
const LOGIN_PATHS: Partial<Record<keyof typeof STYLES, string>> = { easynews: '/settings' };

export type CastProvider = keyof typeof STYLES;

export function CastLoginRequired({
	provider,
	name,
	returnPath,
	title,
}: {
	provider: CastProvider;
	name: string;
	returnPath: string;
	title: string;
}) {
	return (
		<CastLoginCard
			name={name}
			title={title}
			href={`${LOGIN_PATHS[provider] ?? `/${provider}/login`}?redirect=${encodeURIComponent(returnPath)}`}
			style={STYLES[provider]}
			description={`You must be logged in with ${name} to manage your casted links.`}
		/>
	);
}

export function CastLoginCard({
	name,
	title,
	href,
	style,
	description,
}: {
	name: string;
	title: string;
	href: string;
	style: { card: string; accent: string; button: string };
	description: string;
}) {
	return (
		<main className="dmm-page flex flex-col items-center justify-center">
			<Head>
				<title>{title}</title>
			</Head>
			<div className={`w-full max-w-md rounded-lg border p-3 sm:p-4 ${style.card}`}>
				<PageHeader title={`${name} Required`} />
				<p className="my-3 flex items-start gap-2 text-sm text-gray-200">
					<AlertTriangle
						className={`h-5 w-5 shrink-0 ${style.accent}`}
						aria-hidden="true"
					/>
					{description}
				</p>
				<Link
					href={href}
					className={`haptic-sm block rounded border px-3 py-2 text-center text-sm font-medium transition-colors ${style.button}`}
				>
					Login with {name}
				</Link>
			</div>
		</main>
	);
}
