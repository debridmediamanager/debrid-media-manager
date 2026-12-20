import { recordLapsedKeyHit } from '@/services/lapsedKeyHits';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import { ProviderProbeError, validateProviderKey } from '@/services/torznab/providerCache';
import { readBearerKey } from '@/utils/providerKeyHeader';
import { requireSponsor, SPONSOR_HEADER } from '@/utils/requireSponsor';
import { RESELLER_INACTIVE, RESELLER_KEY_PREFIX } from '@/utils/resellerAccess';
import {
	isTorznabLiveService,
	LIVE_SERVICE_LABELS,
	maskProviderKey,
	type TorznabLiveService,
} from '@/utils/sponsorProviders';
import { NextApiRequest, NextApiResponse } from 'next';

/**
 * The debrid keys a sponsor links for the Torznab feed's availability filters.
 *
 * Real-Debrid and AllDebrid are absent on purpose: their availability comes from
 * DMM's own tables, so `/api/torznab/rd/cached` works for every sponsor with
 * nothing linked and must never start asking for a credential.
 *
 * The key is kept here rather than carried in the feed URL. An indexer URL sits
 * in plaintext in every *arr's config, is copied into forum posts when something
 * breaks, and arrives in DMM's own access logs in full - all three are places a
 * debrid key must not be.
 *
 * Three ways in. DMM's own page sends the signed sponsor token. A sponsor's
 * own tool sends their DMM API key, as `Authorization: Bearer <key>` or in
 * `x-api-key`, and the key is resolved against the live sponsorship on every
 * request, as the Torznab gate does: tools that can carry one secret per
 * request (an Infuse search endpoint, an MCP proxy) cannot also keep a token
 * fresh. Reseller members send their `dmr_` key the same way, scoped to their
 * own membership. Never the query string: a key there is in the access log
 * before this handler runs.
 */

export interface LinkedProviderResponse {
	service: TorznabLiveService;
	label: string;
	/** Masked. The stored key is never returned. */
	hint: string;
	updatedAt: string;
}

function bodyService(req: NextApiRequest): TorznabLiveService | null {
	const raw = typeof req.body?.service === 'string' ? req.body.service.trim() : '';
	return isTorznabLiveService(raw) ? raw : null;
}

async function listFor(shortId: string): Promise<LinkedProviderResponse[]> {
	const linked = await db.listSponsorProviderKeys(shortId);
	return linked.map((row) => ({
		service: row.service,
		label: LIVE_SERVICE_LABELS[row.service],
		hint: row.hint,
		updatedAt: row.updatedAt.toISOString(),
	}));
}

async function resellerOwner(key: string, res: NextApiResponse) {
	try {
		const membership = await db.getResellerAccess({ dmmApiKey: key });
		if (membership?.isSponsor) return membership;
		res.status(401).json({ error: RESELLER_INACTIVE });
	} catch {
		res.status(503).json({ error: 'Could not verify membership right now' });
	}
	return null;
}

async function providerKeyOwner(req: NextApiRequest, res: NextApiResponse) {
	const bearer = readBearerKey(req);
	if (bearer?.startsWith(RESELLER_KEY_PREFIX)) return resellerOwner(bearer, res);

	// The page's signed token decides whenever it is sent, so the page behaves
	// exactly as before whatever else rides along.
	if (req.headers[SPONSOR_HEADER] !== undefined) return requireSponsor(req, res);

	// Headers only: a key in the query string is in the access log already.
	const header = req.headers['x-api-key'];
	const key = bearer ?? (typeof header === 'string' && header.trim() ? header.trim() : null);
	if (!key) return requireSponsor(req, res);
	if (key.startsWith(RESELLER_KEY_PREFIX)) return resellerOwner(key, res);

	try {
		const sponsor = await db.getSponsorByDmmApiKey(key);
		if (!sponsor) {
			res.status(401).json({ error: 'Invalid API key' });
			return null;
		}
		// Split from "invalid" as the zurg and Newznab gates split it: the key is
		// a sha256 digest, so there is nothing to enumerate, and a lapsed sponsor
		// told "invalid" re-copies the same key forever.
		if (!sponsor.isSponsor) {
			recordLapsedKeyHit(sponsor, 'sponsor-api');
			res.status(401).json({ error: 'Sponsorship is no longer active' });
			return null;
		}
		return sponsor;
	} catch {
		res.status(503).json({ error: 'Could not verify sponsorship right now' });
		return null;
	}
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
	const owner = await providerKeyOwner(req, res);
	if (!owner) return;

	if (req.method === 'GET') {
		return res.status(200).json({ linked: await listFor(owner.shortId) });
	}

	if (req.method === 'POST') {
		const service = bodyService(req);
		if (!service) {
			return res.status(400).json({ error: 'Unknown service' });
		}

		const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
		if (!apiKey) {
			return res.status(400).json({ error: 'Missing API key' });
		}

		// Checked against the provider before it is stored, with the same call
		// the feed makes. A key that only fails at search time turns into an
		// empty feed, which reads as "there are no releases" rather than as a
		// typo made in this form.
		try {
			await validateProviderKey(service, apiKey);
		} catch (error) {
			if (error instanceof ProviderProbeError) {
				return res.status(400).json({ error: error.message });
			}
			throw error;
		}

		await db.setSponsorProviderKey(owner.shortId, service, apiKey);
		return res.status(200).json({
			linked: await listFor(owner.shortId),
			hint: maskProviderKey(apiKey),
		});
	}

	if (req.method === 'DELETE') {
		const service = bodyService(req);
		if (!service) {
			return res.status(400).json({ error: 'Unknown service' });
		}
		await db.removeSponsorProviderKey(owner.shortId, service);
		return res.status(200).json({ linked: await listFor(owner.shortId) });
	}

	return res.status(405).json({ error: 'Method not allowed' });
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.sponsor);
