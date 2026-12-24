import { RedisWithMemory } from '@/services/torznab/redisWithMemory';

/** A season TMDB adds is asked for again within the hour. */
const MISSING_SECONDS = 60 * 60;

let store: RedisWithMemory | null = null;
const cache = () => (store ??= new RedisWithMemory(process.env.REDIS_URL, 1000));
const keyOf = (tmdbId: number, season: number) => `tmdb:no-season:v1:${tmdbId}/${season}`;

/** TMDB's own "no such page": never a timeout, a refusal or a CDN's 404, which say nothing of the season. */
const absent = (error: unknown) => {
	const response = (error as { response?: { status?: number; data?: any } } | null)?.response;
	return response?.status === 404 && response.data?.status_code === 34;
};

/**
 * A season's page as `load` reads it, null where TMDB said within the hour that the show has no
 * such season. `metadataCache` keeps answers alone, so a 404 was asked for again on every read:
 * the 1,029 files of `Saturday Night Live (1975) REPACK 1080p S01-S51` are tried on the three other
 * shows of that name, of one or two seasons each, and the 254 requests for the rest of the 51 took
 * 37 of its 74 seconds. Past DMM's 40, it was asked for 5,912 times (2026-12-24).
 */
export async function seasonUnlessMissing<T>(
	tmdbId: number,
	season: number,
	load: () => Promise<T>
): Promise<T | null> {
	const key = keyOf(tmdbId, season);
	if ((await cache().get([key]))[0]) return null;
	try {
		return await load();
	} catch (error) {
		if (!absent(error)) throw error;
		await cache().set([[key, '1', MISSING_SECONDS]]);
		return null;
	}
}

/** Test seam: forgets what this process holds. */
export function _resetMissingSeasonsForTest(): void {
	store = null;
}
