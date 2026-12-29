import { HttpStreamService } from '@/services/database/httpStreams';
import { checkFiles, openable, playerHosts } from '@/services/httpStreams/resolver';
import { tmdbIdOf } from '@/services/httpStreams/tmdbId';
import { isValidImdbId } from '@/services/nzb2rd';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import {
	getBlocklist,
	isAddressBlockedIn,
	isReleaseBlockedIn,
} from '@/services/takedown/blocklist';
import { validateOwnPageRequest } from '@/utils/ownPageRequest';
import type { NextApiRequest, NextApiResponse } from 'next';

let service: HttpStreamService | null = null;

// GET /api/http-streams?imdbId=tt…[&seasonNum=N][&lockers=1]: the HTTP Streams tab's saved
// links, or the File Lockers tab's.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	if (!validateOwnPageRequest(req, res)) return;

	const { imdbId, seasonNum } = req.query;
	const lockers = req.query.lockers === '1';
	if (!isValidImdbId(imdbId)) {
		return res.status(400).json({ error: 'imdbId is required (format: tt1234567)' });
	}
	if (seasonNum !== undefined && !/^\d{1,5}$/.test(String(seasonNum))) {
		return res.status(400).json({ error: 'seasonNum must be a non-negative integer' });
	}
	const season = seasonNum === undefined ? undefined : Number(seasonNum);

	try {
		service ??= new HttpStreamService();
		const [tmdbId, { opens, players }, blocklist] = await Promise.all([
			// Best effort: without it only the listings carrying the IMDb id are found
			tmdbIdOf(imdbId, season !== undefined),
			// Read together: a player must not be known to one and not to the other
			openable().then((opens) => ({ opens, players: playerHosts() })),
			getBlocklist(),
		]);
		const streams = await service.find({
			imdbId,
			season,
			tmdbId,
			lockers,
			playerHosts: players,
			isBlocked: (name) => isReleaseBlockedIn(blocklist, name),
			isAddressBlocked:
				blocklist.links.size + blocklist.sites.size > 0
					? (url) => isAddressBlockedIn(blocklist, url)
					: undefined,
		});
		const files = opens ? streams.map((s) => s.url).filter(opens) : [];
		const dead = new Set((await checkFiles(files, false)).dead);
		const plays = (url: string) => Boolean(opens?.(url)) && !dead.has(url);
		// A shared cache would go on serving a link after a copyright notice took it down
		res.setHeader('Cache-Control', 'private, no-store');
		return res.status(200).json({
			streams: lockers
				? streams.map((s) => (plays(s.url) ? { ...s, opens: true } : s))
				: streams.flatMap((s) => {
						if (s.kind !== 'file') return [s];
						// A player's page is a stream only while the resolver can find it
						return plays(s.url) ? [{ ...s, kind: 'stream' as const, opens: true }] : [];
					}),
			// Whether /live is worth asking
			...(!lockers && opens && tmdbId !== undefined && { live: true }),
		});
	} catch (error) {
		console.error('HTTP streams lookup failed:', error);
		return res.status(500).json({ error: 'Could not load HTTP streams' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
