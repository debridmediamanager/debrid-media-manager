import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import { supportUsenetLookup } from '@/services/supportUsenet';
import { hasInternalSecret } from '@/utils/internalAuth';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * GET /api/support/usenet?discord=<Discord user id>, for the Discord support bot.
 *
 * Answers, for the person who opened a support thread, what their Usenet grabs
 * through DMM's SABnzbd endpoint are doing: whether any arrived as a sponsor's,
 * the daily allowance used and when it frees, and their recent jobs
 * (`services/supportUsenet.ts`). No key, token, email or account id is in it.
 *
 * `Authorization: Bearer <SUPPORT_USENET_LOOKUP_KEY>`. Without it, or with the
 * variable unset, it answers like a route that does not exist.
 */
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (!hasInternalSecret(req, process.env.SUPPORT_USENET_LOOKUP_KEY)) {
		return res.status(404).json({ error: 'Not found' });
	}
	res.setHeader('Cache-Control', 'no-store');
	if (req.method !== 'GET') {
		res.setHeader('Allow', 'GET');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	const discord = typeof req.query.discord === 'string' ? req.query.discord.trim() : '';
	if (!/^\d{17,20}$/.test(discord)) {
		return res.status(400).json({ error: 'discord must be a Discord user id' });
	}
	try {
		const sponsor = await db.getSponsorByDiscordUserId(discord);
		return res.status(200).json(await supportUsenetLookup(sponsor));
	} catch (error) {
		console.error('Support Usenet lookup failed:', error);
		return res.status(500).json({ error: 'Lookup failed' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.supportLookup);
