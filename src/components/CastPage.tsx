import { CastLoginCard } from '@/components/CastLoginRequired';
import { CastSettingsPanel } from '@/components/CastSettingsPanel';
import { HomeLink, PageHeader } from '@/components/PageHeader';
import { AlertTriangle, Cast, ClipboardList, EyeOff, Globe, Wand2 } from 'lucide-react';
import Head from 'next/head';
import Image from 'next/image';
import Link from 'next/link';
import { ComponentProps, ReactNode, useEffect, useState } from 'react';

// Tailwind classes stay complete literals in each provider's config so the
// build can see them.
export interface CastPageConfig {
	name: string;
	service: ComponentProps<typeof CastSettingsPanel>['service'];
	accentColor: ComponentProps<typeof CastSettingsPanel>['accentColor'];
	apiPrefix: string;
	castPath: string;
	loginPath: string;
	logo: string;
	hasCredentials: () => boolean;
	theme: {
		heading: string;
		icon: string;
		button: string;
		buttonText: string;
		alert: string;
		alertBox: string;
	};
	notice?: ReactNode;
}

function CastLoading({ config }: { config: CastPageConfig }) {
	const [delayed, setDelayed] = useState(false);

	// Provider hooks can finish without a token after a transient error. A late
	// token still opens the installer, and only the user can retry enrollment.
	useEffect(() => {
		const timer = window.setTimeout(() => setDelayed(true), 8000);
		return () => window.clearTimeout(timer);
	}, []);

	return (
		<main className="dmm-page flex flex-col items-center justify-center text-center">
			<h1 role="status" className="text-xl font-bold text-white">
				{delayed
					? `DMM Cast for ${config.name} isn’t ready yet.`
					: 'Debrid Media Manager is loading...'}
			</h1>
			{delayed && (
				<div className="mt-4 flex flex-wrap items-center justify-center gap-4">
					<button
						type="button"
						className={`rounded border-2 px-4 py-2 ${config.theme.button} ${config.theme.buttonText}`}
						onClick={() => window.location.reload()}
					>
						Try again
					</button>
					<HomeLink />
				</div>
			)}
		</main>
	);
}

export function CastPage({
	config,
	dmmCastToken,
}: {
	config: CastPageConfig;
	dmmCastToken: string | null | undefined;
}) {
	const { name, theme } = config;
	const [hasCredentials] = useState(() =>
		typeof window !== 'undefined' ? config.hasCredentials() : false
	);
	const title = `DMM Cast for ${name} - Stremio`;

	if (!hasCredentials) {
		return (
			<CastLoginCard
				name={name}
				title={title}
				href={`${config.loginPath}?redirect=${encodeURIComponent(config.castPath)}`}
				style={{
					card: theme.alertBox,
					accent: theme.alert,
					button: `${theme.button} ${theme.buttonText}`,
				}}
				description={`You must be logged in with ${name} to use the Stremio Cast feature.`}
			/>
		);
	}

	if (!dmmCastToken) return <CastLoading config={config} />;

	const manifest = `${window.location.origin}/api/${config.apiPrefix}/${dmmCastToken}`;
	const stremioManifest = manifest.replace(/^https?:\/\//, 'stremio://');
	// Real-Debrid's hook used to hand out a 'default' placeholder before the
	// token resolved; it must never become an install link.
	const ready = dmmCastToken !== 'default';

	return (
		<main className="dmm-page mx-auto flex max-w-lg flex-col items-center">
			<Head>
				<title>{title}</title>
			</Head>

			<PageHeader
				title={
					<span className="flex items-center gap-2">
						<Image
							width={32}
							height={32}
							src={config.logo}
							alt=""
							className="shrink-0"
						/>
						<span className={theme.heading}>DMM Cast for {name}</span>
					</span>
				}
			/>
			<div className="mt-3 flex w-full flex-col items-center text-white">
				<strong className="text-center text-sm">Cast from any device to Stremio</strong>

				{ready && (
					<div className="mt-3 mb-3 h-max w-full max-w-md text-center leading-8">
						<Link
							href={`${stremioManifest}/manifest.json`}
							className={`haptic-sm m-1 inline-flex items-center rounded border px-3 py-1 text-sm font-medium text-gray-100 transition-colors ${theme.button}`}
						>
							<Wand2 className={`mr-1 inline-block h-4 w-4 ${theme.icon}`} />
							Install
						</Link>
						<Link
							href={`https://web.stremio.com/#/addons?addon=${encodeURIComponent(
								`${manifest}/manifest.json`
							)}`}
							className={`haptic-sm m-1 inline-flex items-center rounded border px-3 py-1 text-sm font-medium text-gray-100 transition-colors ${theme.button}`}
							target="_blank"
							rel="noopener noreferrer"
						>
							<Globe className="mr-1 inline-block h-4 w-4 text-blue-400" />
							Install (web)
						</Link>
						<div className={`mt-2 text-sm leading-5 ${theme.alert}`}>
							<AlertTriangle className={`mr-1 inline-block h-4 w-4 ${theme.alert}`} />
							Private to your account: never share it. In Stremio, paste it under
							Addons → Add addon.
						</div>
						<code className="mt-2 block w-full rounded bg-gray-800 p-2 text-sm break-all text-gray-300">
							{manifest}/manifest.json
						</code>

						{/* No Catalog Version */}
						<div className="mt-2 flex flex-wrap items-center justify-center border-t border-gray-700 pt-2">
							<span
								className="mr-1 inline-flex items-center text-xs text-gray-400 sm:text-sm"
								title="Hides all catalogs from Stremio home"
							>
								<EyeOff className="mr-1 h-3 w-3" />
								Without catalogs:
							</span>
							<Link
								href={`${stremioManifest}/no-catalog/manifest.json`}
								className="haptic-sm m-0.5 rounded border border-gray-600 bg-gray-800/50 px-2 py-1 text-sm font-medium text-gray-300 transition-colors hover:bg-gray-700/50"
							>
								<Wand2 className="mr-1 inline-block h-3 w-3 text-gray-400" />
								Install
							</Link>
							<Link
								href={`https://web.stremio.com/#/addons?addon=${encodeURIComponent(
									`${manifest}/no-catalog/manifest.json`
								)}`}
								className="haptic-sm m-0.5 rounded border border-gray-600 bg-gray-800/50 px-2 py-1 text-sm font-medium text-gray-300 transition-colors hover:bg-gray-700/50"
								target="_blank"
								rel="noopener noreferrer"
							>
								<Globe className="mr-1 inline-block h-3 w-3 text-gray-400" />
								Install (web)
							</Link>
						</div>
					</div>
				)}

				<p className="max-w-md text-center text-sm text-gray-300">
					Open a movie or show in DMM and press{' '}
					<Cast className={`inline-block h-3 w-3 ${theme.icon}`} /> Cast: Stremio opens on
					it with your stream listed.
				</p>

				<CastSettingsPanel service={config.service} accentColor={config.accentColor} />
				{config.notice}
			</div>

			{ready && (
				<Link
					href={`${config.castPath}/manage`}
					className={`haptic-sm mt-4 rounded border-2 px-4 py-2 text-sm font-medium transition-colors ${theme.button} ${theme.buttonText}`}
				>
					<span className="inline-flex items-center">
						<ClipboardList className="mr-1 h-4 w-4" />
						Manage Casted Links
					</span>
				</Link>
			)}
		</main>
	);
}
