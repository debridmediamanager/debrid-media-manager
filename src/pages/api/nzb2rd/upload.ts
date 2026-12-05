import { isCompleteOAuth, submitNzb } from '@/services/nzb2rd';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { MAX_NZB_BYTES } from '@/services/sabnzbdProxy';
import { BLOCKED_MESSAGE, isNzbBlocked } from '@/services/takedown/blocklist';
import { safeNzbName } from '@/utils/nzbName';
import { validateOwnPageRequest } from '@/utils/ownPageRequest';
import { sponsorIdOfRequest } from '@/utils/requireSponsor';
import type { NextApiRequest, NextApiResponse } from 'next';

// JSON escaping makes the body a little larger than the NZB it carries.
export const config = { api: { bodyParser: { sizeLimit: '40mb' } } };

// Send an NZB the user picked from their own disk to nzb2rd, which fetches it
// off Usenet and adds it to their Real-Debrid account. Unlike `jobs.ts` there is
// no indexer release id, so no cross-user dedup and no alternates.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'POST') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	if (!validateOwnPageRequest(req, res)) return;

	const { nzbText, name, rdKey, oauth } = req.body ?? {};
	if (typeof nzbText !== 'string' || !nzbText.trim()) {
		return res.status(400).json({ error: 'The NZB file is empty' });
	}
	if (nzbText.length > MAX_NZB_BYTES) {
		return res.status(413).json({ error: 'NZB is too large' });
	}
	if (!/<nzb[\s>]/i.test(nzbText)) {
		return res.status(400).json({ error: 'That file is not an NZB' });
	}
	if (typeof name !== 'string' || !name.trim()) {
		return res.status(400).json({ error: 'name is required' });
	}
	if (typeof rdKey !== 'string' || !rdKey) {
		return res.status(400).json({ error: 'rdKey is required' });
	}

	const nzbName = safeNzbName(name);
	// The filename is what nzb2rd names the release by, so it is checked too.
	if (await isNzbBlocked(nzbText, nzbName.replace(/\.nzb$/i, ''))) {
		return res.status(451).json({ error: BLOCKED_MESSAGE });
	}

	try {
		const { status, data } = await submitNzb({
			nzbText,
			nzbName,
			rdKey,
			// `rdKey` expires 24h after login and the queue can be days deep.
			oauth: isCompleteOAuth(oauth) ? oauth : null,
			sponsor: await sponsorIdOfRequest(req),
		});
		return res.status(status).json(data);
	} catch (error) {
		console.error('nzb2rd upload failed:', error);
		return res.status(502).json({ error: 'nzb2rd service unreachable' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
