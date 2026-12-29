import { checkFiles, openable } from '@/services/httpStreams/resolver';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { MAX_CHECKED } from '@/utils/httpStreams';
import { validateOwnPageRequest } from '@/utils/ownPageRequest';
import type { NextApiRequest, NextApiResponse } from 'next';

// POST /api/http-streams/check {urls}: which of the file links on the viewer's screen turned out
// not to play, and how many the resolver is still to look at. Never waits for a file host.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'POST') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	if (!validateOwnPageRequest(req, res)) return;
	res.setHeader('Cache-Control', 'private, no-store');

	const urls: unknown = req.body?.urls;
	if (
		!Array.isArray(urls) ||
		urls.length > MAX_CHECKED ||
		!urls.every((url) => typeof url === 'string' && url.length <= 2048)
	) {
		return res.status(400).json({ error: `urls must be at most ${MAX_CHECKED} links` });
	}
	const opens = await openable();
	return res.status(200).json(await checkFiles(opens ? urls.filter(opens) : [], true));
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
