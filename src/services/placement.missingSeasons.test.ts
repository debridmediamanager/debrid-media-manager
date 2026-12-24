import { getMetadataCache } from '@/services/metadataCache';
import { _resetMissingSeasonsForTest } from '@/services/missingSeasons';
import {
	cachedSources,
	placeReleases,
	type PlacementSources,
	type PlaceRequest,
} from '@/services/placement';
import recorded from '@/test/fixtures/placement/namesakes-without-the-seasons.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/metadataCache', () => ({ getMetadataCache: vi.fn() }));
vi.mock('@/utils/tmdbAuth', async (original) => ({
	...(await original<typeof import('@/utils/tmdbAuth')>()),
	getTmdbAuth: () => ({ headers: {}, apiKey: 'test' }),
}));

const shows = recorded.show as Record<string, any>;
const seasons = recorded.season as Record<string, any>;
const httpError = (status: number, data: unknown) =>
	Object.assign(new Error(`Request failed with status code ${status}`), {
		response: { status, data },
	});

/** TMDB's season pages as recorded, each path asked counted, and how many it lacks were asked at once. */
function tmdb() {
	const asked = new Map<string, number>();
	let running = 0;
	const at = { most: 0 };
	const getTmdbPassthrough = vi.fn(async (path: string) => {
		const [, id, n] = /^tv\/(\d+)\/season\/(\d+)$/.exec(path)!;
		const key = `${id}/${n}`;
		asked.set(key, (asked.get(key) ?? 0) + 1);
		if (seasons[key]) return structuredClone(seasons[key]);
		at.most = Math.max(at.most, ++running);
		await new Promise((resolve) => setTimeout(resolve, 1));
		running--;
		throw httpError(404, recorded.notFound);
	});
	vi.mocked(getMetadataCache).mockReturnValue({ getTmdbPassthrough } as any);
	return { asked, at, getTmdbPassthrough };
}

/** The pack sent with the id of the 1-season Saturday Night Live, whose namesakes are then tried. */
const sources: PlacementSources = {
	find: async () => ({ tv_results: [{ id: 156102 }] }),
	show: async (id) => shows[id] ?? null,
	season: cachedSources.season,
	episodeGroups: async () => null,
	episodeGroup: async () => null,
	episodeShow: async () => null,
	seasonEpisodes: async () => new Map(),
	anime: async () => null,
	identifier: async () => new Map(),
	searchTv: async () => ({ results: Object.values(shows).map(({ id }) => ({ id })) }),
	imdbSeries: async () => null,
};
const pack = { ...recorded.request, imdbId: 'tt2173702' } as PlaceRequest;
const place = () => placeReleases([pack], async (list) => list.map(() => null), sources, Infinity);

describe('a pack tried on namesakes that lack its seasons (Saturday Night Live, 2026-12-24)', () => {
	beforeEach(() => {
		// never the Redis a shell's settings name
		vi.stubEnv('REDIS_URL', '');
		_resetMissingSeasonsForTest();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});
	afterEach(() => vi.unstubAllEnvs());

	it('asks TMDB once for each season page, those it lacks included', async () => {
		const { asked } = tmdb();
		const { releases } = await place();
		expect(releases[0].skipped).toBeFalsy();
		expect(asked.size).toBeGreaterThan(90);
		expect([...asked].filter(([, times]) => times > 1)).toEqual([]);
	});

	it('asks for the missing seasons several at a time, never all at once', async () => {
		const { at } = tmdb();
		await place();
		expect(at.most).toBeGreaterThan(3);
		expect(at.most).toBeLessThanOrEqual(5);
	});

	it('keeps to that limit across batches placed at the same time, each reading its own pages', async () => {
		const { asked, at } = tmdb();
		const alone = await place();
		_resetMissingSeasonsForTest();
		asked.clear();
		at.most = 0;
		expect(await Promise.all([place(), place(), place()])).toEqual([alone, alone, alone]);
		expect(at.most).toBeLessThanOrEqual(5);
		expect(Math.max(...asked.values())).toBeLessThanOrEqual(3);
	});

	it('does not ask again for a missing season in the next call, and answers the same', async () => {
		const { asked } = tmdb();
		const first = await place();
		asked.clear();
		expect(await place()).toEqual(first);
		expect([...asked.keys()].filter((key) => !seasons[key])).toEqual([]);
	});

	it('asks for a missing season again after an hour', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			const getTmdbPassthrough = vi
				.fn()
				.mockRejectedValueOnce(httpError(404, recorded.notFound))
				.mockResolvedValue({ episodes: [] });
			vi.mocked(getMetadataCache).mockReturnValue({ getTmdbPassthrough } as any);
			expect(await cachedSources.season(156102, 2)).toBeNull();
			expect(await cachedSources.season(156102, 2)).toBeNull();
			expect(getTmdbPassthrough).toHaveBeenCalledTimes(1);
			vi.setSystemTime(Date.now() + 61 * 60 * 1000);
			expect(await cachedSources.season(156102, 2)).toEqual({ episodes: [] });
		} finally {
			vi.useRealTimers();
		}
	});

	it.each([
		['a timeout', new Error('timeout of 10000ms exceeded')],
		['a refusal', httpError(429, 'slow down')],
		["a 404 that is not TMDB's", httpError(404, '<html>not found</html>')],
	])('asks again at once after %s', async (_, error) => {
		const getTmdbPassthrough = vi
			.fn()
			.mockRejectedValueOnce(error)
			.mockResolvedValue({ episodes: [] });
		vi.mocked(getMetadataCache).mockReturnValue({ getTmdbPassthrough } as any);
		expect(await cachedSources.season(156102, 2)).toBeNull();
		expect(await cachedSources.season(156102, 2)).toEqual({ episodes: [] });
	});
});
