import { getTorrentInfo, unrestrictLink } from '@/services/realDebrid';
import { repository as db } from '@/services/repository';
import { BLOCKED_MESSAGE, getBlocklist, isHashBlockedIn } from '@/services/takedown/blocklist';
import {
	CAST_PLAY_DEADLINE_MS,
	type CastPlayFailure,
	classifyCastError,
	classifyRdPlayError,
	providerErrorDetail,
	settleWithin,
	withinPlayDeadline,
} from '@/utils/castAddonFailure';
import { sendPlayFailure } from '@/utils/castAddonResponses';
import { castAccessToken, forgetCastAccessToken, RdCastCredentials } from '@/utils/castRdToken';
import { getClientIpFromRequest } from '@/utils/clientIp';
import { isRdLinkId, RD_DOWNLOAD_LINK_PREFIX, rdCastPlayId } from '@/utils/rdCastLink';
import { isDeadRdLink, rdErrorOf } from '@/utils/rdLinkRot';
import { NextApiRequest, NextApiResponse } from 'next';

/** What Real-Debrid said, for the log: `403 permission_denied/9`. */
const describeRdError = (error: unknown) => {
	const status = (error as { response?: { status?: unknown } } | null)?.response?.status;
	const { error: rdError, code } = providerErrorDetail(error);
	if (typeof status === 'number') {
		return [status, [rdError, code].filter((part) => part !== undefined).join('/')]
			.filter(Boolean)
			.join(' ');
	}
	return error instanceof Error ? error.message : 'Unknown error';
};

type Answer = { link: string } | { blocked: true } | { failure: CastPlayFailure; detail: string };

const unauthorized = (error: unknown) =>
	(error as { response?: { status?: unknown } } | null)?.response?.status === 401;

// Unrestrict and play a link
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	const started = Date.now();
	res.setHeader('access-control-allow-origin', '*');
	res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

	const { userid, link, torrentId } = req.query;
	// Not every id that arrives here is a Real-Debrid one: stream lists served
	// before Debridio markers were left out carried a slice of an infohash. RD
	// can only refuse those, and the cleanup below deletes every row whose link
	// starts with what it is given - for a short id, a great many rows.
	if (typeof userid !== 'string' || typeof link !== 'string' || !isRdLinkId(link)) {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Invalid "userid" or "link" query parameter',
		});
		return;
	}
	if (
		torrentId !== undefined &&
		(typeof torrentId !== 'string' || !/^[A-Za-z0-9]+$/.test(torrentId))
	) {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Invalid "torrentId" query parameter',
		});
		return;
	}

	let profile: RdCastCredentials | null;
	try {
		profile = await withinPlayDeadline(db.getCastProfile(userid), started);
	} catch (error) {
		return sendPlayFailure(res, 'rd', 'unavailable', describeRdError(error));
	}
	if (!profile) {
		return sendPlayFailure(res, 'rd', 'not-connected', 'no cast profile');
	}

	const rdLink = `${RD_DOWNLOAD_LINK_PREFIX}${link.substring(0, 13)}`;

	// Only ever called for an error RD has told us is permanent - see
	// `isDeadRdLink`. Stops the same dead stream being offered again tomorrow.
	const forgetLink = async (reason: string) => {
		try {
			const [files, casts] = await Promise.all([
				db.removeAvailableFileByLinkPrefix(rdLink),
				db.deleteCastsByLinkPrefix(rdLink),
			]);
			if (files > 0 || casts > 0) {
				console.log(
					`Dropped ${files} available file(s) and ${casts} cast(s) for ${rdLink}: ${reason}`
				);
			}
		} catch (cleanupError) {
			console.error(
				'Failed to drop a dead link:',
				cleanupError instanceof Error ? cleanupError.message : 'Unknown error'
			);
		}
	};

	const ipAddress = getClientIpFromRequest(req);
	const credentials = profile;

	// The token, the takedown check and the unrestrict, as one piece of work the
	// play can stop waiting for. Real-Debrid's client retries a failing call
	// with backoff, and the proxy cuts a request at 60 s, so a slow Real-Debrid
	// otherwise answered nobody. A dead link RD reports late is still forgotten.
	const work = (async (): Promise<Answer> => {
		let accessToken: string | null;
		try {
			accessToken = await castAccessToken(credentials);
		} catch (error) {
			// RdTokenExpiredError is the member's sign-in; a dropped connection or
			// a 5xx from the token endpoint is Real-Debrid's bad minute.
			return { failure: classifyCastError(error), detail: describeRdError(error) };
		}
		if (!accessToken) {
			return { failure: 'not-connected', detail: 'profile holds no credential' };
		}

		// Either provider call can be the first to discover a stale cached OAuth
		// token. Renew once for the whole play and keep using the fresh token.
		let activeToken = accessToken;
		let renewed = false;
		const withTokenRecovery = async <T>(
			operation: (token: string) => Promise<T>
		): Promise<T> => {
			try {
				return await operation(activeToken);
			} catch (error) {
				if (
					!unauthorized(error) ||
					renewed ||
					Date.now() - started >= CAST_PLAY_DEADLINE_MS ||
					!forgetCastAccessToken(credentials)
				)
					throw error;
				renewed = true;
				const freshToken = await withinPlayDeadline(castAccessToken(credentials), started);
				if (!freshToken) throw error;
				if (Date.now() - started >= CAST_PLAY_DEADLINE_MS) {
					throw new Error('Playback deadline exceeded during token renewal');
				}
				activeToken = freshToken;
				return operation(activeToken);
			}
		};

		// Library links need not exist in shared availability. Establish their
		// hash from RD using the viewer's own credentials, checking that the
		// requested key actually belongs to that torrent. A client-supplied hash
		// is never attribution. Other streams still require an unambiguous DB row.
		const blocklist = await getBlocklist();
		if (blocklist.hashes.size > 0) {
			let hash: string | null;
			try {
				if (torrentId !== undefined) {
					const info = await withTokenRecovery((token) =>
						getTorrentInfo(token, torrentId, true)
					);
					hash =
						/^[a-f0-9]{40}$/i.test(info.hash) &&
						info.links.some(
							(candidate) => rdCastPlayId(candidate) === link.substring(0, 13)
						)
							? info.hash
							: null;
				} else {
					hash = await db.getHashByLink(rdLink);
				}
			} catch (error) {
				return {
					failure: torrentId !== undefined ? classifyRdPlayError(error) : 'unavailable',
					detail: describeRdError(error),
				};
			}
			if (!hash || isHashBlockedIn(blocklist, hash)) return { blocked: true };
		}

		try {
			const unrestrict = await withTokenRecovery((token) =>
				unrestrictLink(token, rdLink, ipAddress, true)
			);
			if (typeof unrestrict?.download !== 'string' || !unrestrict.download) {
				return { failure: 'unavailable', detail: 'unrestrict returned no link' };
			}
			return { link: unrestrict.download };
		} catch (error) {
			// A throttled unrestrict (error 34) and a 5xx both land here and mean
			// nothing about the link, and neither does any 401 or 403. Only RD
			// saying the link or the content is gone earns a delete.
			// The cleanup runs on its own: the verdict is known, and a slow
			// delete must not turn it into a timeout.
			if (isDeadRdLink(error)) {
				void forgetLink(rdErrorOf(error) ?? 'unknown');
			}
			return { failure: classifyRdPlayError(error), detail: describeRdError(error) };
		}
	})();

	let outcome;
	try {
		outcome = await settleWithin(work, CAST_PLAY_DEADLINE_MS - (Date.now() - started));
	} catch (error) {
		// The takedown list itself could not be read.
		return sendPlayFailure(res, 'rd', 'unavailable', describeRdError(error));
	}
	if (outcome.timedOut) {
		return sendPlayFailure(
			res,
			'rd',
			'unavailable',
			`no answer within ${CAST_PLAY_DEADLINE_MS / 1000}s`
		);
	}
	const answer = outcome.value;
	if ('blocked' in answer) {
		res.status(451).json({ error: BLOCKED_MESSAGE });
		return;
	}
	if ('failure' in answer) {
		return sendPlayFailure(res, 'rd', answer.failure, answer.detail);
	}

	res.redirect(answer.link);
	// it still serves, so its record stays in Cast's window; never in the viewer's way
	Promise.resolve()
		.then(() => db.touchAvailabilityByLinkPrefix(rdLink))
		.catch((touchError) =>
			console.error(
				'Failed to refresh a played release:',
				touchError instanceof Error ? touchError.message : 'Unknown error'
			)
		);
}
