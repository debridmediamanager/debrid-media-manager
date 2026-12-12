import { repository as db } from '@/services/repository';
import { recordOtherStreamsGrant } from '@/utils/castOtherStreamsLimit';
import { sponsorIdOfRequest } from '@/utils/requireSponsor';
import { SPONSOR_MAX_OTHER_STREAMS_LIMIT } from '@/utils/sponsorLimits';
import { NextApiRequest, NextApiResponse } from 'next';

// Settings-only update keyed by the cast user id the client already holds, so
// no Debrid-Link call is needed and the credential never leaves the browser.
// That matters more here than elsewhere: every avoided request is one that
// cannot contribute to an hour-long endpoint lockout.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	res.setHeader('access-control-allow-origin', '*');

	if (req.method !== 'POST') {
		res.setHeader('Allow', ['POST']);
		res.status(405).end(`Method ${req.method} Not Allowed`);
		return;
	}

	const { userId, movieMaxSize, episodeMaxSize, otherStreamsLimit, hideCastOption, hide4k } =
		req.body ?? {};

	if (!userId || typeof userId !== 'string') {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Missing or invalid "userId" in request body',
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
		const updated = await db.updateDebridLinkCastSettings(
			userId,
			typeof movieMaxSize === 'number' ? movieMaxSize : undefined,
			typeof episodeMaxSize === 'number' ? episodeMaxSize : undefined,
			typeof otherStreamsLimit === 'number' ? otherStreamsLimit : undefined,
			hideCastOption !== undefined ? Boolean(hideCastOption) : undefined,
			typeof hide4k === 'boolean' ? hide4k : undefined
		);

		// 404 lets the client fall back to a full save with the credential in hand
		if (!updated) {
			res.status(404).json({ status: 'error', errorMessage: 'No Debrid-Link cast profile' });
			return;
		}

		await recordOtherStreamsGrant(
			'dl',
			userId,
			typeof otherStreamsLimit === 'number' ? otherStreamsLimit : undefined,
			sponsorShortId
		);

		res.status(200).json({ status: 'success' });
	} catch (error) {
		console.error(
			'Error updating Debrid-Link cast settings:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		res.status(500).json({
			status: 'error',
			errorMessage: error instanceof Error ? error.message : 'Unknown error',
		});
	}
}
