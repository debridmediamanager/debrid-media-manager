import { probeDlRelease } from '@/services/debridLink';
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
	resolveDebridLinkRelease,
} from '@/utils/debridLinkCastApiHelpers';
import { matchDebridLinkFile } from '@/utils/debridLinkCastFiles';
import { withDebridLinkCastToken } from '@/utils/debridLinkCastToken';
import { NextApiRequest, NextApiResponse } from 'next';

// Play a Debrid-Link cast.
//
// The resolve is `POST /seedbox/add` with the full magnet, run with the
// *viewer's* credential. That one call is the whole path: a cached release
// answers synchronously complete (`status: 100`) with a live download URL per
// file, in about 150 ms, so hash to playable link is one request.
//
// **Nothing is removed afterwards, on purpose.** Three measured facts make a
// cleanup here actively dangerous rather than merely unnecessary:
//
//  - The add is **idempotent by hash and the torrent id is stable**. An add on
//    a release the viewer already had returns *their* torrent id, and is
//    indistinguishable from one this route created.
//  - **Remove never fails.** `DELETE /seedbox/<anything>/remove` answers
//    `{"success":true,"value":["<anything>"]}` - the echoed array is what the
//    server *tried*, not what existed. So a wrong delete has no error signal at
//    all; it would silently take a seedbox item the viewer put there on purpose.
//  - There is **nothing to clean up**. The links survive removal, the id is
//    stable across remove and re-add, and the seedbox holds a reference rather
//    than a per-viewer copy.
//
// Offcloud's play route does remove, and correctly - it probes the account
// first and refuses to claim ownership it could not verify. Debrid-Link offers
// no such probe that is cheaper than the add itself, and the upside is nil, so
// the whole question is dropped instead of answered badly.
//
// When the viewer's own credential cannot resolve the hash - daily 50-torrent
// quota spent, an hour-long `floodDetected` lockout, a dead token - the stored
// `downloadUrl` is served instead. A Debrid-Link URL is keyless, IP-agnostic
// and survives deletion, so it works for anyone; that is exactly why it is also
// an irrevocable capability, and why it is never logged and never returned in
// any listing.
//
// Only when there is no stored link either does the play fail. A player never
// shows a response body, so a failure the member can act on redirects to a
// short video that says what to do, as the other providers' play routes do.
/**
 * A release DMM recorded on Debrid-Link (and DL Cast offers) that came back unfinished is wrong
 * for everyone: each viewer's play starts a download and spends one of their daily uncached
 * adds. DMM asks Debrid-Link itself before it forgets one (`probeDlRelease`), and asks only for
 * recorded releases, so an ordinary cast still downloading costs no probe. In the background:
 * the viewer's answer does not wait on it.
 */
function forgetIfUncached(hash: string) {
	(async () => {
		if ((await db.checkAvailabilityDl([hash])).length === 0) return;
		const answer = await probeDlRelease(hash);
		if (answer && !answer.cached) await db.removeAvailabilityDl(hash);
	})().catch((error) =>
		console.error(
			'Debrid-Link recorded-release check failed:',
			error instanceof Error ? error.message : 'Unknown error'
		)
	);
}

/** How long a timed-out play waits for the stored-link lookup. */
const STORED_LOOKUP_MS = 5_000;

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

	const wantedPath = typeof file === 'string' && file ? file : undefined;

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

	/**
	 * The stored keyless URL, when there is one. Never logged - the value is a
	 * permanent unauthenticated capability to the content.
	 */
	let storedLookupFailed = false;
	const storedFallback = async (): Promise<string | null> => {
		try {
			return await db.getDebridLinkStoredDownloadUrl(hash, wantedPath);
		} catch (error) {
			storedLookupFailed = true;
			console.error(
				'Debrid-Link stored-link lookup failed:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			return null;
		}
	};

	try {
		// A refused add, the token renewal and the retried add can each take up
		// to 30 s, past the proxy's 60 s cut. A play that runs out of time still
		// gets the stored link when there is one, as a refused one does.
		const resolving = withDebridLinkCastToken(userid, profile, (token) =>
			resolveDebridLinkRelease(token, hash)
		);
		const outcome = await settleWithin(
			resolving,
			CAST_PLAY_DEADLINE_MS - (Date.now() - started)
		);
		if (outcome.timedOut) {
			// A late answer still says whether DMM's record of the release holds.
			void resolving.then(
				(release) => {
					if (!release.finished) forgetIfUncached(hash);
				},
				() => undefined
			);
			const lookup = await settleWithin(storedFallback(), STORED_LOOKUP_MS);
			const stored = lookup.timedOut ? null : lookup.value;
			if (stored) {
				res.redirect(stored);
				return;
			}
			sendPlayFailure(
				res,
				'dl',
				'unavailable',
				`no answer within ${CAST_PLAY_DEADLINE_MS / 1000}s`
			);
			return;
		}
		const release = outcome.value;

		if (!release.finished) {
			forgetIfUncached(hash);
			// No cheap wait exists. `seedbox/activity` is another request against
			// an endpoint whose punishment for a loop is an hour, and the add
			// response already carries the percent - so this reports and stops.
			const stored = await storedFallback();
			if (stored) {
				res.redirect(stored);
				return;
			}
			res.status(504).json({
				error: `Still downloading on Debrid-Link (${release.percent}%) - try again once it finishes`,
			});
			return;
		}

		const wanted = matchDebridLinkFile(release.files, wantedPath);
		if (!wanted?.link) {
			const stored = await storedFallback();
			if (stored) {
				res.redirect(stored);
				return;
			}
			if (storedLookupFailed) {
				// The stored link may well have played; our database did not say.
				sendPlayFailure(res, 'dl', 'unavailable', `stored-link lookup failed for ${hash}`);
			} else if (release.files.length === 0) {
				sendPlayFailure(res, 'dl', 'unplayable', `no video files in ${hash}`);
			} else {
				sendPlayFailure(res, 'dl', 'gone', `file "${wantedPath ?? ''}" is not in ${hash}`);
			}
			return;
		}

		// The redirect target is never logged: it is a permanent capability.
		res.redirect(wanted.link);
		// it still serves, so its record stays in Cast's window; never in the viewer's way
		Promise.resolve()
			.then(() => db.touchAvailabilityDl(hash))
			.catch(() => console.error('Debrid-Link played-release refresh failed'));
	} catch (error) {
		const message = describeDebridLinkError(error);

		const stored = await storedFallback();
		if (stored && !res.writableEnded) {
			console.error('Debrid-Link play fell back to the stored link:', message);
			res.redirect(stored);
			return;
		}

		if (!res.writableEnded) {
			sendPlayFailure(res, 'dl', classifyCastError(error), message);
		}
	}
}
