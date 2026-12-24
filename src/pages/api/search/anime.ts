import { searchKitsuAnimeIds } from '@/services/anime/kitsu';
import { AnimeSearchResult } from '@/services/database/anime';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import { sharedAnswer } from '@/services/sharedAnswers';
import { createHash } from 'crypto';
import { NextApiHandler } from 'next';

// Kitsu's catalogue changes by the season, not by the hour. Shared by the replicas:
// kept by each alone, most searches asked the addon again.
const KEYWORD_KEPT_SECONDS = 6 * 60 * 60;

// The keyword is a path segment here, so `Fate/Zero` or a trailing `?` used to
// change which resource was asked for; the addon answers those with a 404.
const CATALOG_URL = (keyword: string) =>
	`https://anime-kitsu.strem.fun/catalog/anime/kitsu-anime-list/search=${encodeURIComponent(keyword)}.json`;

/**
 * The community addon that has served this search until now. Returns null when
 * the addon itself failed, which is different from it reporting no matches —
 * only the former should fall through to a 500 if nothing else answers.
 */
async function searchViaStremioAddon(keyword: string): Promise<number[] | null> {
	try {
		const res = await fetch(CATALOG_URL(keyword), { signal: AbortSignal.timeout(10_000) });
		if (res.ok === false) return null;
		const body = await res.json();
		if (!Array.isArray(body?.metas)) return null;

		return body.metas
			.map((anime: { id?: unknown }) =>
				parseInt(String(anime?.id ?? '').replace('kitsu:', ''), 10)
			)
			.filter((id: number) => Number.isInteger(id) && id > 0);
	} catch {
		return null;
	}
}

async function idsMatching(keyword: string): Promise<number[]> {
	// The addon stays primary; Kitsu's own API answers the same search
	// when it is down, so an outage no longer empties anime search.
	const viaAddon = await searchViaStremioAddon(keyword);
	if (viaAddon?.length) return viaAddon;
	const viaKitsu = await searchKitsuAnimeIds(keyword);
	// Both upstreams unreachable is an error, not an empty result set:
	// answering "no matches" would be a lie the caller cannot detect.
	// Either one answering "no matches" is a real answer, though.
	if (viaAddon === null && viaKitsu === null) {
		throw new Error('anime search upstreams are unavailable');
	}
	return viaKitsu ?? [];
}

const handler: NextApiHandler = async (req, res) => {
	const { keyword } = req.query;

	if (!keyword || !(typeof keyword === 'string')) {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Missing "keyword" query parameter',
		});
		return;
	}

	try {
		const normalized = keyword.toLocaleLowerCase();
		const kitsuIds = await sharedAnswer(
			`anime:search:v1:${createHash('sha1').update(normalized).digest('hex')}`,
			KEYWORD_KEPT_SECONDS,
			() => idsMatching(normalized),
			// A failed lookup must not be cached as "this keyword has no results".
			(ids) => ids.length > 0
		);

		const results: AnimeSearchResult[] =
			kitsuIds.length > 0 ? await db.getAnimeByKitsuIds(kitsuIds) : [];
		res.status(200).json({ results });
	} catch (error) {
		console.error('An error occurred while fetching the data:', error);
		res.status(500).json({
			status: 'error',
			errorMessage: 'An error occurred while fetching the data',
		});
	}
};

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.anime);
