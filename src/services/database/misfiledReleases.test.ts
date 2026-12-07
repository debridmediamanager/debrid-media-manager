import { describe, expect, it, vi } from 'vitest';
import verdicts from './__fixtures__/misfiled-release-verdicts-2026-12-07.json';
import corpus from './__fixtures__/release-title-check-2026-12-07.json';
import {
	findMisfiled,
	fittingReleases,
	misfiledUnder,
	titleToRecord,
	withoutMisfiled,
} from './misfiledReleases';

// Real releases and the junk cleaner's real verdicts on them (dmmdb, 2026-12-07).
const TWELVE_MONKEYS = '4ff04d0d5fd664154ba0c7eebe4d69dc8fc4fb61'; // filed under Shawshank
const HEAT = '60a47255e05eea6ac350b75f2ee3be2394c93815'; // filed under Shawshank
const SHAWSHANK = 'a7d6a7f85c5e1e01d3d81c9b5d02ef24375361c4'; // The Shawshank Redemption (1994) UHD BD-Remux
const PHANTOM_MENACE = '8367c3dedc6ef2e0e99d26d11a21d6435d362a64'; // trashed by a rule, but its own film
const BOND_COLLECTION = '787aefa8345410a67193d1e5a5361551eb7ffb65'; // kept under twelve Bond films

/** `ScrapedVerdict` answering a by-hash read from the fixture. */
const verdictTable = () => ({
	scrapedVerdict: {
		findMany: vi.fn(async ({ where }: { where: { hash: { in: string[] } } }) =>
			verdicts.rows.filter((row) => where.hash.in.includes(row.hash))
		),
	},
});

describe('misfiledUnder', () => {
	it('names the films the 1995 remuxes filed under Shawshank belong to', () => {
		const misfiled = misfiledUnder('tt0111161', verdicts.rows);
		expect(misfiled.get(TWELVE_MONKEYS)).toEqual(['tt0114746']);
		expect(misfiled.get(HEAT)).toEqual(['tt0113277']);
	});

	it("leaves Shawshank's own release, kept there, on Shawshank", () => {
		expect(misfiledUnder('tt0111161', verdicts.rows).has(SHAWSHANK)).toBe(false);
	});

	it('leaves a release on its own film when only a rule trashed it there', () => {
		expect(misfiledUnder('tt0120915', verdicts.rows).has(PHANTOM_MENACE)).toBe(false);
	});

	it('reads an episode cast id by its title', () => {
		expect(misfiledUnder('tt0111161:1:1', verdicts.rows).get(HEAT)).toEqual(['tt0113277']);
	});

	it('treats a release kept under a title as belonging there even if another filename was trashed', () => {
		// the Bond collection is both kept and trashed under Dr. No (tt0057076)
		expect(misfiledUnder('tt0057076', verdicts.rows).has(BOND_COLLECTION)).toBe(false);
		expect(misfiledUnder('tt0061452', verdicts.rows).get(BOND_COLLECTION)).toHaveLength(12);
	});
});

describe('withoutMisfiled', () => {
	it("drops other films from Shawshank's stream list, keeping order", async () => {
		const streams = [
			{
				hash: TWELVE_MONKEYS,
				filename: 'Twelve.Monkeys.1995.Arrow Films.UHD.BDRemux.2160p.mkv',
			},
			{
				hash: HEAT.toUpperCase(),
				filename: 'Heat (1995) UHD_BDRemux_2160p_HDR_BT2020_x265.mkv',
			},
			{
				hash: SHAWSHANK,
				filename: 'The Shawshank Redemption (1994) - UHD BD-Remux by Wild_Cat.mkv',
			},
		];
		const kept = await withoutMisfiled(verdictTable() as never, 'tt0111161', streams);
		expect(kept.map((s) => s.hash)).toEqual([SHAWSHANK]);
	});

	it('asks nothing for an empty list', async () => {
		const prisma = verdictTable();
		expect(await findMisfiled(prisma as never, 'tt0111161', [])).toEqual(new Map());
		expect(prisma.scrapedVerdict.findMany).not.toHaveBeenCalled();
	});
});

/**
 * Everything `titleToRecord` reads: the verdict fixture, plus the real IMDb facts and
 * content-identifier answers of the corpus in `release-title-check-2026-12-07.json`.
 */
const recordTables = () => {
	const facts = new Map(corpus.cases.map((c) => [c.imdbId, c.facts]));
	const identified = new Map(corpus.cases.map((c) => [c.hash, c.identifiedAs]));
	return {
		...verdictTable(),
		imdbTitleBasics: {
			findUnique: vi.fn(async ({ where }: { where: { tconst: string } }) => {
				const f = facts.get(where.tconst);
				return f
					? {
							titleType: f.titleType,
							startYear: f.year,
							primaryTitle: f.titles[0],
							originalTitle: null,
						}
					: null;
			}),
		},
		imdbTitleAkas: {
			findMany: vi.fn(async ({ where }: { where: { titleId: string } }) =>
				(facts.get(where.titleId)?.titles ?? []).map((title) => ({ title }))
			),
		},
		hashIdentification: {
			findMany: vi.fn(async ({ where }: { where: { hash: string } }) =>
				(identified.get(where.hash) ?? []).map((imdbId) => ({ imdbId }))
			),
		},
	};
};
const caseOf = (label: string) => corpus.cases.find((c) => c.label === label)!;

describe('titleToRecord', () => {
	it('records a release reported from the wrong page under the film the cleaner kept it on', async () => {
		expect(
			await titleToRecord(recordTables() as never, 'tt0111161', TWELVE_MONKEYS, [], [])
		).toEqual({ imdbId: 'tt0114746' });
	});

	it('records a release under the page it came from when it belongs there', async () => {
		const prisma = recordTables() as never;
		const own = caseOf('Wild_Cat');
		expect(
			await titleToRecord(prisma, own.imdbId, own.hash, own.releaseNames, own.fileNames)
		).toEqual({ imdbId: 'tt0111161' });
		expect(await titleToRecord(prisma, 'tt0120915', PHANTOM_MENACE, [], [])).toEqual({
			imdbId: 'tt0120915',
		});
	});

	it('records a collection kept under several films under none of them', async () => {
		expect(
			await titleToRecord(recordTables() as never, 'tt0061452', BOND_COLLECTION, [], [])
		).toEqual({ refused: 'collection' });
	});

	it('refuses a film released years from the page it came from: Sinister 2 on Sinister', async () => {
		const c = caseOf('Sinister 2 (2015)');
		expect(
			await titleToRecord(
				recordTables() as never,
				c.imdbId,
				c.hash,
				c.releaseNames,
				c.fileNames
			)
		).toEqual({ refused: 'year' });
	});

	it('refuses a release content-identifier names as another title: Gold Rush on ER', async () => {
		const c = caseOf('Gold.Rush.S13');
		expect(
			await titleToRecord(
				recordTables() as never,
				c.imdbId,
				c.hash,
				c.releaseNames,
				c.fileNames
			)
		).toEqual({ refused: 'identified-elsewhere' });
	});
});

describe('fittingReleases', () => {
	it("keeps Shawshank's own releases and drops the ones that are other films'", async () => {
		const row = (label: string) => {
			const c = caseOf(label);
			return { hash: c.hash, filename: c.releaseNames[0], bytes: 1 };
		};
		const rows = [row('Wild_Cat'), row('T_SHAWSHANK disc'), row('Twelve Monkeys on Shawshank')];
		const kept = await fittingReleases(recordTables() as never, 'tt0111161', rows);
		expect(kept.map((r) => r.filename)).toEqual([rows[0].filename, rows[1].filename]);
	});

	it('drops a film released years from the title: Sinister 2 on Sinister', async () => {
		const c = caseOf('Sinister 2 (2015)');
		const rows = [{ hash: c.hash, filename: c.releaseNames[0], bytes: 1 }];
		expect(await fittingReleases(recordTables() as never, c.imdbId, rows)).toEqual([]);
	});
});
