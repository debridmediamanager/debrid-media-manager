import { repository as db } from '@/services/repository';
import {
	CAST_PLAY_DEADLINE_MS,
	classifyCastError,
	settleWithin,
	withinPlayDeadline,
} from '@/utils/castAddonFailure';
import { sendPlayFailure } from '@/utils/castAddonResponses';
import {
	describeDebridLinkError,
	resolveDebridLinkTorrentById,
} from '@/utils/debridLinkCastApiHelpers';
import { matchDebridLinkFile } from '@/utils/debridLinkCastFiles';
import { withDebridLinkCastToken } from '@/utils/debridLinkCastToken';
import { NextApiRequest, NextApiResponse } from 'next';

// Play one file out of the user's own Debrid-Link seedbox.
//
// A library entry already lives in the account, so its torrent id is the handle
// and nothing is added here - which also means this route spends no quota at
// all, unlike the hash-addressed one.
//
// The URL is resolved per play rather than stored in the meta because a
// Debrid-Link download URL is a keyless capability that keeps serving after the
// torrent is deleted, and a client can hold a cached meta indefinitely. Writing
// one into a meta would hand a permanent unauthenticated link to whatever
// caches it.
//
// A player never shows a response body, so a failure the member can act on
// redirects to a short video that says what to do, as the other providers'
// play routes do.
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

	let profile: { apiKey: string; refreshToken?: string | null } | null;
	try {
		profile = await withinPlayDeadline(db.getDebridLinkCastProfile(userid), started);
	} catch (error) {
		return sendPlayFailure(
			res,
			'dl',
			'unavailable',
			`profile lookup: ${error instanceof Error ? error.message : 'Unknown error'}`
		);
	}
	if (!profile) {
		return sendPlayFailure(res, 'dl', 'not-connected', 'no cast profile');
	}

	// One request: the filtered listing carries the file list with a live URL
	// per file, and it is what expands a torrent that lists as a single ZIP.
	// A refused read, the token renewal and the retried read can each take up
	// to 30 s, past the proxy's 60 s cut, so the play stops in time instead.
	let resolved;
	try {
		const outcome = await settleWithin(
			withDebridLinkCastToken(userid, profile, (token) =>
				resolveDebridLinkTorrentById(token, id)
			),
			CAST_PLAY_DEADLINE_MS - (Date.now() - started)
		);
		if (outcome.timedOut) {
			return sendPlayFailure(
				res,
				'dl',
				'unavailable',
				`no answer within ${CAST_PLAY_DEADLINE_MS / 1000}s`
			);
		}
		resolved = outcome.value;
	} catch (error) {
		return sendPlayFailure(res, 'dl', classifyCastError(error), describeDebridLinkError(error));
	}
	if (!resolved) {
		return sendPlayFailure(res, 'dl', 'gone', `no torrent ${id} in this account`);
	}
	const wanted = matchDebridLinkFile(resolved.files, typeof file === 'string' ? file : undefined);
	if (wanted?.link) {
		// A seeding torrent (status 8) is below Debrid-Link's "finished" 100 but
		// serves its files, so a file with a link plays whatever the status.
		res.redirect(wanted.link);
		return;
	}
	if (!resolved.finished) {
		// Listed before, downloading again: its files get links when it ends.
		return sendPlayFailure(
			res,
			'dl',
			'unavailable',
			`torrent ${id} is still downloading (${resolved.percent}%)`
		);
	}
	if (resolved.files.length === 0) {
		return sendPlayFailure(res, 'dl', 'unplayable', `no video files in torrent ${id}`);
	}
	return sendPlayFailure(res, 'dl', 'gone', `file "${file}" is not in torrent ${id}`);
}
