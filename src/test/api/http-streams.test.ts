import handler from '@/pages/api/http-streams';
import { HttpStreamService } from '@/services/database/httpStreams';
import { resetBlocklistForTests, setBlocklistForTests } from '@/services/takedown/blocklist';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { normalizeReleaseName } from '@/utils/takedownParse';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { searchTmdbByImdb } = vi.hoisted(() => ({ searchTmdbByImdb: vi.fn() }));
vi.mock('@/services/repository');
const { checkFiles, openable, playerHosts } = vi.hoisted(() => ({
	checkFiles: vi.fn(),
	openable: vi.fn(),
	playerHosts: vi.fn(),
}));
vi.mock('@/services/httpStreams/resolver', () => ({ checkFiles, openable, playerHosts }));
vi.mock('@/services/metadataCache', () => ({ getMetadataCache: () => ({ searchTmdbByImdb }) }));

const stream = {
	id: 1,
	title: 'A Film 2020 1080p WEB-GRP',
	kind: 'file' as const,
	url: 'https://host.example/f/1',
	season: null,
	episode: null,
	episodeEnd: null,
};
const find = vi.spyOn(HttpStreamService.prototype, 'find');

const get = async (query: Record<string, string>, over = {}) => {
	const res = createMockResponse();
	await handler(
		createMockRequest({
			method: 'GET',
			query,
			headers: { 'sec-fetch-site': 'same-origin' },
			...over,
		} as any),
		res as any
	);
	return res;
};

describe('GET /api/http-streams', () => {
	beforeEach(() => {
		delete process.env.REDIS_URL;
		setBlocklistForTests([]);
		find.mockReset().mockResolvedValue([stream]);
		checkFiles.mockReset().mockResolvedValue({ dead: [], waiting: 0 });
		openable.mockReset().mockResolvedValue(null);
		playerHosts.mockReset().mockReturnValue(['^player\\.example$']);
		searchTmdbByImdb.mockReset().mockResolvedValue({
			movie_results: [{ id: 11 }],
			tv_results: [{ id: 22 }],
		});
	});
	afterEach(resetBlocklistForTests);

	it('offers no Watch on a file known not to play, and drops such a stream', async () => {
		const dead = { ...stream, id: 2, url: 'https://host.example/f/2' };
		find.mockResolvedValue([stream, dead]);
		openable.mockResolvedValue(() => true);
		checkFiles.mockResolvedValue({ dead: [dead.url], waiting: 0 });

		const lockers = await get({ imdbId: 'tt1234567', lockers: '1' });
		expect(lockers._getData()).toEqual({ streams: [{ ...stream, opens: true }, dead] });
		expect(checkFiles).toHaveBeenCalledWith([stream.url, dead.url], false);
		const streams = await get({ imdbId: 'tt1234567' });
		expect((streams._getData() as any).streams.map((s: any) => s.id)).toEqual([1]);
	});

	it('reads a film by its film id and a season by its show id', async () => {
		const res = await get({ imdbId: 'tt1234567', lockers: '1' });
		expect(res._getData()).toEqual({ streams: [stream] });
		expect(find).toHaveBeenLastCalledWith({
			imdbId: 'tt1234567',
			season: undefined,
			tmdbId: 11,
			lockers: true,
			playerHosts: ['^player\\.example$'],
			isBlocked: expect.any(Function),
		});

		await get({ imdbId: 'tt1234567', seasonNum: '0' });
		expect(find).toHaveBeenLastCalledWith({
			imdbId: 'tt1234567',
			season: 0,
			tmdbId: 22,
			lockers: false,
			playerHosts: ['^player\\.example$'],
			isBlocked: expect.any(Function),
		});
	});

	it('marks the lockers the resolver opens, and never asks the players for them', async () => {
		const other = { ...stream, id: 2, url: 'https://other.example/f/2' };
		find.mockResolvedValue([stream, other]);
		openable.mockResolvedValue((url: string) => url === stream.url);
		expect((await get({ imdbId: 'tt1234567', lockers: '1' }))._getData()).toEqual({
			streams: [{ ...stream, opens: true }, other],
		});
	});

	it("answers a player's page as a stream while it opens, and whether players can be asked", async () => {
		const video = { ...stream, id: 2, kind: 'embed' as const, url: 'https://a.example/2.mp4' };
		find.mockResolvedValue([stream, video]);
		openable.mockResolvedValue((url: string) => url === stream.url);
		expect((await get({ imdbId: 'tt1234567' }))._getData()).toEqual({
			streams: [{ ...stream, kind: 'stream', opens: true }, video],
			live: true,
		});
		searchTmdbByImdb.mockResolvedValue({ movie_results: [] });
		expect((await get({ imdbId: 'tt1234567' }))._getData()).not.toHaveProperty('live');
		openable.mockResolvedValue(null);
		expect((await get({ imdbId: 'tt1234567' }))._getData()).toEqual({ streams: [video] });
	});

	it('goes on without TMDB', async () => {
		searchTmdbByImdb.mockRejectedValue(new Error('down'));
		const res = await get({ imdbId: 'tt1234567' });
		expect(res.status).toHaveBeenCalledWith(200);
		expect(find.mock.calls[0][0].tmdbId).toBeUndefined();
	});

	it('has the read leave out what a copyright notice names, and shares no cached answer', async () => {
		const name = 'A.Film.2020.1080p.WEB-GRP';
		setBlocklistForTests([], [normalizeReleaseName(name)]);
		const res = await get({ imdbId: 'tt1234567' });
		const { isBlocked } = find.mock.calls[0][0];
		expect(isBlocked!(name.replaceAll('.', ' '))).toBe(true);
		expect(isBlocked!('A Film')).toBe(false);
		expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
	});

	it('has the read leave out the addresses and sites a notice names', async () => {
		setBlocklistForTests([], [], { links: ['host.example/f/1'], sites: ['site.example'] });
		await get({ imdbId: 'tt1234567' });
		const { isAddressBlocked } = find.mock.calls[0][0];
		expect(isAddressBlocked!(stream.url)).toBe(true);
		expect(isAddressBlocked!('https://www.site.example/x')).toBe(true);
		expect(isAddressBlocked!('https://host.example/f/2')).toBe(false);
	});

	it.each([
		[{ imdbId: 'x' }, {}, 400],
		[{ imdbId: 'tt1234567', seasonNum: '-1' }, {}, 400],
		[{ imdbId: 'tt1234567' }, { method: 'POST' }, 405],
		[{ imdbId: 'tt1234567' }, { headers: { 'x-forwarded-proto': 'https' } }, 403],
	])('refuses %j %j with %i', async (query, over, status) => {
		const res = await get(query as any, over);
		expect(res.status).toHaveBeenCalledWith(status);
		expect(find).not.toHaveBeenCalled();
	});

	it('answers 500 without details when the read fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		find.mockRejectedValue(new Error('mysql://secret'));
		const res = await get({ imdbId: 'tt1234567' });
		expect(res.status).toHaveBeenCalledWith(500);
		expect(JSON.stringify(res._getData())).not.toContain('secret');
	});
});
