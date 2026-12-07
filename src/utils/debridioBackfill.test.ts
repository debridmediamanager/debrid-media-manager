import misfiled from '@/test/fixtures/debridio/misfiled-pages-2026-10-06.json';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	backfillFromDebridioNow,
	refreshDebridioAvailabilityInBackground,
} from './debridioBackfill';

const {
	keyExistsMock,
	saveScrapedResultsMock,
	markAsDoneMock,
	saveScrapedTrueResultsMock,
	saveInstantAvailabilityMock,
	saveInstantAvailabilityAdMock,
	fittingReleasesMock,
	getDebridioRefreshedAtMock,
	markDebridioRefreshedMock,
	enabledMock,
	providersMock,
	scrapeMovieMock,
	scrapeSeasonMock,
	cinemetaMock,
	titleTypeMock,
	addonMovieMock,
	addonSeasonMock,
} = vi.hoisted(() => ({
	keyExistsMock: vi.fn(),
	saveScrapedResultsMock: vi.fn(),
	markAsDoneMock: vi.fn(),
	saveScrapedTrueResultsMock: vi.fn(),
	saveInstantAvailabilityMock: vi.fn(),
	saveInstantAvailabilityAdMock: vi.fn(),
	fittingReleasesMock: vi.fn(),
	getDebridioRefreshedAtMock: vi.fn(),
	markDebridioRefreshedMock: vi.fn(),
	enabledMock: vi.fn(),
	providersMock: vi.fn(),
	scrapeMovieMock: vi.fn(),
	scrapeSeasonMock: vi.fn(),
	cinemetaMock: vi.fn(),
	titleTypeMock: vi.fn(),
	addonMovieMock: vi.fn(),
	addonSeasonMock: vi.fn(),
}));

vi.mock('@/services/repository', () => ({
	repository: {
		keyExists: keyExistsMock,
		saveScrapedResults: saveScrapedResultsMock,
		markAsDone: markAsDoneMock,
		saveScrapedTrueResults: saveScrapedTrueResultsMock,
		saveInstantAvailability: saveInstantAvailabilityMock,
		saveInstantAvailabilityAd: saveInstantAvailabilityAdMock,
		getDebridioRefreshedAt: getDebridioRefreshedAtMock,
		markDebridioRefreshed: markDebridioRefreshedMock,
		getImdbTitleType: titleTypeMock,
		fittingReleases: fittingReleasesMock,
	},
}));

// What imdb_title_basics says each id used in these tests is.
const TITLE_TYPES: Record<string, string> = {
	tt0111161: 'movie',
	tt0903747: 'tvSeries',
	...Object.fromEntries(misfiled.pages.map((page) => [page.imdbId, page.titleType])),
};

vi.mock('@/services/debridio', () => ({
	isDebridioEnabled: enabledMock,
	configuredDebridioProviders: providersMock,
	scrapeDebridioMovie: scrapeMovieMock,
	scrapeDebridioSeason: scrapeSeasonMock,
}));

vi.mock('@/services/stremioAddons', () => ({
	STREMIO_ADDON_NAMES: ['torrentio', 'peerflix'],
	scrapeAddonMovie: addonMovieMock,
	scrapeAddonSeason: addonSeasonMock,
}));

vi.mock('@/services/metadataCache', () => ({
	getMetadataCache: () => ({ getCinemetaSeries: cinemetaMock }),
}));

const MOVIE_TARGET = { imdbId: 'tt0111161', key: 'movie:tt0111161', kind: 'movie' } as const;
const SEASON_TARGET = {
	imdbId: 'tt0903747',
	key: 'tv:tt0903747:1',
	kind: 'series',
	season: 1,
} as const;

const SCRAPE = {
	torrents: [{ title: 'Some.Release.1080p', fileSize: 2048, hash: 'a'.repeat(40) }],
	available: [{ hash: 'a'.repeat(40), filename: 'Some.Release.1080p.mkv', bytes: 2147483648 }],
};

const EMPTY = { torrents: [], available: [] };

const AD_SCRAPE = {
	torrents: [
		{ title: 'Some.Release.1080p', fileSize: 2048, hash: 'a'.repeat(40) },
		{ title: 'AD.Only.Release.2160p', fileSize: 4096, hash: 'b'.repeat(40) },
	],
	available: [{ hash: 'b'.repeat(40), filename: 'AD.Only.Release.2160p.mkv', bytes: 4294967296 }],
};

describe('backfillFromDebridioNow', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		enabledMock.mockReturnValue(true);
		// every row fits unless a test says otherwise
		fittingReleasesMock.mockImplementation(async (_imdbId: string, rows: unknown[]) => rows);
		providersMock.mockReturnValue(['realdebrid']);
		scrapeMovieMock.mockReset();
		scrapeSeasonMock.mockReset();
		keyExistsMock.mockResolvedValue(false);
		saveScrapedResultsMock.mockResolvedValue(undefined);
		markAsDoneMock.mockResolvedValue(undefined);
		saveInstantAvailabilityMock.mockResolvedValue(1);
		saveInstantAvailabilityAdMock.mockResolvedValue(1);
		getDebridioRefreshedAtMock.mockResolvedValue(null);
		markDebridioRefreshedMock.mockResolvedValue(undefined);
		titleTypeMock.mockImplementation(async (id: string) => TITLE_TYPES[id] ?? null);
		addonMovieMock.mockReset().mockResolvedValue(EMPTY);
		addonSeasonMock.mockReset().mockResolvedValue(EMPTY);
	});

	// Production runs without debridio: the addons alone fill an empty page.
	it('fills the page from Torrentio and Peerflix when debridio is not configured', async () => {
		enabledMock.mockReturnValue(false);
		providersMock.mockReturnValue([]);
		addonMovieMock.mockImplementation(async (_id: string, addon: string) =>
			addon === 'torrentio' ? SCRAPE : AD_SCRAPE
		);

		const torrents = await backfillFromDebridioNow(MOVIE_TARGET);

		expect(scrapeMovieMock).not.toHaveBeenCalled();
		expect(addonMovieMock.mock.calls).toEqual([
			['tt0111161', 'torrentio'],
			['tt0111161', 'peerflix'],
		]);
		expect(torrents.map((t) => t.hash)).toEqual(['a'.repeat(40), 'b'.repeat(40)]);
		expect(saveScrapedTrueResultsMock).toHaveBeenCalledWith('movie:tt0111161', torrents, true);
		// Both addons' [RD+] marks are Real-Debrid's; none are AllDebrid's.
		expect(saveInstantAvailabilityMock).toHaveBeenCalledWith('tt0111161', [
			...SCRAPE.available,
			...AD_SCRAPE.available,
		]);
		expect(saveInstantAvailabilityAdMock).not.toHaveBeenCalled();
		expect(markDebridioRefreshedMock).toHaveBeenCalledWith('movie:tt0111161');
	});

	it('asks the addons for every episode of a season, as it asks debridio', async () => {
		enabledMock.mockReturnValue(false);
		providersMock.mockReturnValue([]);
		cinemetaMock.mockResolvedValue({
			meta: { videos: [1, 2, 3].map((episode) => ({ season: 1, episode })) },
		});

		await backfillFromDebridioNow(SEASON_TARGET);

		expect(addonSeasonMock).toHaveBeenCalledWith('tt0903747', 1, [1, 2, 3], 'torrentio');
		expect(addonSeasonMock).toHaveBeenCalledWith('tt0903747', 1, [1, 2, 3], 'peerflix');
	});

	it('steps aside when another scrape of this title is in flight', async () => {
		keyExistsMock.mockResolvedValue(true);

		expect(await backfillFromDebridioNow(MOVIE_TARGET)).toEqual([]);
		expect(scrapeMovieMock).not.toHaveBeenCalled();
		expect(markAsDoneMock).not.toHaveBeenCalled();
	});

	it('does not re-scrape a key tombstoned inside the ttl', async () => {
		getDebridioRefreshedAtMock.mockResolvedValue(new Date());

		expect(await backfillFromDebridioNow(MOVIE_TARGET)).toEqual([]);
		expect(scrapeMovieMock).not.toHaveBeenCalled();
		expect(keyExistsMock).not.toHaveBeenCalled();
	});

	it('scrapes, persists torrents and availability, and cleans the processing key', async () => {
		scrapeMovieMock.mockResolvedValue(SCRAPE);

		const results = await backfillFromDebridioNow(MOVIE_TARGET);

		expect(results).toEqual(SCRAPE.torrents);
		expect(keyExistsMock).toHaveBeenCalledWith('processing:tt0111161');
		expect(saveScrapedResultsMock).toHaveBeenCalledWith('processing:tt0111161', []);
		expect(saveScrapedTrueResultsMock).toHaveBeenCalledWith(
			'movie:tt0111161',
			SCRAPE.torrents,
			true
		);
		expect(saveInstantAvailabilityMock).toHaveBeenCalledWith('tt0111161', SCRAPE.available);
		expect(markDebridioRefreshedMock).toHaveBeenCalledWith('movie:tt0111161');
		expect(markAsDoneMock).toHaveBeenCalledWith('tt0111161');
	});

	it('fans a season out over the episodes cinemeta reports', async () => {
		cinemetaMock.mockResolvedValue({
			meta: {
				videos: [
					{ season: 1, episode: 2 },
					{ season: 1, episode: 7 },
					{ season: 2, episode: 1 },
				],
			},
		});
		scrapeSeasonMock.mockResolvedValue(SCRAPE);

		await backfillFromDebridioNow(SEASON_TARGET);

		expect(scrapeSeasonMock).toHaveBeenCalledWith('tt0903747', 1, [2, 7], 'realdebrid');
		expect(saveInstantAvailabilityMock).toHaveBeenCalledWith('tt0903747', SCRAPE.available);
	});

	it('falls back to episodes 1-12 when cinemeta fails', async () => {
		cinemetaMock.mockRejectedValue(new Error('cinemeta down'));
		scrapeSeasonMock.mockResolvedValue(SCRAPE);

		await backfillFromDebridioNow(SEASON_TARGET);

		const episodes = scrapeSeasonMock.mock.calls[0][2];
		expect(episodes).toHaveLength(12);
		expect(episodes[0]).toBe(1);
		expect(episodes[11]).toBe(12);
	});

	it('clears the processing key and returns [] when the scrape fails', async () => {
		scrapeMovieMock.mockRejectedValue(new Error('debridio responded 500'));

		expect(await backfillFromDebridioNow(MOVIE_TARGET)).toEqual([]);
		expect(markAsDoneMock).toHaveBeenCalledWith('tt0111161');
		expect(saveScrapedTrueResultsMock).not.toHaveBeenCalled();
	});

	it('skips persistence entirely for a title debridio does not know', async () => {
		scrapeMovieMock.mockResolvedValue({ torrents: [], available: [] });

		expect(await backfillFromDebridioNow(MOVIE_TARGET)).toEqual([]);
		expect(saveScrapedTrueResultsMock).not.toHaveBeenCalled();
		expect(saveInstantAvailabilityMock).not.toHaveBeenCalled();
	});

	it('splits availability by provider and dedupes shared torrents across both', async () => {
		providersMock.mockReturnValue(['realdebrid', 'alldebrid']);
		scrapeMovieMock.mockImplementation(async (_imdbId: string, provider: string) =>
			provider === 'alldebrid' ? AD_SCRAPE : SCRAPE
		);

		const results = await backfillFromDebridioNow(MOVIE_TARGET);

		expect(results).toHaveLength(2);
		expect(saveScrapedTrueResultsMock).toHaveBeenCalledWith(
			'movie:tt0111161',
			expect.arrayContaining([
				expect.objectContaining({ hash: 'a'.repeat(40) }),
				expect.objectContaining({ hash: 'b'.repeat(40) }),
			]),
			true
		);
		expect(saveInstantAvailabilityMock).toHaveBeenCalledWith('tt0111161', SCRAPE.available);
		expect(saveInstantAvailabilityAdMock).toHaveBeenCalledWith(
			'tt0111161',
			AD_SCRAPE.available
		);
	});

	// A Debridio marker becomes the release's first title and every later real record keeps it,
	// so a release that is another title's never goes in (`misfiledReleases.fittingReleases`).
	it("leaves out the availability rows that are another title's", async () => {
		providersMock.mockReturnValue(['realdebrid', 'alldebrid']);
		scrapeMovieMock.mockImplementation(async (_imdbId: string, provider: string) =>
			provider === 'alldebrid' ? AD_SCRAPE : SCRAPE
		);
		fittingReleasesMock.mockImplementation(async (_imdbId: string, rows: { hash: string }[]) =>
			rows.filter((row) => row.hash !== 'a'.repeat(40))
		);

		await backfillFromDebridioNow(MOVIE_TARGET);

		expect(fittingReleasesMock).toHaveBeenCalledWith('tt0111161', SCRAPE.available);
		const saved = saveInstantAvailabilityMock.mock.calls.flatMap(([, rows]) => rows);
		expect(saved.map((row: { hash: string }) => row.hash)).not.toContain('a'.repeat(40));
	});

	it('persists the healthy provider and still tombstones when only alldebrid fails', async () => {
		providersMock.mockReturnValue(['realdebrid', 'alldebrid']);
		scrapeMovieMock.mockImplementation(async (_imdbId: string, provider: string) => {
			if (provider === 'alldebrid') throw new Error('The auth apikey is invalid');
			return SCRAPE;
		});

		const results = await backfillFromDebridioNow(MOVIE_TARGET);

		expect(results).toEqual(SCRAPE.torrents);
		expect(saveInstantAvailabilityMock).toHaveBeenCalledWith('tt0111161', SCRAPE.available);
		expect(saveInstantAvailabilityAdMock).not.toHaveBeenCalled();
		expect(markDebridioRefreshedMock).toHaveBeenCalledWith('movie:tt0111161');
	});

	it('fails without tombstoning when every source fails', async () => {
		providersMock.mockReturnValue(['realdebrid', 'alldebrid']);
		scrapeMovieMock.mockRejectedValue(new Error('(upstream_error) bad_token'));
		addonMovieMock.mockRejectedValue(new Error('torrentio.strem.fun responded 403'));

		expect(await backfillFromDebridioNow(MOVIE_TARGET)).toEqual([]);
		expect(markDebridioRefreshedMock).not.toHaveBeenCalled();
		expect(markAsDoneMock).toHaveBeenCalledWith('tt0111161');
	});
});

describe('refreshDebridioAvailabilityInBackground', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		enabledMock.mockReturnValue(true);
		providersMock.mockReturnValue(['realdebrid']);
		getDebridioRefreshedAtMock.mockResolvedValue(null);
		markDebridioRefreshedMock.mockResolvedValue(undefined);
		scrapeMovieMock.mockResolvedValue(SCRAPE);
		saveInstantAvailabilityMock.mockResolvedValue(1);
		saveInstantAvailabilityAdMock.mockResolvedValue(1);
	});

	it('does nothing while disabled', async () => {
		enabledMock.mockReturnValue(false);

		await refreshDebridioAvailabilityInBackground(MOVIE_TARGET);

		expect(getDebridioRefreshedAtMock).not.toHaveBeenCalled();
	});

	it('skips a key refreshed inside the ttl', async () => {
		getDebridioRefreshedAtMock.mockResolvedValue(new Date());

		await refreshDebridioAvailabilityInBackground(MOVIE_TARGET);

		expect(scrapeMovieMock).not.toHaveBeenCalled();
		expect(markDebridioRefreshedMock).not.toHaveBeenCalled();
	});

	it('refreshes and re-arms the ttl when the last refresh is older', async () => {
		getDebridioRefreshedAtMock.mockResolvedValue(new Date('2026-01-01'));

		await refreshDebridioAvailabilityInBackground(MOVIE_TARGET);

		expect(scrapeMovieMock).toHaveBeenCalledWith('tt0111161', 'realdebrid');
		expect(saveInstantAvailabilityMock).toHaveBeenCalledWith('tt0111161', SCRAPE.available);
		expect(markDebridioRefreshedMock).toHaveBeenCalledWith('movie:tt0111161');
	});

	// A page the library already has results for never reaches the addons.
	it('never asks the addons', async () => {
		getDebridioRefreshedAtMock.mockResolvedValue(new Date('2026-01-01'));

		await refreshDebridioAvailabilityInBackground(MOVIE_TARGET);

		expect(scrapeMovieMock).toHaveBeenCalled();
		expect(addonMovieMock).not.toHaveBeenCalled();
	});

	it('does not re-arm the ttl when the scrape fails', async () => {
		getDebridioRefreshedAtMock.mockResolvedValue(new Date('2026-01-01'));
		scrapeMovieMock.mockRejectedValue(new Error('boom'));

		await refreshDebridioAvailabilityInBackground(MOVIE_TARGET);

		expect(markDebridioRefreshedMock).not.toHaveBeenCalled();
	});

	it('swallows failures without rejecting', async () => {
		scrapeMovieMock.mockRejectedValue(new Error('boom'));

		await expect(
			refreshDebridioAvailabilityInBackground(MOVIE_TARGET)
		).resolves.toBeUndefined();
	});
});

// Card 229. The tv: and movie: routes backfilled whatever id the page asked
// about, and Debridio answered a series question about a film, or a movie
// question about a series, with some other title's releases. The backfill
// stored them in ScrapedTrue under the key it was asked about, where every
// later visitor saw them. These are real pages it wrote, served back as
// Debridio's answer.
describe('Debridio backfill keeps to the kind of title IMDb says the id is', () => {
	const asTarget = (page: (typeof misfiled.pages)[number]) =>
		page.kind === 'movie'
			? ({ imdbId: page.imdbId, key: page.key, kind: 'movie' } as const)
			: ({
					imdbId: page.imdbId,
					key: page.key,
					kind: 'series',
					season: page.season,
				} as const);

	const answerWith = (page: (typeof misfiled.pages)[number]) => {
		const answer = { torrents: page.torrents, available: [] };
		scrapeMovieMock.mockResolvedValue(answer);
		scrapeSeasonMock.mockResolvedValue(answer);
	};

	beforeEach(() => {
		vi.clearAllMocks();
		enabledMock.mockReturnValue(true);
		providersMock.mockReturnValue(['realdebrid']);
		keyExistsMock.mockResolvedValue(false);
		saveScrapedResultsMock.mockResolvedValue(undefined);
		saveScrapedTrueResultsMock.mockResolvedValue(undefined);
		markAsDoneMock.mockResolvedValue(undefined);
		getDebridioRefreshedAtMock.mockResolvedValue(null);
		markDebridioRefreshedMock.mockResolvedValue(undefined);
		cinemetaMock.mockResolvedValue({ meta: { videos: [] } });
		titleTypeMock.mockImplementation(async (id: string) => TITLE_TYPES[id] ?? null);
	});

	it.each(misfiled.pages.map((page) => [page.key, page.titleType, page] as const))(
		'does not fill %s, a %s, on first view',
		async (_key, _type, page) => {
			answerWith(page);

			expect(await backfillFromDebridioNow(asTarget(page))).toEqual([]);
			expect(saveScrapedTrueResultsMock).not.toHaveBeenCalled();
			expect(scrapeMovieMock).not.toHaveBeenCalled();
			expect(scrapeSeasonMock).not.toHaveBeenCalled();
		}
	);

	it.each(misfiled.pages.map((page) => [page.key, page.titleType, page] as const))(
		'does not refresh %s, a %s, in the background',
		async (_key, _type, page) => {
			answerWith(page);

			await refreshDebridioAvailabilityInBackground(asTarget(page));
			expect(saveScrapedTrueResultsMock).not.toHaveBeenCalled();
			expect(scrapeMovieMock).not.toHaveBeenCalled();
			expect(scrapeSeasonMock).not.toHaveBeenCalled();
		}
	);

	it('still fills a series page for a series id', async () => {
		answerWith(misfiled.pages[0]);

		await backfillFromDebridioNow(SEASON_TARGET);

		expect(saveScrapedTrueResultsMock).toHaveBeenCalledWith(
			'tv:tt0903747:1',
			expect.any(Array),
			true
		);
	});

	// 266 ids the backfill ran for were newer than the IMDb dump; their pages
	// must not wait for the next import.
	it('still fills a page for an id the IMDb dump does not have yet', async () => {
		titleTypeMock.mockResolvedValue(null);
		answerWith(misfiled.pages[0]);

		await backfillFromDebridioNow({
			...SEASON_TARGET,
			imdbId: 'tt99999999',
			key: 'tv:tt99999999:1',
		});

		expect(saveScrapedTrueResultsMock).toHaveBeenCalledWith(
			'tv:tt99999999:1',
			expect.any(Array),
			true
		);
	});
});
