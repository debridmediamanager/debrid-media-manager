// Client-side handle on the availability token.
//
// This file used to compute the token *and* its signature in the browser, from a
// hardcoded salt — which meant the salt shipped in the bundle and anyone could
// forge a valid token offline, leaving the `Available` table's writes and
// deletes open to unauthenticated callers. Signing now happens server-side in
// `GET /api/challenge`; this is just a cache in front of it.
//
// `generateTokenAndHash()` keeps its exact signature so all ~20 call sites in the
// hooks and pages are unchanged. It is also cheaper than what it replaces: the
// old version fetched a Real-Debrid timestamp (`getTimeISO`) on every single
// call, once per row per service during a sweep.

import { sponsorHeaders } from '@/hooks/useSponsor';
import { solveTurnstile } from './turnstileClient';

interface CachedToken {
	token: string;
	hash: string;
	expiresAt: number;
}

// Held for well under the server's 30-minute TTL so that a token handed out here
// always has a wide margin left when the request carrying it actually lands. The
// margin is what matters: reusing for the near-full TTL would hand a caller a
// token with seconds to live, and a slow sweep on a large library would start
// silently collecting 403s. It also bounds how long a stale token can linger if
// the signing secret is ever rotated under a running tab.
export const TOKEN_REUSE_MS = 25 * 60 * 1000; // server TTL is 30 min (utils/problemToken)

let cached: CachedToken | null = null;

// The cache also lives in localStorage so a reload or another tab reuses it
// instead of running the Turnstile check again.
const STORAGE_KEY = 'dmm:availabilityToken';

function readStored(): CachedToken | null {
	try {
		const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
		if (
			typeof stored?.token === 'string' &&
			typeof stored?.hash === 'string' &&
			typeof stored?.expiresAt === 'number' &&
			// a clock moved backwards must not stretch the reuse window
			stored.expiresAt <= Date.now() + TOKEN_REUSE_MS
		) {
			return stored;
		}
	} catch {
		// no storage (private mode, blocked site data) or junk in it
	}
	return null;
}

function writeStored(token: CachedToken | null): void {
	try {
		if (token) localStorage.setItem(STORAGE_KEY, JSON.stringify(token));
		else localStorage.removeItem(STORAGE_KEY);
	} catch {
		// memory cache still works
	}
}
let inFlight: Promise<[string, string]> | null = null;

/** The site key /api/challenge last asked for, so later mints skip the 401 round trip. */
let turnstileSiteKey: string | null = null;

async function answerTurnstile(
	siteKey: string,
	sponsor: Record<string, string>
): Promise<Response> {
	const answer = await solveTurnstile(siteKey);
	return fetch('/api/challenge', { headers: { ...sponsor, 'x-turnstile-token': answer } });
}

// A signed-in sponsor asks without the browser check first; the server skips it for
// an active sponsorship and answers 401 with the site key otherwise.
async function challenge(): Promise<Response> {
	const sponsor = sponsorHeaders();
	const asSponsor = Object.keys(sponsor).length > 0;
	if (turnstileSiteKey && !asSponsor) return answerTurnstile(turnstileSiteKey, sponsor);
	const response = asSponsor
		? await fetch('/api/challenge', { headers: sponsor })
		: await fetch('/api/challenge');
	if (response.status !== 401) return response;
	// The server wants the browser check (services/turnstile): run it once and ask again.
	const body = await response.json().catch(() => null);
	if (typeof body?.turnstile !== 'string') return response;
	turnstileSiteKey = body.turnstile;
	return answerTurnstile(body.turnstile, sponsor);
}

async function fetchToken(): Promise<[string, string]> {
	const response = await challenge();
	if (!response.ok) {
		throw new Error(`Failed to obtain an availability token: ${response.status}`);
	}

	const payload = await response.json();
	if (typeof payload?.token !== 'string' || typeof payload?.hash !== 'string') {
		throw new Error('Malformed availability token response');
	}

	cached = {
		token: payload.token,
		hash: payload.hash,
		expiresAt: Date.now() + TOKEN_REUSE_MS,
	};
	writeStored(cached);

	return [payload.token, payload.hash];
}

/**
 * A token/signature pair to send as `dmmProblemKey` + `solution`.
 *
 * Concurrent callers share one in-flight request: a page that starts several
 * sweeps at once should cost one mint, not one per sweep.
 */
export async function generateTokenAndHash(): Promise<[string, string]> {
	if (!cached || Date.now() >= cached.expiresAt) cached = readStored() ?? cached;
	if (cached && Date.now() < cached.expiresAt) {
		return [cached.token, cached.hash];
	}

	if (!inFlight) {
		inFlight = fetchToken().finally(() => {
			inFlight = null;
		});
	}

	return inFlight;
}

/** Test seam: drops the cached token and any in-flight mint. */
export function resetTokenCache(): void {
	cached = null;
	inFlight = null;
	turnstileSiteKey = null;
	writeStored(null);
}
