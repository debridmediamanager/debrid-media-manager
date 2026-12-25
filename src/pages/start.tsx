import { CommunityLinks } from '@/components/InfoSection';
import { accountAction, loginAction } from '@/components/LoginLayout';
import { Logo } from '@/components/Logo';
import { SiteLinks } from '@/components/SiteLinks';
import { ZurgBanner } from '@/components/ZurgBanner';
import {
	useAllDebridApiKey,
	useDebridLinkCredential,
	useDebridLogin,
	useOffcloudApiKey,
	usePremiumizeCredential,
	usePutioAccessToken,
	useRealDebridAccessToken,
	useTorBoxAccessToken,
} from '@/hooks/auth';
import { sponsorUrl } from '@/utils/gatekeeper';
import {
	ALLDEBRID_REFERRAL_URL,
	DEBRID_LINK_REFERRAL_URL,
	realDebridReferralUrl,
	TORBOX_REFERRAL_URL,
} from '@/utils/referrals';
import { HOME_TITLE } from '@/utils/siteMeta';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect } from 'react';

export default function StartPage() {
	const router = useRouter();
	const {
		loginWithRealDebrid,
		loginWithAllDebrid,
		loginWithTorbox,
		loginWithPremiumize,
		loginWithOffcloud,
		loginWithDebridLink,
		loginWithPutio,
	} = useDebridLogin();
	const [rdToken] = useRealDebridAccessToken();
	const adKey = useAllDebridApiKey();
	const tbKey = useTorBoxAccessToken();
	const pmKey = usePremiumizeCredential();
	const ocKey = useOffcloudApiKey();
	const dlKey = useDebridLinkCredential();
	const ptKey = usePutioAccessToken();

	// Redirect to index if already logged in
	useEffect(() => {
		const isLoggedIn = rdToken || adKey || tbKey || pmKey || ocKey || dlKey || ptKey;
		if (isLoggedIn) {
			router.push('/');
		}
	}, [rdToken, adKey, tbKey, pmKey, ocKey, dlKey, ptKey, router]);

	return (
		<main className="dmm-page flex flex-col items-center justify-center">
			<Head>
				<title>{HOME_TITLE}</title>
				{/* Shown at / to signed-out visitors (and search engines), where index.tsx sets the
				    canonical: the one indexed page. /start itself stays out. */}
				{router.pathname !== '/' && <meta name="robots" content="noindex, nofollow" />}
			</Head>
			<div className="mb-4 max-w-md text-center">
				<div className="mb-1 flex items-center justify-center gap-2">
					<Logo className="h-11 w-11 shrink-0" />
					<h1 className="text-xl font-bold text-white">
						Welcome to Debrid Media Manager
					</h1>
				</div>
				<p>Build your movie and TV show library with truly unlimited storage</p>
				<a
					target="_blank"
					href="https://github.com/debridmediamanager/debrid-media-manager"
					className="mt-1 inline-block min-h-6 text-sm text-cyan-300 underline decoration-dotted hover:text-cyan-200"
				>
					Open source: run it on your own machine
				</a>
			</div>

			<ZurgBanner />

			{/* Login Buttons */}
			<div className="flex w-full max-w-md flex-col items-center">
				<p className="mb-1 text-center text-sm">
					Please login with one of the supported services below
				</p>
				{/* A sponsorship is a login of its own: everything it opens works from the
				    DMM API key alone, so a sponsor with no debrid account (NZB-only zurg)
				    gets in here. "Create account" means sponsoring, on gatekeeper. */}
				<div className="my-1 grid w-full grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
					<Link href="/sponsor/login" className={loginAction('dmm')}>
						Login with DMM key
					</Link>
					<a
						className={accountAction('dmm')}
						href={sponsorUrl('start')}
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Become a sponsor on gatekeeper"
						title="Become a sponsor on gatekeeper"
					>
						Create account
					</a>
				</div>
				<div className="my-1 grid w-full grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
					<button className={loginAction('rd')} onClick={loginWithRealDebrid}>
						Login with Real Debrid
					</button>
					<a
						className={accountAction('rd')}
						href={realDebridReferralUrl()}
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Create an account with RealDebrid"
						title="Create an account with RealDebrid"
					>
						Create account
					</a>
				</div>

				<div className="my-1 grid w-full grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
					<button className={loginAction('ad')} onClick={loginWithAllDebrid}>
						Login with AllDebrid
					</button>
					<a
						className={accountAction('ad')}
						href={ALLDEBRID_REFERRAL_URL}
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Create an account with AllDebrid"
						title="Create an account with AllDebrid"
					>
						Create account
					</a>
				</div>

				<div className="my-1 grid w-full grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
					<button className={loginAction('tb')} onClick={loginWithTorbox}>
						Login with Torbox
					</button>
					<a
						className={accountAction('tb')}
						href={TORBOX_REFERRAL_URL}
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Create an account with Torbox"
						title="Create an account with Torbox"
					>
						Create account
					</a>
				</div>

				<div className="my-1 grid w-full grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
					<button className={loginAction('pm')} onClick={loginWithPremiumize}>
						Login with Premiumize
					</button>
					<a
						className={accountAction('pm')}
						href="https://www.premiumize.me/"
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Create an account with Premiumize"
						title="Create an account with Premiumize"
					>
						Create account
					</a>
				</div>

				<div className="my-1 grid w-full grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
					<button className={loginAction('oc')} onClick={loginWithOffcloud}>
						Login with Offcloud
					</button>
					<a
						className={accountAction('oc')}
						href="https://offcloud.com"
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Create an account with Offcloud"
						title="Create an account with Offcloud"
					>
						Create account
					</a>
				</div>

				<div className="my-1 grid w-full grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
					<button className={loginAction('dl')} onClick={loginWithDebridLink}>
						Login with Debrid-Link
					</button>
					<a
						className={accountAction('dl')}
						href={DEBRID_LINK_REFERRAL_URL}
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Create an account with Debrid-Link"
						title="Create an account with Debrid-Link"
					>
						Create account
					</a>
				</div>

				<div className="my-1 grid w-full grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
					<button className={loginAction('pt')} onClick={loginWithPutio}>
						Login with put.io
					</button>
					<a
						className={accountAction('pt')}
						href="https://put.io/"
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Create an account with put.io"
						title="Create an account with put.io"
					>
						Create account
					</a>
				</div>

				{/* Easynews is no debrid account, so it gets its own way in: search
				    and cast with it, no library or transfers. */}
				<div className="mt-3 flex w-full flex-col items-center gap-2 border-t border-gray-700 pt-3">
					<p className="text-center text-sm">Only have Easynews?</p>
					<Link href="/easynews/login" className={loginAction('en')}>
						Login with Easynews
					</Link>
					<p className="text-center text-xs text-gray-400">
						Search Easynews and cast it to Stremio. Your library and transfers need a
						debrid account, and you can connect one at any time.
					</p>
				</div>

				<p className="mt-2 max-w-lg text-center text-sm text-gray-400">
					Your logins stay in your browser&apos;s local storage, and you can inspect every
					request. Our server keeps a key only for DMM Cast and the Kodi addon, which need
					it to find your streams, for a Simkl sign-in, and for remembering your logins
					across devices if you turn that on.
				</p>
				<div className="mt-4">
					<SiteLinks>
						<CommunityLinks />
					</SiteLinks>
				</div>
				<Link href="/copyright" className="mt-4 text-xs text-gray-400 underline">
					Report copyright infringement
				</Link>
			</div>
		</main>
	);
}
