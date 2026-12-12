import { repository as db } from '@/services/repository';
import { sendAllDebridApiError } from '@/utils/allDebridApiError';
import { resolveAllDebridUser } from '@/utils/allDebridCastApiHelpers';
import { recordOtherStreamsGrant } from '@/utils/castOtherStreamsLimit';
import { sponsorIdOfRequest } from '@/utils/requireSponsor';
import { SPONSOR_MAX_OTHER_STREAMS_LIMIT } from '@/utils/sponsorLimits';
import { NextApiRequest, NextApiResponse } from 'next';

/**
 * Updates cast settings for an AllDebrid profile.
 *
 * Two ways in:
 *   - `castToken`: settings-only update of a profile that already exists. Costs
 *     no AllDebrid call, so routine resyncs never make AllDebrid see our server
 *     using the member's key. 404s if the profile is gone, letting the client
 *     fall back to the `apiKey` path.
 *   - `apiKey`: full upsert that also refreshes the stored key. One AllDebrid
 *     call. Only needed on enrolment or after the member rotates their key.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	res.setHeader('access-control-allow-origin', '*');
	res.setHeader('Cache-Control', 'no-store, private');

	if (req.method !== 'POST') {
		res.setHeader('Allow', ['POST']);
		res.status(405).end(`Method ${req.method} Not Allowed`);
		return;
	}

	const {
		apiKey,
		castToken,
		movieMaxSize,
		episodeMaxSize,
		otherStreamsLimit,
		hideCastOption,
		hide4k,
	} = req.body;

	const hasCastToken = typeof castToken === 'string' && castToken.length > 0;

	if (!hasCastToken && (!apiKey || typeof apiKey !== 'string')) {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Missing or invalid "castToken" or "apiKey" in request body',
		});
		return;
	}

	let sponsorShortId: string | null = null;
	if (otherStreamsLimit !== undefined) {
		// Above the standard 5 is accepted from anyone and stored: only an active sponsor's grant
		// makes the stream routes serve it. Refusing it failed every sync of a lapsed sponsor.
		sponsorShortId = await sponsorIdOfRequest(req, 'cast');
		const maxLimit = SPONSOR_MAX_OTHER_STREAMS_LIMIT;
		const limit = Number(otherStreamsLimit);
		if (!Number.isInteger(limit) || limit < 0 || limit > maxLimit) {
			res.status(400).json({
				status: 'error',
				errorMessage: `otherStreamsLimit must be an integer between 0 and ${maxLimit}`,
			});
			return;
		}
	}

	const movie = typeof movieMaxSize === 'number' ? movieMaxSize : undefined;
	const episode = typeof episodeMaxSize === 'number' ? episodeMaxSize : undefined;
	const streams = typeof otherStreamsLimit === 'number' ? otherStreamsLimit : undefined;
	const hideCast = hideCastOption !== undefined ? Boolean(hideCastOption) : undefined;

	try {
		if (hasCastToken) {
			const updated = await db.updateAllDebridCastSettings(
				castToken,
				movie,
				episode,
				streams,
				hideCast,
				typeof hide4k === 'boolean' ? hide4k : undefined
			);

			if (!updated) {
				res.status(404).json({
					status: 'error',
					errorMessage: 'No AllDebrid cast profile for that token',
				});
				return;
			}

			await recordOtherStreamsGrant('ad', castToken, streams, sponsorShortId);

			res.status(200).json({ status: 'success', profile: { userId: castToken } });
			return;
		}

		// Validates the key and derives the user id in a single AllDebrid call
		const { valid, userId } = await resolveAllDebridUser(apiKey);
		if (!valid || !userId) {
			res.status(401).json({
				status: 'error',
				errorMessage: 'Invalid AllDebrid API key',
			});
			return;
		}

		const profile = await db.saveAllDebridCastProfile(
			userId,
			apiKey,
			movie,
			episode,
			streams,
			hideCast,
			typeof hide4k === 'boolean' ? hide4k : undefined
		);

		await recordOtherStreamsGrant('ad', userId, streams, sponsorShortId);

		res.status(200).json({
			status: 'success',
			profile: {
				userId: profile.userId,
				movieMaxSize: profile.movieMaxSize,
				episodeMaxSize: profile.episodeMaxSize,
				otherStreamsLimit: profile.otherStreamsLimit,
				hideCastOption: profile.hideCastOption,
				hide4k: profile.hide4k,
			},
		});
	} catch (error) {
		sendAllDebridApiError(error, res);
	}
}
