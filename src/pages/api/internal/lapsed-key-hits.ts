import { getLapsedKeyHitStore, LAPSED_HITS_TTL_SECONDS } from '@/services/lapsedKeyHits';
import { hasInternalSecret } from '@/utils/internalAuth';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * Lapsed sponsors whose tools still call DMM with their key, for gatekeeper's
 * win-back: `GET ?since=<ISO date or epoch ms>`, default and floor 30 days ago.
 *
 * Answers `{ since, generatedAt, sponsors: LapsedKeyHit[] }`, most recent first:
 * Sponsorship ID, GitHub login, first and last hit, hits per UTC day and the
 * last hit per surface. No key and no email: nothing gatekeeper does not hold.
 *
 * Authenticated with `LAPSED_KEY_HITS_SECRET` as `Authorization: Bearer <secret>`,
 * a secret of its own so that gatekeeper, the one caller, gains nothing else:
 * not the metadata API, not nzb2rd's sponsor check. A Redis failure
 * answers 503, never an empty list that would read as "nobody".
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		res.setHeader('Allow', 'GET');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	if (!hasInternalSecret(req, process.env.LAPSED_KEY_HITS_SECRET)) {
		return res.status(401).json({ error: 'Unauthorized' });
	}

	const now = Date.now();
	const floor = now - LAPSED_HITS_TTL_SECONDS * 1000;
	let since = floor;
	const raw = typeof req.query.since === 'string' ? req.query.since.trim() : '';
	if (raw) {
		const parsed = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
		if (!Number.isFinite(parsed)) {
			return res
				.status(400)
				.json({ error: 'since must be an ISO date or epoch milliseconds' });
		}
		since = Math.max(parsed, floor);
	}

	res.setHeader('Cache-Control', 'private, no-store');
	try {
		const sponsors = await getLapsedKeyHitStore().list(since);
		return res.status(200).json({
			since: new Date(since).toISOString(),
			generatedAt: new Date(now).toISOString(),
			sponsors,
		});
	} catch (error) {
		console.error(
			'Reading lapsed key hits failed:',
			error instanceof Error ? error.message : String(error)
		);
		return res.status(503).json({ error: 'Could not read lapsed key hits right now' });
	}
}
