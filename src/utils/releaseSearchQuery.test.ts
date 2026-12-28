import { describe, expect, it } from 'vitest';
import { buildSearchQueryFromFilename } from './releaseSearchQuery';
import { showTitleOfQuery } from './search';

describe('buildSearchQueryFromFilename', () => {
	it('returns normalized movie query with title and year', () => {
		const result = buildSearchQueryFromFilename(
			'The.Grifters.1990.BDREMUX.2160p.HDR.DV.seleZen.mkv',
			'movie'
		);
		expect(result).toBe('The Grifters 1990');
	});

	it('searches a tv release by its show title alone', () => {
		const result = buildSearchQueryFromFilename(
			'Another.Show.S01E02.720p.HDTV.x264-GROUP.mkv',
			'tv'
		);
		expect(result).toBe('Another Show');
	});

	// The library opens every popup as a movie. /api/search/title requires each word of the
	// query, so an episode number or a release group left in it finds nothing.
	it.each([
		// the release reported on 2026-12-28, as Real-Debrid names it
		[
			'How.To.With.John.Wilson.S02E06.1080p.10bit.DDP.5.1.x265.[HashMiner]',
			'How To With John Wilson',
		],
		['How.To.With.John.Wilson.S02.1080p.x265.[HashMiner]', 'How To With John Wilson'],
		['The Wire 1x02 720p.mkv', 'The Wire'],
		['Show.Name.S01E01E02.1080p', 'Show Name'],
		['Show.Name.S01-S03.1080p.BluRay', 'Show Name'],
		['9-1-1.S02E03.720p', '9-1-1'],
		['Doctor.Who.2005.S01E02.1080p.mkv', 'Doctor Who 2005'],
		['[SubsPlease] One Piece - 1141 (1080p) [ABCD].mkv', 'One Piece'],
		// films keep their numbers and year
		['Open.Season.2.2008.1080p.BluRay.x264', 'Open Season 2 2008'],
		['Catch-22.1970.1080p.BluRay', 'Catch-22 1970'],
		['Some.Film.1080p.x265.[HashMiner]', 'Some Film'],
		['The.Wire.Season.2.Episode.6.1080p.mkv', 'The Wire'],
		['[SubsPlease] One Piece - 1141 (1999) [1080p].mkv', 'One Piece'],
		['Dune [1984] 1080p.mkv', 'Dune 1984'],
		['Catch - 22 (1970).mkv', 'Catch - 22 1970'],
		['Monster.Trucks.4x4.2019.1080p.mkv', 'Monster Trucks 4x4 2019'],
		['How.To.With.John.Wilson.2x6.1080p.x265.[HashMiner]', 'How To With John Wilson'],
		['[MiniMTBB] Steins;Gate 0 - 01 (BD 1080p) [BC95C630].mkv', 'Steins;Gate 0'],
	])('searches %s from the movie popup as "%s"', (name, query) => {
		expect(buildSearchQueryFromFilename(name, 'movie')).toBe(query);
	});

	it('falls back to trimmed filename when parsing fails', () => {
		const result = buildSearchQueryFromFilename('   ???   ', 'movie');
		expect(result).toBe('???');
	});
});

// The hashlist guesses a type from the numbers in a name, and calls these films shows.
describe('a row filed as a show', () => {
	it.each([
		['Catch - 22 (1970).mkv', 'Catch - 22 1970'],
		['Open.Season.2.2008.1080p.BluRay.x264', 'Open Season 2 2008'],
		['Doctor.Who.2005.S01E02.1080p.mkv', 'Doctor Who 2005'],
		['Friends Season 2 1080p BluRay', 'Friends'],
	])('searches %s as "%s"', (name, query) => {
		expect(buildSearchQueryFromFilename(name, 'tv')).toBe(query);
	});
});

describe('showTitleOfQuery', () => {
	it('reads 4x4 as an episode, the full query having found nothing', () => {
		expect(showTitleOfQuery('The Wire 4x4')).toBe('The Wire');
	});

	it('is null for a query with no episode, or nothing before it', () => {
		expect(showTitleOfQuery('How To With John Wilson')).toBeNull();
		expect(showTitleOfQuery('S02E06')).toBeNull();
		expect(showTitleOfQuery('- S02E06')).toBeNull();
	});

	it('reads a dotted release name', () => {
		expect(showTitleOfQuery('The.Wire.S01E02.720p')).toBe('The.Wire');
	});

	it('is quick on a long run of separators', () => {
		const start = performance.now();
		showTitleOfQuery(`${'a'.repeat(1500)}${'-'.repeat(20000)}z`);
		showTitleOfQuery(`a${'-'.repeat(20000)} S02E06`);
		expect(performance.now() - start).toBeLessThan(200);
	});
});
