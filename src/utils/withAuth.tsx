/**
 * @deprecated This HOC violates SOLID principles and has mixed concerns.
 * Please use the new auth system:
 * - For new components: import { withAuthMigration } from '@/utils/authMigration'
 * - For direct auth access: import { useAuth } from '@/contexts/AuthContext'
 *
 * Migration guide:
 * 1. Replace: export default withAuth(Component)
 *    With: export default withAuthMigration(Component)
 *
 * 2. For components that don't need auth:
 *    export default withAuthMigration(Component, { requireAuth: false })
 */

import { Logo } from '@/components/Logo';
import { useAllDebridApiKey, useRealDebridAccessToken } from '@/hooks/auth';
import { useRouter } from 'next/router';
import { ComponentType, useEffect, useState } from 'react';
import { hasBrowserHandoff } from './browserHandoff';
import { disableGuestMode, useGuestMode } from './guestMode';
import { hasSponsorHandoff } from './sponsorHandoff';

const START_ROUTE = '/start';
const LOGIN_ROUTE = '/login';
const HOME_ROUTE = '/';
const RETURN_URL_KEY = 'dmm_return_url';
// The longest a page waits on a Real-Debrid token renewal before it shows anyway. A renewal
// that never reported its end once kept pages on the loading screen until a reload.
export const RD_REFRESH_WAIT_MS = 15000;

export interface WithAuthOptions {
	/**
	 * Whether a guest - a browser that entered without connecting a debrid
	 * service - may open this page. Almost every page says yes: search, browse
	 * and Settings need no provider account, and Settings is where a sponsor
	 * links the DMM API key the indexer endpoints run on. The library says no,
	 * because there is no account whose torrents it could list.
	 */
	allowGuest?: boolean;
	/**
	 * Shown in place, at this page's own URL, to a visitor who is not signed in, instead of
	 * sending them to /start. The home page uses it so search engines (which are never signed
	 * in) index what DMM is at debridmediamanager.com/ rather than following a redirect.
	 */
	loggedOutView?: ComponentType;
}

export const withAuth = <P extends object>(
	Component: ComponentType<P>,
	{ allowGuest = true, loggedOutView: LoggedOutView }: WithAuthOptions = {}
) => {
	return function WithAuth(props: P) {
		const router = useRouter();
		const [isLoading, setIsLoading] = useState(true);
		const [loggedOut, setLoggedOut] = useState(false);
		const [rdKey, rdLoading, rdIsRefreshing] = useRealDebridAccessToken();
		const [refreshWaitElapsed, setRefreshWaitElapsed] = useState(false);
		useEffect(() => {
			const timer = setTimeout(() => setRefreshWaitElapsed(true), RD_REFRESH_WAIT_MS);
			return () => clearTimeout(timer);
		}, []);
		const adKey = useAllDebridApiKey();
		const [tbKey] = useState(() => {
			if (typeof window !== 'undefined') {
				return localStorage.getItem('tb:apiKey');
			}
			return null;
		});
		const [pmKey] = useState(() => {
			if (typeof window !== 'undefined') {
				// Either credential counts as being signed in to Premiumize
				return localStorage.getItem('pm:accessToken') || localStorage.getItem('pm:apiKey');
			}
			return null;
		});

		// Without this an Offcloud-only user bounces to /start on every page,
		// forever - they are signed in, and nothing here would know it.
		const [ocKey] = useState(() => {
			if (typeof window !== 'undefined') {
				return localStorage.getItem('oc:apiKey');
			}
			return null;
		});

		// Either Debrid-Link credential counts as being signed in. Without this
		// a Debrid-Link-only user bounces to /start on every page, forever.
		const [dlKey] = useState(() => {
			if (typeof window !== 'undefined') {
				return localStorage.getItem('dl:accessToken') || localStorage.getItem('dl:apiKey');
			}
			return null;
		});

		// put.io's one credential; without it a put.io-only user bounces to /start.
		const [ptKey] = useState(() =>
			typeof window !== 'undefined' ? localStorage.getItem('pt:accessToken') : null
		);

		const isGuest = useGuestMode();
		// An Easynews login is a sign-in without a debrid account: it opens what a
		// guest may open (Settings, title pages, DMM Cast for Easynews), never the library.
		const [enAccount] = useState(() =>
			typeof window !== 'undefined' ? localStorage.getItem('en:account') : null
		);
		const actsAsGuest = isGuest || !!enAccount;
		// gatekeeper's "Open DMM with this key" lands on /settings with nothing stored
		// yet. Read once, before the sponsor panel scrubs the fragment on mount. DMM Mobile's
		// `#handoff=` is the same: _app takes the logins and reloads the page.
		const [handoff] = useState(() => hasSponsorHandoff() || hasBrowserHandoff());

		// Check for refresh credentials
		const [hasRefreshCredentials] = useState(() => {
			if (typeof window !== 'undefined') {
				const refreshToken = localStorage.getItem('rd:refreshToken');
				const clientId = localStorage.getItem('rd:clientId');
				const clientSecret = localStorage.getItem('rd:clientSecret');
				return !!(refreshToken && clientId && clientSecret);
			}
			return false;
		});

		const hasCredential = !!(rdKey || adKey || tbKey || pmKey || ocKey || dlKey || ptKey);

		// Signing in ends guest mode. Otherwise the flag outlives the reason it
		// was set and keeps hiding the library from someone who now has an
		// account to fill it.
		useEffect(() => {
			if (isGuest && (hasCredential || hasRefreshCredentials)) {
				disableGuestMode();
			}
		}, [isGuest, hasCredential, hasRefreshCredentials]);

		useEffect(() => {
			// A refused renewal clears the login this page opened with
			const canRefresh = hasRefreshCredentials && !!localStorage.getItem('rd:refreshToken');
			// Don't redirect if token is refreshing
			if (rdIsRefreshing && !refreshWaitElapsed) {
				return;
			}

			// A guest on a page that needs a provider account. Home, not /start:
			// /start would offer a login they already declined, and the return
			// URL stored on that path would send them straight back here on the
			// next render - a loop, because guest mode never resolves it.
			if (actsAsGuest && !allowGuest && !hasCredential && !canRefresh) {
				router.push(HOME_ROUTE);
				return;
			}

			if (
				!hasCredential &&
				!actsAsGuest &&
				!handoff &&
				router.pathname !== START_ROUTE &&
				!router.pathname.endsWith(LOGIN_ROUTE) &&
				!rdLoading &&
				!canRefresh
			) {
				if (LoggedOutView) {
					setLoggedOut(true);
					setIsLoading(false);
					return;
				}
				// Store full URL including query parameters
				// Until the router is ready, asPath is the route's pattern (/movie/[imdbid])
				const { pathname, search, hash } = window.location;
				localStorage.setItem(
					RETURN_URL_KEY,
					router.isReady ? router.asPath : pathname + search + hash
				);
				router.push(START_ROUTE);
			} else {
				setLoggedOut(false);
				// Kept until someone is signed in: used while the login was still being
				// read, it sent a signed-out visitor to the page they had opened before
				const returnUrl =
					hasCredential || canRefresh || actsAsGuest
						? localStorage.getItem(RETURN_URL_KEY)
						: null;
				if (returnUrl && returnUrl !== START_ROUTE && !returnUrl.endsWith(LOGIN_ROUTE)) {
					localStorage.removeItem(RETURN_URL_KEY);
					// A pattern an older version stored names no page
					if (!returnUrl.split('?')[0].includes('[')) router.push(returnUrl);
				}
				setIsLoading(false);
			}
		}, [
			rdKey,
			rdLoading,
			rdIsRefreshing,
			refreshWaitElapsed,
			hasCredential,
			handoff,
			hasRefreshCredentials,
			actsAsGuest,
			adKey,
			tbKey,
			pmKey,
			ocKey,
			dlKey,
			ptKey,
			router,
		]);

		// Loading screen state tracking
		useEffect(() => {
			// Loading state managed internally
		}, [isLoading]);

		if (isLoading) {
			// Render a loading indicator or placeholder on initial load
			return (
				<div className="flex min-h-screen flex-col items-center justify-center">
					<Logo />
					<h1 className="text-2xl">Debrid Media Manager is loading...</h1>
					{LoggedOutView && (
						<p className="mt-2 text-gray-400">
							Build your movie and TV show library with truly unlimited storage
						</p>
					)}
				</div>
			);
		}

		if (loggedOut && LoggedOutView) return <LoggedOutView />;
		return <Component {...props} />;
	};
};
