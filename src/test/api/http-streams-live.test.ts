import handler from '@/pages/api/http-streams/live';
import { HttpStreamService } from '@/services/database/httpStreams';
import { findPlays } from '@/services/httpStreams/resolver';
import { resetBlocklistForTests, setBlocklistForTests } from '@/services/takedown/blocklist';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { toCards } from '@/utils/httpStreams';
import { normalizeReleaseName } from '@/utils/takedownParse';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { searchTmdbByImdb } = vi.hoisted(() => ({ searchTmdbByImdb: vi.fn() }));
vi.mock('@/services/repository');
vi.mock('@/services/metadataCache', () => ({ getMetadataCache: () => ({ searchTmdbByImdb }) }));
vi.mock('@/services/httpStreams/resolver', () => ({ findPlays: vi.fn() }));

const plays = vi.mocked(findPlays);
const titleOf = vi.spyOn(HttpStreamService.prototype, 'titleOf');
const MP4 = {
	url: 'https://cdn.example/a.mp4?sign=1',
	source: 'Player',
	quality: '1080p',
	language: 'Original',
};

const get = async (query: Record<string, string>, over = {}) => {
	const res = createMockResponse();
	await handler(
		createMockRequest({
			method: 'GET',
			query: { imdbId: 'tt1234567', ...query },
			headers: { 'sec-fetch-site': 'same-origin' },
			...over,
		} as any),
		res as any
	);
	return [res._getStatusCode(), res._getData() as any] as const;
};

describe('GET /api/http-streams/live', () => {
	beforeEach(() => {
		delete process.env.REDIS_URL;
		setBlocklistForTests([]);
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		titleOf.mockReset().mockResolvedValue('A Film');
		plays.mockReset().mockResolvedValue([MP4]);
		searchTmdbByImdb.mockReset().mockResolvedValue({
			movie_results: [{ id: 11 }],
			tv_results: [{ id: 22 }],
		});
	});
	afterEach(resetBlocklistForTests);

	it('asks for a film by its film id and an episode by its show id', async () => {
		const [status, { streams }] = await get({});
		expect(status).toBe(200);
		expect(streams).toEqual([
			{
				id: -1,
				title: 'A Film',
				kind: 'stream',
				url: MP4.url,
				source: 'Player',
				quality: '1080p',
				season: null,
				episode: null,
				episodeEnd: null,
			},
		]);
		expect(plays).toHaveBeenLastCalledWith(11, undefined);

		const [, show] = await get({ seasonNum: '0', episode: '3' });
		expect(plays).toHaveBeenLastCalledWith(22, [0, 3]);
		expect(show.streams[0]).toMatchObject({ season: 0, episode: 3 });
	});

	it("keeps the resolver's order, best first, once the tab has sorted them", async () => {
		const qualities = ['1080p', '720p', '480p'];
		plays.mockResolvedValue(
			qualities.map((quality) => ({
				...MP4,
				url: `https://cdn.example/${quality}.mp4`,
				quality,
			}))
		);
		const [card] = toCards((await get({}))[1].streams);
		expect(card.streams.map((s) => s.quality)).toEqual(qualities);
	});

	it('leaves out what no player opens and what a notice took down', async () => {
		plays.mockResolvedValue([
			{ ...MP4, url: 'https://cdn.example/player.html' },
			{ ...MP4, url: 'http://cdn.example/a.mp4' },
			{ ...MP4, url: 'https://gone.example/a.mp4' },
		]);
		setBlocklistForTests([], [], { links: [], sites: ['gone.example'] });
		expect((await get({}))[1]).toEqual({ streams: [] });

		plays.mockClear();
		setBlocklistForTests([], [normalizeReleaseName('A Film')]);
		expect((await get({}))[1]).toEqual({ streams: [] });
		expect(plays).not.toHaveBeenCalled();
	});

	it('asks nobody about a title TMDB or IMDb does not know', async () => {
		searchTmdbByImdb.mockResolvedValue({ movie_results: [] });
		expect(await get({})).toEqual([200, { streams: [] }]);
		searchTmdbByImdb.mockResolvedValue({ movie_results: [{ id: 11 }] });
		titleOf.mockResolvedValue(null);
		expect(await get({})).toEqual([200, { streams: [] }]);
		expect(plays).not.toHaveBeenCalled();
	});

	it('refuses half an episode, other sites and other methods, and reports a failure', async () => {
		expect((await get({ seasonNum: '1' }))[0]).toBe(400);
		expect((await get({ episode: '1' }))[0]).toBe(400);
		expect((await get({ seasonNum: '1', episode: '../1' }))[0]).toBe(400);
		expect((await get({ imdbId: 'nope' }))[0]).toBe(400);
		expect((await get({}, { method: 'POST' }))[0]).toBe(405);
		expect((await get({}, { headers: { 'sec-fetch-site': 'cross-site' } }))[0]).toBe(403);
		plays.mockRejectedValue(new Error('HTTP 503'));
		expect((await get({}))[0]).toBe(502);
	});
});
