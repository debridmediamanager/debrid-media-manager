import { BAD_TOKEN, DebridLinkError } from '@/services/debridLink';
import { handleDebridLinkOAuthRequest } from '@/services/debridLinkOAuthProxy';
import { repository as db } from '@/services/repository';

interface CastCredential {
	apiKey: string;
	refreshToken?: string | null;
}

// Coalesce renewals within this worker. Re-read storage too: another worker or
// browser may already have renewed the rejected access token.
const renewing = new Map<string, Promise<string>>();

/** How long to wait for a sibling replica's renewal to be saved. */
export const SIBLING_RENEWAL_WAIT_MS = 2_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The stored access token when another worker renewed after `seen`, else null. */
async function renewedElsewhere(userId: string, seen: CastCredential): Promise<string | null> {
	for (const wait of [0, SIBLING_RENEWAL_WAIT_MS]) {
		if (wait) await sleep(wait);
		const stored = await db.getDebridLinkCastProfile(userId);
		if (!stored) return null;
		if (stored.apiKey !== seen.apiKey || stored.refreshToken !== seen.refreshToken) {
			return stored.apiKey;
		}
	}
	return null;
}

async function renew(userId: string, rejected: CastCredential): Promise<string> {
	const pending = renewing.get(userId);
	if (pending) return pending;

	const renewal = (async () => {
		const current = await db.getDebridLinkCastProfile(userId);
		if (!current) throw new Error('Debrid-Link Cast profile no longer exists');
		if (current.apiKey !== rejected.apiKey) return current.apiKey;
		if (!current.refreshToken) {
			throw new DebridLinkError('Debrid-Link sign-in required', BAD_TOKEN);
		}

		const result = await handleDebridLinkOAuthRequest({
			method: 'POST',
			action: 'refresh',
			body: { refresh_token: current.refreshToken },
		});
		const accessToken = result.body.access_token;
		// Debrid-Link answers a refresh token it no longer accepts with a 400
		// `invalid_grant` (src/test/fixtures/debridlink). Only a new sign-in on
		// DMM helps then, so it is read like a refused key. Any other failure,
		// an outage or a timeout included, says nothing about the token.
		if (result.body.error === 'invalid_grant') {
			// DMM runs several replicas and this map only coalesces inside one. A
			// sibling may have renewed with the same refresh token a moment ago,
			// which Debrid-Link may then refuse here, so a newer stored credential
			// wins before the member is told to sign in again.
			const renewed = await renewedElsewhere(userId, current);
			if (renewed) return renewed;
			throw new DebridLinkError(
				'Debrid-Link sign-in expired - sign in again on DMM',
				BAD_TOKEN
			);
		}
		if (result.httpStatus !== 200 || typeof accessToken !== 'string' || !accessToken) {
			// Do not surface provider descriptions: they may echo credentials.
			throw new Error('Debrid-Link credential renewal failed - sign in again on DMM');
		}
		const refreshToken =
			typeof result.body.refresh_token === 'string' && result.body.refresh_token
				? result.body.refresh_token
				: current.refreshToken;
		await db.saveDebridLinkCastProfile(
			userId,
			accessToken,
			undefined,
			undefined,
			undefined,
			undefined,
			refreshToken
		);
		return accessToken;
	})();
	const tracked = renewal.finally(() => renewing.delete(userId));
	renewing.set(userId, tracked);
	return tracked;
}

/** Retry once on badToken; quota, lockout and other refusals never trigger OAuth. */
export async function withDebridLinkCastToken<T>(
	userId: string,
	profile: CastCredential,
	operation: (token: string) => Promise<T>
): Promise<T> {
	try {
		return await operation(profile.apiKey);
	} catch (error) {
		if (
			!(error instanceof DebridLinkError) ||
			error.code !== BAD_TOKEN ||
			!profile.refreshToken
		) {
			throw error;
		}
		const token = await renew(userId, profile);
		return operation(token);
	}
}
