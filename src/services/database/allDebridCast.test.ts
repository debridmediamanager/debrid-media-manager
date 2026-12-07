import fixture from '@/test/fixtures/allDebridAvailable/available-ad-files.json';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import misfiledVerdicts from './__fixtures__/misfiled-release-verdicts-2026-12-07.json';
import { AllDebridCastService } from './allDebridCast';
import { forgetYearFacts } from './misfiledReleases';

const prismaMock = vi.hoisted(() => ({
	imdbTitleBasics: { findUnique: vi.fn().mockResolvedValue(null) },
	imdbTitleAkas: { findMany: vi.fn().mockResolvedValue([]) },
	// no verdicts: nothing is misfiled unless a test says so (`misfiledReleases`)
	scrapedVerdict: { findMany: vi.fn().mockResolvedValue([]) },
	allDebridCastProfile: {
		upsert: vi.fn(),
		findUnique: vi.fn(),
		updateMany: vi.fn(),
	},
	availableAdFile: {
		findMany: vi.fn(),
	},
	allDebridCast: {
		findFirst: vi.fn(),
		findMany: vi.fn(),
		groupBy: vi.fn(),
		upsert: vi.fn(),
		delete: vi.fn(),
		deleteMany: vi.fn(),
	},
}));

vi.mock('./client', () => ({
	DatabaseClient: class {
		prisma = prismaMock;
	},
}));

/** `ScrapedVerdict` as recorded for the releases filed under Shawshank (dmmdb, 2026-12-07). */
const serveVerdicts = () =>
	prismaMock.scrapedVerdict.findMany.mockImplementation(
		async ({ where }: { where: { hash: { in: string[] } } }) =>
			misfiledVerdicts.rows.filter((row) => where.hash.in.includes(row.hash))
	);
// Twelve Monkeys and Heat, recorded under Shawshank (tt0111161); the third is Shawshank's own.
const TWELVE_MONKEYS = '4ff04d0d5fd664154ba0c7eebe4d69dc8fc4fb61';
const HEAT = '60a47255e05eea6ac350b75f2ee3be2394c93815';
const SHAWSHANK = 'a7d6a7f85c5e1e01d3d81c9b5d02ef24375361c4';

// The "moviesbyrizzo 500 top all-time movies" pack filed under Shawshank (3facf8e9, dmmdb
// 2026-12-07) and Shawshank's own UHD disc, whose biggest file is 00000.m2ts (70190c97).
const PACK = '3facf8e9f4f7c506a2330ac2ba33645aa6f12b81';
const DISC = '70190c97bf49d51a886e02bd4ca9c36b11b3ff4f';
const packFiles = [
	['/The Shawshank Redemption (1994) 1080p (moviesbyrizzo upl).mp4', 1180059955],
	['/Marnie (1964) Tippi Hedren, Jimmy Stewart 1080p (moviesbyrizzo upl).mp4', 1070204255],
	['/The Sting (1973) Paul Newman, Robert Redford 1080p (moviesbyrizzo upl).mp4', 1070036980],
	['/To Kill a Mockingbird (1962) 1080p (moviesbyrizzo upl).mp4', 1069592775],
	['/In The Line Of Fire (1993) Clint Eastwood 1080p (moviesbyrizzo).mp4', 1064253565],
	['/Disclosure (1994) Michael Douglas, Demi Moore 1080p (moviesbyrizzo upl).mp4', 1062878932],
] as const;
const shawshankFacts = {
	titleType: 'movie',
	startYear: 1994,
	primaryTitle: 'The Shawshank Redemption',
	originalTitle: 'The Shawshank Redemption',
};

describe('AllDebridCastService', () => {
	let service: AllDebridCastService;

	beforeEach(() => {
		service = new AllDebridCastService();
		Object.values(prismaMock.allDebridCastProfile).forEach((fn) => (fn as Mock).mockReset());
		Object.values(prismaMock.allDebridCast).forEach((fn) => (fn as Mock).mockReset());
		prismaMock.availableAdFile.findMany.mockReset().mockResolvedValue([]);
		prismaMock.scrapedVerdict.findMany.mockResolvedValue([]);
		prismaMock.imdbTitleBasics.findUnique.mockResolvedValue(null);
		forgetYearFacts();
	});

	it('never redeems an arbitrary legacy URL from the shared cast lookup', async () => {
		prismaMock.allDebridCast.findFirst.mockResolvedValue({
			link: 'https://attacker.test/file',
		});
		expect(await service.getCastLink(123, 0)).toBeNull();
	});

	describe('updateCastSettings', () => {
		it('updates settings without touching the stored api key', async () => {
			prismaMock.allDebridCastProfile.updateMany.mockResolvedValue({ count: 1 });

			const updated = await service.updateCastSettings('u1', 10, 5, 3, true);

			expect(updated).toBe(true);
			const call = prismaMock.allDebridCastProfile.updateMany.mock.calls[0][0];
			expect(call.where).toEqual({ userId: 'u1' });
			expect(call.data).toEqual(
				expect.objectContaining({
					movieMaxSize: 10,
					episodeMaxSize: 5,
					otherStreamsLimit: 3,
					hideCastOption: true,
				})
			);
			expect(call.data).not.toHaveProperty('apiKey');
		});

		it('omits fields that were not supplied', async () => {
			prismaMock.allDebridCastProfile.updateMany.mockResolvedValue({ count: 1 });

			await service.updateCastSettings('u1', undefined, undefined, undefined, true);

			const call = prismaMock.allDebridCastProfile.updateMany.mock.calls[0][0];
			expect(call.data).not.toHaveProperty('movieMaxSize');
			expect(call.data).not.toHaveProperty('episodeMaxSize');
			expect(call.data).not.toHaveProperty('otherStreamsLimit');
			expect(call.data.hideCastOption).toBe(true);
		});

		it('reports false when there is no such profile', async () => {
			prismaMock.allDebridCastProfile.updateMany.mockResolvedValue({ count: 0 });

			expect(await service.updateCastSettings('missing', 1)).toBe(false);
		});
	});

	describe('saveCastProfile', () => {
		it('upserts a profile with all fields', async () => {
			const profile = { userId: 'u1', apiKey: 'key1' };
			prismaMock.allDebridCastProfile.upsert.mockResolvedValue(profile);

			await service.saveCastProfile('u1', 'key1', 10, 5, 3, true);

			expect(prismaMock.allDebridCastProfile.upsert).toHaveBeenCalledWith(
				expect.objectContaining({
					where: { userId: 'u1' },
					create: expect.objectContaining({
						userId: 'u1',
						apiKey: 'key1',
						movieMaxSize: 10,
						episodeMaxSize: 5,
						otherStreamsLimit: 3,
						hideCastOption: true,
					}),
				})
			);
		});

		it('uses defaults when optional params are omitted', async () => {
			prismaMock.allDebridCastProfile.upsert.mockResolvedValue({});

			await service.saveCastProfile('u1', 'key1');

			expect(prismaMock.allDebridCastProfile.upsert).toHaveBeenCalledWith(
				expect.objectContaining({
					create: expect.objectContaining({
						movieMaxSize: 0,
						episodeMaxSize: 0,
						otherStreamsLimit: 5,
						hideCastOption: false,
					}),
				})
			);
		});
	});

	describe('getLatestCast', () => {
		it('returns url and link when found', async () => {
			prismaMock.allDebridCast.findFirst.mockResolvedValue({
				url: 'http://example.com/movie.mkv',
				link: 'http://ad.link/123',
			});

			const result = await service.getLatestCast('tt123', 'u1');

			expect(result).toEqual({
				url: 'http://example.com/movie.mkv',
				link: 'http://ad.link/123',
			});
		});

		it('returns null when no cast found', async () => {
			prismaMock.allDebridCast.findFirst.mockResolvedValue(null);

			const result = await service.getLatestCast('tt123', 'u1');

			expect(result).toBeNull();
		});

		it('returns null when url or link is missing', async () => {
			prismaMock.allDebridCast.findFirst.mockResolvedValue({
				url: 'http://example.com/movie.mkv',
				link: null,
			});

			const result = await service.getLatestCast('tt123', 'u1');

			expect(result).toBeNull();
		});
	});

	describe('getCastURLs', () => {
		it('converts bigint size to number and filters out null links', async () => {
			prismaMock.allDebridCast.findMany.mockResolvedValue([
				{ url: 'http://a.com/f1.mkv', link: 'http://ad/1', size: BigInt(2048) },
				{ url: 'http://a.com/f2.mkv', link: null, size: BigInt(1024) },
			]);

			const results = await service.getCastURLs('tt123', 'u1');

			expect(results).toEqual([
				{ url: 'http://a.com/f1.mkv', link: 'http://ad/1', size: 2048 },
			]);
		});
	});

	describe('getCastProfile', () => {
		it('returns profile when found', async () => {
			const profile = {
				apiKey: 'key1',
				movieMaxSize: 10,
				episodeMaxSize: 5,
				otherStreamsLimit: 3,
				hideCastOption: false,
			};
			prismaMock.allDebridCastProfile.findUnique.mockResolvedValue(profile);

			const result = await service.getCastProfile('u1');

			expect(result).toEqual(profile);
		});

		it('returns null when not found', async () => {
			prismaMock.allDebridCastProfile.findUnique.mockResolvedValue(null);

			const result = await service.getCastProfile('u1');

			expect(result).toBeNull();
		});
	});

	describe('saveCast', () => {
		it('upserts a cast entry with BigInt size', async () => {
			prismaMock.allDebridCast.upsert.mockResolvedValue({});

			await service.saveCast(
				'tt123',
				'u1',
				'hash1',
				'http://a.com/f.mkv',
				'http://ad/1',
				1024000,
				42,
				3
			);

			expect(prismaMock.allDebridCast.upsert).toHaveBeenCalledWith(
				expect.objectContaining({
					where: { imdbId_userId_hash: { imdbId: 'tt123', userId: 'u1', hash: 'hash1' } },
					create: expect.objectContaining({
						size: BigInt(1024000),
						magnetId: 42,
						fileIndex: 3,
					}),
				})
			);
		});
	});

	describe('fetchCastedMovies', () => {
		it('returns distinct movie imdbIds', async () => {
			prismaMock.allDebridCast.findMany.mockResolvedValue([
				{ imdbId: 'tt001' },
				{ imdbId: 'tt002' },
			]);

			const result = await service.fetchCastedMovies('u1');

			expect(result).toEqual(['tt001', 'tt002']);
			expect(prismaMock.allDebridCast.findMany).toHaveBeenCalledWith(
				expect.objectContaining({
					where: expect.objectContaining({
						imdbId: { not: { contains: ':' } },
					}),
				})
			);
		});
	});

	describe('fetchCastedShows', () => {
		it('extracts unique base imdbIds from episode entries', async () => {
			prismaMock.allDebridCast.findMany.mockResolvedValue([
				{ imdbId: 'tt001:1:1' },
				{ imdbId: 'tt001:1:2' },
				{ imdbId: 'tt002:2:1' },
			]);

			const result = await service.fetchCastedShows('u1');

			expect(result).toEqual(['tt001', 'tt002']);
		});
	});

	describe('fetchAllCastedLinks', () => {
		it('converts bigint size to number', async () => {
			const updatedAt = new Date();
			prismaMock.allDebridCast.findMany.mockResolvedValue([
				{
					imdbId: 'tt123',
					url: 'http://a.com/f.mkv',
					hash: 'h1',
					size: BigInt(99999),
					updatedAt,
				},
			]);

			const result = await service.fetchAllCastedLinks('u1');

			expect(result).toEqual([
				{ imdbId: 'tt123', url: 'http://a.com/f.mkv', hash: 'h1', size: 99999, updatedAt },
			]);
		});
	});

	describe('deleteCastedLink', () => {
		it('deletes the cast entry and reports success', async () => {
			prismaMock.allDebridCast.deleteMany.mockResolvedValue({ count: 1 });

			await expect(service.deleteCastedLink('tt123', 'u1', 'h1')).resolves.toBe(true);

			expect(prismaMock.allDebridCast.deleteMany).toHaveBeenCalledWith({
				where: { imdbId: 'tt123', userId: 'u1', hash: 'h1' },
			});
		});

		it('reports false when there is no matching link', async () => {
			prismaMock.allDebridCast.deleteMany.mockResolvedValue({ count: 0 });

			await expect(service.deleteCastedLink('tt123', 'u1', 'h1')).resolves.toBe(false);
		});

		it('throws with message when delete fails', async () => {
			prismaMock.allDebridCast.deleteMany.mockRejectedValue(new Error('db down'));

			await expect(service.deleteCastedLink('tt123', 'u1', 'h1')).rejects.toThrow(
				'Failed to delete casted link: db down'
			);
		});
	});

	describe('getAllUserCasts', () => {
		it('maps casts with bigint size to number', async () => {
			prismaMock.allDebridCast.findMany.mockResolvedValue([
				{
					imdbId: 'tt1',
					hash: 'h1',
					url: 'http://a.com/f.mkv',
					link: 'http://ad/1',
					size: BigInt(5000),
				},
			]);

			const result = await service.getAllUserCasts('u1');

			expect(result).toEqual([
				{
					imdbId: 'tt1',
					hash: 'h1',
					url: 'http://a.com/f.mkv',
					link: 'http://ad/1',
					size: 5000,
				},
			]);
		});
	});

	describe('getUserCastStreams', () => {
		it('returns streams with extracted filename', async () => {
			prismaMock.allDebridCast.findMany.mockResolvedValue([
				{
					url: 'http://a.com/path/Movie.mkv',
					link: 'http://ad/1',
					size: BigInt(2048),
					hash: 'h1',
					magnetId: 10,
					fileIndex: 2,
				},
			]);

			const result = await service.getUserCastStreams('tt123', 'u1');

			expect(result).toEqual([
				{
					url: 'http://a.com/path/Movie.mkv',
					link: 'http://ad/1',
					size: 2048,
					filename: 'Movie.mkv',
					hash: 'h1',
					magnetId: 10,
					fileIndex: 2,
				},
			]);
		});

		it('respects limit parameter', async () => {
			prismaMock.allDebridCast.findMany.mockResolvedValue([]);

			await service.getUserCastStreams('tt123', 'u1', 3);

			expect(prismaMock.allDebridCast.findMany).toHaveBeenCalledWith(
				expect.objectContaining({ take: 3 })
			);
		});
	});

	describe('getOtherStreams', () => {
		it('returns streams from other users with size limit', async () => {
			const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
			prismaMock.allDebridCast.groupBy.mockResolvedValue([{ size: BigInt(2048) }]);
			prismaMock.allDebridCast.findFirst.mockResolvedValue({
				url: 'http://a.com/path/Movie.mkv',
				link: 'http://ad/1',
				size: BigInt(2048),
				hash: 'h1',
				magnetId: null,
				fileIndex: null,
			});

			const result = await service.getOtherStreams('tt123', 'u1', 5, 10);

			expect(result).toHaveLength(1);
			expect(result[0].filename).toBe('Movie.mkv');
			expect(prismaMock.allDebridCast.groupBy).toHaveBeenCalledWith(
				expect.objectContaining({
					where: expect.objectContaining({
						userId: { not: 'u1' },
						size: expect.objectContaining({ gt: 10 }),
					}),
				})
			);
			consoleSpy.mockRestore();
		});

		it('dedupes by size in SQL and bounds the query with take', async () => {
			const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
			prismaMock.allDebridCast.groupBy.mockResolvedValue([]);

			await service.getOtherStreams('tt123', 'u1', 3);

			expect(prismaMock.allDebridCast.groupBy).toHaveBeenCalledWith(
				expect.objectContaining({ by: ['size'], take: 3 })
			);
			// `distinct` would force Prisma to drop the SQL LIMIT and read every row
			expect(prismaMock.allDebridCast.findMany).not.toHaveBeenCalled();
			consoleSpy.mockRestore();
		});

		it('returns nothing and issues no query when the limit is zero', async () => {
			const result = await service.getOtherStreams('tt123', 'u1', 0);

			expect(result).toEqual([]);
			expect(prismaMock.allDebridCast.groupBy).not.toHaveBeenCalled();
			expect(prismaMock.allDebridCast.findMany).not.toHaveBeenCalled();
		});

		it('applies maxSize as MB-based BigInt limit', async () => {
			const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
			prismaMock.allDebridCast.groupBy.mockResolvedValue([]);

			await service.getOtherStreams('tt123', 'u1', 5, 5);

			expect(prismaMock.allDebridCast.groupBy).toHaveBeenCalledWith(
				expect.objectContaining({
					where: expect.objectContaining({
						size: expect.objectContaining({ lte: BigInt(5120) }),
					}),
				})
			);
			consoleSpy.mockRestore();
		});
	});

	// Real AvailableAdFile rows (fixture), served by a stand-in for MySQL that applies the
	// parts of the query that decide what is offered: link prefix, size floor, episode, order.
	describe('getOtherStreams from releases DMM has seen cached on AllDebrid', () => {
		type Row = {
			hash: string;
			link: string;
			path: string;
			bytes: string;
			season: number | null;
			episode: number | null;
		};
		const serve = (rows: Row[]) =>
			prismaMock.availableAdFile.findMany.mockImplementation(async ({ where, take }) =>
				rows
					.filter((r) => r.link.startsWith(where.link.startsWith))
					.filter((r) => BigInt(r.bytes) > where.bytes.gt)
					.filter((r) => where.season === undefined || r.season === where.season)
					.filter((r) => where.episode === undefined || r.episode === where.episode)
					.sort((a, b) => (BigInt(b.bytes) > BigInt(a.bytes) ? 1 : -1))
					.slice(0, take)
					.map((r) => ({ ...r, bytes: BigInt(r.bytes) }))
			);

		it('offers them before other casts, one file per release, skipping markers and extras', async () => {
			const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
			serve(fixture.heat);
			prismaMock.allDebridCast.groupBy.mockResolvedValue([{ size: BigInt(9000) }]);
			prismaMock.allDebridCast.findFirst.mockResolvedValue({
				url: 'Heat.Cast.mkv',
				link: 'https://alldebrid.com/f/CAST',
				size: BigInt(9000),
				hash: 'cafe0000000000000000000000000000000000cast',
				magnetId: 7,
				fileIndex: 0,
			});

			const result = await service.getOtherStreams('tt0113277', 'u1', 5);

			expect(result.map((r) => [r.hash.slice(0, 8), r.savedLink ?? null])).toEqual([
				['f2337b55', 'https://alldebrid.com/f/REDACTEDTOKEN1'],
				['c3d1930e', 'https://alldebrid.com/f/REDACTEDTOKEN3'],
				['cafe0000', null],
			]);
			expect(result[0].filename).toBe(
				'Heat.1995.2160p.BluRay.REMUX.HEVC.DTS-HD.MA.5.1-FGT.mkv'
			);
			expect(Math.round(result[0].size)).toBe(58973);
			const query = prismaMock.availableAdFile.findMany.mock.calls[0][0];
			expect(query.where.availableAd).toEqual(
				expect.objectContaining({ imdbId: 'tt0113277', status: 'Ready' })
			);
			expect(query.where.availableAd.updatedAt.gt).toBeInstanceOf(Date);
			// casts only fill the slots the cached releases left
			expect(prismaMock.allDebridCast.groupBy).toHaveBeenCalledWith(
				expect.objectContaining({ take: 3 })
			);
			consoleSpy.mockRestore();
		});

		it('picks the episode out of a season pack', async () => {
			const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
			serve(fixture.breakingBadS01E01);
			prismaMock.allDebridCast.groupBy.mockResolvedValue([]);

			const result = await service.getOtherStreams('tt0903747:1:1', 'u1', 5);

			expect(result).toHaveLength(1);
			expect(result[0].filename).toBe(
				'Breaking.Bad.S01E01.Pilot.1080p.10bit.BluRay.x265.HEVC.6CH-MRN.mkv'
			);
			expect(
				prismaMock.availableAdFile.findMany.mock.calls[0][0].where.availableAd.imdbId
			).toBe('tt0903747');
			consoleSpy.mockRestore();
		});

		it('fills no cast slot when cached releases took them all', async () => {
			const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
			serve(fixture.heat);

			const result = await service.getOtherStreams('tt0113277', 'u1', 2);

			expect(result).toHaveLength(2);
			expect(prismaMock.allDebridCast.groupBy).not.toHaveBeenCalled();
			consoleSpy.mockRestore();
		});
	});
	it("leaves other films' releases recorded under a title out of its streams", async () => {
		serveVerdicts();
		prismaMock.availableAdFile.findMany.mockResolvedValue([
			{
				hash: HEAT,
				link: 'https://alldebrid.com/f/HEAT',
				path: 'Heat (1995) UHD_BDRemux_2160p_HDR_BT2020_x265.mkv',
				bytes: BigInt(109_300_000_000),
			},
			{
				hash: SHAWSHANK,
				link: 'https://alldebrid.com/f/SHAWSHANK',
				path: 'The Shawshank Redemption (1994) - UHD BD-Remux by Wild_Cat.mkv',
				bytes: BigInt(93_900_000_000),
			},
		]);
		prismaMock.allDebridCast.groupBy.mockResolvedValue([]);
		const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

		const streams = await service.getOtherStreams('tt0111161', 'u1', 5);

		expect(streams.map((s) => s.hash)).toEqual([SHAWSHANK]);
		consoleSpy.mockRestore();
	});
	it('offers no other film from a pack filed under a film, even past a size cap', async () => {
		prismaMock.imdbTitleBasics.findUnique.mockResolvedValue(shawshankFacts);
		// one release, as AllDebrid records it; a 1 GB cap leaves out Shawshank's own 1.18 GB file
		prismaMock.availableAdFile.findMany.mockResolvedValue(
			packFiles
				.filter(([, bytes]) => bytes <= 1024 * 1024 * 1024)
				.map(([path, bytes], i) => ({
					hash: PACK,
					link: `https://alldebrid.com/f/PACK${i}`,
					path,
					bytes: BigInt(bytes),
				}))
		);
		prismaMock.allDebridCast.groupBy.mockResolvedValue([]);
		const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

		const streams = await service.getOtherStreams('tt0111161', 'u1', 5, 1);

		expect(streams).toEqual([]);
		consoleSpy.mockRestore();
	});
});
