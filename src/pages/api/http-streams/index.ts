import { HttpStreamService } from '@/services/database/httpStreams';
import { getMetadataCache } from '@/services/metadataCache';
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

/** Best effort: without it only the listings carrying the IMDb id are found. */
async function tmdbIdOf(imdbId: string, isShow: boolean): Promise<number | undefined> {
	try {
		const found = await getMetadataCache().searchTmdbByImdb(imdbId);
		const id = (isShow ? found?.tv_results : found?.movie_results)?.[0]?.id;
		return Number.isInteger(id) ? id : undefined;
	} catch (error) {
		console.warn('TMDB id lookup failed for HTTP streams:', { imdbId, error });
		return undefined;
	}
}

// GET /api/http-streams?imdbId=tt…[&seasonNum=N]: the HTTP Streams tab's links.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	if (!validateOwnPageRequest(req, res)) return;

	const { imdbId, seasonNum } = req.query;
	if (!isValidImdbId(imdbId)) {
		return res.status(400).json({ error: 'imdbId is required (format: tt1234567)' });
	}
	if (seasonNum !== undefined && !/^\d{1,5}$/.test(String(seasonNum))) {
		return res.status(400).json({ error: 'seasonNum must be a non-negative integer' });
	}
	const season = seasonNum === undefined ? undefined : Number(seasonNum);

	try {
		service ??= new HttpStreamService();
		const [tmdbId, blocklist] = await Promise.all([
			tmdbIdOf(imdbId, season !== undefined),
			getBlocklist(),
		]);
		const streams = await service.find({
			imdbId,
			season,
			tmdbId,
			isBlocked: (name) => isReleaseBlockedIn(blocklist, name),
			isAddressBlocked:
				blocklist.links.size + blocklist.sites.size > 0
					? (url) => isAddressBlockedIn(blocklist, url)
					: undefined,
		});
		// A shared cache would go on serving a link after a copyright notice took it down
		res.setHeader('Cache-Control', 'private, no-store');
		return res.status(200).json({ streams });
	} catch (error) {
		console.error('HTTP streams lookup failed:', error);
		return res.status(500).json({ error: 'Could not load HTTP streams' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
