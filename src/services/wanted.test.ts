import frozenIII from '@/test/fixtures/metadata/tmdb-movie-1024604-frozen-iii-release-dates.json';
import mallari from '@/test/fixtures/metadata/tmdb-movie-1118824-mallari-release-dates.json';
import mala from '@/test/fixtures/metadata/tmdb-movie-1686301-mala-release-dates.json';
import anAffair from '@/test/fixtures/metadata/tmdb-movie-253822-an-affair-titles.json';
import lesMiserables from '@/test/fixtures/metadata/tmdb-movie-82695-les-miserables-titles.json';
import thirdRock from '@/test/fixtures/metadata/tmdb-tv-155-3rd-rock-from-the-sun.json';
import southParkCached from '@/test/fixtures/metadata/tmdb-tv-2190-south-park-cached-2026-11-12.json';
import southParkSeason29 from '@/test/fixtures/metadata/tmdb-tv-2190-south-park-season-29.json';
import dailyShow from '@/test/fixtures/metadata/tmdb-tv-2224-the-daily-show.json';
import bakeOffAppended from '@/test/fixtures/metadata/tmdb-tv-34549-great-british-bake-off-appended.json';
import simpsons from '@/test/fixtures/metadata/tmdb-tv-456-the-simpsons.json';
import loveIslandSeason8 from '@/test/fixtures/metadata/tmdb-tv-79792-love-island-australia-season-8.json';
import loveIsland from '@/test/fixtures/metadata/tmdb-tv-79792-love-island-australia.json';
import ringsOfPowerCached from '@/test/fixtures/metadata/tmdb-tv-84773-the-rings-of-power-cached-2026-11-25.json';
import ringsOfPowerSeason3 from '@/test/fixtures/metadata/tmdb-tv-84773-the-rings-of-power-season-3.json';
import southParkTvmaze from '@/test/fixtures/metadata/tvmaze-112-south-park.json';
import loveIslandTvmaze from '@/test/fixtures/metadata/tvmaze-32798-love-island-australia.json';
import simpsonsTvmaze from '@/test/fixtures/metadata/tvmaze-83-the-simpsons.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	airedSeasons,
	filmTitles,
	homeRelease,
	resolveWanted,
	resolveWantedReused,
	seasonsTmdbLacks,
} from './wanted';

const cache = vi.hoisted(() => ({
	searchTmdbByImdb: vi.fn(),
	getTmdbTvInfo: vi.fn(),
	getTmdbMovieInfo: vi.fn(),
	getTvmazeShow: vi.fn(),
	getTmdbPassthrough: vi.fn(),
}));
vi.mock('@/services/metadataCache', () => ({ getMetadataCache: () => cache }));

const row = (over: Partial<Parameters<typeof resolveWanted>[0]> = {}) => ({
	id: '0b7c2f8e-1d1f-4a55-9c3a-6c9d8e7f1a2b',
	imdbId: 'tt0115082',
	kind: 'show' as const,
	title: '3rd Rock from the Sun',
	seasons: null,
	createdAt: new Date(),
	fulfilledAt: null,
	fulfilled: null,
	lastPolledAt: null,
	...over,
});

describe('airedSeasons', () => {
	it('lists every episode of an ended show, without specials', () => {
		const seasons = airedSeasons(thirdRock, null);
		expect(seasons.map((s) => [s.season, s.episodes.length])).toEqual([
			[1, 20],
			[2, 26],
			[3, 27],
			[4, 24],
			[5, 22],
			[6, 20],
		]);
		expect(seasons[0].episodes.slice(0, 3)).toEqual([1, 2, 3]);
	});

	// TMDB counts the airing season's announced episodes too: The Daily Show's
	// season 31 has 122 listed and episode 107 next to air.
	it('stops an airing season before the next episode to air', () => {
		const [current] = airedSeasons(dailyShow, [31]);
		expect(current.season).toBe(31);
		expect(current.episodes.at(-1)).toBe(106);
		expect(current.airing).toBe(true);
		expect(airedSeasons(dailyShow, [30])[0].airing).toBeUndefined();
	});

	// zurg searches every few minutes in the hours after this day.
	it("dates a season by the show's newest aired episode, when it is the season's last listed", () => {
		expect(airedSeasons(dailyShow, [31])[0].aired).toBe('2026-09-24');
		expect(airedSeasons(dailyShow, [30])[0].aired).toBeUndefined();
		expect(airedSeasons(thirdRock, [6])[0].aired).toBe('2001-05-22');
		expect(airedSeasons(thirdRock, [5])[0].aired).toBeUndefined();
	});

	it('keeps only the seasons asked for', () => {
		expect(airedSeasons(thirdRock, [2, 5]).map((s) => s.season)).toEqual([2, 5]);
	});

	// r/debridmediamanager 1xq84po: a long-running show kept from season 9 on.
	it('leaves out the seasons excepted and keeps every later one, the airing season too', () => {
		const from9 = airedSeasons(simpsons, null, [1, 2, 3, 4, 5, 6, 7, 8]);
		expect(from9[0].season).toBe(9);
		expect(from9.at(-1)).toMatchObject({ season: 38, airing: true });
		expect(from9).toHaveLength(30);
	});

	it('answers nothing for a show TMDB lists no seasons of', () => {
		expect(airedSeasons({}, null)).toEqual([]);
	});
});

describe('resolveWanted', () => {
	beforeEach(() => {
		cache.searchTmdbByImdb.mockReset();
		cache.getTmdbTvInfo.mockReset();
		cache.getTmdbMovieInfo.mockReset();
		cache.getTmdbMovieInfo.mockResolvedValue({ title: 'x' });
	});

	it("gives a show TMDB's and TVDB's ids beside the aired seasons", async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: bakeOffAppended.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(bakeOffAppended);

		const item = await resolveWanted(row({ imdbId: 'tt1877368', title: 'Bake Off' }));

		expect(item.tmdb).toBe(bakeOffAppended.id);
		expect(item.year).toBe(Number(bakeOffAppended.first_air_date.slice(0, 4)));
		expect(item.tvdb).toBe(bakeOffAppended.external_ids.tvdb_id);
		expect(item.seasons?.length).toBeGreaterThan(0);
	});

	it('gives a film its TMDB id and no seasons', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({
			movie_results: [{ id: 603, release_date: '1999-03-30' }],
		});

		const item = await resolveWanted(
			row({ kind: 'movie', imdbId: 'tt0133093', title: 'The Matrix' })
		);

		expect(item).toMatchObject({ kind: 'movie', imdb: 'tt0133093', tmdb: 603, year: 1999 });
		expect(item.seasons).toBeUndefined();
		expect(cache.getTmdbTvInfo).not.toHaveBeenCalled();
	});

	// Absent seasons mean "not known this time", which zurg must not read as
	// "nothing aired" and settle the show on.
	it('leaves seasons out, not empty, when TMDB cannot be asked', async () => {
		cache.searchTmdbByImdb.mockRejectedValue(new Error('TMDB down'));

		const item = await resolveWanted(row());

		expect(item).toEqual({
			id: row().id,
			kind: 'show',
			title: '3rd Rock from the Sun',
			imdb: 'tt0115082',
		});
	});
});

// zurg read `aired` as midnight UTC, a day early for a US evening episode: The
// Simpsons' S38E06 aired on 2026-11-08 in New York and at 01:30 UTC the next day.
describe('airedAt', () => {
	const show = row({ imdbId: 'tt0096697', title: 'The Simpsons', seasons: [38] });
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T12:00:00Z') });
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: simpsons.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(simpsons);
		cache.getTvmazeShow.mockReset();
	});
	afterEach(() => vi.useRealTimers());

	it("is when TVmaze says the show's newest episode aired", async () => {
		cache.getTvmazeShow.mockResolvedValue(simpsonsTvmaze);
		const [season] = (await resolveWanted(show)).seasons!;
		expect(season).toMatchObject({ season: 38, aired: '2026-11-08' });
		expect(season.airedAt).toBe('2026-11-09T01:30:00.000Z');
		expect(cache.getTvmazeShow).toHaveBeenCalledWith('tt0096697');
	});

	it('is the start of the next UTC day when TVmaze does not know the episode', async () => {
		cache.getTvmazeShow.mockResolvedValue(null);
		const [season] = (await resolveWanted(show)).seasons!;
		expect(season.airedAt).toBe('2026-11-09T00:00:00.000Z');
	});

	// zurg's fast searches end 48 h after an airing, so an old one needs no TVmaze call.
	it('does not ask TVmaze about an episode aired weeks ago', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: thirdRock.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(thirdRock);
		const seasons = (await resolveWanted(row({ seasons: [5, 6] }))).seasons!;
		expect(seasons[1]).toMatchObject({
			aired: '2001-05-22',
			airedAt: '2001-05-23T00:00:00.000Z',
		});
		expect(seasons[0]).not.toHaveProperty('airedAt');
		expect(cache.getTvmazeShow).not.toHaveBeenCalled();
	});
});

// Discord 1575376700290764830: TMDB keeps naming an episode next for hours after
// its day ends, and DMM's cache keeps that row for hours more. South Park's season 29
// stayed 1-5 on Wanted after S29E06 aired at 03:00 UTC on 2026-11-26, so zurg never
// searched for it; The Rings of Power's S03E07 and E08, out on 2026-11-24, were not
// asked for either.
describe('an episode TMDB still names next after it aired', () => {
	const southPark = row({ imdbId: 'tt0121955', title: 'South Park', seasons: [29] });
	const ringsOfPower = row({
		imdbId: 'tt7631058',
		title: 'The Lord of the Rings: The Rings of Power',
		seasons: [3],
	});
	const season = async (r: ReturnType<typeof row>, at: string) => {
		const [only] = (await resolveWanted(r, Date.parse(at))).seasons!;
		return only;
	};
	beforeEach(() => {
		cache.searchTmdbByImdb.mockReset();
		cache.getTmdbTvInfo.mockReset();
		cache.getTvmazeShow.mockReset();
		cache.getTmdbPassthrough.mockReset();
	});

	it('lists it once TVmaze says it went out, and dates it so zurg searches at once', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: southParkCached.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(southParkCached);
		cache.getTvmazeShow.mockResolvedValue(southParkTvmaze);
		cache.getTmdbPassthrough.mockResolvedValue(southParkSeason29);

		expect(await season(southPark, '2026-11-26T05:04:00Z')).toEqual({
			season: 29,
			episodes: [1, 2, 3, 4, 5, 6],
			aired: '2026-11-25',
			airedAt: '2026-11-26T03:00:00.000Z',
		});
		expect(cache.getTmdbPassthrough).toHaveBeenCalledWith('tv/2190/season/29', {});
	});

	it('leaves it off until it goes out', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: southParkCached.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(southParkCached);
		cache.getTvmazeShow.mockResolvedValue(southParkTvmaze);
		cache.getTmdbPassthrough.mockResolvedValue(southParkSeason29);

		const before = await season(southPark, '2026-11-26T02:59:00Z');
		expect(before.episodes).toEqual([1, 2, 3, 4, 5]);
		expect(before.airing).toBe(true);
		// a week ahead of its date, TVmaze and the season list are not asked
		await season(southPark, '2026-11-18T12:00:00Z');
		expect(cache.getTvmazeShow).toHaveBeenCalledTimes(1);
		expect(cache.getTmdbPassthrough).not.toHaveBeenCalled();
	});

	it('lists the episodes that went out with it, which the season list dates', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: ringsOfPowerCached.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(ringsOfPowerCached);
		cache.getTvmazeShow.mockResolvedValue(null);
		cache.getTmdbPassthrough.mockResolvedValue(ringsOfPowerSeason3);

		const caught = await season(ringsOfPower, '2026-11-26T05:04:00Z');
		expect(caught.episodes).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
		expect(caught.airing).toBeUndefined();
	});

	// Fresh from TMDB at 21:57 UTC on 2026-11-30, S08E21 was still next, fifteen hours
	// after it went out in Australia.
	it('reads a fresh TMDB answer the same way', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: loveIsland.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(loveIsland);
		cache.getTvmazeShow.mockResolvedValue(loveIslandTvmaze);
		cache.getTmdbPassthrough.mockResolvedValue(loveIslandSeason8);
		const show = row({ imdbId: 'tt8467296', title: 'Love Island Australia', seasons: [8] });

		const caught = await season(show, '2026-11-30T21:57:00Z');
		expect(caught.episodes.at(-1)).toBe(21);
		expect(caught).toMatchObject({
			airing: true,
			aired: '2026-11-30',
			airedAt: '2026-11-30T07:00:00.000Z',
		});
		expect((await season(show, '2026-11-30T06:59:00Z')).episodes.at(-1)).toBe(20);
	});

	it('lists at least the one TMDB names when the season list cannot be read', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: ringsOfPowerCached.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(ringsOfPowerCached);
		cache.getTvmazeShow.mockResolvedValue(null);
		cache.getTmdbPassthrough.mockRejectedValue(new Error('TMDB down'));

		const caught = await season(ringsOfPower, '2026-11-26T05:04:00Z');
		expect(caught.episodes).toEqual([1, 2, 3, 4, 5, 6, 7]);
		expect(caught).toMatchObject({ airing: true, aired: '2026-11-25' });
	});
});

// zurg reads the whole list every minute; an imported Radarr list of 1,273
// titles took 28 to 53 s a poll on 2026-10-25, against zurg's 60 s timeout.
describe('resolveWantedReused', () => {
	beforeEach(() => {
		cache.searchTmdbByImdb.mockReset();
		cache.getTmdbTvInfo.mockReset();
		cache.getTmdbMovieInfo.mockReset();
		cache.getTmdbMovieInfo.mockResolvedValue({ title: 'x' });
	});

	it('asks the metadata cache once for every poll inside half an hour', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({
			movie_results: [{ id: 603, release_date: '1999-03-31' }],
		});
		const film = row({ imdbId: 'tt0133093', kind: 'movie', title: 'The Matrix' });
		const first = await resolveWantedReused(film, 0);
		const again = await resolveWantedReused({ ...film, id: 'another-sponsor' }, 29 * 60_000);
		expect(cache.searchTmdbByImdb).toHaveBeenCalledTimes(1);
		expect(again).toEqual({ ...first, id: 'another-sponsor' });
		await resolveWantedReused(film, 31 * 60_000);
		expect(cache.searchTmdbByImdb).toHaveBeenCalledTimes(2);
	});

	// The answers are shared by every sponsor wanting the show: one wanting it whole
	// must not hand another the seasons that one left out.
	it('keeps a show with seasons left out apart from the same show wanted whole', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: simpsons.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(simpsons);
		cache.getTvmazeShow.mockResolvedValue(simpsonsTvmaze);
		const whole = row({ imdbId: 'tt0096697', title: 'The Simpsons' });
		expect((await resolveWantedReused(whole, 0)).seasons?.[0].season).toBe(1);
		const from9 = { ...whole, id: 'another-sponsor', except: [1, 2, 3, 4, 5, 6, 7, 8] };
		expect((await resolveWantedReused(from9, 1)).seasons?.[0].season).toBe(9);
	});

	it('does not keep an answer TMDB could not give', async () => {
		cache.searchTmdbByImdb.mockRejectedValueOnce(new Error('down'));
		cache.searchTmdbByImdb.mockResolvedValue({ movie_results: [{ id: 680 }] });
		const film = row({ imdbId: 'tt0110912', kind: 'movie', title: 'Pulp Fiction' });
		expect((await resolveWantedReused(film, 0)).tmdb).toBeUndefined();
		expect((await resolveWantedReused(film, 1)).tmdb).toBe(680);
	});
});

describe('seasonsTmdbLacks', () => {
	beforeEach(() => {
		cache.searchTmdbByImdb.mockReset();
		cache.getTmdbTvInfo.mockReset();
		cache.getTmdbMovieInfo.mockReset();
		cache.getTmdbMovieInfo.mockResolvedValue({ title: 'x' });
	});

	it('names the Sonarr seasons TMDB has nothing aired in', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ tv_results: [{ id: thirdRock.id }] });
		cache.getTmdbTvInfo.mockResolvedValue(thirdRock);
		await expect(
			seasonsTmdbLacks([
				{ imdbId: 'tt0115082', title: '3rd Rock from the Sun', seasons: [6, 7, 8] },
			])
		).resolves.toEqual([{ title: '3rd Rock from the Sun', seasons: [7, 8] }]);
	});

	it('leaves out a show TMDB could not be asked about', async () => {
		cache.searchTmdbByImdb.mockRejectedValue(new Error('down'));
		await expect(
			seasonsTmdbLacks([{ imdbId: 'tt9999999', title: 'Unknown', seasons: [1] }])
		).resolves.toEqual([]);
	});
});

// DrunkenSlug files Przesluchanie (1982) under An Affair (1982, tt0186488), and
// zurg fetched it on 2026-10-25: the year agrees, only the titles tell them apart.
describe('film titles', () => {
	beforeEach(() => {
		cache.searchTmdbByImdb.mockReset();
		cache.getTmdbMovieInfo.mockReset();
	});

	it('sends every title TMDB knows a film by', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({
			movie_results: [{ id: anAffair.id, release_date: anAffair.release_date }],
		});
		cache.getTmdbMovieInfo.mockResolvedValue(anAffair);
		const item = await resolveWanted(
			row({ imdbId: 'tt0186488', kind: 'movie', title: 'An Affair' })
		);
		expect(item.titles).toContain('Relasyon');
		expect(item.titles?.[0]).toBe('An Affair');
		expect(cache.getTmdbMovieInfo).toHaveBeenCalledWith(
			253822,
			'alternative_titles,translations,release_dates'
		);
	});

	it('sends the day a film first came out at home, never its cinema date', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({
			movie_results: [{ id: mallari.id, release_date: mallari.release_date }],
		});
		cache.getTmdbMovieInfo.mockResolvedValue(mallari);
		const item = await resolveWanted(
			row({ imdbId: 'tt29544868', kind: 'movie', title: 'Mallari' })
		);
		// In Philippine cinemas 2023-12-25, on Netflix US and in the UK 2024-06-20.
		expect(item.released).toBe('2024-06-20');
		// A full film is told from a clip by its length (zurg's YouTube fallback).
		expect(item.runtime).toBe(130);
		expect(item.year).toBe(2023);
		// TMDB knows only cinema dates for these, so nothing is sent.
		expect(homeRelease(mala)).toBeUndefined();
		expect(homeRelease(frozenIII)).toBeUndefined();
		expect(homeRelease({})).toBeUndefined();
	});

	it('lists alternatives and translations once each', () => {
		const titles = filmTitles(lesMiserables);
		expect(titles).toContain('Les Misérables');
		expect(titles).toContain('Le Mis');
		expect(titles).toContain('Os Miseráveis');
		expect(new Set(titles).size).toBe(titles.length);
	});

	it('leaves titles out, and does not keep the answer, when TMDB fails', async () => {
		cache.searchTmdbByImdb.mockResolvedValue({ movie_results: [{ id: anAffair.id }] });
		cache.getTmdbMovieInfo.mockRejectedValueOnce(new Error('down'));
		cache.getTmdbMovieInfo.mockResolvedValue(anAffair);
		const film = row({ imdbId: 'tt0186488', kind: 'movie', title: 'An Affair' });
		expect((await resolveWantedReused(film, 0)).titles).toBeUndefined();
		expect((await resolveWantedReused(film, 1)).titles).toContain('Relasyon');
	});
});
