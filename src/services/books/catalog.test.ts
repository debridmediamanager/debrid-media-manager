import { describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/prisma', () => ({ prisma: {} }));

import { titleCoverage } from './catalog';

// Titles from the catalog built 2026-12-19, for the query "Dune Herbert".
describe('titleCoverage', () => {
	it('scores the title made of the asked words above an omnibus repeating one', () => {
		const dune = titleCoverage('Dune', 'Dune Herbert');
		const omnibus = titleCoverage(
			"Dune collection: Dune, Le messie de Dune, Les enfants de Dune,  L'empereur dieu de Dune,  Les hérétiques de Dune,  La maison des mères, - Frank Herbert",
			'Dune Herbert'
		);
		expect(dune).toBe(1);
		expect(omnibus).toBeLessThan(titleCoverage('Dune Messiah', 'Dune Herbert'));
	});

	it('folds case and accents and matches query words as prefixes', () => {
		expect(titleCoverage('Herz im Schneegestöber', 'herz schneegestober')).toBeCloseTo(2 / 3);
		expect(titleCoverage('Programming Python', 'program pyth')).toBe(1);
	});

	it('gives a title with no words nothing', () => {
		expect(titleCoverage('', 'dune')).toBe(0);
		expect(titleCoverage('---', 'dune')).toBe(0);
	});
});

describe('searchBooks ranking', () => {
	it('lists an uncached copy, after a cached one with the same title', async () => {
		vi.resetModules();
		const queryRaw = vi.fn();
		vi.doMock('@/utils/prisma', () => ({ prisma: { $queryRaw: queryRaw } }));
		const book = (id: number, cachedPm: number) => ({
			id,
			md5: null,
			btih: 'b'.repeat(40),
			path: 'x',
			member: null,
			memberOffset: null,
			size: BigInt(1),
			title: 'Dune',
			author: 'Frank Herbert',
			year: '',
			ext: 'epub',
			language: '',
			collection: 'zlib',
			cachedTb: 0,
			cachedPm,
			cachedAd: 0,
		});
		// The fulltext order put the copy no service holds first.
		queryRaw.mockResolvedValue([book(1, 0), book(2, 1)]);
		const { searchBooks } = await import('./catalog');
		const found = (await searchBooks('Dune'))!.results;
		expect(found.map((b) => [b.id, b.providers])).toEqual([
			[2, ['pm']],
			[1, []],
		]);
		const sql = queryRaw.mock.calls[0][0] as { strings: string[] };
		const text = sql.strings.join('?');
		// Cached matches fill the 500 candidates first, so uncached ones never crowd them out.
		expect(text).toMatch(/ORDER BY \(t\.cachedTb OR t\.cachedPm\) DESC/);
		expect(text).not.toMatch(/AND \(t\.cachedTb OR t\.cachedPm\)/);
		vi.doUnmock('@/utils/prisma');
	});
});
