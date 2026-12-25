import { describe, expect, it } from 'vitest';
import { refiled } from './refile';

// Titles and categories as DMM's live feed passed them on from indexers on 2026-12-25.
const scarface = {
	title: '"Scarface.1983.1080p.UHD.BluRay.DD+7.1.HDR.x265-SA89.mkv.bin"',
	category: ['2045'],
};
const psychoSd = {
	title: 'Psycho 1960 UNCUT 1080p UHD BluRay 1080p DDP 5 1 HDR10 x265-SM737',
	category: ['2030'],
};
const psychoUhd = {
	title: 'Psycho.1960.Uncut.1080p.UHD.BluRay.DDP7.1.HDR.x265-Envi',
	category: ['2000', '2045'],
};

const categories = (rows: { category?: string[] }[]) => rows.map((r) => r.category);

describe('refiled', () => {
	it('files a release by the resolution its title states', () => {
		expect(categories(refiled([scarface, psychoSd, psychoUhd], undefined))).toEqual([
			['2040'],
			['2040'],
			['2000', '2040'],
		]);
		expect(
			categories(refiled([{ title: 'Show.S01E01.2160p.WEB', category: ['5040'] }], '5000'))
		).toEqual([['5045']]);
	});

	it('leaves out what was only filed under a category asked for by mistake', () => {
		expect(refiled([scarface, psychoUhd], '2045')).toEqual([]);
		expect(categories(refiled([scarface, psychoUhd], '2000'))).toEqual([
			['2040'],
			['2000', '2040'],
		]);
		expect(refiled([scarface, psychoSd], '2040,2045')).toHaveLength(2);
		// labelled both ways, and SD labelled UHD
		const both = { title: 'Film.2024.1080p.WEB', category: ['2040', '2045'] };
		expect(refiled([both], '2045')).toEqual([]);
		expect(categories(refiled([both], '2040'))).toEqual([['2040']]);
		const sd = { title: 'Show.S01E01.480p.WEB-DL', category: ['5045'] };
		expect(refiled([sd], '5045')).toEqual([]);
		expect(categories(refiled([sd], '5000'))).toEqual([['5030']]);
	});

	it('keeps a label the title does not contradict, and every other category', () => {
		const rows = [
			{ title: 'Papillon (1973) - 4K Remaster - NLsub', category: ['2045'] },
			{ title: 'Some.Film.2024.COMPLETE.BLURAY-GRP', category: ['2045'] },
			{ title: '[SubsPlease] Show - 01 (1080p)', category: ['5000', '5070'] },
			{ title: 'Film.2024.2160p.WEB', category: ['2000', '2045'] },
			{ title: 'Film.2024.1080p.WEB' },
		];
		expect(refiled(rows, '2045')).toEqual(rows);
	});
});
