import { UsenetSpotService } from '@/services/database/usenetSpots';
import { prepareSpots } from '@/services/spotnet/ingest';
import type { SpotIn } from '@/services/spotnet/spots';
import { hasInternalSecret } from '@/utils/internalAuth';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * Where the Spotnet reader on sorrel delivers spots (POST, `Authorization: Bearer
 * $SPOTNET_INGEST_SECRET`):
 *
 *   { "spots": [SpotIn...], "disposals": ["<message-id>"...], "blacklist": ["<spotter key>"...] }
 *
 * `disposals` are spots withdrawn by a moderator or their own spotter, checked by the reader;
 * `blacklist` removes every spot of the spotters Spotnet's blacklist names. Answers what was
 * kept, dropped and removed, so the reader can log and reconcile it.
 */
export const config = { api: { bodyParser: { sizeLimit: '4mb' } } };

const MAX_SPOTS = 1000;
const MESSAGE_ID = /^[^\s<>]{1,191}$/;

let service: UsenetSpotService | null = null;

function validSpot(value: unknown): value is SpotIn {
	const s = value as SpotIn;
	return (
		typeof s === 'object' &&
		s !== null &&
		typeof s.messageId === 'string' &&
		MESSAGE_ID.test(s.messageId) &&
		Number.isFinite(s.postedAt) &&
		typeof s.title === 'string' &&
		s.title.length > 0 &&
		Number.isFinite(s.size) &&
		Number.isInteger(s.category) &&
		(s.subcats === null || typeof s.subcats === 'string') &&
		(s.website === null || typeof s.website === 'string') &&
		Array.isArray(s.nzbSegments) &&
		s.nzbSegments.every((seg) => typeof seg === 'string' && MESSAGE_ID.test(seg)) &&
		typeof s.spotterKey === 'string' &&
		s.spotterKey.length > 0 &&
		s.spotterKey.length <= 400
	);
}

const strings = (value: unknown, max: number): string[] | null =>
	Array.isArray(value) && value.length <= max && value.every((v) => typeof v === 'string')
		? (value as string[])
		: null;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (!hasInternalSecret(req, process.env.SPOTNET_INGEST_SECRET)) {
		return res.status(401).json({ error: 'Unauthorized' });
	}
	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	const body = req.body ?? {};
	const spots: unknown[] = body.spots ?? [];
	const disposals = strings(body.disposals ?? [], 10_000);
	const blacklist = strings(body.blacklist ?? [], 10_000);
	if (!Array.isArray(spots) || spots.length > MAX_SPOTS || !disposals || !blacklist) {
		return res
			.status(400)
			.json({ error: `spots (at most ${MAX_SPOTS}), disposals and blacklist must be lists` });
	}
	const invalid = spots.findIndex((spot) => !validSpot(spot));
	if (invalid !== -1) return res.status(400).json({ error: `spot ${invalid} is malformed` });

	service ??= new UsenetSpotService();
	const prepared = await prepareSpots(spots as SpotIn[]);
	const added = await service.addSpots(prepared.rows);
	const removed = await service.removeSpots(disposals);
	const blacklisted = await service.removeSpotters(blacklist);
	return res.status(200).json({
		received: spots.length,
		kept: prepared.rows.length,
		added,
		identified: prepared.rows.filter((row) => row.imdbId).length,
		identifierReached: prepared.identifierReached,
		dropped: prepared.dropped,
		removed,
		blacklisted,
	});
}
