import { isCompleteOAuth, isValidImdbId, submitNzb } from '@/services/nzb2rd';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import { MAX_NZB_BYTES } from '@/services/sabnzbdProxy';
import { BLOCKED_MESSAGE, isNzbBlocked } from '@/services/takedown/blocklist';
import { safeNzbName } from '@/utils/nzbName';
import { validateOwnPageRequest } from '@/utils/ownPageRequest';
import { sponsorIdOfRequest } from '@/utils/requireSponsor';
import { safeReturnPath } from '@/utils/transferContext';
import type { NextApiRequest, NextApiResponse } from 'next';

// JSON escaping makes the body a little larger than the NZB it carries.
export const config = { api: { bodyParser: { sizeLimit: '40mb' } } };

// Send an NZB the user picked from their own disk to nzb2rd, which fetches it
// off Usenet and adds it to their Real-Debrid account. Unlike `jobs.ts` there is
// no indexer release id, so no cross-user dedup and no alternates.
//
// `imdbId` is optional: with one, the finished release is filed under that title
// for everyone, as a release sent from a title page is. Without one it only
// lands in the uploader's own library.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'POST') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	if (!validateOwnPageRequest(req, res)) return;

	const { nzbText, name, rdKey, oauth, imdbId, returnPath } = req.body ?? {};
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
	if (imdbId !== undefined && !isValidImdbId(imdbId)) {
		return res.status(400).json({ error: 'imdbId must look like tt1234567' });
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
			imdbId,
			rdKey,
			// `rdKey` expires 24h after login and the queue can be days deep.
			oauth: isCompleteOAuth(oauth) ? oauth : null,
			sponsor: await sponsorIdOfRequest(req, 'nzb2rd'),
		});
		if (imdbId && status < 300 && data?.id) {
			// What gives the row its link back to the title page.
			await db
				.recordTransferMeta({
					source: 'nzb2rd',
					jobId: data.id,
					imdbId,
					returnPath: safeReturnPath(returnPath),
				})
				.catch((e) => console.error('Recording transfer context failed:', e));
		}
		return res.status(status).json(data);
	} catch (error) {
		console.error('nzb2rd upload failed:', error);
		return res.status(502).json({ error: 'nzb2rd service unreachable' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
