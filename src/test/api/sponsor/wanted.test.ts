import completeHandler from '@/pages/api/sponsor/wanted/complete';
import listHandler from '@/pages/api/sponsor/wanted/index';
import { _resetTokenSecretForTest, decryptReleaseId } from '@/services/newznab/opaqueId';
import { checkRateLimitFor } from '@/services/rateLimit/withRateLimit';
import { repository } from '@/services/repository';
import { resolveWantedReused } from '@/services/wanted';
import { wantedHints } from '@/services/wantedHints';
import { touchWantedPolled } from '@/services/wantedPolled';
import recorded from '@/test/fixtures/wanted-hinted-2026-12-31.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/wantedPolled', () => ({ touchWantedPolled: vi.fn() }));
vi.mock('@/services/wanted', () => ({ resolveWantedReused: vi.fn() }));
vi.mock('@/services/wantedHints', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/wantedHints')>()),
	wantedHints: vi.fn(),
}));
vi.mock('@/services/rateLimit/withRateLimit', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/rateLimit/withRateLimit')>()),
	checkRateLimitFor: vi.fn(),
}));

const mockRepository = vi.mocked(repository);
const sponsorKey = 'c'.repeat(64);
const ACTIVE = {
	isSponsor: true,
	sources: ['github' as const],
	shortId: 'ZP1M',
	githubUsername: 'someone',
	keyVersion: 1,
};
const ID = '0b7c2f8e-1d1f-4a55-9c3a-6c9d8e7f1a2b';
const row = (over: Record<string, unknown>) => ({
	id: ID,
	imdbId: 'tt0133093',
	kind: 'movie',
	title: 'The Matrix',
	seasons: null,
	createdAt: new Date(),
	fulfilledAt: null,
	fulfilled: null,
	lastPolledAt: null,
	...over,
});
const TOOK = {
	release: 'The.Matrix.1999.1080p.BluRay.x264-GRP',
	grab: 'c'.repeat(40),
	torrent: true,
	resolution: '1080p',
};

describe('/api/sponsor/wanted', () => {
	beforeEach(() => {
		mockRepository.getSponsorByDmmApiKey = vi.fn().mockResolvedValue(ACTIVE);
		mockRepository.newznabFreshPosts = vi.fn().mockResolvedValue(new Map());
		vi.mocked(checkRateLimitFor).mockResolvedValue(true);
		vi.mocked(resolveWantedReused).mockImplementation(async (r) => ({
			id: r.id,
			kind: r.kind,
			title: r.title,
			imdb: r.imdbId,
		}));
	});
	afterEach(() => vi.clearAllMocks());

	const get = (headers: Record<string, string> = { 'x-api-key': sponsorKey }) =>
		createMockRequest({ method: 'GET', headers });

	describe('hints', () => {
		const KNOWN = [
			{
				release: 'The.Matrix.1999.1080p',
				torrent: true,
				hash: 'b'.repeat(40),
				size: 1,
				resolution: '1080p',
				taken: 2,
			},
		];
		const hinted = (query: Record<string, string>) =>
			createMockRequest({ method: 'GET', headers: { 'x-api-key': sponsorKey }, query });

		it('carries known and condemned only when asked with ?hints=1', async () => {
			mockRepository.listWanted = vi.fn().mockResolvedValue([row({})]);
			vi.mocked(wantedHints).mockResolvedValue(new Map([[ID, { known: KNOWN }]]));

			const plain = createMockResponse();
			await listHandler(get(), plain);
			expect(wantedHints).not.toHaveBeenCalled();
			expect(vi.mocked(plain.json).mock.calls[0][0].items[0]).not.toHaveProperty('known');

			const res = createMockResponse();
			await listHandler(hinted({ hints: '1' }), res);
			expect(wantedHints).toHaveBeenCalledWith(
				[expect.objectContaining({ id: ID })],
				'ZP1M',
				sponsorKey
			);
			expect(vi.mocked(res.json).mock.calls[0][0].items[0]).toMatchObject({
				id: ID,
				known: KNOWN,
			});
		});

		// Six titles as production answered them on 2026-12-31, repeated to a long list's
		// length. zurg refuses an answer over 8 MiB whole, which stopped three sponsors'
		// acquisition (a list of 10,000 titles came to 8,521,880 bytes).
		it('keeps a long list with hints under the 8 MiB zurg reads', async () => {
			const titles = Array.from({ length: 2400 }, (_, n) => ({
				...recorded.items[n % recorded.items.length],
				id: `item-${n}`,
			}));
			const byId = new Map(titles.map((t) => [t.id, t as any]));
			mockRepository.listWanted = vi
				.fn()
				.mockResolvedValue(
					titles.map((t) =>
						row({ id: t.id, kind: t.kind, imdbId: t.imdb, title: t.title })
					)
				);
			vi.mocked(resolveWantedReused).mockImplementation(async (r) => {
				const { known: _known, condemned: _condemned, ...rest } = byId.get(r.id);
				return rest;
			});
			vi.mocked(wantedHints).mockResolvedValue(
				new Map(
					titles.map((t: any) => [
						t.id,
						{ known: t.known, ...(t.condemned && { condemned: t.condemned }) },
					])
				)
			);
			expect(Buffer.byteLength(JSON.stringify({ items: titles }))).toBeGreaterThan(8 << 20);

			const res = createMockResponse();
			await listHandler(hinted({ hints: '1' }), res);
			const body = vi.mocked(res.json).mock.calls[0][0];
			const sent = Buffer.byteLength(JSON.stringify(body));
			expect(sent).toBeLessThanOrEqual(8 << 20);
			expect(sent).toBeGreaterThan(7 << 20);
			const without = ({ known: _known, ...rest }: any) => rest;
			expect(body.items.map(without)).toEqual(titles.map(without));
			expect(body.items.every((i: any) => i.known.length)).toBe(true);
		});

		it('still answers the list when the hints cannot be read', async () => {
			mockRepository.listWanted = vi.fn().mockResolvedValue([row({})]);
			vi.mocked(wantedHints).mockRejectedValue(new Error('db down'));
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});

			const res = createMockResponse();
			await listHandler(hinted({ hints: '1' }), res);

			expect(res.status).toHaveBeenCalledWith(200);
			expect(vi.mocked(res.json).mock.calls[0][0].items).toHaveLength(1);
			error.mockRestore();
		});
	});

	describe('pins', () => {
		const HASH = '9e26b9f3327b7175604928437b0766cf04ea695054e26';
		const FILM =
			'Oppenheimer 2023 2160p BluRay Remux DV HDR10+ DTS-HD MA 5.1 HEVC-tarunk9c.mkv';
		const filmPin = {
			id: HASH,
			release: FILM,
			size: 91459209764,
			at: '2026-11-07T10:00:00.000Z',
		};
		beforeEach(() => {
			process.env.NEWZNAB_TOKEN_SECRET = 'a'.repeat(64);
			_resetTokenSecretForTest();
		});
		afterEach(() => {
			delete process.env.NEWZNAB_TOKEN_SECRET;
			_resetTokenSecretForTest();
		});

		it("lists each pin with a grab URL carrying this sponsor's key", async () => {
			const episode = {
				...filmPin,
				id: 'e'.repeat(45),
				release: 'Show.S02E05.mkv',
				size: 0,
				season: 2,
				episode: 5,
			};
			mockRepository.listWanted = vi.fn().mockResolvedValue([
				row({ id: 'a', pins: [filmPin] }),
				row({
					id: 'b',
					kind: 'show',
					imdbId: 'tt0115082',
					seasons: [],
					pins: [episode],
				}),
				row({ id: 'c', imdbId: 'tt0234215' }),
			]);
			const res = createMockResponse();
			await listHandler(get(), res);

			const { items } = vi.mocked(res.json).mock.calls[0][0];
			const [film] = items[0].pins;
			expect(film).toEqual({
				id: HASH,
				release: FILM,
				nzb: expect.any(String),
				size: 91459209764,
			});
			const url = new URL(film.nzb);
			expect(url.origin + url.pathname).toBe(
				'https://debridmediamanager.com/api/newznab/api'
			);
			expect(url.searchParams.get('t')).toBe('get');
			expect(url.searchParams.get('apikey')).toBe(sponsorKey);
			expect(decryptReleaseId(url.searchParams.get('id')!)).toEqual({
				prefix: 'en',
				nativeId: HASH,
			});
			expect(items[1].pins[0]).toMatchObject({
				season: 2,
				episode: 5,
				release: 'Show.S02E05.mkv',
			});
			expect(items[1].pins[0]).not.toHaveProperty('at');
			expect(items[2]).not.toHaveProperty('pins');
		});

		// A pinned film is the one release zurg was sent for: once it took it, it is done.
		it('leaves a pinned film out once acknowledged, even with bands asked', async () => {
			mockRepository.listWanted = vi
				.fn()
				.mockResolvedValue([
					row({ id: 'a', pins: [filmPin], fulfilledAt: new Date(), fulfilled: TOOK }),
					row({ id: 'b', fulfilledAt: new Date(), fulfilled: TOOK }),
				]);
			for (const query of [{ bands: '1080p,2160p' }, {}]) {
				const res = createMockResponse();
				await listHandler(
					createMockRequest({
						method: 'GET',
						headers: { 'x-api-key': sponsorKey },
						query,
					}),
					res
				);
				const { items } = vi.mocked(res.json).mock.calls[0][0];
				expect(items.map((i: { id: string }) => i.id)).toEqual(query.bands ? ['b'] : []);
			}
		});
	});

	// zurg acknowledged the film, so it is done; a show is followed for new episodes.
	it('leaves acknowledged films out and keeps acknowledged shows', async () => {
		mockRepository.listWanted = vi
			.fn()
			.mockResolvedValue([
				row({ id: 'a', fulfilledAt: new Date() }),
				row({ id: 'b', imdbId: 'tt0234215', title: 'Reloaded' }),
				row({ id: 'c', kind: 'show', imdbId: 'tt0115082', fulfilledAt: new Date() }),
			]);
		const res = createMockResponse();
		await listHandler(get(), res);

		expect(res.status).toHaveBeenCalledWith(200);
		const { items } = vi.mocked(res.json).mock.calls[0][0];
		expect(items.map((i: { id: string }) => i.id)).toEqual(['b', 'c']);
		// Without the have/missing snapshots, which zurg never reads back.
		expect(mockRepository.listWanted).toHaveBeenCalledWith('ZP1M', undefined, false);
		// A zurg that does not say what it takes (before 2026-11-24) records that.
		expect(vi.mocked(touchWantedPolled)).toHaveBeenCalledWith('ZP1M', null);
	});

	// A torrent-only zurg cannot take a pinned NZB (measured 2026-11-23: it took a torrent
	// of the film instead), so each poll says what it takes and DMM keeps the answer for
	// the Easynews rows' Send to zurg button.
	describe('takes', () => {
		const asked = (query: Record<string, string>) =>
			createMockRequest({ method: 'GET', headers: { 'x-api-key': sponsorKey }, query });

		it('records what the fetcher says it takes', async () => {
			mockRepository.listWanted = vi.fn().mockResolvedValue([]);
			const res = createMockResponse();
			await listHandler(asked({ takes: 'torrent' }), res);
			expect(res.status).toHaveBeenCalledWith(200);
			expect(vi.mocked(touchWantedPolled)).toHaveBeenCalledWith('ZP1M', ['torrent']);

			await listHandler(asked({ takes: 'nzb,torrent,nzb' }), createMockResponse());
			expect(vi.mocked(touchWantedPolled)).toHaveBeenLastCalledWith('ZP1M', [
				'nzb',
				'torrent',
			]);
		});

		it('refuses anything but nzb and torrent', async () => {
			mockRepository.listWanted = vi.fn().mockResolvedValue([]);
			const res = createMockResponse();
			await listHandler(asked({ takes: 'nzb,magnet' }), res);
			expect(res.status).toHaveBeenCalledWith(400);
			expect(vi.mocked(touchWantedPolled)).not.toHaveBeenCalled();
		});
	});

	// zurg holds a release and wants a better one, so the film stays listed with what it holds.
	it('keeps an acknowledged film zurg wants upgraded, with what it holds', async () => {
		mockRepository.listWanted = vi.fn().mockResolvedValue([
			row({ id: 'a', fulfilledAt: new Date(), fulfilled: TOOK }),
			row({ id: 'b', fulfilledAt: new Date(), fulfilled: { ...TOOK, upgradeTo: '2160p' } }),
			row({
				id: 'c',
				kind: 'show',
				imdbId: 'tt0115082',
				fulfilledAt: new Date(),
				fulfilled: { ...TOOK, upgradeTo: '2160p' },
			}),
		]);
		const res = createMockResponse();
		await listHandler(get(), res);

		const { items } = vi.mocked(res.json).mock.calls[0][0];
		expect(items.map((i: { id: string }) => i.id)).toEqual(['b', 'c']);
		expect(items[0].upgrade).toEqual({ grab: TOOK.grab, resolution: '1080p', to: '2160p' });
		expect(items[1]).not.toHaveProperty('upgrade');
		expect(items[0]).not.toHaveProperty('release');
		expect(items[0]).not.toHaveProperty('torrent');
	});

	// The resolution is reused for half an hour; what zurg holds must not be.
	it('reads the upgrade from the row on every poll, not from the reused resolution', async () => {
		const reused = { id: 'b', kind: 'movie' as const, title: 'The Matrix', imdb: 'tt0133093' };
		vi.mocked(resolveWantedReused).mockResolvedValue(reused);
		const poll = async (fulfilled: unknown) => {
			mockRepository.listWanted = vi
				.fn()
				.mockResolvedValue([row({ id: 'b', fulfilledAt: new Date(), fulfilled })]);
			const res = createMockResponse();
			await listHandler(get(), res);
			return vi.mocked(res.json).mock.calls[0][0].items;
		};

		expect((await poll({ ...TOOK, upgradeTo: '2160p' }))[0].upgrade.grab).toBe(TOOK.grab);
		const better = { ...TOOK, grab: 'd'.repeat(40), resolution: '2160p' };
		expect((await poll({ ...better, upgradeTo: '2160p' }))[0].upgrade).toEqual({
			grab: 'd'.repeat(40),
			resolution: '2160p',
			to: '2160p',
		});
		expect(await poll(better)).toEqual([]);
	});

	// 348 wanted films had a new post on 2026-11-10 that zurg, retrying each a week
	// apart, had not searched for: `posted` tells it when to search again.
	it('says when a post last named each film, read on every poll', async () => {
		mockRepository.listWanted = vi
			.fn()
			.mockResolvedValue([
				row({ id: 'a' }),
				row({ id: 'b', imdbId: 'tt0234215', title: 'Reloaded' }),
				row({ id: 'c', kind: 'show', imdbId: 'tt0115082' }),
			]);
		const poll = async (at: string) => {
			mockRepository.newznabFreshPosts = vi.fn().mockResolvedValue(
				new Map([
					['imdb:133093', new Date(at)],
					['imdb:115082', new Date(at)],
				])
			);
			const res = createMockResponse();
			await listHandler(get(), res);
			return vi.mocked(res.json).mock.calls[0][0].items;
		};

		const items = await poll('2026-11-10T07:22:05.000Z');
		expect(mockRepository.newznabFreshPosts).toHaveBeenCalledTimes(1);
		expect(mockRepository.newznabFreshPosts).toHaveBeenCalledWith([
			'imdb:133093',
			'imdb:234215',
		]);
		expect(items[0].posted).toBe('2026-11-10T07:22:05.000Z');
		expect(items[1]).not.toHaveProperty('posted');
		expect(items[2]).not.toHaveProperty('posted');
		expect((await poll('2026-11-10T09:41:00.000Z'))[0].posted).toBe('2026-11-10T09:41:00.000Z');
	});

	// zurg keeps a 1080p and a 2160p copy of each film: a film stays listed until
	// both are held at their resolution, and says what is held at each.
	it('lists a film until every band zurg asked about is held at its resolution', async () => {
		const hd = { ...TOOK, grab: 'a'.repeat(40) };
		const uhd = { ...TOOK, grab: 'b'.repeat(40), resolution: '2160p' };
		mockRepository.listWanted = vi.fn().mockResolvedValue([
			row({ id: 'legacy', fulfilledAt: new Date(), fulfilled: TOOK }),
			row({
				id: 'waiting',
				fulfilledAt: new Date(),
				fulfilled: {
					...TOOK,
					bands: { '1080p': hd, '2160p': { ...hd, upgradeTo: '2160p' } },
				},
			}),
			row({
				id: 'half',
				fulfilledAt: new Date(),
				fulfilled: { ...TOOK, bands: { '2160p': uhd } },
			}),
			row({
				id: 'done',
				fulfilledAt: new Date(),
				fulfilled: { ...TOOK, bands: { '1080p': hd, '2160p': uhd } },
			}),
		]);
		const res = createMockResponse();
		await listHandler(
			createMockRequest({
				method: 'GET',
				headers: { 'x-api-key': sponsorKey },
				query: { bands: '1080p,2160p' },
			}),
			res
		);

		expect(res.status).toHaveBeenCalledWith(200);
		const { items } = vi.mocked(res.json).mock.calls[0][0];
		expect(items.map((i: { id: string }) => i.id)).toEqual(['legacy', 'waiting', 'half']);
		expect(items[0]).not.toHaveProperty('bands');
		expect(items[0]).not.toHaveProperty('upgrade');
		expect(items[1].bands).toEqual({
			'1080p': { grab: hd.grab, resolution: '1080p' },
			'2160p': { grab: hd.grab, resolution: '1080p', to: '2160p' },
		});
		expect(items[2].bands).toEqual({ '2160p': { grab: uhd.grab, resolution: '2160p' } });
	});

	it.each(['4k', '1080p,1440p', ''])('refuses bands=%s', async (bands) => {
		mockRepository.listWanted = vi.fn();
		const res = createMockResponse();
		await listHandler(
			createMockRequest({
				method: 'GET',
				headers: { 'x-api-key': sponsorKey },
				query: { bands },
			}),
			res
		);
		expect(res.status).toHaveBeenCalledWith(400);
		expect(mockRepository.listWanted).not.toHaveBeenCalled();
	});

	it('refuses a missing key', async () => {
		const res = createMockResponse();
		await listHandler(get({}), res);
		expect(res.status).toHaveBeenCalledWith(401);
	});

	it('refuses a lapsed sponsorship', async () => {
		mockRepository.getSponsorByDmmApiKey = vi
			.fn()
			.mockResolvedValue({ ...ACTIVE, isSponsor: false, sources: [] });
		const res = createMockResponse();
		await listHandler(get(), res);
		expect(res.status).toHaveBeenCalledWith(401);
	});

	it('answers 429 past the per-sponsor budget', async () => {
		vi.mocked(checkRateLimitFor).mockResolvedValueOnce(false);
		const res = createMockResponse();
		await listHandler(get(), res);
		expect(res.status).toHaveBeenCalledWith(429);
		expect(vi.mocked(checkRateLimitFor).mock.calls[0][0]).toBe('sponsor:ZP1M');
	});

	it('answers 405 to a POST', async () => {
		const res = createMockResponse();
		await listHandler(
			createMockRequest({ method: 'POST', headers: { 'x-api-key': sponsorKey } }),
			res
		);
		expect(res.status).toHaveBeenCalledWith(405);
	});
});

describe('/api/sponsor/wanted/complete', () => {
	beforeEach(() => {
		mockRepository.getSponsorByDmmApiKey = vi.fn().mockResolvedValue(ACTIVE);
		vi.mocked(checkRateLimitFor).mockResolvedValue(true);
	});
	afterEach(() => vi.clearAllMocks());

	const post = (body: unknown) =>
		createMockRequest({ method: 'POST', headers: { 'x-api-key': sponsorKey }, body });

	// What older zurgs send. It replaces the stored record, so any upgrade wish ends.
	it("records the acknowledgement on this sponsor's item", async () => {
		mockRepository.markWantedFulfilled = vi.fn().mockResolvedValue(true);
		const res = createMockResponse();
		await completeHandler(post({ id: ID }), res);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(mockRepository.markWantedFulfilled).toHaveBeenCalledWith(
			'ZP1M',
			ID,
			{ release: '', grab: '', torrent: false, resolution: '' },
			undefined
		);
	});

	it('stores what zurg took and the resolution it wants', async () => {
		mockRepository.markWantedFulfilled = vi.fn().mockResolvedValue(true);
		const res = createMockResponse();
		await completeHandler(post({ id: ID, ...TOOK, upgrade_to: '2160p' }), res);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(mockRepository.markWantedFulfilled).toHaveBeenCalledWith(
			'ZP1M',
			ID,
			{ ...TOOK, upgradeTo: '2160p' },
			undefined
		);
	});

	// A zurg keeping a copy at each of several resolutions says which this one is.
	it('stores the copy under the resolution band zurg keeps it at', async () => {
		mockRepository.markWantedFulfilled = vi.fn().mockResolvedValue(true);
		const res = createMockResponse();
		await completeHandler(
			post({ id: ID, ...TOOK, resolution: '720p', upgrade_to: '1080p', band: '1080p' }),
			res
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(mockRepository.markWantedFulfilled).toHaveBeenCalledWith(
			'ZP1M',
			ID,
			{ ...TOOK, resolution: '720p', upgradeTo: '1080p' },
			'1080p'
		);
	});

	it.each([
		['upgrade_to', { upgrade_to: '2160p' }],
		['upgrade_to', { resolution: '', upgrade_to: '2160p' }],
		['upgrade_to', { resolution: '1080p', upgrade_to: '4k' }],
		['resolution', { resolution: '1440p' }],
		['release', { release: 'x'.repeat(513) }],
		['grab', { grab: 'x'.repeat(65) }],
		['torrent', { torrent: 'yes' }],
		['band', { band: '4k' }],
		['band', { band: '' }],
	])('refuses a malformed %s', async (field, fields) => {
		mockRepository.markWantedFulfilled = vi.fn();
		const res = createMockResponse();
		await completeHandler(post({ id: ID, ...fields }), res);
		expect(res.status).toHaveBeenCalledWith(400);
		expect(vi.mocked(res.json).mock.calls[0][0].error).toContain(`"${field}"`);
		expect(mockRepository.markWantedFulfilled).not.toHaveBeenCalled();
	});

	// One per followed show as zurg comes round to it: never from the list read's budget.
	it('budgets acknowledgements apart from reading the list', async () => {
		mockRepository.markWantedFulfilled = vi.fn().mockResolvedValue(true);
		await completeHandler(post({ id: ID }), createMockResponse());
		expect(vi.mocked(checkRateLimitFor).mock.calls[0][1].name).toBe('sponsorWantedComplete');
	});

	it('answers 404 for an item that is not on the list', async () => {
		mockRepository.markWantedFulfilled = vi.fn().mockResolvedValue(false);
		const res = createMockResponse();
		await completeHandler(post({ id: ID }), res);
		expect(res.status).toHaveBeenCalledWith(404);
	});

	it('refuses a body without an item id', async () => {
		mockRepository.markWantedFulfilled = vi.fn();
		const res = createMockResponse();
		await completeHandler(post({ id: 'nope' }), res);
		expect(res.status).toHaveBeenCalledWith(400);
		expect(mockRepository.markWantedFulfilled).not.toHaveBeenCalled();
	});
});
