import { exploreOffcloudCloud, joinExploreWithCacheInfo } from '@/services/offcloud';
import { repository as db } from '@/services/repository';
import {
	CAST_PLAY_DEADLINE_MS,
	classifyCastError,
	settleWithin,
	withinPlayDeadline,
} from '@/utils/castAddonFailure';
import { sendPlayFailure } from '@/utils/castAddonResponses';
import { matchOffcloudFile, offcloudVideoFiles } from '@/utils/offcloudCastFiles';
import { NextApiRequest, NextApiResponse } from 'next';

// Play one file out of the user's own Offcloud cloud.
//
// Unlike a cast - which resolves a hash and cleans up after itself - a library
// entry already lives in the account, so its `requestId` is the handle and
// nothing is added or removed here. The link is minted per play rather than
// stored in the meta because an Offcloud CDN URL is signed with a mint
// timestamp, while a client can hold a cached meta for far longer - and
// because the URL carries the account's own token, which must not be written
// into anything a client stores.
//
// A player never shows a response body, so a failure the member can act on
// redirects to a short video that says what to do, as the cast play route does.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	const started = Date.now();
	res.setHeader('access-control-allow-origin', '*');
	res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

	const { userid, id, file } = req.query;
	if (typeof userid !== 'string' || typeof id !== 'string') {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Invalid "userid" or "id" query parameter',
		});
		return;
	}

	let profile: { apiKey: string } | null;
	try {
		profile = await withinPlayDeadline(db.getOffcloudCastProfile(userid), started);
	} catch (error) {
		return sendPlayFailure(
			res,
			'oc',
			'unavailable',
			`profile lookup: ${error instanceof Error ? error.message : 'Unknown error'}`
		);
	}
	if (!profile) {
		return sendPlayFailure(res, 'oc', 'not-connected', 'no cast profile');
	}

	// `cloud/explore` is a bare array of signed URLs - no names, no ids - so
	// the file is matched on the basename in the CDN path.
	let links: string[];
	try {
		const outcome = await settleWithin(
			exploreOffcloudCloud(profile.apiKey, id),
			CAST_PLAY_DEADLINE_MS - (Date.now() - started)
		);
		if (outcome.timedOut) {
			return sendPlayFailure(
				res,
				'oc',
				'unavailable',
				`no answer within ${CAST_PLAY_DEADLINE_MS / 1000}s`
			);
		}
		links = outcome.value;
	} catch (error) {
		return sendPlayFailure(res, 'oc', classifyCastError(error), describeError(error));
	}

	const files = offcloudVideoFiles(joinExploreWithCacheInfo(links, []));
	if (files.length === 0) {
		return sendPlayFailure(res, 'oc', 'unplayable', `no video files in item ${id}`);
	}

	const wanted = matchOffcloudFile(files, typeof file === 'string' ? file : undefined);
	if (!wanted || !wanted.link) {
		return sendPlayFailure(res, 'oc', 'gone', `file "${file}" is not in item ${id}`);
	}

	res.redirect(wanted.link);
}

const describeError = (error: unknown) => {
	const code = (error as { code?: unknown } | null)?.code;
	const message = error instanceof Error ? error.message : 'Unknown error';
	return typeof code === 'string' ? `${code} ${message}` : message;
};
