// Sponsor gate for the Newznab aggregation endpoint.
//
// Same resolution as the zurg endpoints — `Sponsors.dmmApiKey`, never the
// `DmmApiKeys` table, so a lapsed sponsorship and a key reset both take effect
// (see pages/api/zurg/auth.ts for why) — but it answers in Newznab's protocol
// instead of JSON, so nothing is written to the response here. The caller turns
// the code into an `<error/>` document, because *arr clients read that document
// and several treat a non-200 as an unreachable indexer without looking at it.

import { recordLapsedKeyHit } from '@/services/lapsedKeyHits';
import { repository as db } from '@/services/repository';
import { sponsorUrl } from '@/utils/gatekeeper';
import { RESELLER_INACTIVE, RESELLER_KEY_PREFIX } from '@/utils/resellerAccess';
import type { NextApiRequest } from 'next';

/**
 * Newznab's own credential codes: 100 is bad credentials, 101 is an account
 * that exists but is not entitled. Split on purpose, exactly as the zurg gate
 * splits them — the key is a 64-char sha256 digest so there is no enumeration
 * to protect against, and a sponsor whose sponsorship lapsed otherwise sees
 * "incorrect credentials" and re-copies the same working key forever.
 */
export const NEWZNAB_BAD_CREDENTIALS = 100;
export const NEWZNAB_LAPSED_SPONSORSHIP = 101;

/**
 * The `<error description>` (or JSON message) for a credential code.
 *
 * Prowlarr and the *arrs log the description, so each says where the fix is.
 * The gatekeeper link carries `?ref=dmm/<endpoint>-<code>`, so a sponsorship
 * bought from it says which endpoint's error sent the buyer.
 */
export function newznabAuthMessage(
	code: 100 | 101,
	endpoint: 'torznab' | 'newznab' | 'arr'
): string {
	const url = sponsorUrl(`${endpoint}-${code}`);
	return code === NEWZNAB_BAD_CREDENTIALS
		? `Incorrect user credentials. Your DMM API key is on ${url}`
		: `Your sponsorship is no longer active. Renew it on ${url}`;
}

export type NewznabAuthResult =
	{ sponsor: { shortId: string } } | { errorCode: 100 | 101; message?: string };

/**
 * The DMM API key the caller presented.
 *
 * `apikey` first because that is where every Newznab client puts it — Prowlarr,
 * Sonarr and Radarr all build the query string and none of them can be told to
 * send a header. The header is the fallback for a person testing with curl.
 *
 * Exported so the search handler can put the *caller's* key into the enclosure
 * URLs it emits without re-deriving the precedence rule: a grab has to arrive
 * authenticated, and a client that authenticated by header still follows an
 * enclosure URL as a plain GET.
 */
export function newznabApiKey(req: NextApiRequest): string {
	const fromQuery = req.query.apikey;
	if (typeof fromQuery === 'string' && fromQuery.trim()) return fromQuery.trim();

	const fromHeader = req.headers['x-api-key'];
	if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader.trim();

	return '';
}

/**
 * Resolves the sponsorship behind a request, or the Newznab error code to
 * answer with. Never writes to the response.
 */
export async function resolveNewznabSponsor(
	req: NextApiRequest,
	/** Where the key was presented, for the lapsed-key record. */
	surface: 'torznab' | 'newznab' | 'arr'
): Promise<NewznabAuthResult> {
	const apiKey = newznabApiKey(req);
	// `getSponsorByDmmApiKey` validates the digest shape itself and answers null
	// for anything else, so a missing key and a malformed one land together.
	if (!apiKey) return { errorCode: NEWZNAB_BAD_CREDENTIALS };

	if (apiKey.startsWith(RESELLER_KEY_PREFIX) && surface !== 'arr') {
		const member = await db.getResellerAccess({ dmmApiKey: apiKey });
		if (!member)
			return { errorCode: NEWZNAB_BAD_CREDENTIALS, message: 'Incorrect DMM reseller key.' };
		if (!member.isSponsor) {
			return { errorCode: NEWZNAB_LAPSED_SPONSORSHIP, message: RESELLER_INACTIVE };
		}
		return { sponsor: member };
	}

	const sponsor = await db.getSponsorByDmmApiKey(apiKey);
	if (!sponsor) return { errorCode: NEWZNAB_BAD_CREDENTIALS };
	if (!sponsor.isSponsor) {
		recordLapsedKeyHit(sponsor, surface);
		return { errorCode: NEWZNAB_LAPSED_SPONSORSHIP };
	}

	return { sponsor };
}

/**
 * The rate-limit identifier every Newznab budget of a sponsorship is counted
 * under. Keyed on the sponsorship, not on an IP: one sponsor's *arr fleet shares
 * one budget wherever the boxes run from. One spelling, because the usage page
 * reads the same counters the endpoint spends.
 */
export function newznabBudgetId(shortId: string): string {
	return `sponsor:${shortId}`;
}
