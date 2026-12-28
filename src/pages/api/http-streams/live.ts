import { HttpStreamService } from '@/services/database/httpStreams';
import { findPlays } from '@/services/httpStreams/resolver';
import { tmdbIdOf } from '@/services/httpStreams/tmdbId';
import { isValidImdbId } from '@/services/nzb2rd';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import {
	getBlocklist,
	isAddressBlockedIn,
	isReleaseBlockedIn,
} from '@/services/takedown/blocklist';
import { isVideoUrl, type HttpStream } from '@/utils/httpStreams';
import { validateOwnPageRequest } from '@/utils/ownPageRequest';
import type { NextApiRequest, NextApiResponse } from 'next';

let service: HttpStreamService | null = null;

const isNumber = (value: unknown) => /^\d{1,4}$/.test(String(value));

// GET /api/http-streams/live?imdbId=tt…[&seasonNum=N&episode=N]: what plays right now, asked of
// the players' own servers. Apart from /api/http-streams, which must not wait for them.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	if (!validateOwnPageRequest(req, res)) return;
	res.setHeader('Cache-Control', 'private, no-store');

	const { imdbId, seasonNum, episode } = req.query;
	if (!isValidImdbId(imdbId)) {
		return res.status(400).json({ error: 'imdbId is required (format: tt1234567)' });
	}
	const isShow = seasonNum !== undefined || episode !== undefined;
	if (isShow && !(isNumber(seasonNum) && isNumber(episode))) {
		return res.status(400).json({ error: 'a show needs seasonNum and episode' });
	}
	const at: [number, number] | undefined = isShow
		? [Number(seasonNum), Number(episode)]
		: undefined;

	try {
		service ??= new HttpStreamService();
		const [tmdbId, title, blocklist] = await Promise.all([
			tmdbIdOf(imdbId, isShow),
			service.titleOf(imdbId),
			getBlocklist(),
		]);
		if (tmdbId === undefined || !title || isReleaseBlockedIn(blocklist, title)) {
			return res.status(200).json({ streams: [] });
		}
		const plays = await findPlays(tmdbId, at);
		const streams = plays
			.filter(({ url }) => isVideoUrl(url) && !isAddressBlockedIn(blocklist, url))
			.map(({ url, source, quality, language }, i, all): HttpStream => ({
				// Below zero, apart from the saved links' ids; best first, as the tab sorts by id
				id: i - all.length,
				title,
				kind: 'stream',
				url,
				source,
				quality,
				language: language === 'Original' ? undefined : language,
				season: at?.[0] ?? null,
				episode: at?.[1] ?? null,
				episodeEnd: null,
			}));
		return res.status(200).json({ streams });
	} catch (error) {
		console.warn('Live HTTP streams not found:', (error as Error).message);
		return res.status(502).json({ error: 'The players did not answer' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
