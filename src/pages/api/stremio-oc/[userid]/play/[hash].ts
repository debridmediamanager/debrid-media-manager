import {
	addOffcloudCloud,
	exploreOffcloudCloud,
	extractBtih,
	getOffcloudCacheInfo,
	getOffcloudCloudStatus,
	getOffcloudHistory,
	joinExploreWithCacheInfo,
	removeOffcloudCloud,
	type OffcloudStatus,
} from '@/services/offcloud';
import { repository as db } from '@/services/repository';
import {
	CAST_PLAY_DEADLINE_MS,
	classifyCastError,
	settleWithin,
	withinPlayDeadline,
	type CastPlayFailure,
} from '@/utils/castAddonFailure';
import { sendPlayFailure } from '@/utils/castAddonResponses';
import { toMagnetUri } from '@/utils/extractHashes';
import { matchOffcloudFile, offcloudVideoFiles } from '@/utils/offcloudCastFiles';
import { NextApiRequest, NextApiResponse } from 'next';

/**
 * How long to wait for an item Offcloud has not already finished.
 *
 * A cached magnet answers `downloaded` in the add response itself, so this
 * budget is only ever spent on a cache miss or on a zombie - and a Stremio
 * client is sitting on this request, so it has to stay short enough to fail
 * rather than hang.
 */
const POLL_TIMEOUT_MS = 12_000;
const POLL_INTERVAL_MS = 1_500;

type Answer =
	{ link: string } | { still: OffcloudStatus } | { failure: CastPlayFailure; detail: string };

/** How long a play for a named file waits for the optional names and sizes. */
const CACHE_INFO_MS = 5_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Whether this account already holds the hash, and whether we could tell.
 *
 * `POST /api/cloud` is idempotent while an item lives - re-submitting a magnet
 * returns the same `requestId` - which means an add on a hash the viewer
 * already has in their cloud is indistinguishable from one that created it.
 * Removing afterwards would then delete a library item the viewer put there on
 * purpose. So the cloud is read first, and a failed read reports `known: false`
 * rather than a wrong `false`: not knowing must never license a delete.
 */
async function findExistingItem(apiKey: string, hash: string) {
	try {
		const history = await getOffcloudHistory(apiKey);
		// History links come back with hex hashes, and a cast can carry the
		// base32 form of the same one. Compared raw, a base32 cast missed the
		// member's own item, the add returned its id, and the cleanup deleted it.
		const wanted = extractBtih(toMagnetUri(hash));
		if (!wanted) return { found: null, known: false };
		const found = history.find(
			(item) => extractBtih(item.originalLink ?? '') === wanted && !!item.requestId
		);
		return { found: found ?? null, known: true };
	} catch (error) {
		console.error(
			'Offcloud history probe failed; not adding a removal to it:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		return { found: null, known: false };
	}
}

// Play an Offcloud cast.
//
// There is no stored link to redeem, and deliberately so: an Offcloud CDN URL
// carries an account-scoped token in its path, so a stored one would be the
// caster's credential handed to every viewer. The link is minted here instead,
// fresh, with the *viewer's* key - `POST /api/cloud` on a cached hash answers
// `downloaded` synchronously, so the whole resolve is add -> explore.
//
// Anything this route created for itself is removed again afterwards, so a
// viewer's cloud does not silently fill with items they never asked for.
// Removal was measured not to break the links it already minted, so the
// redirect goes out first and the cleanup is fire-and-forget behind it.
//
// A player never shows a response body, so a failure the member can act on
// redirects to a short video that says what to do, as the other providers'
// play routes do. The whole play answers within CAST_PLAY_DEADLINE_MS of the
// request: history, add, poll and explore can each take up to 30 s, and the
// proxy in front of DMM cuts a request at 60 s, so a player would get nothing.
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

	const apiKey = profile.apiKey;
	const wantedName = typeof file === 'string' && file ? file : undefined;
	let requestId = '';
	let ours = false;

	// Its own promise, so the cleanup runs once the work is really over: after
	// the answer when it is in time, and behind a late add when it is not.
	const work = (async (): Promise<Answer> => {
		const { found, known } = await findExistingItem(apiKey, hash);
		let status: OffcloudStatus;

		if (found) {
			requestId = found.requestId;
			status = found.status;
		} else {
			const added = await addOffcloudCloud(apiKey, hash);
			if (!added.requestId) {
				throw new Error('Offcloud accepted the magnet without a request id');
			}
			requestId = added.requestId;
			status = added.status;
			// Only claim ownership when the probe actually said the item was not
			// there before.
			ours = known;
		}

		// The full poll even when the play has already answered: it decides
		// whether a `created` item is a zombie to remove or a download that
		// just started, and a short poll would remove real downloads.
		const deadline = Date.now() + POLL_TIMEOUT_MS;
		while (status !== 'downloaded' && Date.now() < deadline) {
			if (status === 'error' || status === 'canceled') break;
			await sleep(POLL_INTERVAL_MS);
			status = (await getOffcloudCloudStatus(apiKey, requestId)).status;
		}

		if (status !== 'downloaded') {
			// `created` with nothing behind it is Offcloud's zombie state - it
			// accepts an unusable magnet with a 200 and never finishes or fails
			// it. Ours to clean up. A `downloading` item is a real transfer that
			// will finish on its own, so it is left alone and picked up by the
			// history probe on the next attempt.
			ours = ours && status === 'created';
			return { still: status };
		}

		// Names, folders and sizes. Best effort: without it the join still
		// yields the decoded basenames out of the CDN paths, which is all the
		// file match needs. Started now so it runs beside `explore`.
		const cacheInfo = getOffcloudCacheInfo(apiKey, [hash]).catch(() => []);
		// The id came from this play's own add or history read a moment ago,
		// so "not found" here means a concurrent play of the same release
		// removed it, not that the release is gone: the next try works.
		const links = await exploreOffcloudCloud(apiKey, requestId).catch((error) => {
			if (classifyCastError(error) === 'gone') {
				throw Object.assign(new Error(`request ${requestId} vanished during play`), {
					code: 'raced',
				});
			}
			throw error;
		});
		// The decoded basenames are enough unless the play must choose: the
		// largest of several videos for a play without a file name, or between
		// videos that share the requested name (Disc1/ and Disc2/ of a Blu-ray),
		// which only the folders tell apart. Those wait for the metadata within
		// the play's deadline; any other waits a moment at most.
		const bare = offcloudVideoFiles(joinExploreWithCacheInfo(links, []));
		const wantedBase = wantedName?.split('/').pop()?.toLowerCase();
		const needsInfo = wantedBase
			? bare.filter((video) => video.filename.toLowerCase() === wantedBase).length > 1
			: bare.length > 1;
		const left = started + CAST_PLAY_DEADLINE_MS - Date.now() - 250;
		const info = needsInfo
			? await cacheInfo
			: await settleWithin(cacheInfo, Math.max(0, Math.min(CACHE_INFO_MS, left))).then(
					(outcome) => (outcome.timedOut ? [] : outcome.value)
				);
		const files = offcloudVideoFiles(joinExploreWithCacheInfo(links, info[0]?.files ?? []));
		if (files.length === 0) {
			return { failure: 'unplayable', detail: `no video files in ${hash}` };
		}

		const wanted = matchOffcloudFile(files, typeof file === 'string' ? file : undefined);
		if (!wanted || !wanted.link) {
			return { failure: 'gone', detail: `file "${file}" is not in ${hash}` };
		}
		return { link: wanted.link };
	})();

	// Behind the answer, so playback never waits on it - and the links keep
	// serving after removal, so nothing it does can interrupt a stream.
	const cleanup = () => {
		if (ours && requestId) {
			void removeOffcloudCloud(apiKey, requestId).catch((error) => {
				console.error(
					'Failed to clean up the Offcloud item this play created:',
					error instanceof Error ? error.message : 'Unknown error'
				);
			});
		}
	};
	void work.then(cleanup, cleanup);

	try {
		const outcome = await settleWithin(work, CAST_PLAY_DEADLINE_MS - (Date.now() - started));
		if (outcome.timedOut) {
			sendPlayFailure(
				res,
				'oc',
				'unavailable',
				`no answer within ${CAST_PLAY_DEADLINE_MS / 1000}s`
			);
			return;
		}
		const answer = outcome.value;
		if ('link' in answer) {
			// The redirect target is never logged: its path carries the account token.
			res.redirect(answer.link);
		} else if ('still' in answer) {
			res.status(504).json({
				error: `Offcloud is still '${answer.still}' for this release - try again once it finishes`,
			});
		} else {
			sendPlayFailure(res, 'oc', answer.failure, answer.detail);
		}
	} catch (error) {
		const code = (error as { code?: unknown } | null)?.code;
		const message = error instanceof Error ? error.message : 'Unknown error';
		sendPlayFailure(
			res,
			'oc',
			classifyCastError(error),
			typeof code === 'string' ? `${code} ${message}` : message
		);
	}
}
