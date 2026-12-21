import { getPremiumizeItemDetails } from '@/services/premiumize';
import { repository as db } from '@/services/repository';
import {
	CAST_PLAY_DEADLINE_MS,
	classifyCastError,
	settleWithin,
	withinPlayDeadline,
} from '@/utils/castAddonFailure';
import { sendPlayFailure } from '@/utils/castAddonResponses';
import { NextApiRequest, NextApiResponse } from 'next';

// Play one file out of the user's own Premiumize cloud.
//
// Unlike a cast - which resolves a hash with `transfer/directdl` and stores
// nothing - a library entry already lives in the account, so the file id is the
// handle and `item/details` mints the link. It is minted per play rather than
// stored in the meta because Premiumize's CDN links expire on a schedule it does
// not document, while a client can hold a cached meta for far longer.
//
// A player never shows a response body, so a failure the member can act on
// redirects to a short video that says what to do, as the cast play route does.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	const started = Date.now();
	res.setHeader('access-control-allow-origin', '*');
	res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

	const { userid, id } = req.query;
	if (typeof userid !== 'string' || typeof id !== 'string') {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Invalid "userid" or "id" query parameter',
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

	let details;
	try {
		const outcome = await settleWithin(
			getPremiumizeItemDetails(profile.apiKey, id),
			CAST_PLAY_DEADLINE_MS - (Date.now() - started)
		);
		if (outcome.timedOut) {
			return sendPlayFailure(
				res,
				'pm',
				'unavailable',
				`no answer within ${CAST_PLAY_DEADLINE_MS / 1000}s`
			);
		}
		details = outcome.value;
	} catch (error) {
		const code = (error as { code?: unknown } | null)?.code;
		const message = error instanceof Error ? error.message : 'Unknown error';
		return sendPlayFailure(
			res,
			'pm',
			classifyCastError(error),
			typeof code === 'string' ? `${code} ${message}` : message
		);
	}

	// `stream_link` is the transcoded rendition and is only present for files
	// Premiumize decided to transcode; `link` is the original and always there.
	const url = details.stream_link || details.link;
	if (!url) {
		return sendPlayFailure(res, 'pm', 'unplayable', `item ${id} has no link`);
	}
	res.redirect(url);
}
