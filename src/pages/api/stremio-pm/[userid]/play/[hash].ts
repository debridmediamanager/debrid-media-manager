import { checkPremiumizeCache, directDownloadPremiumize } from '@/services/premiumize';
import { repository as db } from '@/services/repository';
import {
	type CastPlayFailure,
	classifyCastError,
	settleWithin,
	withinPlayDeadline,
} from '@/utils/castAddonFailure';
import { sendPlayFailure } from '@/utils/castAddonResponses';
import {
	matchPremiumizeFile,
	premiumizePlaybackUrl,
	premiumizeVideoFiles,
} from '@/utils/premiumizeCastFiles';
import { NextApiRequest, NextApiResponse } from 'next';

// Play a Premiumize cast.
//
// There is no stored link to redeem. `transfer/directdl` resolves the hash to
// signed CDN links in one stateless call - nothing lands in the account - so the
// link is minted here, fresh, with the *viewer's* key. That is what makes a cast
// playable by someone other than the caster, and it is also what keeps the
// bandwidth on the right account: Premiumize bills the minting customer.
//
// A player never shows a response body, so every failure the member can act
// on redirects to a short video that says what to do, as the other providers'
// play routes do. A cached release can still hold nothing a player opens - a
// disc image, a zip or a RAR set (2026-12-20 fixture) - and that one says to
// pick another stream rather than leaving a bare error.
/**
 * How long a play may take before it answers. Nginx Proxy Manager cuts the
 * request at 60 s and each Premiumize call may take 30 s, so a slow `directdl`
 * followed by a slow `cache/check` would answer nobody. The check only runs in
 * what is left of this budget, and is skipped below {@link MIN_CHECK_MS}.
 */
const PLAY_DEADLINE_MS = 25_000;
const MIN_CHECK_MS = 2_000;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	const started = Date.now();
	res.setHeader('access-control-allow-origin', '*');
	res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

	const { userid, hash, file } = req.query;
	if (typeof userid !== 'string' || typeof hash !== 'string') {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Invalid "userid" or "hash" query parameter',
		});
		return;
	}

	let profile: { apiKey: string } | null;
	try {
		profile = await withinPlayDeadline(db.getPremiumizeCastProfile(userid), started);
	} catch (error) {
		return sendPlayFailure(
			res,
			'pm',
			'unavailable',
			`profile lookup: ${error instanceof Error ? error.message : 'Unknown error'}`
		);
	}
	if (!profile) {
		return sendPlayFailure(res, 'pm', 'not-connected', 'no cast profile');
	}

	let content;
	try {
		const outcome = await settleWithin(
			directDownloadPremiumize(profile.apiKey, hash),
			PLAY_DEADLINE_MS - (Date.now() - started)
		);
		if (outcome.timedOut) {
			return sendPlayFailure(
				res,
				'pm',
				'unavailable',
				`no answer within ${PLAY_DEADLINE_MS / 1000}s`
			);
		}
		content = outcome.value;
	} catch (error) {
		const code = (error as { code?: unknown } | null)?.code;
		const message = error instanceof Error ? error.message : 'Unknown error';
		const budget = PLAY_DEADLINE_MS - (Date.now() - started);
		return sendPlayFailure(
			res,
			'pm',
			await failureAfterCacheCheck(profile.apiKey, hash, classifyCastError(error), budget),
			typeof code === 'string' ? `${code} ${message}` : message
		);
	}

	const files = premiumizeVideoFiles(content);
	if (files.length === 0) {
		return sendPlayFailure(
			res,
			'pm',
			'unplayable',
			`no video files in ${hash} (${content.length} files)`
		);
	}

	const wanted = matchPremiumizeFile(files, typeof file === 'string' ? file : undefined);
	if (!wanted) {
		return sendPlayFailure(res, 'pm', 'gone', `file "${file}" is not in ${hash}`);
	}

	const url = premiumizePlaybackUrl(wanted);
	if (typeof url !== 'string' || !url.startsWith('https://')) {
		return sendPlayFailure(res, 'pm', 'unavailable', `no usable link for "${wanted.path}"`);
	}
	res.redirect(url);
}

/**
 * Premiumize reports a release that left its cache as `service_unsupported`
 * one time and `transient_error` another, and uses both for outages too, so
 * the code cannot tell "gone for good" from "try again". `cache/check` can
 * (see src/services/premiumize.ts). A failed check keeps the temporary answer.
 */
async function failureAfterCacheCheck(
	apiKey: string,
	hash: string,
	failure: CastPlayFailure,
	budgetMs: number
): Promise<CastPlayFailure> {
	if (failure !== 'unavailable' || budgetMs < MIN_CHECK_MS) return failure;
	try {
		const check = await settleWithin(checkPremiumizeCache(apiKey, [hash]), budgetMs);
		if (check.timedOut) return failure;
		const [result] = check.value;
		return result && !result.cached ? 'gone' : failure;
	} catch {
		return failure;
	}
}
