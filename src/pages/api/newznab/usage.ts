import { newznabBudgetId } from '@/services/newznab/auth';
import {
	peekRateLimitFor,
	RATE_LIMIT_CONFIGS,
	withIpRateLimit,
} from '@/services/rateLimit/withRateLimit';
import { requireSponsor } from '@/utils/requireSponsor';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * How many of the day's Newznab grabs a sponsorship has spent, for the counter
 * on /newznab.
 *
 * Read from the very counter `/api/newznab/api` enforces, and read without
 * spending from it, so the page shows what the next grab will be judged against.
 * The window rolls over 24 hours rather than resetting at midnight, which is why
 * the answer says when the next grab frees up instead of when a day starts.
 *
 * Authenticated by the sponsor token the site already holds, not the API key: a
 * sponsor who never pasted the key into this browser still gets the count.
 */
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		return res.status(405).json({ error: 'Method not allowed' });
	}

	const sponsor = await requireSponsor(req, res);
	if (!sponsor) return;

	const id = newznabBudgetId(sponsor.shortId);
	const [grabs, burst, failed] = await Promise.all([
		peekRateLimitFor(id, RATE_LIMIT_CONFIGS.newznabGrabDay),
		peekRateLimitFor(id, RATE_LIMIT_CONFIGS.newznabGrab),
		peekRateLimitFor(id, RATE_LIMIT_CONFIGS.newznabGrabFailedDay),
	]);

	res.setHeader('Cache-Control', 'no-store');
	return res.status(200).json({ grabs, burst, failed });
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.newznabUsage);
