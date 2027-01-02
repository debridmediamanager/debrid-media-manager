import type { NextApiRequest, NextApiResponse } from 'next';

import { runServerChecksHere } from '@/lib/observability/serverChecks';
import { secretEquals } from '@/utils/secretEquals';

/** Called by the cron tick, on the `checks` service, to keep the work out of web replicas. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	// Refused when unset, so a deploy that loses the env var cannot open it to anyone.
	const expected = process.env.CRON_SECRET;
	if (!expected || !secretEquals(req.headers['x-cron-secret'], expected)) {
		return res.status(401).json({ error: 'Unauthorized' });
	}
	// Set where another service does this work, so here it would freeze a web replica.
	if (process.env.SERVER_CHECKS_URL) {
		return res.status(409).json({ error: 'The checks run in another service' });
	}
	try {
		return res.status(200).json(await runServerChecksHere());
	} catch (error) {
		console.error('[ServerChecks] Failed:', error);
		return res.status(500).json({ error: 'Server checks failed' });
	}
}
