import { describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/prisma', () => ({ prisma: {} }));

import { displayTitle, titleCoverage } from './catalog';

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
		const book = (id: number, cachedPm: number, language: string) => ({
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
			language,
			collection: 'zlib',
			cachedTb: 0,
			cachedPm,
			cachedAd: 0,
		});
		// The fulltext order put the copy no service holds first.
		queryRaw.mockResolvedValue([book(1, 0, 'other'), book(2, 1, 'eng; fre')]);
		const { searchBooks } = await import('./catalog');
		const found = (await searchBooks('Dune'))!.results;
		expect(found.map((b) => [b.id, b.providers, b.language])).toEqual([
			[2, ['pm'], 'English, French'],
			[1, [], ''],
		]);
		const sql = queryRaw.mock.calls[0][0] as { strings: string[] };
		const text = sql.strings.join('?');
		// Cached matches fill the 500 candidates first, so uncached ones never crowd them out.
		expect(text).toContain(
			'ORDER BY (t.cachedTb OR t.cachedPm OR t.cachedAd OR (t.cachedRd AND rd.btih IS NOT NULL)) DESC'
		);
		expect(text).not.toMatch(/AND \(t\.cachedTb OR t\.cachedPm\)/);
		vi.doUnmock('@/utils/prisma');
	});
});

describe('displayTitle', () => {
	it('shows the file name of a title that is a Windows path (real LibGen comics rows)', () => {
		expect(displayTitle('L:\\comics4\\0day\\Comics\\100 Balas\\100 Balas 072')).toBe(
			'100 Balas 072'
		);
		expect(displayTitle('L:\\comics4\\0day\\Comics\\Revival (2012)\\Revival 005 (2012)')).toBe(
			'Revival 005 (2012)'
		);
	});

	it('leaves ordinary titles and DOIs alone', () => {
		expect(displayTitle('Dune')).toBe('Dune');
		expect(displayTitle('10.1093/nq%2Fcxlix.aug01.82a')).toBe('10.1093/nq%2Fcxlix.aug01.82a');
		expect(displayTitle('ends with a slash\\')).toBe('ends with a slash\\');
		// Real cached catalog rows whose backslashes escape punctuation or join words.
		for (const title of [
			'SCollins 1 - The Hunger Games \\( PDFDrive.com \\).mobi',
			'História da filosofia ocidental \\(Box\\)',
			'HTML\\CSS\\JavaScript网页制作从入门到精通',
		])
			expect(displayTitle(title)).toBe(title);
	});
});
