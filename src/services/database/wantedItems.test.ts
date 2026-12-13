import { fakeRedis } from '@/test/utils/fakeIoredis';
import { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
	MAX_WANTED_ITEMS,
	MAX_WANTED_ROWS,
	POLLED_FLUSH_SECONDS,
	WantedItemsService,
} from './wantedItems';

vi.mock('ioredis', async () => ({
	default: (await import('@/test/utils/fakeIoredis')).FakeIoredis,
}));
vi.stubEnv('REDIS_URL', 'redis://fake:6379');

const prismaMock = vi.hoisted(() => ({
	wantedItem: {
		findMany: vi.fn(),
		findUnique: vi.fn(),
		findFirst: vi.fn(),
		count: vi.fn(),
		createMany: vi.fn(),
		upsert: vi.fn(),
		deleteMany: vi.fn(),
		updateMany: vi.fn(),
		aggregate: vi.fn(),
	},
	cache: { findUnique: vi.fn(), upsert: vi.fn() },
}));

vi.mock('./client', () => ({
	DatabaseClient: class {
		prisma = prismaMock;
	},
}));

const ROW = {
	id: '0b7c2f8e-1d1f-4a55-9c3a-6c9d8e7f1a2b',
	shortId: 'ZP1M',
	imdbId: 'tt0133093',
	kind: 'movie',
	title: 'The Matrix',
	seasons: null,
	createdAt: new Date(),
	fulfilledAt: null,
	fulfilled: null,
	lastPolledAt: null,
};

describe('WantedItemsService', () => {
	let service: WantedItemsService;
	beforeEach(() => {
		service = new WantedItemsService();
		for (const fn of [
			...Object.values(prismaMock.wantedItem),
			...Object.values(prismaMock.cache),
		])
			(fn as Mock).mockReset();
	});

	/** `n` listed rows as the cap check reads them; open films unless `over` says otherwise. */
	const listed = (n: number, over: Record<string, unknown> = {}, from = 9000000) =>
		Array.from({ length: n }, (_, i) => ({
			imdbId: `tt${from + i}`,
			kind: 'movie',
			fulfilledAt: null,
			fulfilled: null,
			...over,
		}));
	const DONE = {
		fulfilledAt: new Date('2026-11-01'),
		fulfilled: { release: 'x', grab: 'g', torrent: false, resolution: '2160p' },
	};
	const film = { imdbId: 'tt0133093', kind: 'movie' as const, title: 'x', seasons: null };

	it('refuses a new title once the list is full', async () => {
		prismaMock.wantedItem.findUnique.mockResolvedValue(null);
		prismaMock.wantedItem.findMany.mockResolvedValue(listed(MAX_WANTED_ITEMS));
		await expect(service.want('ZP1M', film)).resolves.toBeNull();
		expect(prismaMock.wantedItem.upsert).not.toHaveBeenCalled();
	});

	// A 9,146-title list polled in 1.3 to 2.2 s (4.8 MB) on 2026-11-10.
	it('takes a new title on a list of 9,146 open titles', async () => {
		prismaMock.wantedItem.findUnique.mockResolvedValue(null);
		prismaMock.wantedItem.findMany.mockResolvedValue(listed(9146));
		prismaMock.wantedItem.count.mockResolvedValue(9146);
		prismaMock.wantedItem.upsert.mockResolvedValue(ROW);
		await expect(service.want('ZP1M', film)).resolves.not.toBeNull();
	});

	// kittystabz in #sponsors, 2026-11-09: a full list had to be emptied of fetched films
	// by hand. Five sponsors sat at the then 5,000 cap on 2026-11-10, JLK9 with 3,369 films done.
	it('does not count films zurg is done with toward the cap', async () => {
		prismaMock.wantedItem.findUnique.mockResolvedValue(null);
		prismaMock.wantedItem.findMany.mockResolvedValue([
			...listed(3369, DONE),
			...listed(MAX_WANTED_ITEMS - 3369, {}, 8000000),
		]);
		// The table holds a full list of rows for this sponsor, whatever reads it.
		prismaMock.wantedItem.count.mockResolvedValue(MAX_WANTED_ITEMS);
		prismaMock.wantedItem.upsert.mockResolvedValue(ROW);
		await expect(service.want('ZP1M', film)).resolves.not.toBeNull();
	});

	it('counts every show and each film waiting for a better copy', async () => {
		prismaMock.wantedItem.findUnique.mockResolvedValue(null);
		const upgrading = {
			...DONE,
			fulfilled: { ...DONE.fulfilled, resolution: '1080p', upgradeTo: '2160p' },
		};
		const band = {
			...DONE,
			fulfilled: {
				...DONE.fulfilled,
				bands: { '2160p': { ...DONE.fulfilled, resolution: '1080p', upgradeTo: '2160p' } },
			},
		};
		prismaMock.wantedItem.findMany.mockResolvedValue([
			...listed(2000, { ...DONE, kind: 'show' }),
			...listed(2000, upgrading, 7000000),
			...listed(MAX_WANTED_ITEMS - 4000, band, 6000000),
		]);
		await expect(service.want('ZP1M', film)).resolves.toBeNull();
	});

	it('still caps the rows in all', async () => {
		prismaMock.wantedItem.findUnique.mockResolvedValue(null);
		prismaMock.wantedItem.findMany.mockResolvedValue(listed(MAX_WANTED_ROWS, DONE));
		await expect(service.want('ZP1M', film)).resolves.toBeNull();
	});

	// Wanting a film again after zurg fetched it means fetch it again.
	it('clears the acknowledgement when a title is wanted again', async () => {
		prismaMock.wantedItem.findUnique.mockResolvedValue({ id: ROW.id });
		prismaMock.wantedItem.upsert.mockResolvedValue(ROW);
		await service.want('ZP1M', {
			imdbId: 'tt0133093',
			kind: 'movie',
			title: 'x',
			seasons: null,
		});
		expect(prismaMock.wantedItem.findMany).not.toHaveBeenCalled();
		expect(prismaMock.wantedItem.upsert.mock.calls[0][0].update.fulfilledAt).toBeNull();
		expect(prismaMock.wantedItem.upsert.mock.calls[0][0].update.fulfilled).toBe(Prisma.DbNull);
	});

	// What zurg got for a show stays when its seasons change: the releases are still there.
	it("keeps a show's acknowledgement when its seasons change", async () => {
		prismaMock.wantedItem.findUnique.mockResolvedValue({ id: ROW.id });
		prismaMock.wantedItem.upsert.mockResolvedValue({ ...ROW, kind: 'show' });
		await service.want('ZP1M', { imdbId: 'tt7366338', kind: 'show', title: 'x', seasons: [1] });
		const update = prismaMock.wantedItem.upsert.mock.calls[0][0].update;
		expect(update.seasons).toEqual([1]);
		expect(update).not.toHaveProperty('fulfilledAt');
		expect(update).not.toHaveProperty('fulfilled');
	});

	// Every season but 1-8, so a season that airs later is wanted too.
	it('keeps the seasons a show wanted whole leaves out', async () => {
		prismaMock.wantedItem.findUnique.mockResolvedValue({ id: ROW.id });
		prismaMock.wantedItem.upsert.mockImplementation(async (args: any) => ({
			...ROW,
			kind: 'show',
			seasons: args.update.seasons,
		}));
		const row = await service.want('ZP1M', {
			imdbId: 'tt0472954',
			kind: 'show',
			title: "It's Always Sunny in Philadelphia",
			seasons: null,
			except: [1, 2, 3, 4, 5, 6, 7, 8],
		});
		expect(prismaMock.wantedItem.upsert.mock.calls[0][0].update.seasons).toEqual({
			except: [1, 2, 3, 4, 5, 6, 7, 8],
		});
		expect(row).toMatchObject({ seasons: null, except: [1, 2, 3, 4, 5, 6, 7, 8] });

		await service.want('ZP1M', {
			imdbId: 'tt0472954',
			kind: 'show',
			title: 'x',
			seasons: null,
			except: [],
		});
		expect(prismaMock.wantedItem.upsert.mock.calls[1][0].update.seasons).toBe(Prisma.DbNull);
	});

	describe('progress', () => {
		const progress = [{ season: 1, have: [1, 2, 3], missing: [7] }];

		it('lists a show with how many episodes zurg holds and which it lacks', async () => {
			prismaMock.wantedItem.findMany.mockResolvedValue([{ ...ROW, kind: 'show', progress }]);
			const [item] = await service.list('ZP1M');
			expect(item.progress).toEqual([{ season: 1, have: 3, missing: [7] }]);
			expect(prismaMock.wantedItem.findMany.mock.calls[0][0]).not.toHaveProperty('omit');
		});

		it("leaves the snapshots unread for zurg's poll", async () => {
			prismaMock.wantedItem.findMany.mockResolvedValue([ROW]);
			const [item] = await service.list('ZP1M', undefined, false);
			expect(prismaMock.wantedItem.findMany.mock.calls[0][0].omit).toEqual({
				progress: true,
			});
			expect(item).not.toHaveProperty('progress');
		});
	});

	describe('pinWanted', () => {
		const pin = (over: Record<string, unknown> = {}) => ({
			id: 'a'.repeat(45),
			release: 'Show.S02E05.1080p.WEB.mkv',
			size: 1,
			at: '2026-11-07T10:00:00.000Z',
			...over,
		});

		// A new click on a film is a new pick: the old pin goes and zurg starts over.
		it("replaces a film's pin and clears what zurg took", async () => {
			prismaMock.wantedItem.findUnique.mockResolvedValue({ id: ROW.id, pins: [pin()] });
			prismaMock.wantedItem.upsert.mockResolvedValue(ROW);
			const next = pin({ id: 'b'.repeat(45), release: 'The.Matrix.1999.2160p.mkv' });
			await service.pinWanted(
				'ZP1M',
				{ imdbId: 'tt0133093', kind: 'movie', title: 'x' },
				next
			);
			const { update } = prismaMock.wantedItem.upsert.mock.calls[0][0];
			expect(update).toEqual({ pins: [next], fulfilledAt: null, fulfilled: Prisma.DbNull });
		});

		// The sponsor followed seasons 1 and 2 already: a pin must not touch that.
		it('adds a show pin beside the others, replacing only the same episode', async () => {
			const other = pin({ id: 'c'.repeat(45), episode: 4, season: 2 });
			prismaMock.wantedItem.findUnique.mockResolvedValue({
				id: ROW.id,
				pins: [other, pin({ season: 2, episode: 5 })],
			});
			prismaMock.wantedItem.upsert.mockResolvedValue({
				...ROW,
				kind: 'show',
				seasons: [1, 2],
			});
			const next = pin({ id: 'd'.repeat(45), season: 2, episode: 5 });
			const row = await service.pinWanted(
				'ZP1M',
				{ imdbId: 'tt0133093', kind: 'show', title: 'renamed' },
				next
			);
			const { update } = prismaMock.wantedItem.upsert.mock.calls[0][0];
			expect(update).toEqual({ pins: [other, next] });
			expect(row?.seasons).toEqual([1, 2]);
		});

		it('adds a show not wanted yet following no season, and respects the cap', async () => {
			prismaMock.wantedItem.findUnique.mockResolvedValue(null);
			prismaMock.wantedItem.findMany.mockResolvedValue([]);
			prismaMock.wantedItem.upsert.mockResolvedValue(ROW);
			await service.pinWanted(
				'ZP1M',
				{ imdbId: 'tt0133093', kind: 'show', title: 'x' },
				pin()
			);
			expect(prismaMock.wantedItem.upsert.mock.calls[0][0].create).toMatchObject({
				kind: 'show',
				seasons: [],
				pins: [pin()],
			});

			prismaMock.wantedItem.upsert.mockClear();
			prismaMock.wantedItem.findMany.mockResolvedValue(listed(MAX_WANTED_ITEMS));
			await expect(
				service.pinWanted('ZP1M', { imdbId: 'tt0133093', kind: 'show', title: 'x' }, pin())
			).resolves.toBeNull();
			expect(prismaMock.wantedItem.upsert).not.toHaveBeenCalled();
		});
	});

	// An import from Radarr or Sonarr leaves titles already wanted as they are.
	it('imports only titles not wanted yet, until the list is full', async () => {
		prismaMock.wantedItem.findMany.mockResolvedValue([
			...listed(MAX_WANTED_ITEMS - 2),
			...listed(1, {}, 133093).map((r) => ({ ...r, imdbId: 'tt0133093' })),
		]);
		const film = (imdbId: string) => ({
			imdbId,
			kind: 'movie' as const,
			title: imdbId,
			seasons: null,
		});
		await expect(
			service.wantMany('ZP1M', [film('tt0133093'), film('tt0234215'), film('tt0242653')])
		).resolves.toEqual({ added: 1, alreadyWanted: 1, overCap: 1, dropped: ['tt0242653'] });
		expect(prismaMock.wantedItem.createMany.mock.calls[0][0].data).toEqual([
			{
				shortId: 'ZP1M',
				imdbId: 'tt0234215',
				kind: 'movie',
				title: 'tt0234215',
				seasons: Prisma.DbNull,
			},
		]);
	});

	const TOOK = {
		release: 'The.Matrix.1999.1080p.BluRay.x264-GRP',
		grab: 'c'.repeat(40),
		torrent: true,
		resolution: '1080p',
	};

	it('dates the first acknowledgement and stores what zurg took', async () => {
		prismaMock.wantedItem.findFirst.mockResolvedValue({ fulfilledAt: null });
		await expect(
			service.markFulfilled('ZP1M', ROW.id, { ...TOOK, upgradeTo: '2160p' })
		).resolves.toBe(true);
		expect(prismaMock.wantedItem.updateMany).toHaveBeenCalledWith({
			where: { shortId: 'ZP1M', id: ROW.id },
			data: { fulfilled: { ...TOOK, upgradeTo: '2160p' }, fulfilledAt: expect.any(Date) },
		});
	});

	// Each acknowledgement replaces what zurg holds, upgrade wish included.
	it('keeps the first date and overwrites what zurg took when it repeats', async () => {
		const first = new Date('2026-10-01');
		prismaMock.wantedItem.findFirst.mockResolvedValue({ fulfilledAt: first });
		await expect(service.markFulfilled('ZP1M', ROW.id, TOOK)).resolves.toBe(true);
		expect(prismaMock.wantedItem.updateMany).toHaveBeenCalledWith({
			where: { shortId: 'ZP1M', id: ROW.id },
			data: { fulfilled: TOOK, fulfilledAt: first },
		});
	});

	// zurg tells each new release it gets for a show it follows: the date is the latest.
	it("moves a show's date to its latest acknowledgement", async () => {
		const first = new Date('2026-10-01');
		prismaMock.wantedItem.findFirst.mockResolvedValue({ kind: 'show', fulfilledAt: first });
		await expect(service.markFulfilled('ZP1M', ROW.id, TOOK)).resolves.toBe(true);
		const { fulfilledAt } = prismaMock.wantedItem.updateMany.mock.calls[0][0].data;
		expect(fulfilledAt.getTime()).toBeGreaterThan(first.getTime());
	});

	it("does not acknowledge another sponsor's item", async () => {
		prismaMock.wantedItem.findFirst.mockResolvedValue(null);
		await expect(service.markFulfilled('OTHER', ROW.id, TOOK)).resolves.toBe(false);
		expect(prismaMock.wantedItem.updateMany).not.toHaveBeenCalled();
		expect(prismaMock.wantedItem.findFirst).toHaveBeenCalledWith({
			where: { shortId: 'OTHER', id: ROW.id },
			select: { kind: true, fulfilledAt: true, fulfilled: true },
		});
	});

	// A zurg keeping a copy at several resolutions acknowledges each on its own.
	it('stores a band acknowledgement beside the bands already held', async () => {
		const uhd = { ...TOOK, grab: 'd'.repeat(40), resolution: '2160p' };
		prismaMock.wantedItem.findFirst.mockResolvedValue({ fulfilledAt: null, fulfilled: null });
		await service.markFulfilled('ZP1M', ROW.id, { ...TOOK, upgradeTo: '2160p' }, '2160p');
		expect(prismaMock.wantedItem.updateMany).toHaveBeenLastCalledWith({
			where: { shortId: 'ZP1M', id: ROW.id },
			data: {
				fulfilled: { ...TOOK, bands: { '2160p': { ...TOOK, upgradeTo: '2160p' } } },
				fulfilledAt: expect.any(Date),
			},
		});

		const first = new Date('2026-10-01');
		const before = { ...TOOK, bands: { '2160p': { ...TOOK, upgradeTo: '2160p' } } };
		prismaMock.wantedItem.findFirst.mockResolvedValue({
			fulfilledAt: first,
			fulfilled: before,
		});
		await service.markFulfilled('ZP1M', ROW.id, TOOK, '1080p');
		await service.markFulfilled('ZP1M', ROW.id, uhd, '2160p');
		expect(prismaMock.wantedItem.updateMany).toHaveBeenNthCalledWith(2, {
			where: { shortId: 'ZP1M', id: ROW.id },
			data: {
				fulfilled: { ...before, bands: { ...before.bands, '1080p': TOOK } },
				fulfilledAt: first,
			},
		});
		expect(prismaMock.wantedItem.updateMany).toHaveBeenLastCalledWith({
			where: { shortId: 'ZP1M', id: ROW.id },
			data: { fulfilled: { ...TOOK, bands: { '2160p': uhd } }, fulfilledAt: first },
		});
	});

	// An older zurg on the same key acknowledges without a band; the bands stay.
	it('keeps the bands when an acknowledgement names none', async () => {
		const bands = { '1080p': TOOK };
		prismaMock.wantedItem.findFirst.mockResolvedValue({
			fulfilledAt: new Date('2026-10-01'),
			fulfilled: { ...TOOK, bands },
		});
		const later = { ...TOOK, grab: 'e'.repeat(40) };
		await service.markFulfilled('ZP1M', ROW.id, later);
		expect(prismaMock.wantedItem.updateMany).toHaveBeenCalledWith({
			where: { shortId: 'ZP1M', id: ROW.id },
			data: { fulfilled: { ...later, bands }, fulfilledAt: expect.any(Date) },
		});
	});

	// A sponsor who set zurg up before wanting anything was told no zurg read the list
	// (live, 2026-11-10): the read was recorded only on rows, and there were none.
	it('records a read of an empty list', async () => {
		await service.touchPolled('ZP1M');
		const value = prismaMock.cache.upsert.mock.calls[0][0].create;
		expect(value.key).toBe('wanted:polled:v1:ZP1M');
		prismaMock.cache.findUnique.mockResolvedValue({ value: value.value });
		await expect(service.polledAt('ZP1M')).resolves.toEqual(new Date(value.value.at));
	});

	// 2026-12-13: every zurg poll stamped lastPolledAt on each row of the list, 684k of
	// the ~700k row events in a 1 GB binlog, 55 GB of binlog a day, and dmm's disk
	// reached 89%. A poll now writes no row, and MySQL once an hour per sponsor.
	describe('poll records', () => {
		beforeEach(() => fakeRedis.reset());
		afterEach(() => vi.useRealTimers());

		it('writes no WantedItem row however often the list is read', async () => {
			for (let i = 0; i < 60; i++) await service.touchPolled('YLG0', ['nzb', 'torrent']);
			expect(prismaMock.wantedItem.updateMany).not.toHaveBeenCalled();
			expect(prismaMock.cache.upsert).toHaveBeenCalledTimes(1);
		});

		it('answers the latest read from Redis without asking MySQL', async () => {
			await service.touchPolled('YLG0', ['nzb']);
			await service.touchPolled('YLG0', ['nzb']);
			const stored = JSON.parse(fakeRedis.values.get('wanted:polled:v1:YLG0')!.value);
			prismaMock.cache.findUnique.mockClear();
			await expect(service.polledAt('YLG0')).resolves.toEqual(new Date(stored.at));
			await expect(service.takes('YLG0')).resolves.toEqual(['nzb']);
			expect(prismaMock.cache.findUnique).not.toHaveBeenCalled();
		});

		it('writes MySQL at once when what the zurg takes changes', async () => {
			await service.touchPolled('YLG0', ['torrent']);
			await service.touchPolled('YLG0', ['torrent']);
			await service.touchPolled('YLG0', ['nzb', 'torrent']);
			expect(prismaMock.cache.upsert).toHaveBeenCalledTimes(2);
			expect(prismaMock.cache.upsert.mock.calls[1][0].update.value.takes).toEqual([
				'nzb',
				'torrent',
			]);
		});

		it('writes MySQL again once the hour is up', async () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			await service.touchPolled('YLG0');
			vi.setSystemTime(Date.now() + (POLLED_FLUSH_SECONDS - 1) * 1000);
			await service.touchPolled('YLG0');
			expect(prismaMock.cache.upsert).toHaveBeenCalledTimes(1);
			vi.setSystemTime(Date.now() + 2000);
			await service.touchPolled('YLG0');
			expect(prismaMock.cache.upsert).toHaveBeenCalledTimes(2);
		});

		// allkeys-lru on dmm-01's Redis can evict a read; MySQL still has it.
		it('falls back to MySQL when Redis has no read', async () => {
			prismaMock.cache.findUnique.mockResolvedValue({
				value: { at: '2026-12-13T14:00:00.000Z', takes: ['torrent'] },
			});
			await expect(service.polledAt('J6VN')).resolves.toEqual(
				new Date('2026-12-13T14:00:00.000Z')
			);
			await expect(service.takes('J6VN')).resolves.toEqual(['torrent']);
		});
	});

	it('answers the later of the row and list reads in the summary', async () => {
		prismaMock.wantedItem.aggregate.mockResolvedValue({
			_count: { _all: 0 },
			_min: { createdAt: null },
			_max: { lastPolledAt: null },
		});
		prismaMock.cache.findUnique.mockResolvedValue({
			value: { at: '2026-11-10T15:00:00.000Z' },
		});
		await expect(service.summary('ZP1M')).resolves.toMatchObject({
			count: 0,
			lastPolledAt: new Date('2026-11-10T15:00:00.000Z'),
		});
	});

	it('reads nothing for an empty sponsor', async () => {
		await expect(service.list('')).resolves.toEqual([]);
		expect(prismaMock.wantedItem.findMany).not.toHaveBeenCalled();
	});
});
