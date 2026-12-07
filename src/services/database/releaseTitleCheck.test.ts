import { describe, expect, it } from 'vitest';
import corpus from './__fixtures__/release-title-check-2026-12-07.json';
import { biggestFileNames, refusalOf, type TitleFacts, wrongYear } from './releaseTitleCheck';

describe('refusalOf on real releases (dmmdb, 2026-12-07)', () => {
	// Each case is a real release, the title it was recorded under, and what it truly is: a
	// refusal reason for another title's release, null for one that belongs there.
	it.each(corpus.cases.map((c) => [c.label, c] as const))('%s', (_label, c) => {
		expect(
			refusalOf(c.imdbId, c.facts as TitleFacts, c.releaseNames, c.fileNames, c.identifiedAs)
		).toBe(c.expected);
	});
});

describe('wrongYear', () => {
	const film: TitleFacts = {
		titleType: 'movie',
		year: 1994,
		titles: ['The Shawshank Redemption'],
	};

	it('allows a year one off, as release years differ by country', () => {
		expect(wrongYear(film, ['Twelve.Monkeys.1995.UHD.BDRemux.2160p.mkv'])).toBe(false);
	});

	it('allows a release without a year', () => {
		expect(wrongYear(film, ['00000.m2ts', 'T_SHAWSHANK_REDEMPTION_UHD_HDR'])).toBe(false);
	});

	it('allows a set whose range spans the film', () => {
		expect(wrongYear(film, ['Prison Films Collection (1960 - 2010)'])).toBe(false);
	});

	it('refuses a film two years away', () => {
		expect(wrongYear(film, ['Se7en.1996.Remux.mkv'])).toBe(true);
	});

	it('leaves shows alone: a season carries its own year', () => {
		const show: TitleFacts = { titleType: 'tvSeries', year: 2005, titles: ['Criminal Minds'] };
		expect(wrongYear(show, ['Criminal.Minds.2019.S15.1080p.mkv'])).toBe(false);
	});

	it('leaves a title without a year alone', () => {
		expect(wrongYear({ ...film, year: null }, ['Se7en.1996.Remux.mkv'])).toBe(false);
	});
});

describe('refusalOf', () => {
	const film: TitleFacts = {
		titleType: 'movie',
		year: 1994,
		titles: ['The Shawshank Redemption'],
	};

	it('refuses nothing for a title IMDb has no record of', () => {
		expect(refusalOf('tt0000001', null, ['Se7en.1996.mkv'], [], ['tt0114369'])).toBeNull();
	});

	it('does not act on identifications that disagree with each other', () => {
		expect(
			refusalOf('tt0111161', film, ['Some.Film.1994.mkv'], [], ['tt0114746', 'tt0113277'])
		).toBeNull();
	});

	it('lets the title in a file name outweigh an identification of the release name', () => {
		expect(
			refusalOf(
				'tt0111161',
				film,
				['Prison.Drama.Pack.1994'],
				['Pack/The.Shawshank.Redemption.1994.mkv'],
				['tt0114746']
			)
		).toBeNull();
	});
});

describe('a set dated by a range holding the title', () => {
	// [ Torrent911.org ] LES.DENTS.DE.LA.MER.QUADRILOGIE.1975-1987, recorded under Jaws 3-D
	// (1983), which content-identifier names as Jaws: The Revenge (dmmdb, 2026-12-07)
	it('is not refused on an identification of one of its other films', () => {
		const jaws3d: TitleFacts = {
			titleType: 'movie',
			year: 1983,
			titles: ['Jaws 3-D', 'Jaws 3'],
		};
		expect(
			refusalOf(
				'tt0085750',
				jaws3d,
				['[ Torrent911.org ] LES.DENTS.DE.LA.MER.QUADRILOGIE.1975-1987 MULTi 1080p BluRay'],
				['Les.Dents.De.La.Mer.4.1987.mkv'],
				['tt0093300']
			)
		).toBeNull();
	});
});

describe('biggestFileNames', () => {
	it('names the three biggest files, biggest first', () => {
		const files = [
			{ path: 'sample.mkv', bytes: 10 },
			{ path: 'film.mkv', bytes: 9000 },
			{ path: 'extras.mkv', bytes: 500 },
			{ path: 'cd1.mkv', bytes: 4000 },
		];
		expect(biggestFileNames(files)).toEqual(['film.mkv', 'cd1.mkv', 'extras.mkv']);
	});
});
