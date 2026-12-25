import releaseNames from '@/test/fixtures/search/release-resolutions-2026-12-25.json';
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/spots-2026-12-16.json';
import { toResult } from './search';
import {
	categoryWithParent,
	droppedBecause,
	episodeOf,
	imdbFromWebsite,
	newznabCategory,
	type SpotIn,
	spotKind,
} from './spots';

// Real spots read from free.pt on 2026-12-16 (spot-backfill on sorrel), one or more per case.
const spots = fixture.spots as (SpotIn & { case: string })[];
const byTitle = (title: string) => {
	const spot = spots.find((s) => s.title.startsWith(title));
	if (!spot) throw new Error(`fixture has no spot titled ${title}`);
	return spot;
};

describe('which spots DMM serves', () => {
	it('keeps films and series and drops everything else, erotic spots first', () => {
		const verdicts = Object.fromEntries(
			spots.map((s) => [s.case, droppedBecause(s) ?? spotKind(s)] as const)
		);
		expect(verdicts).toEqual({
			'film-imdb': 'movie',
			'film-noimdb-scene': 'movie',
			'film-noimdb-plain': 'movie',
			'show-sxxexx-imdb': 'show',
			'show-scene': 'show',
			'show-seizoen': 'show',
			'show-afl': 'show',
			'show-tm': 'show',
			'show-season-pack': 'show',
			'erotic-z03': 'erotic',
			// adult magazines are filed as books (z02), not as erotic video
			'xxx-not-z03': 'not a film or series',
			'book-z02': 'not a film or series',
			audio: 'not video',
			'old-2012-film': 'movie',
			'old-2012-show': 'show',
			// subtitles or archive passwords filed as the film or series they are for, 11 KB to 3.8 MB
			'too-small': 'too small for a release',
		});
		// every spot of a case agrees with the first
		for (const s of spots) {
			const first = spots.find((other) => other.case === s.case)!;
			expect(droppedBecause(s) ?? spotKind(s)).toBe(droppedBecause(first) ?? spotKind(first));
		}
	});

	it('drops a spot without an NZB or a size', () => {
		const film = byTitle('The.Champs.2026');
		expect(droppedBecause({ ...film, nzbSegments: [] })).toBe('no NZB');
		expect(droppedBecause({ ...film, size: 0 })).toBe('no size');
	});
});

describe('what a spot is', () => {
	it('reads the IMDb id from the spot website, with or without a trailing slash', () => {
		expect(imdbFromWebsite(byTitle('The.Champs.2026').website)).toBe('tt39385923');
		expect(imdbFromWebsite(byTitle('The.Dead.Thing.2024').website)).toBe('tt21967916');
		expect(imdbFromWebsite(byTitle('Darkest hour 3d').website)).toBe('tt1093357');
		expect(imdbFromWebsite(byTitle('The Best Years of Our Lives').website)).toBeNull();
		expect(imdbFromWebsite(byTitle('The Whistleblower Remuxed').website)).toBeNull();
	});

	it.each([
		['Ghosts (2021-) S06E04', { season: 6, episode: 4, episodeEnd: null }],
		['BECK.S11E01', { season: 11, episode: 1, episodeEnd: null }],
		['De.Slimste.Mens.Ter.Wereld.S24E41', { season: 24, episode: 41, episodeEnd: null }],
		// Dutch: Seizoen, afl., Afl n-m, Afl: 1-2-3
		[
			'All Creatures Great and Small 2020 Seizoen 7 afl.5 1080p EN+NL',
			{ season: 7, episode: 5, episodeEnd: null },
		],
		[
			'Allo Allo (1982-1994) Re-mastered Passwords Seizoen 05 van 9',
			{ season: 5, episode: null, episodeEnd: null },
		],
		['Dexter Resurrection S2 Afl 6-7', { season: 2, episode: 6, episodeEnd: 7 }],
		['P-Valley S3 ( HEVC) Afl: 1-2-3', { season: 3, episode: 1, episodeEnd: 3 }],
		// a run spelled as its first and last release, joined by `tm`
		['Expeditie.Gooris.S06E01', { season: 6, episode: 1, episodeEnd: 5 }],
		['De.Ronde.S01E01', { season: 1, episode: 1, episodeEnd: 9 }],
		// a season pack; `4-delige Serie` (four parts) is no episode 4
		['The Witch Farm (2026-) S01', { season: 1, episode: null, episodeEnd: null }],
		['Reunion (2025-) S01', { season: 1, episode: null, episodeEnd: null }],
		[
			'AS THE WORLD TURNS [Speciale 4 dvd verzamelbox] - Disc 4',
			{ season: null, episode: null, episodeEnd: null },
		],
	])('reads %s', (title, expected) => {
		expect(episodeOf(byTitle(title).title)).toEqual(expected);
	});

	it.each([
		['The.Champs.2026.HDR.2160p', 'movie', '2045'],
		['Whiplash.2014.1080p', 'movie', '2040'],
		['Paradijs (2026)', 'movie', '2000'],
		['Ghosts (2021-) S06E04', 'show', '5040'],
		['BECK.S11E01', 'show', '5030'],
	] as const)('files %s under %s', (title, kind, category) => {
		expect(newznabCategory(kind, byTitle(title).title)).toBe(category);
	});

	it('pairs a category with its parent', () => {
		expect(categoryWithParent('2045')).toEqual(['2000', '2045']);
		expect(categoryWithParent('5000')).toEqual(['5000']);
	});
});

describe('newznabCategory on real release names', () => {
	it.each(Object.entries(releaseNames.titles as Record<string, string[]>))(
		'files %s by the resolution it has, not the disc it came from',
		(title, held) => {
			const category = held.includes('2160p') ? '2045' : held.length ? '2040' : '2000';
			expect(newznabCategory('movie', title)).toBe(category);
		}
	);
});

it('serves a spot stored under the wrong category as what its title says', () => {
	const stored = {
		messageId: 'x@spot',
		postedAt: new Date('2026-12-20T00:00:00Z'),
		title: 'Push.2009.PROPER.UHD.BluRay.1080p.DD+Atmos.5.1.DoVi.HDR10.x265-SM737',
		size: BigInt(1),
		kind: 'movie',
		category: '2045',
		imdbId: null,
		season: null,
		episode: null,
		episodeEnd: null,
	};
	expect(toResult(stored).category).toEqual(['2000', '2040']);
});
