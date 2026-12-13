import { recordRdOperationEvent } from '@/lib/observability/rdOperationalStats';
import { isRdBlockedName } from '@/utils/deInfringe';
import { delay as delayWithMessageChannel } from '@/utils/delay';
import { extractTorrentInputs, toMagnetUri } from '@/utils/extractHashes';
import { isOfficialDmm } from '@/utils/officialDmm';
import { isRdAddRefusal, RD_ADD_PAUSE_MS, RdNameRefusedError } from '@/utils/rdAddPause';
import { readRdOAuthCredentials, writeAccessToken } from '@/utils/rdTokenStorage';
import { torrentNameOf } from '@/utils/torrentFile';
import axios, { type AxiosError, AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios';
import getConfig from 'next/config';
import qs from 'qs';
import { recordRdAddOutcome } from './rdAddOutcomes';
import {
	AccessTokenResponse,
	CredentialsResponse,
	DeviceCodeResponse,
	TorrentInfoResponse,
	UnrestrictResponse,
	UserResponse,
	UserTorrentResponse,
	UserTorrentsResult,
} from './types';

// Safely access Next.js runtime config in test/non-Next environments
const fallbackRuntimeConfig = {
	proxy: '',
	authProxy: '',
	realDebridHostname: 'https://app.real-debrid.com',
	realDebridClientId: 'X245A4XAIBGVM',
};

const config = (() => {
	try {
		const cfg = (getConfig as any)?.();
		return cfg?.publicRuntimeConfig ?? fallbackRuntimeConfig;
	} catch {
		return fallbackRuntimeConfig;
	}
})();

// Constants for timeout and retry
const REQUEST_TIMEOUT = 10000; // Increased from 5s to 10s
const TORRENT_REQUEST_TIMEOUT = 60000; // 60s timeout for slow connections
// Adjust rate limits to be compatible with the service worker cache timing
// Service worker cache is 5 seconds, so we need to ensure requests are spaced
// to avoid conflicting with cache invalidation
const MIN_REQUEST_INTERVAL = (60 * 1000) / 250; // 240ms between requests
const CACHE_BACKOFF_TIME = 6000; // Slightly longer than the service worker cache (5s)

// Global rate limiter for all RealDebrid API requests
// This implementation uses a Promise chain to serialize all requests and ensure
// a minimum 240ms delay between ANY RealDebrid API call, preventing 429 errors
let globalRequestQueue: Promise<void> = Promise.resolve();
let globalLastRequestTime = 0;

// Everything dmm knows about how hard RD is pushing back on one account's adds,
// keyed by the access token the requests carry. RD scopes all of it to the
// account (see `RD_ADDS_PER_MINUTE` below), and on the server this module is
// shared by every user's requests, so none of it may be global: one user's
// pause must never hold, or excuse, another user's add.
type RdAddAccountState = {
	/** Last HTTP 429 or RD `error_code` 34 on a request with this token. */
	rateLimitedAt: number;
	/** Adds attempted with this token in the last minute. */
	addAttempts: number[];
	/** Adds on this token wait until then; see `recordRdAddPause`. */
	pausedUntil: number;
	/** The earliest start for this token's next paced add; see `RD_PACED_ADD_SPACING_MS`. */
	nextPacedAddAt: number;
	pacedAdd?: Promise<void>;
};

const rdAddAccounts = new Map<string, RdAddAccountState>();
// A server sees many tokens; keep only those with something still live.
const MAX_TRACKED_RD_ACCOUNTS = 256;

// A 429 resets in ~10s; 30s covers it with room to spare.
const RATE_LIMIT_WINDOW_MS = 30_000;

function rdAddAccount(token: string): RdAddAccountState {
	let state = rdAddAccounts.get(token);
	if (!state) {
		if (rdAddAccounts.size >= MAX_TRACKED_RD_ACCOUNTS) pruneRdAddAccounts();
		state = { rateLimitedAt: 0, addAttempts: [], pausedUntil: 0, nextPacedAddAt: 0 };
		rdAddAccounts.set(token, state);
	}
	return state;
}

function pruneRdAddAccounts(): void {
	const now = Date.now();
	for (const [token, state] of rdAddAccounts) {
		const live =
			now - state.rateLimitedAt < RATE_LIMIT_WINDOW_MS ||
			state.pausedUntil > now ||
			state.pacedAdd ||
			state.nextPacedAddAt > now ||
			state.addAttempts.some((at) => now - at < ADD_RATE_WINDOW_MS);
		if (!live) rdAddAccounts.delete(token);
	}
}

/** The token a request was sent with, for keying what its answer says. */
function bearerTokenOf(config?: { headers?: unknown }): string {
	const headers = config?.headers as
		| { get?: (name: string) => unknown; Authorization?: unknown; authorization?: unknown }
		| undefined;
	const value =
		typeof headers?.get === 'function'
			? headers.get('Authorization')
			: (headers?.Authorization ?? headers?.authorization);
	return typeof value === 'string' ? value.replace(/^Bearer\s+/i, '') : '';
}

/** RD answered a request on this token with a rate limit (429 or `error_code` 34). */
export function recordRdRateLimit(token: string): void {
	if (!token) return;
	rdAddAccount(token).rateLimitedAt = Date.now();
}

export function hasRecentRdRateLimits(token: string): boolean {
	const state = rdAddAccounts.get(token);
	return !!state && Date.now() - state.rateLimitedAt < RATE_LIMIT_WINDOW_MS;
}

// `addMagnet` has a budget of its own, far tighter than the 250 requests a
// minute RD publishes for the API as a whole, and it is scoped to the
// **account**, not the caller's address. Measured 2026-09-17 against two test
// accounts: bursting one of them from one host earned `429 too_many_requests`
// after 25 to 31 adds and then settled at roughly 30 accepted a minute, while
// an idle token from that very same address kept getting 201 and the burned
// token was refused from a completely different host. So dmm cannot spend its
// way out of this by moving egress around, and a client that has not issued
// anything like 30 adds in the last minute has no business blaming a throttle.
export const RD_ADDS_PER_MINUTE = 30;
/** Spacing that keeps a bulk add inside `RD_ADDS_PER_MINUTE`. */
export const RD_ADD_MIN_SPACING_MS = 60_000 / RD_ADDS_PER_MINUTE;
const ADD_RATE_WINDOW_MS = 60_000;

/**
 * Spacing between the adds of a bulk run (a whole season, every episode, a
 * Check RD sweep, a library restore or hashlist download). Far wider than
 * `RD_ADD_MIN_SPACING_MS`, because the 429 budget is not what stops a run: RD
 * pauses an account's adds (451 on everything, Big Buck Bunny included) after
 * about four adds in three minutes. Measured 2026-10-27 on two test accounts:
 * clean-named film hashes sent 45 s apart had the fourth refused, a pause that
 * lifted about 1m45s later. One a minute keeps four adds over three minutes
 * apart. No spacing was seen to rule a pause out, so a run still waits them out
 * (`rdAddPause.ts`). Adds a user clicks one at a time are not spaced.
 */
export const RD_BULK_ADD_SPACING_MS = 60_000;

/**
 * Spacing between paced adds on one account (`RdAddOptions.paced`): a Library
 * reinsertion, which re-adds hashes the account already holds. Half the add
 * budget, so the user's own clicks and other apps on the same account still
 * fit beside it.
 */
export const RD_PACED_ADD_SPACING_MS = 2 * RD_ADD_MIN_SPACING_MS;

/** How long a 429 on an add holds the account's adds when RD sends no Retry-After. */
export const RD_ADD_RATE_LIMIT_HOLD_MS = RATE_LIMIT_WINDOW_MS;
/** A longer Retry-After is more likely a bad header than RD's real wait. */
const RD_ADD_RATE_LIMIT_MAX_HOLD_MS = 24 * 60 * 60_000;
/** An add refused with 429 is sent once more only if its wait is no longer than this. */
const RD_ADD_RATE_LIMIT_RETRY_MAX_MS = 2 * RD_ADD_RATE_LIMIT_HOLD_MS;

/** One attempted add on this token, whatever it answered: RD counts refusals too. */
export function recordRdAddAttempt(token: string): void {
	if (!token) return;
	const state = rdAddAccount(token);
	const now = Date.now();
	state.addAttempts = state.addAttempts.filter((at) => now - at < ADD_RATE_WINDOW_MS);
	state.addAttempts.push(now);
}

/**
 * Whether this token has added fast enough in the last minute to have
 * plausibly earned RD's add penalty.
 */
export function hasRecentRdAddBurst(token: string): boolean {
	const state = rdAddAccounts.get(token);
	if (!state) return false;
	const now = Date.now();
	state.addAttempts = state.addAttempts.filter((at) => now - at < ADD_RATE_WINDOW_MS);
	return state.addAttempts.length >= RD_ADDS_PER_MINUTE;
}

/**
 * Hold this account's adds for `RD_ADD_PAUSE_MS`, after a 451 its name does
 * not explain.
 *
 * RD answers such a 451 when it refuses every add on the account for a while
 * (21 s to about 5 minutes, measured 2026-10-04/05; see `rdAddPause.ts`), and
 * an add fired into that pause is refused too, whatever it is. Holding them is
 * the difference between one refused add and a row of them. A refused add
 * during a pause was not seen to lengthen it, so a later 451 only ever extends
 * the hold to 30 s from then; an add a user is watching asks for longer holds
 * as it keeps being refused (`RD_ADD_INTERACTIVE_HOLDS_MS`).
 */
export function recordRdAddPause(token: string, ms: number = RD_ADD_PAUSE_MS): void {
	if (!token) return;
	const state = rdAddAccount(token);
	state.pausedUntil = Math.max(state.pausedUntil, Date.now() + ms);
}

/** How long adds on this token still have to wait, 0 when they need not. */
export function rdAddPauseRemainingMs(token: string): number {
	const state = rdAddAccounts.get(token);
	return state ? Math.max(0, state.pausedUntil - Date.now()) : 0;
}

/**
 * Waits until adds on this token are no longer held. Loops because another
 * 451 can extend the hold while this one waits. Resolves with how long it
 * waited.
 */
export async function waitOutRdAddPause(token: string): Promise<number> {
	const started = Date.now();
	for (let remaining = rdAddPauseRemainingMs(token); remaining > 0;) {
		await delayWithMessageChannel(remaining);
		remaining = rdAddPauseRemainingMs(token);
	}
	return Date.now() - started;
}

// Keep one replacement per token in flight. Reserving future start times lets
// expired timers or a backlog of reads release several adds together.
function runPacedRdAdd<T>(token: string, send: () => Promise<T>): Promise<T> {
	const state = rdAddAccount(token);
	const previous = state.pacedAdd ?? Promise.resolve();
	const result = previous.then(async () => {
		await delayWithMessageChannel(state.nextPacedAddAt - Date.now());
		return send();
	});
	const finish = () => {
		state.nextPacedAddAt = Date.now() + RD_PACED_ADD_SPACING_MS;
		if (state.pacedAdd === done) state.pacedAdd = undefined;
	};
	const done = result.then(finish, finish);
	state.pacedAdd = done;
	return result;
}

/** HTTP 429, or RD's `too_many_requests` (`error_code` 34) behind another status. */
function isRdRateLimit(error: unknown): boolean {
	const response = (error as AxiosError<{ error_code?: number }> | null)?.response;
	return !!response && (response.status === 429 || response.data?.error_code === 34);
}

/** Retry-After from delta-seconds or an HTTP date, in milliseconds; null when absent. */
function retryAfterMs(error: unknown): number | null {
	const headers = (error as AxiosError | null)?.response?.headers;
	const value =
		typeof headers?.get === 'function' ? headers.get('retry-after') : headers?.['retry-after'];
	if (typeof value !== 'string' && typeof value !== 'number') return null;
	const text = String(value).trim();
	if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
	const at = Date.parse(text);
	return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

/**
 * Whether RD is refusing this account's adds right now, on evidence rather
 * than on a guess: a real rate-limit answer (HTTP 429, or `error_code` 34),
 * this token having just burst past the add budget, or a 451 its name did not
 * explain within the last `RD_ADD_PAUSE_MS`. A probe that failed while this is
 * true was not answered; it must not read as "not cached".
 */
export function isRdThrottling(token: string): boolean {
	return (
		hasRecentRdRateLimits(token) ||
		hasRecentRdAddBurst(token) ||
		rdAddPauseRemainingMs(token) > 0
	);
}

/** Test seam: forget every account's add state between cases. */
export function resetRdThrottleTracking(): void {
	rdAddAccounts.clear();
}

// Shared rate limiting function that serializes all requests
async function enforceRateLimit(): Promise<void> {
	// Chain onto the global queue to ensure serialization
	globalRequestQueue = globalRequestQueue.then(async () => {
		const now = Date.now();
		const timeSinceLastRequest = now - globalLastRequestTime;

		if (timeSinceLastRequest < MIN_REQUEST_INTERVAL) {
			await delayWithMessageChannel(MIN_REQUEST_INTERVAL - timeSinceLastRequest);
		}

		globalLastRequestTime = Date.now();
	});

	// Wait for our turn in the queue
	await globalRequestQueue;
}

// Add a cache-aware ID generator to ensure unique cache entries for retries
// This prevents retry requests from hitting stale cached errors
let requestCount = 0;
function getUniqueRequestId() {
	return `req-${Date.now()}-${requestCount++}`;
}

function getProxyUrl(baseUrl: string): string {
	// These calls carry the user's RD token: a self-hosted copy keeps them on its own
	// /api/anticors (browser) or calls RD directly (server), never DMM's proxies.
	if (!isOfficialDmm()) return typeof window === 'undefined' ? '' : '/api/anticors?url=';
	return baseUrl.replace('#num#', Math.floor(Math.random() * 1000).toString());
}

// Validate SHA40 hash format
function isValidSHA40Hash(hash: string): boolean {
	const hashRegex = /^[a-f0-9]{40}$/i;
	return hashRegex.test(hash);
}

// Extend the Axios request config type to include our custom properties
interface ExtendedAxiosRequestConfig extends InternalAxiosRequestConfig {
	__isRetryRequest?: boolean;
	__retryCount?: number;
	/** set once a 401 on this request has already triggered a token renewal */
	__didRefreshAuth?: boolean;
	/** an add, which `sendRdAdd` retries itself and only after a 429 */
	__rdAdd?: boolean;
}

/** Request config for an add, which the response interceptor never replays. */
const rdAddRequest = (headers: Record<string, string>): AxiosRequestConfig & { __rdAdd: true } => ({
	headers,
	__rdAdd: true,
});

let inflightStorageRefresh: Promise<string | null> | null = null;
let lastRefreshFailureAt = 0;
// After a failed renewal, let a burst of 401s settle rather than asking again
// for every single one of them
const REFRESH_FAILURE_COOLDOWN_MS = 30_000;

/**
 * Renew the stored access token from the saved OAuth credentials.
 * Returns null when the user signed in with a plain API token (no credentials
 * to refresh with) or when the refresh itself fails.
 */
async function refreshAccessTokenFromStorage(): Promise<string | null> {
	const credentials = readRdOAuthCredentials();
	if (!credentials) return null;
	if (Date.now() - lastRefreshFailureAt < REFRESH_FAILURE_COOLDOWN_MS) return null;
	// Several requests can 401 at once - they all wait on the same renewal
	if (inflightStorageRefresh) return inflightStorageRefresh;

	inflightStorageRefresh = (async () => {
		try {
			const { access_token, expires_in } = await getToken(
				credentials.clientId,
				credentials.clientSecret,
				credentials.refreshToken
			);
			writeAccessToken(access_token, expires_in);
			return access_token;
		} catch (error) {
			lastRefreshFailureAt = Date.now();
			console.error('[RD] token refresh after 401 failed', error);
			return null;
		} finally {
			inflightStorageRefresh = null;
		}
	})();

	return inflightStorageRefresh;
}

// Helper function to calculate exponential backoff delay with jitter
function calculateRetryDelay(retryCount: number): number {
	// Base delay: 1s, doubled each attempt (1s, 2s, 4s, 8s, 16s)
	const baseDelay = Math.pow(2, retryCount - 1) * 1000;

	// Cap at 60s first
	const cappedDelay = Math.min(baseDelay, 60000);

	// Add ±20% jitter to prevent thundering herd
	// Apply jitter AFTER capping so even at 60s we get variation (48s-72s)
	const jitterFactor = 0.8 + Math.random() * 0.4; // Random between 0.8 and 1.2
	const delayWithJitter = cappedDelay * jitterFactor;

	return delayWithJitter;
}

// Create a global axios instance for RealDebrid API requests
const realDebridAxios = axios.create({
	// No default authorization header - will be passed per request
	timeout: REQUEST_TIMEOUT,
});

// Add request interceptor for rate limiting and cache busting
realDebridAxios.interceptors.request.use(async (config: ExtendedAxiosRequestConfig) => {
	// Use global rate limiter
	await enforceRateLimit();

	// Add cache-busting parameter for retries to prevent hitting cached errors
	if (config.__isRetryRequest && config.url) {
		// Parse the URL to properly manage query parameters
		const url = new URL(config.url, 'http://dummy-base.com'); // dummy base for relative URLs
		// Replace any existing cache buster with a new one
		url.searchParams.set('_cache_buster', getUniqueRequestId());
		// Update the config URL, preserving relative vs absolute
		config.url = config.url.startsWith('http') ? url.toString() : url.pathname + url.search;
	}

	return config;
});

// Add response interceptor for handling retries with exponential backoff
realDebridAxios.interceptors.response.use(
	(response) => response,
	async (error) => {
		const originalConfig = error.config as ExtendedAxiosRequestConfig;

		// If config doesn't exist, reject
		if (!originalConfig) {
			return Promise.reject(error);
		}

		// Initialize retry count if not set
		if (originalConfig.__retryCount === undefined) {
			originalConfig.__retryCount = 0;
		}

		const status = error.response?.status;

		// A 401 means the access token died before the scheduler renewed it - most
		// often because the machine slept through the timer. Renew once and replay;
		// getToken dedups concurrent callers, so a burst of 401s costs one request.
		if (status === 401 && !originalConfig.__didRefreshAuth) {
			originalConfig.__didRefreshAuth = true;
			const refreshedToken = await refreshAccessTokenFromStorage();
			if (refreshedToken) {
				originalConfig.headers = {
					...originalConfig.headers,
					Authorization: `Bearer ${refreshedToken}`,
				} as typeof originalConfig.headers;
				return realDebridAxios(originalConfig);
			}
			return Promise.reject(error);
		}

		// A 5xx may come after RD created the torrent, and a replayed 429 skips
		// the account's hold: `sendRdAdd` decides whether an add goes again.
		if (originalConfig.__rdAdd) {
			return Promise.reject(error);
		}

		// Check if we've exceeded max retries
		if (originalConfig.__retryCount >= 7) {
			return Promise.reject(error);
		}

		// Retry on 5xx server errors OR 429 rate limit errors
		const shouldRetry = (status >= 500 && status < 600) || status === 429;

		if (!shouldRetry) {
			return Promise.reject(error);
		}

		// Don't retry 503s with an error_code — these are RD application errors
		// (e.g. hoster_unavailable, hoster_not_free) that won't resolve on retry
		if (status === 503 && error.response?.data?.error_code) {
			return Promise.reject(error);
		}

		// Increment retry count
		originalConfig.__retryCount++;

		// Set flag to avoid infinite retry loops
		originalConfig.__isRetryRequest = true;

		// Calculate delay with exponential backoff and jitter
		const delay = calculateRetryDelay(originalConfig.__retryCount);

		const errorType = error.response?.status === 429 ? 'rate limit' : 'server';
		if (error.response?.status === 429) {
			recordRdRateLimit(bearerTokenOf(originalConfig));
		}
		console.log(
			`RealDebrid API request failed with ${error.response?.status} ${errorType} error. Retrying (attempt ${originalConfig.__retryCount}/7) after ${Math.round(delay)}ms delay...`
		);

		// Wait for the calculated delay (using MessageChannel to avoid background tab throttling)
		await delayWithMessageChannel(delay);

		try {
			return await realDebridAxios.request(originalConfig);
		} catch (retryError) {
			// Pass along the retry error for the next iteration
			return Promise.reject(retryError);
		}
	}
);

// Create a generic axios instance for non-authenticated requests
const genericAxios = axios.create({
	timeout: REQUEST_TIMEOUT,
});

// Function to get a configured generic axios instance with custom timeout
function getGenericAxios(timeout: number = REQUEST_TIMEOUT) {
	if (timeout === REQUEST_TIMEOUT) {
		return genericAxios;
	}

	const customAxios = axios.create({
		timeout: timeout,
	});

	// Add rate limiting interceptor to custom instance
	customAxios.interceptors.request.use(async (config: ExtendedAxiosRequestConfig) => {
		// Use global rate limiter
		await enforceRateLimit();

		return config;
	});

	// Add retry interceptor with same logic as genericAxios
	customAxios.interceptors.response.use(
		(response) => response,
		async (error) => {
			const originalConfig = error.config as ExtendedAxiosRequestConfig;

			// If config doesn't exist, reject
			if (!originalConfig) {
				return Promise.reject(error);
			}

			// Initialize retry count if not set
			if (originalConfig.__retryCount === undefined) {
				originalConfig.__retryCount = 0;
			}

			// Check if we've exceeded max retries
			if (originalConfig.__retryCount >= 7) {
				return Promise.reject(error);
			}

			// Retry on 5xx server errors OR 429 rate limit errors
			const status = error.response?.status;
			const shouldRetry = (status >= 500 && status < 600) || status === 429;

			if (!shouldRetry) {
				return Promise.reject(error);
			}

			// Increment retry count
			originalConfig.__retryCount++;

			// Set flag to avoid infinite retry loops
			originalConfig.__isRetryRequest = true;

			// Calculate delay with exponential backoff and jitter
			const delay = calculateRetryDelay(originalConfig.__retryCount);

			const errorType = error.response?.status === 429 ? 'rate limit' : 'server';
			console.log(
				`Custom axios request failed with ${error.response?.status} ${errorType} error. Retrying (attempt ${originalConfig.__retryCount}/7) after ${Math.round(delay)}ms delay...`
			);

			// Wait for the calculated delay (using MessageChannel to avoid background tab throttling)
			await delayWithMessageChannel(delay);

			try {
				// Add cache-busting parameter for retries
				if (originalConfig.url) {
					// Parse the URL to properly manage query parameters
					const url = new URL(originalConfig.url, 'http://dummy-base.com'); // dummy base for relative URLs
					// Replace any existing cache buster with a new one
					url.searchParams.set('_cache_buster', getUniqueRequestId());
					// Update the config URL, preserving relative vs absolute
					originalConfig.url = originalConfig.url.startsWith('http')
						? url.toString()
						: url.pathname + url.search;
				}
				return await customAxios.request(originalConfig);
			} catch (retryError) {
				// Pass along the retry error for the next iteration
				return Promise.reject(retryError);
			}
		}
	);

	return customAxios;
}

// Add request interceptor for rate limiting to generic axios
genericAxios.interceptors.request.use(async (config: ExtendedAxiosRequestConfig) => {
	// Use global rate limiter
	await enforceRateLimit();

	return config;
});

// Apply same retry logic to the generic axios instance
genericAxios.interceptors.response.use(
	(response) => response,
	async (error) => {
		const originalConfig = error.config as ExtendedAxiosRequestConfig;

		// If config doesn't exist, reject
		if (!originalConfig) {
			return Promise.reject(error);
		}

		// Initialize retry count if not set
		if (originalConfig.__retryCount === undefined) {
			originalConfig.__retryCount = 0;
		}

		// Check if we've exceeded max retries
		if (originalConfig.__retryCount >= 7) {
			return Promise.reject(error);
		}

		// Retry on 5xx server errors OR 429 rate limit errors
		const status = error.response?.status;
		const shouldRetry = (status >= 500 && status < 600) || status === 429;

		if (!shouldRetry) {
			return Promise.reject(error);
		}

		// Increment retry count
		originalConfig.__retryCount++;

		// Set flag to avoid infinite retry loops
		originalConfig.__isRetryRequest = true;

		// Calculate delay with exponential backoff and jitter
		const delay = calculateRetryDelay(originalConfig.__retryCount);

		const errorType = error.response?.status === 429 ? 'rate limit' : 'server';
		console.log(
			`Generic API request failed with ${error.response?.status} ${errorType} error. Retrying (attempt ${originalConfig.__retryCount}/7) after ${Math.round(delay)}ms delay...`
		);

		// Wait for the calculated delay (using MessageChannel to avoid background tab throttling)
		await delayWithMessageChannel(delay);

		try {
			// Add cache-busting parameter for retries
			if (originalConfig.url) {
				// Parse the URL to properly manage query parameters
				const url = new URL(originalConfig.url, 'http://dummy-base.com'); // dummy base for relative URLs
				// Replace any existing cache buster with a new one
				url.searchParams.set('_cache_buster', getUniqueRequestId());
				// Update the config URL, preserving relative vs absolute
				originalConfig.url = originalConfig.url.startsWith('http')
					? url.toString()
					: url.pathname + url.search;
			}
			return await genericAxios.request(originalConfig);
		} catch (retryError) {
			// Pass along the retry error for the next iteration
			return Promise.reject(retryError);
		}
	}
);

export const getDeviceCode = async () => {
	try {
		const url = `${getProxyUrl(config.proxy)}${config.realDebridHostname}/oauth/v2/device/code?client_id=${config.realDebridClientId}&new_credentials=yes`;
		const response = await genericAxios.get<DeviceCodeResponse>(url);
		return response.data;
	} catch (error: any) {
		console.error('Error fetching device code:', error.message);
		throw error;
	}
};

export const getCredentials = async (deviceCode: string) => {
	try {
		const url = `${getProxyUrl(config.proxy)}${config.realDebridHostname}/oauth/v2/device/credentials?client_id=${config.realDebridClientId}&code=${deviceCode}`;
		const response = await genericAxios.get<CredentialsResponse>(url);
		return response.data;
	} catch (error: any) {
		console.error('Error fetching credentials:', error.message);
		throw error;
	}
};

// In-memory access token cache keyed by clientId (unique per user)
// Stores either a valid token or a 403 "dead" marker to avoid retrying revoked tokens.
// The marker names the refresh token that was refused: signing in again keeps the
// client id and brings a new refresh token, which must not inherit the refusal.
const accessTokenCache = new Map<
	string,
	| { data: AccessTokenResponse; expiresAt: number }
	| { dead: true; refreshToken: string; expiresAt: number }
>();
// Dedup concurrent token requests for the same user
const inflightTokenRequests = new Map<string, Promise<AccessTokenResponse>>();

/**
 * Drops the access token cached for a client, so the next `getToken` mints a
 * fresh one. For a token Real-Debrid has just refused with a 401 while the
 * cache still holds it as good.
 */
export function forgetAccessToken(clientId: string): void {
	const cached = accessTokenCache.get(clientId);
	if (cached && !('dead' in cached)) accessTokenCache.delete(clientId);
}

export class RdTokenExpiredError extends Error {
	constructor(clientId: string) {
		super(
			`Real-Debrid authorization expired or revoked for client ${clientId.substring(0, 6)}...`
		);
		this.name = 'RdTokenExpiredError';
	}
}

export const getToken = async (
	clientId: string,
	clientSecret: string,
	refreshToken: string,
	bare: boolean = false
): Promise<AccessTokenResponse> => {
	// Return cached token if still valid, or throw immediately if token is known-dead
	const cached = accessTokenCache.get(clientId);
	if (cached && cached.expiresAt > Date.now()) {
		if (!('dead' in cached)) return cached.data;
		if (cached.refreshToken === refreshToken) throw new RdTokenExpiredError(clientId);
	}

	// Dedup concurrent requests for the same user
	const inflight = inflightTokenRequests.get(clientId);
	if (inflight) return inflight;

	const fetchPromise = (async (): Promise<AccessTokenResponse> => {
		try {
			const params = new URLSearchParams();
			params.append('client_id', clientId);
			params.append('client_secret', clientSecret);
			params.append('code', refreshToken);
			params.append('grant_type', 'http://oauth.net/grant_type/device/1.0');

			const baseUrl = bare
				? 'https://app.real-debrid.com'
				: `${getProxyUrl(config.proxy)}${config.realDebridHostname}`;
			const response = await genericAxios.post<AccessTokenResponse>(
				`${baseUrl}/oauth/v2/token`,
				params.toString(),
				{
					headers: {
						'Content-Type': 'application/x-www-form-urlencoded',
					},
				}
			);

			// Cache with 5 minute safety margin before expiry
			const expiresIn = response.data.expires_in || 3600;
			accessTokenCache.set(clientId, {
				data: response.data,
				expiresAt: Date.now() + Math.max(expiresIn - 300, 60) * 1000,
			});

			return response.data;
		} catch (error: any) {
			const status = error?.response?.status;
			if (status === 403) {
				// Token revoked/expired — cache as dead for 1 hour to stop retrying
				accessTokenCache.set(clientId, {
					dead: true,
					refreshToken,
					expiresAt: Date.now() + 3600 * 1000,
				});
				console.error('RD token expired/revoked for client:', clientId.substring(0, 6));
				throw new RdTokenExpiredError(clientId);
			}
			// For other errors (429, network), clear cache so next request retries
			accessTokenCache.delete(clientId);
			console.error('Error fetching access token:', error.message);
			throw error;
		} finally {
			inflightTokenRequests.delete(clientId);
		}
	})();

	inflightTokenRequests.set(clientId, fetchPromise);
	return fetchPromise;
};

// Simple promise cache to prevent duplicate requests
const userRequestCache = new Map<string, Promise<UserResponse>>();
// Cache for time ISO requests - cache for 10 seconds to prevent duplicate calls
const timeISOCache: { promise: Promise<string> | null; timestamp: number } = {
	promise: null,
	timestamp: 0,
};

export const getCurrentUser = async (accessToken: string) => {
	// Check if we already have a pending request for this token
	const cached = userRequestCache.get(accessToken);
	if (cached) {
		return cached;
	}

	// Create the promise and cache it
	const promise = (async () => {
		try {
			const response = await realDebridAxios.get<UserResponse>(
				`${getProxyUrl(config.authProxy)}${config.realDebridHostname}/rest/1.0/user`,
				{
					headers: {
						Authorization: `Bearer ${accessToken}`,
					},
				}
			);
			recordRdOperationEvent('GET /user', response.status);
			return response.data;
		} catch (error: any) {
			const status = axios.isAxiosError(error) ? (error.response?.status ?? 500) : 500;
			recordRdOperationEvent('GET /user', status);
			console.error('Error fetching user information:', error.message);
			throw error;
		} finally {
			// Clean up cache after request completes (success or error)
			setTimeout(() => userRequestCache.delete(accessToken), 100);
		}
	})();

	userRequestCache.set(accessToken, promise);
	return promise;
};

export async function getUserTorrentsList(
	accessToken: string,
	limit: number = 1,
	page: number = 1,
	bare: boolean = false
): Promise<UserTorrentsResult> {
	const apiStart = Date.now();
	try {
		// Add a cache-aware parameter to ensure fresh results for all requests
		// This helps avoid conflicts with the service worker cache
		const cacheParam = `&_fresh=${Date.now()}`;

		const response = await realDebridAxios.get<UserTorrentResponse[]>(
			`${bare ? 'https://app.real-debrid.com' : getProxyUrl(config.authProxy) + config.realDebridHostname}/rest/1.0/torrents?page=${page}&limit=${limit}${cacheParam}`,
			{
				headers: {
					Authorization: `Bearer ${accessToken}`,
				},
				timeout: TORRENT_REQUEST_TIMEOUT,
			}
		);
		recordRdOperationEvent('GET /torrents', response.status);
		console.log(
			`[${new Date().toISOString()}]     RD API call (page=${page}, limit=${limit}): ${Date.now() - apiStart}ms`
		);

		const {
			data,
			headers: { 'x-total-count': totalCount },
		} = response;

		// Parse the totalCount from the headers
		let totalCountValue: number | null = null;
		if (totalCount) {
			totalCountValue = parseInt(totalCount, 10);
			if (isNaN(totalCountValue)) {
				totalCountValue = null;
			}
		}

		// RD occasionally returns a non-array body (e.g. empty object) on 200.
		// Normalize to an empty array so callers can safely iterate.
		const safeData = Array.isArray(data) ? data : [];

		return { data: safeData, totalCount: totalCountValue };
	} catch (error: any) {
		const status = axios.isAxiosError(error) ? (error.response?.status ?? 500) : 500;
		recordRdOperationEvent('GET /torrents', status);
		console.error('Error fetching user torrents list:', error.message);
		throw error;
	}
}

export const getTorrentInfo = async (
	accessToken: string,
	id: string,
	bare: boolean = false
): Promise<TorrentInfoResponse> => {
	try {
		const response = await realDebridAxios.get<TorrentInfoResponse>(
			`${bare ? 'https://app.real-debrid.com' : getProxyUrl(config.authProxy) + config.realDebridHostname}/rest/1.0/torrents/info/${id}`,
			{
				headers: {
					Authorization: `Bearer ${accessToken}`,
				},
			}
		);
		recordRdOperationEvent('GET /torrents/info/{id}', response.status);
		return response.data;
	} catch (error: any) {
		const status = axios.isAxiosError(error) ? (error.response?.status ?? 500) : 500;
		recordRdOperationEvent('GET /torrents/info/{id}', status);
		console.error('Error fetching torrent information:', error.message);
		throw error;
	}
};

/** What the caller knows about an add that RD cannot be asked. */
export type RdAddOptions = {
	/**
	 * Every name the caller knows this release by: the torrent's own name, the
	 * title DMM shows for it, its file names. When one is a name RD blocks
	 * (`isRdBlockedName`), a 451 is RD refusing the release and says nothing
	 * about the account: it must not hold the account's other adds or earn a
	 * retry. A magnet's `dn` and a .torrent's own name are read here, so a
	 * caller with nothing but the hash passes the names DMM stores for it.
	 */
	names?: readonly (string | null | undefined)[];
	/**
	 * Part of a bulk run on this account: space replacements across
	 * overlapping runs in this client.
	 */
	paced?: boolean;
};

/**
 * Bookkeeping every RD add shares, whichever endpoint it uses: wait out a
 * pause the account is in, count the attempt, put the account on pause when
 * RD answers with a 451 the name does not explain, and log the answer so a
 * refusal that has lasted hours is not called a pause (`rdAddOutcomes.ts`).
 * A 451 the name does explain becomes `RdNameRefusedError`.
 *
 * A 429 holds the account's adds for its Retry-After (`RD_ADD_RATE_LIMIT_HOLD_MS`
 * without one) and the add is sent once more after it, unless that wait is
 * long. No other failure is sent again: after a 5xx or a timeout RD may
 * already have created the torrent.
 */
async function sendRdAdd<T>(
	accessToken: string,
	names: readonly (string | null | undefined)[],
	send: () => Promise<T>
): Promise<T> {
	const nameIsBlocked = names.some((name) => !!name && isRdBlockedName(name));
	for (let attempt = 0; ; attempt++) {
		await waitOutRdAddPause(accessToken);
		// Counted before the call, and counted whatever comes back: RD's budget is
		// spent by refused requests too, so a burst that is already being turned away
		// still has to read as a burst.
		recordRdAddAttempt(accessToken);
		let result: T;
		try {
			result = await send();
		} catch (error) {
			if (isRdAddRefusal(error)) {
				if (nameIsBlocked) throw new RdNameRefusedError(error);
				recordRdAddPause(accessToken);
				recordRdAddOutcome(accessToken, false);
			} else if (isRdRateLimit(error)) {
				const holdMs = Math.min(
					Math.max(RD_ADD_RATE_LIMIT_HOLD_MS, retryAfterMs(error) ?? 0),
					RD_ADD_RATE_LIMIT_MAX_HOLD_MS
				);
				recordRdRateLimit(accessToken);
				recordRdAddPause(accessToken, holdMs);
				if (attempt === 0 && holdMs <= RD_ADD_RATE_LIMIT_RETRY_MAX_MS) continue;
			}
			throw error;
		}
		recordRdAddOutcome(accessToken, true);
		return result;
	}
}

export const addHashAsMagnet = async (
	accessToken: string,
	hashOrMagnet: string,
	bare: boolean = false,
	options: RdAddOptions = {}
): Promise<string> => {
	const source = hashOrMagnet.trim();
	const isMagnet = /^magnet:\?/i.test(source);
	const magnetHash = isMagnet ? extractTorrentInputs(source)[0]?.hash : null;
	if ((!isMagnet && !isValidSHA40Hash(source)) || (isMagnet && !magnetHash)) {
		throw new Error(`Invalid SHA40 hash or v1 magnet: ${hashOrMagnet}`);
	}
	const magnet = toMagnetUri(source);
	const dn = isMagnet ? new URLSearchParams(source.slice('magnet:?'.length)).get('dn') : null;

	const send = async () => {
		try {
			const response = await realDebridAxios.post(
				`${bare ? 'https://app.real-debrid.com' : getProxyUrl(config.authProxy) + config.realDebridHostname}/rest/1.0/torrents/addMagnet`,
				qs.stringify({ magnet }),
				rdAddRequest({
					'Content-Type': 'application/x-www-form-urlencoded',
					Authorization: `Bearer ${accessToken}`,
				})
			);
			if (response.status !== 201) {
				recordRdOperationEvent('POST /torrents/addMagnet', response.status);
				throw new Error('Failed to add magnet, status: ' + response.status);
			}
			recordRdOperationEvent('POST /torrents/addMagnet', response.status);
			return response.data.id;
		} catch (error: any) {
			const status = axios.isAxiosError(error) ? (error.response?.status ?? 500) : 500;
			recordRdOperationEvent('POST /torrents/addMagnet', status);
			throw error;
		}
	};
	const add = () => sendRdAdd(accessToken, [...(options.names ?? []), dn], send);
	return options.paced ? runPacedRdAdd(accessToken, add) : add();
};

export const addTorrentFile = async (
	accessToken: string,
	file: File,
	bare: boolean = false // Use proxy by default
): Promise<string> => {
	const arrayBuffer = await file.arrayBuffer();
	// The torrent's own name is the one RD judges the add on.
	return sendRdAdd(accessToken, [torrentNameOf(arrayBuffer)], async () => {
		const response = await realDebridAxios.put(
			`${bare ? 'https://app.real-debrid.com' : getProxyUrl(config.authProxy) + config.realDebridHostname}/rest/1.0/torrents/addTorrent`,
			arrayBuffer,
			rdAddRequest({
				'Content-Type': 'application/octet-stream',
				Authorization: `Bearer ${accessToken}`,
			})
		);
		if (response.status !== 201) {
			throw new Error('Failed to add torrent file, status: ' + response.status);
		}
		return response.data.id;
	});
};

export const selectFiles = async (
	accessToken: string,
	id: string,
	files: string[],
	bare: boolean = false
): Promise<void> => {
	try {
		const response = await realDebridAxios.post(
			`${bare ? 'https://app.real-debrid.com' : getProxyUrl(config.authProxy) + config.realDebridHostname}/rest/1.0/torrents/selectFiles/${id}`,
			qs.stringify({ files: files.join(',') }),
			{
				headers: {
					'Content-Type': 'application/x-www-form-urlencoded',
					Authorization: `Bearer ${accessToken}`,
				},
			}
		);
		recordRdOperationEvent('POST /torrents/selectFiles/{id}', response.status);
	} catch (error: any) {
		const status = axios.isAxiosError(error) ? (error.response?.status ?? 500) : 500;
		recordRdOperationEvent('POST /torrents/selectFiles/{id}', status);
		console.error('Error selecting files:', error.message);
		throw error;
	}
};

export const deleteTorrent = async (
	accessToken: string,
	id: string,
	bare: boolean = false
): Promise<void> => {
	try {
		const response = await realDebridAxios.delete(
			`${bare ? 'https://app.real-debrid.com' : getProxyUrl(config.authProxy) + config.realDebridHostname}/rest/1.0/torrents/delete/${id}`,
			{
				headers: {
					Authorization: `Bearer ${accessToken}`,
				},
			}
		);
		recordRdOperationEvent('DELETE /torrents/delete/{id}', response.status);
	} catch (error: any) {
		const status = axios.isAxiosError(error) ? (error.response?.status ?? 500) : 500;
		recordRdOperationEvent('DELETE /torrents/delete/{id}', status);
		console.error('Error deleting torrent:', error.message);
		throw error;
	}
};

// Normalize RD link ID to 13 characters
function normalizeRdLink(link: string): string {
	const match = link.match(/^(https:\/\/real-debrid\.com\/d\/)([A-Z0-9]+)$/i);
	if (match) {
		const [, base, id] = match;
		return base + id.substring(0, 13);
	}
	return link;
}

export const unrestrictLink = async (
	accessToken: string,
	link: string,
	ipAddress: string,
	bare: boolean = false,
	password?: string
): Promise<UnrestrictResponse> => {
	try {
		const params = new URLSearchParams();
		const clientIp = ipAddress.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1');
		const octets = clientIp.split('.').map(Number);
		const isIpv4 =
			/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clientIp) && octets.every((octet) => octet <= 255);
		const [first, second] = octets;
		const isPrivateIpv4 =
			first === 0 ||
			first === 10 ||
			first === 127 ||
			(first === 169 && second === 254) ||
			(first === 172 && second >= 16 && second <= 31) ||
			(first === 192 && second === 168) ||
			(first === 100 && second >= 64 && second <= 127);
		// Keep the existing native IPv6 pass-through; do not infer RD's IPv6 policy.
		if ((isIpv4 && !isPrivateIpv4) || (clientIp.includes(':') && /^\d/.test(clientIp))) {
			params.append('ip', clientIp);
		}
		params.append('link', normalizeRdLink(link));
		if (password) {
			params.append('password', password);
		}

		const response = await realDebridAxios.post<UnrestrictResponse>(
			`${bare ? 'https://app.real-debrid.com' : getProxyUrl(config.authProxy) + config.realDebridHostname}/rest/1.0/unrestrict/link`,
			params.toString(),
			{
				headers: {
					'Content-Type': 'application/x-www-form-urlencoded',
					Authorization: `Bearer ${accessToken}`,
				},
			}
		);
		recordRdOperationEvent('POST /unrestrict/link', response.status);
		return response.data;
	} catch (error: any) {
		const status = axios.isAxiosError(error) ? (error.response?.status ?? 500) : 500;
		recordRdOperationEvent('POST /unrestrict/link', status);
		console.error('Error checking unrestrict:', error.message);
		throw error;
	}
};

export const proxyUnrestrictLink = async (
	accessToken: string,
	link: string
): Promise<UnrestrictResponse> => {
	// DMM's unrestrict worker is for debridmediamanager.com only; a self-hosted copy
	// keeps the token on its own server. Callers read only the filename and streamable.
	if (!isOfficialDmm()) return unrestrictLink(accessToken, link, '');
	try {
		const body = JSON.stringify({ link });
		const headers = {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${accessToken}`,
		};

		const response = await genericAxios.post<UnrestrictResponse>(
			`https://unrestrict.debridmediamanager.com/`,
			body,
			{ headers }
		);

		recordRdOperationEvent('POST /unrestrict/link', response.status);
		return response.data;
	} catch (error: any) {
		const status = axios.isAxiosError(error) ? (error.response?.status ?? 500) : 500;
		recordRdOperationEvent('POST /unrestrict/link', status);
		console.error('Error checking unrestrict:', error.message);
		throw error;
	}
};

export const getTimeISO = async (): Promise<string> => {
	const now = Date.now();
	const CACHE_DURATION = 10000; // 10 seconds

	// Check if we have a valid cached response
	if (timeISOCache.promise && now - timeISOCache.timestamp < CACHE_DURATION) {
		return timeISOCache.promise;
	}

	// Create new promise and cache it
	const promise = (async () => {
		try {
			const response = await genericAxios.get<string>(
				`${getProxyUrl(config.proxy)}${config.realDebridHostname}/rest/1.0/time/iso`
			);
			return response.data;
		} catch (error: any) {
			console.error('Error fetching time:', error.message);
			// Clear cache on error so next call will retry
			timeISOCache.promise = null;
			timeISOCache.timestamp = 0;
			throw error;
		}
	})();

	// Update cache
	timeISOCache.promise = promise;
	timeISOCache.timestamp = now;

	return promise;
};

export const __testing = {
	realDebridAxios,
	genericAxios,
	clearUserRequestCache: () => {
		userRequestCache.clear();
	},
	resetTimeISOCache: () => {
		timeISOCache.promise = null;
		timeISOCache.timestamp = 0;
	},
	clearAccessTokenCache: () => {
		accessTokenCache.clear();
		inflightTokenRequests.clear();
	},
};
