import { BrowseSection } from '@/components/BrowseSection';
import { CommunityLinks, InfoSection } from '@/components/InfoSection';
import { Logo } from '@/components/Logo';
import { MainActions } from '@/components/MainActions';
import { SearchBar } from '@/components/SearchBar';
import { ServiceCard } from '@/components/ServiceCard';
import { SimklSection } from '@/components/SimklSection';
import { SiteLinks } from '@/components/SiteLinks';
import { TraktSection } from '@/components/TraktSection';
import { WantedUnreadBanner } from '@/components/WantedUnreadBanner';
import { ZurgBanner } from '@/components/ZurgBanner';
import { useAllDebridCastToken } from '@/hooks/allDebridCastToken';
import { useCurrentUser, useDebridLogin } from '@/hooks/auth';
import { useCastToken } from '@/hooks/castToken';
import useLocalStorage from '@/hooks/localStorage';
import { useTorBoxCastToken } from '@/hooks/torboxCastToken';
import { useSponsor } from '@/hooks/useSponsor';
import { getTerms } from '@/utils/browseTerms';
import { useGuestMode } from '@/utils/guestMode';
import { handleLogout } from '@/utils/logout';
import { checkPremiumStatus } from '@/utils/premiumCheck';
import { providerColors } from '@/utils/providerColors';
import { beginSimklLogin } from '@/utils/simklLogin';
import { HOME_STRUCTURED_DATA, HOME_TITLE, SITE_URL } from '@/utils/siteMeta';
import { genericToastOptions, toasterPosition } from '@/utils/toastOptions';
import { withAuth } from '@/utils/withAuth';
import { FileCode, Settings } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Fragment, useEffect, useState } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import StartPage from './start';

const PROFILE_WAIT_MS = 5000;

/** The sponsor features fold's last open/closed choice in this browser. */
export const SPONSOR_FEATURES_OPEN_KEY = 'dmm:sponsorFeaturesOpen';

// Indexers first, torrent before Usenet as everywhere else in DMM, then the
// media server tools, then the wanted list zurg fetches, then the MCP server.
const sponsorLinks = [
	{
		href: '/torznab',
		label: 'Torrent Indexer',
		description: "DMM's library as a Torznab indexer, for sponsors",
		color: 'border-teal-500 bg-teal-900/30 text-teal-100 hover:bg-teal-800/50',
	},
	{
		href: '/newznab',
		label: 'Usenet Indexer',
		description: 'Prowlarr-compatible endpoint for sponsors',
		color: 'border-violet-500 bg-violet-900/30 text-violet-100 hover:bg-violet-800/50',
	},
	{
		href: '/jellyfin',
		label: 'Jellyfin plugins',
		description: 'Your library in Jellyfin, for sponsors',
		color: 'border-fuchsia-500 bg-fuchsia-900/30 text-fuchsia-100 hover:bg-fuchsia-800/50',
		needsDebrid: true,
	},
	{
		href: '/emby',
		label: 'Emby plugins',
		description: 'Your library in Emby, for sponsors',
		color: 'border-emerald-500 bg-emerald-900/30 text-emerald-100 hover:bg-emerald-800/50',
		needsDebrid: true,
	},
	{
		href: '/books',
		label: 'Books',
		description: 'Books cached on your TorBox or Premiumize, for sponsors',
		color: 'border-rose-500 bg-rose-900/30 text-rose-100 hover:bg-rose-800/50',
	},
	{
		href: '/wanted',
		label: 'Wanted list',
		description: 'Titles your zurg fetches, for sponsors',
		color: 'border-amber-500 bg-amber-900/30 text-amber-100 hover:bg-amber-800/50',
	},
	{
		href: '/mcp',
		label: 'AI assistants (MCP)',
		description: 'Claude and other assistants search and manage your library, for sponsors',
		color: 'border-cyan-500 bg-cyan-900/30 text-cyan-100 hover:bg-cyan-800/50',
	},
];

function IndexPage() {
	const router = useRouter();
	const { isSponsor } = useSponsor();
	const [sponsorFeaturesChoice, setSponsorFeaturesChoice] =
		useLocalStorage<boolean>(SPONSOR_FEATURES_OPEN_KEY);
	const sponsorFeaturesOpen = sponsorFeaturesChoice ?? isSponsor;
	const [enAccount] = useLocalStorage<{ username?: string }>('en:account');
	const {
		rdUser,
		adUser,
		tbUser,
		pmUser,
		ocUser,
		dlUser,
		ptUser,
		rdError,
		adError,
		tbError,
		pmError,
		ocError,
		dlError,
		ptError,
		traktUser,
		traktError,
		simklUser,
		simklError,
		hasRDAuth,
		hasADAuth,
		hasTBAuth,
		hasPMAuth,
		hasOCAuth,
		hasDLAuth,
		hasPTAuth,
		hasTraktAuth,
		hasSimklAuth,
		isLoading,
	} = useCurrentUser();
	const {
		loginWithRealDebrid,
		loginWithAllDebrid,
		loginWithTorbox,
		loginWithPremiumize,
		loginWithOffcloud,
		loginWithDebridLink,
		loginWithPutio,
	} = useDebridLogin();
	const isGuest = useGuestMode();
	const [browseTerms] = useState(getTerms(2));

	// A provider has settled once it has answered - either a profile or an
	// error. The page used to wait for every configured provider to *succeed*,
	// which made a failed provider indistinguishable from one still in flight;
	// since nothing retries, that wait never ended and the page sat on
	// "Debrid Media Manager is loading..." for good.
	const servicesSettled =
		(!hasRDAuth || !!rdUser || !!rdError) &&
		(!hasADAuth || !!adUser || !!adError) &&
		(!hasTBAuth || !!tbUser || !!tbError) &&
		(!hasPMAuth || !!pmUser || !!pmError) &&
		(!hasOCAuth || !!ocUser || !!ocError) &&
		(!hasDLAuth || !!dlUser || !!dlError) &&
		(!hasPTAuth || !!ptUser || !!ptError) &&
		(!hasTraktAuth || !!traktUser || !!traktError) &&
		(!hasSimklAuth || !!simklUser || !!simklError);

	// Settling still depends on a promise resolving, and a provider can park one
	// for minutes - TorBox answers a 429 by pausing every one of its calls for
	// five. Bound the wait: a profile that never arrives degrades to that one
	// service looking disconnected, which beats a page that never appears.
	const [profileWaitElapsed, setProfileWaitElapsed] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setProfileWaitElapsed(true), PROFILE_WAIT_MS);
		return () => clearTimeout(timer);
	}, []);

	// Each resyncs an existing cast profile, so settings that failed to reach the
	// server heal on any visit. None enrols: a profile keeps the member's key on our
	// server, so only the DMM Cast pages and /kodi create one.
	useCastToken();
	useAllDebridCastToken();
	useTorBoxCastToken();

	// Loading state tracking
	useEffect(() => {
		// Loading state managed by auth system
	}, [isLoading]);

	useEffect(() => {
		if (typeof window !== 'undefined') {
			(window as any).registerMagnetHandler = () => {
				if ('registerProtocolHandler' in navigator) {
					try {
						navigator.registerProtocolHandler(
							'magnet',
							`${window.location.origin}/library?addMagnet=%s`
						);
					} catch (error) {
						console.error('Error registering protocol handler:', error);
					}
				}
			};
		}
	}, []);

	useEffect(() => {
		// Every one of these points at the provider's own card, because that is
		// the only place sign-in and a single-provider logout exist. The two
		// destinations previously offered both dead-ended: Settings holds
		// playback and cast preferences and cannot show, replace or clear a
		// credential, and "clear site data" drops all seven accounts to fix one.
		//
		// Real-Debrid, Debrid-Link and put.io drop their own keys on a rejected
		// credential (`clearRdKeys` / `clearDlKeys` / `clearPtKeys`, then setting
		// error to null), so those three only ever reach here on a transient failure and
		// Retry really is their answer. The other five park on the card until
		// the user acts, which is the case this whole flow was built for.
		if (rdError) {
			toast.error('Real-Debrid load failed. Use the Real-Debrid card below.');
		}
		if (adError) {
			toast.error('AllDebrid fetch failed. Use the AllDebrid card below.');
		}
		if (tbError) {
			toast.error('Torbox profile failed. Use the Torbox card below.');
		}
		if (pmError) {
			toast.error('Premiumize profile failed. Use the Premiumize card below.');
		}
		if (ocError) {
			toast.error('Offcloud profile failed. Use the Offcloud card below.');
		}
		if (dlError) {
			toast.error('Debrid-Link profile failed. Use the Debrid-Link card below.');
		}
		if (ptError) {
			toast.error('put.io profile failed. Use the put.io card below.');
		}
		if (traktError) {
			toast.error('Trakt profile fetch failed. Use the Trakt card below.');
		}
		if (simklError) {
			toast.error('Simkl profile fetch failed. Use the Simkl card below.');
		}
		if (localStorage.getItem('next_action') === 'clear_cache') {
			localStorage.removeItem('next_action');
			const request = window.indexedDB.deleteDatabase('DMMDB');
			request.onsuccess = function () {
				window.location.assign('/');
			};
			request.onerror = function () {
				toast.error('Failed to delete local cache.', genericToastOptions);
			};
			request.onblocked = function () {
				toast('Local DB still open. Refresh and retry.', genericToastOptions);
			};
		}
	}, [rdError, adError, tbError, pmError, ocError, dlError, ptError, traktError, simklError]);

	useEffect(() => {
		if (rdUser) {
			checkPremiumStatus(rdUser).then(async ({ shouldLogout }) => {
				if (shouldLogout) {
					await handleLogout('rd:', router);
				}
			});
		}
	}, [rdUser, router]);

	const loginWithTrakt = async () => {
		const authUrl = `/api/trakt/auth?redirect=${window.location.origin}`;
		router.push(authUrl);
	};

	// A full navigation, not `router.push`: the consent page is Simkl's, so the
	// Next router has nothing to route to.
	const loginWithSimkl = async () => {
		try {
			window.location.assign(await beginSimklLogin(window.location.origin));
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'Could not start Simkl sign-in');
		}
	};

	const handleClearCache = async () => {
		localStorage.setItem('next_action', 'clear_cache');
		window.location.assign('/');
	};

	const logout = async (prefix?: string) => {
		try {
			await handleLogout(prefix, router);
		} catch (error) {
			toast.error(error instanceof Error ? error.message : 'Logout failed');
		}
	};

	const actionButtonGroupClasses = 'grid w-full max-w-md gap-3 sm:grid-cols-2 md:grid-cols-3';
	const maintenanceLinkClasses = 'haptic-sm min-h-9 underline hover:text-gray-200';
	const actionButtonClasses =
		'haptic-sm w-full rounded border-2 border-gray-500 bg-gray-800/30 px-4 py-2 text-sm font-medium text-gray-100 transition-colors hover:bg-gray-700/50';

	// Every service with a sign-in, whether its profile loaded, failed or is still due
	// (the page stops waiting after PROFILE_WAIT_MS).
	const debridServices = [
		{ id: 'rd', name: 'Real-Debrid', hasAuth: hasRDAuth, user: rdUser, error: rdError },
		{ id: 'ad', name: 'AllDebrid', hasAuth: hasADAuth, user: adUser, error: adError },
		{ id: 'tb', name: 'TorBox', hasAuth: hasTBAuth, user: tbUser, error: tbError },
		{ id: 'pm', name: 'Premiumize', hasAuth: hasPMAuth, user: pmUser, error: pmError },
		{ id: 'oc', name: 'Offcloud', hasAuth: hasOCAuth, user: ocUser, error: ocError },
		{ id: 'dl', name: 'Debrid-Link', hasAuth: hasDLAuth, user: dlUser, error: dlError },
		{ id: 'pt', name: 'put.io', hasAuth: hasPTAuth, user: ptUser, error: ptError },
	] as const;
	const connectedServices = debridServices.filter(
		({ hasAuth, user, error }) => hasAuth || user || error
	);
	const debridServiceFailed = connectedServices.some(({ error }) => error);

	const debridServiceCards = (
		<>
			<ServiceCard
				service="rd"
				error={rdError}
				user={rdUser}
				onTraktLogin={loginWithRealDebrid}
				onLogout={logout}
			/>
			<ServiceCard
				service="ad"
				error={adError}
				user={adUser}
				onTraktLogin={loginWithAllDebrid}
				onLogout={logout}
			/>
			<ServiceCard
				service="tb"
				error={tbError}
				user={tbUser}
				onTraktLogin={loginWithTorbox}
				onLogout={logout}
			/>
			<ServiceCard
				service="pm"
				error={pmError}
				user={pmUser}
				onTraktLogin={loginWithPremiumize}
				onLogout={logout}
			/>
			<ServiceCard
				service="oc"
				error={ocError}
				user={ocUser}
				onTraktLogin={loginWithOffcloud}
				onLogout={logout}
			/>
			<ServiceCard
				service="dl"
				error={dlError}
				user={dlUser}
				onTraktLogin={loginWithDebridLink}
				onLogout={logout}
			/>
			<ServiceCard
				service="pt"
				error={ptError}
				user={ptUser}
				onTraktLogin={loginWithPutio}
				onLogout={logout}
			/>
		</>
	);

	return (
		<div className="dmm-page flex flex-col items-center justify-center">
			<Head>
				<title>{HOME_TITLE}</title>
				<meta name="robots" content="noindex, nofollow" />
			</Head>
			<Toaster position={toasterPosition()} />
			{servicesSettled || profileWaitElapsed ? (
				<>
					<div className="mb-3 flex w-full max-w-md items-center gap-2 border-b border-gray-700 pb-2">
						<Logo className="h-9 w-9 shrink-0" />
						<h1 className="text-xl font-bold text-white">Debrid Media Manager</h1>
					</div>

					<WantedUnreadBanner />
					<ZurgBanner />

					{/* Search Bar */}
					<div className="mb-4 w-full max-w-md">
						<SearchBar />
					</div>

					<div className="flex w-full max-w-md flex-col items-center gap-4">
						{isGuest && (
							<div className="w-full rounded border-2 border-amber-500/40 bg-amber-900/20 px-4 py-3 text-sm text-amber-100">
								<p className="font-medium">You are browsing as a guest</p>
								<p className="mt-1 text-xs text-amber-200/80">
									Search, settings and the indexer setup pages are open. Your
									library, music and transfers need a debrid account, and casting
									needs one or an Easynews login - connect one whenever you want
									them.
								</p>
							</div>
						)}
						<MainActions
							rdUser={rdUser}
							tbUser={tbUser}
							adUser={!!adUser}
							pmUser={!!pmUser}
							ocUser={!!ocUser}
							dlUser={!!dlUser}
							enUser={!!enAccount}
							isLoading={isLoading}
							isGuest={isGuest}
						/>
						{/* Settings, the API docs and the sponsor features share a row. The
						    features stay folded for non-sponsors, a teaser that does not push the
						    page down, and open for sponsors, who could not find the wanted list
						    behind the fold. Either way the reader's last choice wins.
						    Opened, the disclosure wraps onto a row of its own. */}
						<div className="flex w-full flex-wrap items-start gap-3">
							<Link
								href="/settings"
								className="haptic-sm flex flex-1 items-center justify-center rounded border-2 border-gray-500 bg-gray-800/30 px-2 py-2 text-sm font-medium whitespace-nowrap text-gray-100 transition-colors hover:bg-gray-700/50"
							>
								<Settings className="mr-2 inline-block h-4 w-4 text-gray-400" />
								Settings
							</Link>
							<Link
								href="/api-docs"
								className="haptic-sm flex flex-1 items-center justify-center rounded border-2 border-gray-500 bg-gray-800/30 px-2 py-2 text-sm font-medium whitespace-nowrap text-gray-100 transition-colors hover:bg-gray-700/50"
							>
								<FileCode className="mr-2 inline-block h-4 w-4 text-gray-400" />
								API docs
							</Link>
							<details
								open={sponsorFeaturesOpen}
								className="flex-1 rounded border-2 border-pink-500/40 bg-gray-800/30 open:basis-full"
							>
								<summary
									onClick={(e) => {
										// Controlled here, not via onToggle: that also fires when the
										// default flips on isSponsor, which is not the reader's choice.
										e.preventDefault();
										setSponsorFeaturesChoice(!sponsorFeaturesOpen);
									}}
									className="haptic-sm cursor-pointer px-2 py-2 text-center text-sm font-medium whitespace-nowrap text-gray-100 transition-colors hover:bg-gray-700/50"
								>
									Sponsor features
								</summary>
								<div className="grid grid-cols-1 gap-3 p-3 pt-0">
									{/* The plugins show a debrid library, which a guest has none of. */}
									{sponsorLinks
										.filter((link) => !(isGuest && link.needsDebrid))
										.map(({ href, label, description, color }) => (
											<Link
												key={href}
												href={href}
												className={`haptic-sm flex w-full items-center justify-between gap-3 rounded border-2 px-4 py-2 text-sm font-medium transition-colors ${color}`}
											>
												<span className="shrink-0">{label}</span>
												<span className="text-right text-xs opacity-70">
													{description}
												</span>
											</Link>
										))}
								</div>
							</details>
						</div>
						<BrowseSection terms={browseTerms} />
						<TraktSection traktUser={traktUser} />
						<SimklSection simklUser={simklUser} />
						<div className="grid w-full grid-cols-1 gap-3">
							{/* Folded for everyone: six login buttons nobody needs twice
							    took most of the page. Folded rather than dropped, so connecting
							    another service stays one click away, and opened whenever a
							    provider failed, because its toast points at its card. */}
							<details
								open={debridServiceFailed}
								className="w-full rounded border-2 border-gray-500 bg-gray-800/30"
							>
								<summary className="haptic-sm cursor-pointer px-4 py-2 text-sm font-medium text-gray-100 transition-colors hover:bg-gray-700/50">
									{isGuest ? 'Connect a debrid service' : 'Debrid services'}
									{/* Inline, not flex: a flex summary loses its disclosure arrow. */}
									{connectedServices.map(({ id, name, user, error }) => (
										<Fragment key={id}>
											{' '}
											<span
												data-testid={`connected-${id}`}
												className={`ml-1 inline-block rounded border px-1.5 text-xs whitespace-nowrap ${
													error
														? 'border-red-500 bg-red-900/30 text-red-100'
														: `${providerColors[id].panel} ${providerColors[id].accent}`
												}`}
											>
												{name}
												{error ? (
													' failed'
												) : user ? (
													<span className="sr-only"> signed in</span>
												) : (
													' loading'
												)}
											</span>
										</Fragment>
									))}
								</summary>
								<div className="grid grid-cols-1 gap-3 p-3 pt-0">
									{debridServiceCards}
								</div>
							</details>
							<ServiceCard
								service="trakt"
								error={traktError}
								user={traktUser}
								onTraktLogin={loginWithTrakt}
								onLogout={logout}
							/>
							<ServiceCard
								service="simkl"
								error={simklError}
								user={simklUser}
								onTraktLogin={loginWithSimkl}
								onLogout={logout}
							/>
						</div>
						<InfoSection />
						<SiteLinks>
							<CommunityLinks />
						</SiteLinks>

						{/* Maintenance actions, as a text row like the footer below */}
						<div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-gray-400">
							<button
								onClick={() => window.location.reload()}
								className={maintenanceLinkClasses}
							>
								↻&nbsp;Refresh
							</button>
							{!isGuest && (
								<button
									onClick={() => handleClearCache()}
									className={maintenanceLinkClasses}
								>
									Clear library cache
								</button>
							)}
							{/* One button, whoever is looking at it. Guest mode used
							    to have its own narrower exit next to this one, and
							    the pair read as the same action: both landed on
							    /start, and the difference - whether a linked DMM API
							    key survived - was invisible from the labels. */}
							<button onClick={() => logout()} className={maintenanceLinkClasses}>
								Clear browser data
							</button>
						</div>
						<div className="-mt-2 flex justify-center gap-4 text-xs text-gray-400">
							<Link href="/copyright" className="-my-1 py-1 underline">
								Report copyright infringement
							</Link>
						</div>
					</div>
				</>
			) : (
				<div className="flex flex-col items-center gap-4">
					<Logo />
					<h1 className="pb-4 text-center text-xl text-white">
						Debrid Media Manager is loading...
					</h1>
					<div className={actionButtonGroupClasses}>
						<button onClick={() => logout()} className={actionButtonClasses}>
							Clear Data and Reload
						</button>
					</div>
				</div>
			)}
		</div>
	);
}

// Nothing here reads the library, and the provider holds the whole cached library in
// memory: a 20,000-row TorBox cache held 355 MB of heap on this page (2026-11-10).
// Signed out, the home page is the start page at / (no redirect), the one page search engines index.
const AuthedHome = withAuth(IndexPage, { loggedOutView: StartPage });

// Title and canonical go out with the server-rendered HTML, before withAuth knows who is looking.
function Home(props: React.ComponentProps<typeof AuthedHome>) {
	return (
		<>
			<Head>
				<title>{HOME_TITLE}</title>
				<link key="canonical" rel="canonical" href={SITE_URL} />
				<meta property="og:url" content={SITE_URL} />
				<script
					type="application/ld+json"
					dangerouslySetInnerHTML={{ __html: JSON.stringify(HOME_STRUCTURED_DATA) }}
				/>
			</Head>
			<AuthedHome {...props} />
		</>
	);
}

export default Object.assign(Home, { disableLibraryProvider: true });
