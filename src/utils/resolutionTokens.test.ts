import fixture from '@/test/fixtures/search/release-resolutions-2026-12-25.json';
import { describe, expect, it } from 'vitest';
import { quickSearch } from './quickSearch';
import { hasResolutionToken, resolutionsOf, toggleResolutionToken } from './resolutionTokens';
import { filterReleases } from './usenetMerge';

const titles = Object.entries(fixture.titles as Record<string, string[]>);
const rows = titles.map(([title], i) => ({ title, hash: `hash-${i}`, files: [] })) as any[];
const holding = (resolution: string) =>
	titles.filter(([, held]) => held.includes(resolution)).map(([title]) => title);

describe('resolutionsOf', () => {
	it.each(titles)('reads %s', (title, held) => {
		expect(resolutionsOf(title)).toEqual(held);
	});

	it('takes a 4K remaster for the scan it names, not for a 4K file', () => {
		expect(resolutionsOf('Some.Movie.1999.4K.Remastered.BluRay.x264')).toEqual([]);
		expect(resolutionsOf('Some.Movie.1999.4K.Remastered.2160p.BluRay')).toEqual(['2160p']);
	});

	it.each([
		['Film.2024.1920x800.BluRay.x264', '1080p'],
		['Film.2024.3840x1608.WEB-DL.HDR', '2160p'],
		['Show.S01E01.1280x536.WEB-DL', '720p'],
		['Planet.Earth.II.2560x1440.WEB-DL.x265', '1440p'],
		['Show.S01E01.BD1080.x264', '1080p'],
		// real spots, read from UsenetSpot on 2026-12-25
		['Allo Allo (1982-1994) Re-mastered 1440x1080 Seizoen 09 van 9 Finale', '1080p'],
		['Apartment 7a 20241080p web h264-GP-M-Eng', '1080p'],
		['A Man for All Seasons (1966) - 4KHDR - Topaz - NLsub - 19 Mbit', '2160p'],
		['Joy.2015.1080.BluRay.x264-SECTOR7', '1080p'],
		['Push.2009.PROPER.UHD.BluRay.1080p.DD+Atmos.5.1.DoVi.HDR10.x265-SM737', '1080p'],
		['The Testaments S01E07 Commitment 2160 H265', '2160p'],
	])('reads %s as %s', (title, resolution) => {
		expect(resolutionsOf(title)).toEqual([resolution]);
	});

	it.each([
		'One.Piece.1080.WEB-DL',
		'Show.S01E01.720.MB.WEB-DL',
		'Movie.2000x264.mkv',
		'One.Piece.S01E1080.WEB-DL.mkv',
		'[Group] One Piece - 1080.mkv',
		'Film.720MB.DVDRip',
		'Film 1080 MB DVDRip',
		'Film.720 x 400.DVDRip',
		'Film.WEBRip.AAC.720kbps',
	])('reads no resolution off %s', (title) => {
		expect(resolutionsOf(title)).toEqual([]);
	});

	it('prefers a stated resolution over a bare number such as an episode', () => {
		expect(resolutionsOf('[Group] One Piece - 1080 [720p].mkv')).toEqual(['720p']);
		expect(resolutionsOf('[Group] One Piece - 1080 [4K].mkv')).toEqual(['2160p']);
		expect(resolutionsOf('[Group] One Piece - 1079-1080 [4K]')).toEqual(['2160p']);
		expect(resolutionsOf('Movie.4K.WEB-DL.AAC.720kbps')).toEqual(['2160p']);
	});
});

describe('res: in the filter boxes', () => {
	it.each(['2160p', '1080p', '720p'])('keeps or leaves out %s', (resolution) => {
		const inTorrents = (query: string) => quickSearch(query, rows).map((r) => r.title);
		const inUsenet = (query: string) => filterReleases(query, rows).map((r) => r.title);
		const held = holding(resolution);
		const others = titles.map(([title]) => title).filter((title) => !held.includes(title));
		for (const search of [inTorrents, inUsenet]) {
			expect(search(`res:${resolution}`)).toEqual(held);
			expect(search(`-res:${resolution}`)).toEqual(others);
		}
	});

	it('takes the other ways to write one', () => {
		const count = (query: string) => quickSearch(query, rows).length;
		expect(count('res:4k')).toBe(count('res:2160p'));
		expect(count('res:uhd')).toBe(count('res:2160p'));
		expect(count('res:1080')).toBe(count('res:1080p'));
		expect(count('res:')).toBe(0);
	});
});

describe('toggleResolutionToken', () => {
	it('adds, swaps and removes the one resolution', () => {
		expect(toggleResolutionToken('', '1080p')).toBe('res:1080p');
		expect(toggleResolutionToken('remux res:1080p', '2160p')).toBe('remux res:2160p');
		expect(toggleResolutionToken('remux res:1080p', '1080p')).toBe('remux');
	});

	it('treats a typed resolution, such as a default filter, as the same choice', () => {
		expect(hasResolutionToken('1080p remux', '1080p')).toBe(true);
		expect(hasResolutionToken('res:4k', '2160p')).toBe(true);
		expect(toggleResolutionToken('1080p remux', '2160p')).toBe('remux res:2160p');
		expect(toggleResolutionToken('1080p remux', '1080p')).toBe('remux');
	});

	it('leaves a typed uhd or 4k, which also finds 1080p releases of a UHD disc', () => {
		expect(hasResolutionToken('uhd', '2160p')).toBe(false);
		expect(toggleResolutionToken('uhd', '1080p')).toBe('uhd res:1080p');
	});

	it('leaves exclusions, patterns and title words alone', () => {
		expect(hasResolutionToken('-res:720p', '720p')).toBe(false);
		expect(toggleResolutionToken('-res:720p 1080p|2160p 300 is:rd', '1080p')).toBe(
			'-res:720p 1080p|2160p 300 is:rd res:1080p'
		);
	});
});
