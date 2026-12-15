import nocturne from '@/services/scrapedVerdicts/__fixtures__/nocturne-working-title-2026-12-15.json';
import starWarsImdb from '@/test/fixtures/metadata/imdb-tt0076759-star-wars.json';
import qosImdb from '@/test/fixtures/metadata/imdb-tt0830515-quantum-of-solace.json';
import qosFind from '@/test/fixtures/metadata/tmdb-find-tt0830515-quantum-of-solace.json';
import puffinFind from '@/test/fixtures/metadata/tmdb-find-tt3590338-puffin-rock.json';
import qosTmdb from '@/test/fixtures/metadata/tmdb-movie-10764-quantum-of-solace.json';
import puffinTmdb from '@/test/fixtures/metadata/tmdb-tv-69926-puffin-rock.json';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pairKeyOf, ScrapedVerdictService, titleKeyOf } from './scrapedVerdict';

const tx = vi.hoisted(() => ({
	$queryRaw: vi.fn(),
	$executeRaw: vi.fn(),
	scrapedTrash: { createMany: vi.fn(), deleteMany: vi.fn() },
	scrapedVerdict: { deleteMany: vi.fn() },
}));

const prismaMock = vi.hoisted(() => ({
	imdbTitleBasics: { findUnique: vi.fn(), findMany: vi.fn() },
	imdbTitleAkas: { findMany: vi.fn() },
	scrapedTrue: { findUnique: vi.fn(), findMany: vi.fn() },
	scraped: { findUnique: vi.fn(), findMany: vi.fn() },
	scrapedVerdict: { findMany: vi.fn(), createMany: vi.fn() },
	scrapedTrash: { findMany: vi.fn() },
	cache: {
		findUnique: vi.fn(),
		upsert: vi.fn(),
		createMany: vi.fn(),
		updateMany: vi.fn(),
		deleteMany: vi.fn(),
	},
	$queryRaw: vi.fn(),
	$executeRaw: vi.fn(),
	$transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
}));

const tmdbMock = vi.hoisted(() => ({
	searchTmdbByImdb: vi.fn(),
	getTmdbTvInfo: vi.fn(),
	getTmdbMovieInfo: vi.fn(),
}));

vi.mock('@/services/metadataCache', () => ({ getMetadataCache: () => tmdbMock }));

vi.mock('./client', () => ({
	DatabaseClient: class {
		prisma = prismaMock;
	},
}));

const sqlText = (query: Prisma.Sql) => query.strings.join('?');

describe('ScrapedVerdictService', () => {
	let service: ScrapedVerdictService;

	beforeEach(() => {
		vi.clearAllMocks();
		process.env.TMDB_KEY = 'test';
		tmdbMock.searchTmdbByImdb.mockResolvedValue({ movie_results: [], tv_results: [] });
		service = new ScrapedVerdictService();
	});

	describe('getShowTitles', () => {
		// IMDb's akas for Puffin Rock as dmmdb held them on 2026-11-07, and TMDB's
		// record that day: "Oonas und Babas Insel", the name German uploads carry,
		// is only TMDB's German translation.
		const puffinAkas = [
			'Puffin Rock',
			'Lunnisaar',
			'Wyspa Puffinów',
			'Πάφιν Ροκ',
			'ウーナとババの島',
			'歡樂海鸚島',
		].map((title) => ({ title }));

		beforeEach(() => {
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: 'Puffin Rock',
				originalTitle: 'Puffin Rock',
				startYear: 2015,
				titleType: 'tvSeries',
			});
			prismaMock.imdbTitleAkas.findMany.mockResolvedValue(puffinAkas);
			tmdbMock.searchTmdbByImdb.mockResolvedValue(puffinFind);
			tmdbMock.getTmdbTvInfo.mockResolvedValue(puffinTmdb);
		});

		it('adds TMDB translations in the accepted languages to IMDb’s titles', async () => {
			const show = await service.getShowTitles('tt3590338');
			expect(tmdbMock.getTmdbTvInfo).toHaveBeenCalledWith(
				69926,
				expect.stringContaining('translations')
			);
			expect(show?.titles).toEqual(
				expect.arrayContaining([
					'Puffin Rock',
					'Wyspa Puffinów',
					'Oonas und Babas Insel',
					'Skála papuchalků',
					'Sziklaszirti mesék',
				])
			);
			// Korean is not an accepted language
			expect(show?.titles).not.toContain('행복한 퍼핀 가족');
		});

		it('fails rather than judging the page without TMDB’s titles', async () => {
			tmdbMock.getTmdbTvInfo.mockRejectedValue(new Error('TMDB 503'));
			await expect(service.getShowTitles('tt3590338')).rejects.toThrow('TMDB 503');
		});

		it('leaves out a working title another work goes by, and names it', async () => {
			// Nocturne's akas as dmmdb held them on 2026-12-15: "Lazarus" (US) is its
			// working title, and the primary title of two other shows
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue(nocturne.basics);
			prismaMock.imdbTitleAkas.findMany.mockResolvedValue(nocturne.akas);
			prismaMock.imdbTitleBasics.findMany.mockImplementation(async ({ where }: any) =>
				nocturne.otherWorksTitled
					.filter((t) => where.primaryTitle.in.includes(t))
					.map((primaryTitle) => ({ primaryTitle }))
			);
			tmdbMock.searchTmdbByImdb.mockResolvedValue({ movie_results: [], tv_results: [] });

			const show = await service.getShowTitles('tt26598805');
			expect(show?.titles).toEqual(
				expect.arrayContaining(['Nocturne', 'Nocturno', 'Ноктюрн'])
			);
			expect(show?.titles).not.toContain('Lazarus');
			expect(show?.droppedTitles).toEqual(['Lazarus']);
			// a working title no other work goes by stays one of the show's titles
			expect(show?.titles).toContain('Untitled Tim Van Patten/Liev Schreiber Project');
			expect(prismaMock.imdbTitleBasics.findMany).toHaveBeenCalledWith(
				expect.objectContaining({
					where: expect.objectContaining({
						primaryTitle: {
							in: ['Lazarus', 'Untitled Tim Van Patten/Liev Schreiber Project'],
						},
						tconst: { not: 'tt26598805' },
						titleType: { in: expect.arrayContaining(['movie', 'tvSeries']) },
					}),
				})
			);
			const types = prismaMock.imdbTitleBasics.findMany.mock.calls[0][0].where.titleType.in;
			expect(types).not.toContain('tvEpisode');
		});

		it('asks about no other work when the show has no working title', async () => {
			const show = await service.getShowTitles('tt3590338');
			expect(show?.droppedTitles).toEqual([]);
			expect(prismaMock.imdbTitleBasics.findMany).not.toHaveBeenCalled();
		});

		it('keeps IMDb’s titles alone when TMDB has no record', async () => {
			tmdbMock.searchTmdbByImdb.mockResolvedValue({ movie_results: [], tv_results: [] });
			const show = await service.getShowTitles('tt3590338');
			expect(show?.titles).toHaveLength(6);
			expect(tmdbMock.getTmdbTvInfo).not.toHaveBeenCalled();
		});
	});

	describe('getMovieContext', () => {
		it('adds TMDB translations in the accepted languages to IMDb’s titles', async () => {
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: 'Quantum of Solace',
				originalTitle: 'Quantum of Solace',
				startYear: 2008,
				titleType: 'movie',
			});
			prismaMock.imdbTitleAkas.findMany.mockResolvedValue(
				qosImdb.akas.map((title: string) => ({ title }))
			);
			prismaMock.$queryRaw.mockResolvedValue([]);
			tmdbMock.searchTmdbByImdb.mockResolvedValue(qosFind);
			tmdbMock.getTmdbMovieInfo.mockResolvedValue(qosTmdb);

			const context = await service.getMovieContext('tt0830515');
			expect(tmdbMock.getTmdbMovieInfo).toHaveBeenCalledWith(
				10764,
				expect.stringContaining('translations')
			);
			// IMDb knows "Ein Quantum Trost"; the German release title is TMDB's
			expect(qosImdb.akas).not.toContain('James Bond 007 - Ein Quantum Trost');
			expect(context?.titles).toContain('James Bond 007 - Ein Quantum Trost');
		});

		it('collects every title and flags aliases that are another work’s primary title', async () => {
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: 'The Ministry of Ungentlemanly Warfare',
				originalTitle: 'The Ministry of Ungentlemanly Warfare',
				startYear: 2024,
				titleType: 'movie',
			});
			prismaMock.imdbTitleAkas.findMany.mockResolvedValue([
				{ title: 'Your Lucky Day' },
				{ title: 'Guerra sin reglas' },
				{ title: 'Guerra Sin Reglas' },
				{ title: null },
			]);
			prismaMock.$queryRaw.mockResolvedValue([
				{ primary_title: 'Your Lucky Day', start_year: 2023 },
				{ primary_title: 'Your Lucky Day', start_year: 2010 },
				{ primary_title: "It's Your Lucky Day", start_year: 2023 },
				// The movie's own primary title on another work is not ambiguity.
				{ primary_title: 'The Ministry of Ungentlemanly Warfare', start_year: 1999 },
			]);

			const context = await service.getMovieContext('tt5177120');

			expect(context).toEqual({
				imdbId: 'tt5177120',
				name: 'The Ministry of Ungentlemanly Warfare',
				year: 2024,
				titles: [
					'Guerra Sin Reglas',
					'The Ministry of Ungentlemanly Warfare',
					'Your Lucky Day',
				],
				ambiguous: { 'your lucky day': [2010, 2023] },
			});
			const query = prismaMock.$queryRaw.mock.calls[0][0] as Prisma.Sql;
			expect(sqlText(query)).toContain('MATCH(work_title) AGAINST(? IN BOOLEAN MODE)');
			expect(query.values[0]).toBe(
				'"Guerra Sin Reglas" "The Ministry of Ungentlemanly Warfare" "Your Lucky Day"'
			);
		});

		it('leaves a series alone even when its episodes sit under a movie key', async () => {
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: 'Love Island: All Stars',
				originalTitle: 'Love Island: All Stars',
				startYear: 2024,
				titleType: 'tvSeries',
			});
			await expect(service.getMovieContext('tt28959685')).resolves.toBeNull();
			expect(prismaMock.imdbTitleAkas.findMany).not.toHaveBeenCalled();
		});

		it('does not count a video game sharing the name as another work', async () => {
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: 'Pirates of the Caribbean: The Curse of the Black Pearl',
				originalTitle: null,
				startYear: 2003,
				titleType: 'movie',
			});
			prismaMock.imdbTitleAkas.findMany.mockResolvedValue([
				{ title: 'Pirates of the Caribbean' },
			]);
			prismaMock.$queryRaw.mockResolvedValue([]);
			await service.getMovieContext('tt0325980');
			const query = prismaMock.$queryRaw.mock.calls[0][0] as Prisma.Sql;
			expect(sqlText(query)).toContain("title_type NOT IN ('tvEpisode', 'videoGame')");
		});

		it('asks phrase by phrase when the combined search overflows, skipping the phrases that still do', async () => {
			// Star Wars (tt0076759) on 2026-10-18: 109 titles, and on their own the
			// ones naming "Star Wars: Episode IV" overflow MySQL's full-text cache
			const overflow = new Prisma.PrismaClientKnownRequestError(
				'Raw query failed. Code: `188`. Message: `FTS query exceeds result cache limit`',
				{ code: 'P2010', clientVersion: '6.16.1', meta: { code: '188' } }
			);
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: 'Star Wars: Episode IV - A New Hope',
				originalTitle: 'Star Wars',
				startYear: 1977,
				titleType: 'movie',
			});
			prismaMock.imdbTitleAkas.findMany.mockResolvedValue([
				{ title: 'Krieg der Sterne' },
				{ title: 'La guerre des étoiles' },
			]);
			prismaMock.$queryRaw.mockImplementation(async (query: Prisma.Sql) => {
				const against = String(query.values[0]);
				if (against.includes('" "') || against.includes('Episode IV')) throw overflow;
				return against === '"Star Wars"'
					? [{ primary_title: 'Star Wars', start_year: 2016 }]
					: [];
			});

			const context = await service.getMovieContext('tt0076759');

			expect(context?.ambiguous).toEqual({ 'star wars': [2016] });
			expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(5);
		});

		// Star Wars' 147 IMDb titles include 20 naming "Episode", a word in 10.9M akas
		// rows: as phrases they made MySQL gather every one of them, 1-2 GB a search,
		// and such caches ran mysqld out of memory (OOM kill 2026-11-10 04:30:57).
		it('never sends a word that millions of episode titles hold', async () => {
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: starWarsImdb.primaryTitle,
				originalTitle: starWarsImdb.originalTitle,
				startYear: starWarsImdb.startYear,
				titleType: starWarsImdb.titleType,
			});
			prismaMock.imdbTitleAkas.findMany.mockResolvedValue(
				starWarsImdb.akas.map((title: string) => ({ title }))
			);
			prismaMock.$queryRaw.mockResolvedValue([]);

			await service.getMovieContext('tt0076759');

			const against = String((prismaMock.$queryRaw.mock.calls[0][0] as Prisma.Sql).values[0]);
			// "Épisode" too: the tables' collation ignores accents, so the two French
			// titles alone still overflowed MySQL's 2 GB cache.
			expect(against).not.toMatch(/[eé]pisode|dated/i);
			// A title naming "Episode" is still asked for, by its other words.
			expect(against).toContain('(+Star +Wars +New +Hope)');
			expect(against).toContain('"Star Wars"');
		});

		it('still fails on any other database error', async () => {
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: 'Star Wars: Episode IV - A New Hope',
				originalTitle: 'Star Wars',
				startYear: 1977,
				titleType: 'movie',
			});
			prismaMock.imdbTitleAkas.findMany.mockResolvedValue([]);
			prismaMock.$queryRaw.mockRejectedValue(new Error('connection lost'));
			await expect(service.getMovieContext('tt0076759')).rejects.toThrow('connection lost');
		});

		it('returns null when IMDb has no year for the title', async () => {
			prismaMock.imdbTitleBasics.findUnique.mockResolvedValue({
				primaryTitle: 'Untitled',
				originalTitle: null,
				startYear: null,
			});
			await expect(service.getMovieContext('tt1')).resolves.toBeNull();
		});
	});

	describe('getListings', () => {
		// The review queue says which season page a reported show release sits on.
		it('gives each wanted hash its name and every season page listing it', async () => {
			prismaMock.scrapedTrue.findMany.mockResolvedValue([
				{ key: 'tv:tt15557874:4', value: [{ hash: 'AA11', title: 'The Traitors S04E10' }] },
			]);
			prismaMock.scraped.findMany.mockResolvedValue([
				{ key: 'tv:tt15557874:1', value: [{ hash: 'aa11', title: 'other name' }] },
				{ key: 'tv:tt15557874:4', value: [{ hash: 'bb22', title: 'unwanted' }] },
			]);
			const listings = await service.getListings('tt15557874', ['aa11']);
			expect([...listings]).toEqual([
				['aa11', { title: 'The Traitors S04E10', seasons: [1, 4] }],
			]);
		});

		it('lists a film with no seasons', async () => {
			prismaMock.scrapedTrue.findMany.mockResolvedValue([
				{ key: 'movie:tt1254207', value: [{ hash: 'cc33', title: 'Big.Buck.Bunny' }] },
			]);
			prismaMock.scraped.findMany.mockResolvedValue([]);
			expect((await service.getListings('tt1254207', ['cc33'])).get('cc33')).toEqual({
				title: 'Big.Buck.Bunny',
				seasons: [],
			});
		});
	});

	describe('getStoredPairs', () => {
		it('reads both tables whole and reports the later change', async () => {
			prismaMock.scrapedTrue.findUnique.mockResolvedValue({
				value: [{ hash: 'ABC', title: 'A', fileSize: 100 }],
				updatedAt: new Date('2026-09-01'),
			});
			prismaMock.scraped.findUnique.mockResolvedValue({
				value: [{ hash: 'def', title: 'B' }, { title: 'no hash' }],
				updatedAt: new Date('2026-09-20'),
			});
			await expect(service.getStoredPairs('movie:tt1')).resolves.toEqual({
				pairs: [
					{ source: 'ScrapedTrue', hash: 'abc', title: 'A', fileSize: 100 },
					{ source: 'Scraped', hash: 'def', title: 'B', fileSize: null },
				],
				lastChanged: new Date('2026-09-20'),
			});
		});
	});

	describe('trashPairs', () => {
		it('moves only the matching entries and preserves the row’s updatedAt', async () => {
			const refreshed = new Date('2026-08-01T10:00:00.000Z');
			tx.$queryRaw.mockResolvedValue([
				{
					value: [
						{ hash: 'keep1', title: 'The Movie 2024', fileSize: 5 },
						{ hash: 'JUNK1', title: 'Other Film 2011', fileSize: 7 },
						// Same hash under another filename was not judged trash.
						{ hash: 'junk1', title: 'The Movie 2024 REPACK', fileSize: 7 },
					],
					updatedAt: refreshed,
				},
			]);

			const removed = await service.trashPairs(
				'movie:tt1',
				{ imdbId: 'tt1', name: 'The Movie' },
				[
					{
						source: 'Scraped',
						hash: 'junk1',
						title: 'Other Film 2011',
						fileSize: 7,
						rule: 'jev',
					},
				],
				'rules-v6+jev/jev-1.13.0'
			);

			expect(removed).toBe(1);
			expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
			expect(sqlText(tx.$queryRaw.mock.calls[0][0])).toContain('FROM `Scraped`');
			expect(sqlText(tx.$queryRaw.mock.calls[0][0])).toContain('FOR UPDATE');
			const update = tx.$executeRaw.mock.calls[0][0] as Prisma.Sql;
			expect(sqlText(update)).toContain('UPDATE `Scraped` SET value = ?, updatedAt = ?');
			expect(JSON.parse(update.values[0] as string)).toEqual([
				{ hash: 'keep1', title: 'The Movie 2024', fileSize: 5 },
				{ hash: 'junk1', title: 'The Movie 2024 REPACK', fileSize: 7 },
			]);
			expect(update.values[1]).toBe(refreshed);
			expect(tx.scrapedTrash.createMany).toHaveBeenCalledWith({
				data: [
					{
						source: 'Scraped',
						key: 'movie:tt1',
						imdbId: 'tt1',
						movieTitle: 'The Movie',
						hash: 'junk1',
						title: 'Other Film 2011',
						fileSize: 7,
						rule: 'jev',
						engine: 'rules-v6+jev/jev-1.13.0',
					},
				],
			});
		});

		it('writes nothing when the entries are already gone', async () => {
			tx.$queryRaw.mockResolvedValue([{ value: [], updatedAt: new Date() }]);
			const removed = await service.trashPairs(
				'movie:tt1',
				{ imdbId: 'tt1', name: 'The Movie' },
				[{ source: 'ScrapedTrue', hash: 'x', title: 'y', fileSize: null, rule: 'rules' }],
				'e'
			);
			expect(removed).toBe(0);
			expect(tx.$executeRaw).not.toHaveBeenCalled();
			expect(tx.scrapedTrash.createMany).not.toHaveBeenCalled();
		});
	});

	it('keys verdicts by lower-cased hash and a digest of the filename', async () => {
		await service.saveVerdicts([
			{
				imdbId: 'tt1',
				hash: 'ABC',
				title: 'Name',
				verdict: 'keep',
				rule: 'jev',
				media: 'FILM',
				titleMatch: 'SAME_TITLE',
				engine: 'e',
			},
		]);
		expect(prismaMock.scrapedVerdict.createMany).toHaveBeenCalledWith({
			data: [expect.objectContaining({ hash: 'abc', titleKey: titleKeyOf('Name') })],
			skipDuplicates: true,
		});
		prismaMock.scrapedVerdict.findMany.mockResolvedValue([
			{ hash: 'ABC', titleKey: titleKeyOf('Name') },
		]);
		const keys = await service.getTrashedPairKeys('tt1', ['ABC', 'abc']);
		expect(keys.has(pairKeyOf('abc', 'Name'))).toBe(true);
		expect(prismaMock.scrapedVerdict.findMany.mock.calls[0][0].where.hash).toEqual({
			in: ['abc'],
		});
	});

	it('reads every verdict under a title for a set of hashes, lowercased', async () => {
		prismaMock.scrapedVerdict.findMany.mockResolvedValue([
			{ hash: 'ABC', titleKey: titleKeyOf('Name'), verdict: 'trash' },
		]);
		await expect(service.getHashVerdicts('tt1', ['ABC', 'abc'])).resolves.toEqual([
			{ hash: 'abc', titleKey: titleKeyOf('Name'), verdict: 'trash' },
		]);
		expect(prismaMock.scrapedVerdict.findMany.mock.calls.at(-1)![0].where).toEqual({
			imdbId: 'tt1',
			hash: { in: ['abc'] },
		});
		await expect(service.getHashVerdicts('tt1', [])).resolves.toEqual([]);
	});

	describe('restoreTrash', () => {
		it('puts entries back without touching updatedAt and forgets their verdicts', async () => {
			const refreshed = new Date('2026-09-21T14:41:34.273Z');
			prismaMock.scrapedTrash.findMany.mockResolvedValue([
				{
					id: 7,
					source: 'Scraped',
					key: 'movie:tt3498820',
					imdbId: 'tt3498820',
					hash: 'aaa',
					title: 'Captain.America.Civil.War.HDR.1080p.HEVC.10bit.BT.2020.DTS-HD.MA',
					fileSize: 20000,
				},
				{
					id: 8,
					source: 'Scraped',
					key: 'movie:tt3498820',
					imdbId: 'tt3498820',
					hash: 'bbb',
					title: 'Already written back by a scraper',
					fileSize: 10,
				},
			]);
			tx.$queryRaw.mockResolvedValue([
				{
					value: [
						{ hash: 'BBB', title: 'Already written back by a scraper', fileSize: 10 },
					],
					updatedAt: refreshed,
				},
			]);

			await expect(service.restoreTrash([7, 8])).resolves.toBe(1);

			const update = tx.$executeRaw.mock.calls[0][0] as Prisma.Sql;
			expect(sqlText(update)).toContain('UPDATE `Scraped` SET value = ?, updatedAt = ?');
			expect(JSON.parse(update.values[0] as string)).toEqual([
				{ hash: 'BBB', title: 'Already written back by a scraper', fileSize: 10 },
				{
					hash: 'aaa',
					title: 'Captain.America.Civil.War.HDR.1080p.HEVC.10bit.BT.2020.DTS-HD.MA',
					fileSize: 20000,
				},
			]);
			expect(update.values[1]).toBe(refreshed);
			expect(tx.scrapedTrash.deleteMany).toHaveBeenCalledWith({
				where: { id: { in: [7, 8] } },
			});
			// One statement for the whole page: a row-by-row delete held the
			// transaction past its timeout on a 967-entry page (tt28959685).
			expect(tx.scrapedVerdict.deleteMany).toHaveBeenCalledTimes(1);
			expect(tx.scrapedVerdict.deleteMany).toHaveBeenCalledWith({
				where: {
					OR: [
						{
							imdbId: 'tt3498820',
							hash: 'aaa',
							titleKey: titleKeyOf(
								'Captain.America.Civil.War.HDR.1080p.HEVC.10bit.BT.2020.DTS-HD.MA'
							),
						},
						{
							imdbId: 'tt3498820',
							hash: 'bbb',
							titleKey: titleKeyOf('Already written back by a scraper'),
						},
					],
				},
			});
		});
	});

	it('counts spend in one shared row per UTC day', async () => {
		prismaMock.cache.findUnique.mockResolvedValue({ value: { tokens: 2468.0 } });
		await expect(service.getTokensSpent('2026-09-27')).resolves.toBe(2468);
		expect(prismaMock.cache.findUnique).toHaveBeenCalledWith({
			where: { key: 'verdicts:tokens:2026-09-27' },
		});

		await service.addTokensSpent('2026-09-27', 1234);
		const upsert = prismaMock.$executeRaw.mock.calls[0][0] as Prisma.Sql;
		expect(sqlText(upsert)).toContain('ON DUPLICATE KEY UPDATE');
		expect(upsert.values).toEqual(['verdicts:tokens:2026-09-27', 1234, 1234]);

		await service.addTokensSpent('2026-09-27', 0);
		expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
	});

	describe('acquireLock', () => {
		it('takes a free lock', async () => {
			prismaMock.cache.createMany.mockResolvedValue({ count: 1 });
			await expect(service.acquireLock('movie:tt1', 1000)).resolves.toBe(true);
			expect(prismaMock.cache.createMany).toHaveBeenCalledWith({
				data: [{ key: 'verdicts:lock:movie:tt1', value: {} }],
				skipDuplicates: true,
			});
			expect(prismaMock.$executeRaw).not.toHaveBeenCalled();
		});

		// A held lock comes back as an insert of nothing, not as an error, and the
		// takeover is one conditional UPDATE so only one caller can match it.
		it('refuses a live lock and takes over a stale one', async () => {
			prismaMock.cache.createMany.mockResolvedValue({ count: 0 });
			prismaMock.$executeRaw.mockResolvedValueOnce(0);
			await expect(service.acquireLock('movie:tt1', 1000)).resolves.toBe(false);
			prismaMock.$executeRaw.mockResolvedValueOnce(1);
			await expect(service.acquireLock('movie:tt1', 1000)).resolves.toBe(true);
			const takeover = prismaMock.$executeRaw.mock.calls[0][0] as Prisma.Sql;
			expect(sqlText(takeover)).toMatch(
				/^\s*UPDATE Cache SET .*\sWHERE `key` = \? AND updatedAt < \?$/s
			);
			expect(takeover.values[1]).toBe('verdicts:lock:movie:tt1');
			expect(prismaMock.cache.updateMany).not.toHaveBeenCalled();
		});

		it('passes a database error on', async () => {
			prismaMock.cache.createMany.mockRejectedValue(new Error('Connection lost'));
			await expect(service.acquireLock('movie:tt1', 1000)).rejects.toThrow('Connection lost');
		});

		it('refuses a key the column would truncate rather than lock a shorter one', async () => {
			await expect(service.acquireLock('x'.repeat(178), 1000)).rejects.toThrow(/too long/);
			expect(prismaMock.cache.createMany).not.toHaveBeenCalled();
		});
	});

	describe('the written-back trash sweep', () => {
		it('reads movie pages changed after the cursor, oldest first, ties broken by key', async () => {
			prismaMock.$queryRaw.mockResolvedValue([
				{ key: 'movie:tt1', updatedAt: new Date('2026-10-02T00:00:00Z') },
			]);
			const after = { key: 'movie:tt0', at: new Date('2026-10-01T00:00:00Z') };
			const settled = new Date('2026-10-04T00:00:00Z');

			await expect(
				service.getChangedMoviePages('ScrapedTrue', after, settled, 200)
			).resolves.toEqual([{ key: 'movie:tt1', at: new Date('2026-10-02T00:00:00Z') }]);

			const query = prismaMock.$queryRaw.mock.calls[0][0] as Prisma.Sql;
			const sql = sqlText(query).replace(/\s+/g, ' ');
			expect(sql).toContain('FROM `ScrapedTrue`');
			expect(sql).toContain("`key` LIKE 'movie:tt%'");
			expect(sql).toContain('(updatedAt > ? OR (updatedAt = ? AND `key` > ?))');
			expect(sql).toContain('updatedAt <= ?');
			expect(sql).toContain('ORDER BY updatedAt, `key` LIMIT ?');
			expect(query.values).toEqual([after.at, after.at, after.key, settled, 200]);
		});

		it('asks which movies have verdicts from the index alone', async () => {
			prismaMock.$queryRaw.mockResolvedValue([{ imdbId: 'tt1' }]);
			await expect(service.getJudgedImdbIds(['tt1', 'tt2'])).resolves.toEqual(
				new Set(['tt1'])
			);
			const query = prismaMock.$queryRaw.mock.calls[0][0] as Prisma.Sql;
			expect(sqlText(query).replace(/\s+/g, ' ')).toContain('GROUP BY imdbId');
			expect(query.values).toEqual(['tt1', 'tt2']);

			prismaMock.$queryRaw.mockClear();
			await expect(service.getJudgedImdbIds([])).resolves.toEqual(new Set());
			expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
		});

		it('keeps its cursor in the Cache table and ignores one it cannot read', async () => {
			const cursor = { key: 'movie:tt1', at: new Date('2026-10-02T12:33:05.655Z') };
			await service.setSweepCursor('Scraped', cursor);
			const { where, create } = prismaMock.cache.upsert.mock.calls[0][0];
			expect(where.key).toBe('verdicts:sweep:Scraped');
			expect(create.value).toEqual({ key: 'movie:tt1', at: '2026-10-02T12:33:05.655Z' });

			prismaMock.cache.findUnique.mockResolvedValueOnce({ value: create.value });
			await expect(service.getSweepCursor('Scraped')).resolves.toEqual(cursor);
			prismaMock.cache.findUnique.mockResolvedValueOnce({ value: { at: 7 } });
			await expect(service.getSweepCursor('Scraped')).resolves.toBeNull();
			prismaMock.cache.findUnique.mockResolvedValueOnce(null);
			await expect(service.getSweepCursor('Scraped')).resolves.toBeNull();
		});
	});
});
