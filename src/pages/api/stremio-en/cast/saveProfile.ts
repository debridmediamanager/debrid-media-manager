import { repository as db } from '@/services/repository';
import { recordOtherStreamsGrant } from '@/utils/castOtherStreamsLimit';
import { resolveEasynewsUser } from '@/utils/easynewsCastApiHelpers';
import { sponsorIdOfRequest } from '@/utils/requireSponsor';
import { SPONSOR_MAX_OTHER_STREAMS_LIMIT } from '@/utils/sponsorLimits';
import { NextApiRequest, NextApiResponse } from 'next';

// POST, not GET: the Easynews key travels in the body so it never reaches an access
// log or a proxy cache key.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	res.setHeader('access-control-allow-origin', '*');

	if (req.method !== 'POST') {
		res.setHeader('Allow', ['POST']);
		res.status(405).end(`Method ${req.method} Not Allowed`);
		return;
	}

	const { apiKey, movieMaxSize, episodeMaxSize, otherStreamsLimit, hideCastOption, hide4k } =
		req.body ?? {};

	if (!apiKey || typeof apiKey !== 'string') {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Missing or invalid "apiKey" (the Easynews key) in request body',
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

	try {
		// One members-page check answers both "is this key good" and "what is the id"
		const { valid, userId } = await resolveEasynewsUser(apiKey);
		if (!valid || !userId) {
			res.status(401).json({
				status: 'error',
				errorMessage: 'Easynews rejected the username or password',
			});
			return;
		}

		const profile = await db.saveEasynewsCastProfile(
			userId,
			apiKey,
			typeof movieMaxSize === 'number' ? movieMaxSize : undefined,
			typeof episodeMaxSize === 'number' ? episodeMaxSize : undefined,
			typeof otherStreamsLimit === 'number' ? otherStreamsLimit : undefined,
			hideCastOption !== undefined ? Boolean(hideCastOption) : undefined,
			typeof hide4k === 'boolean' ? hide4k : undefined
		);

		await recordOtherStreamsGrant(
			'en',
			userId,
			typeof otherStreamsLimit === 'number' ? otherStreamsLimit : undefined,
			sponsorShortId
		);

		// Whitelisted: the raw row carries the Easynews login.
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
		console.error('Error saving Easynews cast profile:', error);
		res.status(500).json({
			status: 'error',
			errorMessage: error instanceof Error ? error.message : 'Unknown error',
		});
	}
}
