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
