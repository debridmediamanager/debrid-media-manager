import { buildFranchiseIndex } from '@/services/anime/animeFranchise';
import type { FribbAnimeEntry } from '@/services/anime/animeMapping';
import { getMetadataCache } from '@/services/metadataCache';
import type { OnePaceCatalogue } from '@/services/onePace';
import onePaceList from '@/services/onePaceCatalogue.json';
import {
	cachedSources,
	namedPlacesFewer,
	placeReleases,
	readOnce,
	titled,
	type Identify,
	type PlacedRelease,
	type PlacementSources,
	type PlaceRequest,
} from '@/services/placement';
import onePaceFun from '@/test/fixtures/onepace/fun-releases-2026-11-09.json';
import absoluteGroupPastSeason from '@/test/fixtures/placement/absolute-group-past-season.json';
import accented from '@/test/fixtures/placement/accented-titles.json';
import animeCounted from '@/test/fixtures/placement/anime-counted-through-seasons.json';
import pastCour from '@/test/fixtures/placement/anime-past-cour.json';
import animeSpecialPastTmdb from '@/test/fixtures/placement/anime-special-past-tmdb.json';
import answers from '@/test/fixtures/placement/answers.json';
import arcCountParts from '@/test/fixtures/placement/arc-count-parts.json';
import arcTitles from '@/test/fixtures/placement/arc-numbered-titles.json';
import arcSpecials from '@/test/fixtures/placement/arc-specials-in-pack.json';
import articleShows from '@/test/fixtures/placement/article-shows.json';
import betweenTitled from '@/test/fixtures/placement/between-titled-files.json';
import bleachSlots from '@/test/fixtures/placement/bleach-series-slots.json';
import bracketedNumber from '@/test/fixtures/placement/bracketed-number.json';
import bracketedNxm from '@/test/fixtures/placement/bracketed-nxm.json';
import bracketed from '@/test/fixtures/placement/bracketed-titles.json';
import christmas from '@/test/fixtures/placement/christmas-in-a-season.json';
import cjkSeasons from '@/test/fixtures/placement/cjk-season-titles.json';
import datedSerial from '@/test/fixtures/placement/dated-serial-in-pack.json';
import datedTitleYear from '@/test/fixtures/placement/dated-title-year.json';
import directorsCuts from '@/test/fixtures/placement/directors-cut-primes.json';
import dubStudio from '@/test/fixtures/placement/dub-studio-season.json';
import duckTalesJoined from '@/test/fixtures/placement/ducktales-joined-pair.json';
import e00Parts from '@/test/fixtures/placement/e00-parts-in-parentheses.json';
import e00Pilot from '@/test/fixtures/placement/e00-pilot.json';
import entryNamedByFile from '@/test/fixtures/placement/entry-named-by-file.json';
import episodeCopies from '@/test/fixtures/placement/episode-copies-in-one-release.json';
import episodeIdsBeside from '@/test/fixtures/placement/episode-ids-beside-tmdb.json';
import tokensOtherwise from '@/test/fixtures/placement/episode-tokens-written-otherwise.json';
import betweenPairs from '@/test/fixtures/placement/episodes-between-aligned-pairs.json';
import episodesSentFilmIds from '@/test/fixtures/placement/episodes-sent-film-ids.json';
import extrasNamedSo from '@/test/fixtures/placement/extras-folders-named-so.json';
import fairyTail from '@/test/fixtures/placement/fairy-tail-ovas.json';
import fileTokens from '@/test/fixtures/placement/file-tokens-run-in-or-padded.json';
import filmNumbered from '@/test/fixtures/placement/film-numbered-specials.json';
import filmsBeforeShows from '@/test/fixtures/placement/films-before-shows.json';
import filmsByTitle from '@/test/fixtures/placement/films-by-title.json';
import filmsInShows from '@/test/fixtures/placement/films-in-show-releases.json';
import filmsNamedApart from '@/test/fixtures/placement/films-named-apart.json';
import filmsByIdInFile from '@/test/fixtures/placement/films-named-by-id-in-file.json';
import filmsOfEpisodes from '@/test/fixtures/placement/films-of-imdb-episodes.json';
import filmsOfSentEpisodeIds from '@/test/fixtures/placement/films-of-sent-episode-ids.json';
import filmsTitledApart from '@/test/fixtures/placement/films-titled-apart.json';
import filmsBeforeColons from '@/test/fixtures/placement/films-titled-before-a-colon.json';
import filmsTitledByShow from '@/test/fixtures/placement/films-titled-by-show.json';
import firefly from '@/test/fixtures/placement/firefly-1437.json';
import giftSeoul from '@/test/fixtures/placement/gift-seoul-busters.json';
import gluedSegments from '@/test/fixtures/placement/glued-segment-titles.json';
import gumballShort from '@/test/fixtures/placement/gumball-short-segment.json';
import heartTitle from '@/test/fixtures/placement/heart-in-title.json';
import spelled from '@/test/fixtures/placement/identifier-titles-spelled.json';
import imdbSeriesSplit from '@/test/fixtures/placement/imdb-series-split-on-tmdb.json';
import imdbSeriesByEpisodes from '@/test/fixtures/placement/imdb-series-tmdb-finds-by-episodes.json';
import imdbSeries from '@/test/fixtures/placement/imdb-series.json';
import kitchenNightmares from '@/test/fixtures/placement/kitchen-nightmares-tvdb.json';
import lost from '@/test/fixtures/placement/lost-tvdb-order.json';
import namesakes from '@/test/fixtures/placement/miniseries-namesake-films.json';
import miraculousOrder from '@/test/fixtures/placement/miraculous-production-order.json';
import misspelledSwapped from '@/test/fixtures/placement/misspelled-titles-swapped.json';
import monogatariSpecials from '@/test/fixtures/placement/monogatari-specials-and-halves.json';
import multiBeforeTags from '@/test/fixtures/placement/multi-before-tags.json';
import mythbusters from '@/test/fixtures/placement/mythbusters-year-titles.json';
import numberedAlike from '@/test/fixtures/placement/numbered-alike-copies.json';
import numberedRepack from '@/test/fixtures/placement/numbered-repack-tag.json';
import numbersRestated from '@/test/fixtures/placement/numbers-restated-in-title.json';
import office from '@/test/fixtures/placement/office-tvdb-order.json';
import oneSeasonComplete from '@/test/fixtures/placement/one-season-complete.json';
import otherShows from '@/test/fixtures/placement/other-show-files.json';
import filmsInParts from '@/test/fixtures/placement/pack-season-of-films-in-parts.json';
import packSeasonsSized from '@/test/fixtures/placement/pack-seasons-sized-as-tmdb.json';
import packsOfFilms from '@/test/fixtures/placement/packs-of-films.json';
import packsOfOneName from '@/test/fixtures/placement/packs-of-one-name.json';
import pairedPartList from '@/test/fixtures/placement/paired-codes-part-list.json';
import partFigures from '@/test/fixtures/placement/part-figures.json';
import partBeforeEpisode from '@/test/fixtures/placement/part-number-before-episode.json';
import partSpokenWrittenOut from '@/test/fixtures/placement/part-spoken-written-out.json';
import partTitlesSpoken from '@/test/fixtures/placement/part-titles-spoken.json';
import partsByNumber from '@/test/fixtures/placement/parts-by-number.json';
import partsInOwnSeason from '@/test/fixtures/placement/parts-in-own-season.json';
import partsNamedTogether from '@/test/fixtures/placement/parts-named-together.json';
import placeholders from '@/test/fixtures/placement/placeholder-titles.json';
import postedAs from '@/test/fixtures/placement/post-holding-another-show.json';
import qiNumberedSpecials from '@/test/fixtures/placement/qi-numbered-specials.json';
import releaseTags from '@/test/fixtures/placement/release-tags.json';
import cases from '@/test/fixtures/placement/releases.json';
import revival from '@/test/fixtures/placement/revival-seasons.json';
import fun1022 from '@/test/fixtures/placement/rex-fun-2026-10-22.json';
import fun1023 from '@/test/fixtures/placement/rex-fun-2026-10-23.json';
import fun1024 from '@/test/fixtures/placement/rex-fun-2026-10-24.json';
import fun1025 from '@/test/fixtures/placement/rex-fun-2026-10-25.json';
import fun1101 from '@/test/fixtures/placement/rex-fun-2026-11-01.json';
import romanTitles from '@/test/fixtures/placement/roman-numeral-titles.json';
import runByNumbersDoubles from '@/test/fixtures/placement/run-by-numbers-double-episodes.json';
import runByNumbersFinale from '@/test/fixtures/placement/run-by-numbers-generic-title.json';
import runByNumbersSegments from '@/test/fixtures/placement/run-by-numbers-segment-episodes.json';
import runTogether from '@/test/fixtures/placement/run-together-segments.json';
import runningCountSeasons from '@/test/fixtures/placement/running-count-seasons.json';
import runningBeforeTitle from '@/test/fixtures/placement/running-number-before-title.json';
import runningBeforeNumbered from '@/test/fixtures/placement/running-number-numbered-title.json';
import sBeforeNxm from '@/test/fixtures/placement/s-before-nxm.json';
import saga from '@/test/fixtures/placement/saga-titles.json';
import seasonHashFolders from '@/test/fixtures/placement/season-hash-folders.json';
import seasonHyphen from '@/test/fixtures/placement/season-hyphen-episode.json';
import seasonTwice from '@/test/fixtures/placement/season-listed-twice.json';
import seasonNamedAsShow from '@/test/fixtures/placement/season-named-as-show.json';
import seasonNamedInRelease from '@/test/fixtures/placement/season-named-in-release.json';
import seasonNumberFolders from '@/test/fixtures/placement/season-number-folders.json';
import seasonOvas from '@/test/fixtures/placement/season-ovas.json';
import seasonSubtitles from '@/test/fixtures/placement/season-subtitles.json';
import seasonZeroSpecials from '@/test/fixtures/placement/season-zero-specials.json';
import secondChanceTvdb from '@/test/fixtures/placement/second-chance-tvdb-name.json';
import secondTitleFewer from '@/test/fixtures/placement/second-title-places-fewer.json';
import segmentAbbreviations from '@/test/fixtures/placement/segment-abbreviations.json';
import segmentBeforeOwn from '@/test/fixtures/placement/segment-before-own-episode.json';
import segmentLetters from '@/test/fixtures/placement/segment-letters.json';
import segmentMarks from '@/test/fixtures/placement/segment-marks-in-titles.json';
import segmentOfEpisode from '@/test/fixtures/placement/segment-of-tmdb-episode.json';
import segmentRunAtNumber from '@/test/fixtures/placement/segment-run-at-own-number.json';
import segmentInitials from '@/test/fixtures/placement/segment-title-initials.json';
import segmentTitled from '@/test/fixtures/placement/segment-titled-tvdb-episodes.json';
import segmentTitles from '@/test/fixtures/placement/segment-titles.json';
import segmentsDaysApart from '@/test/fixtures/placement/segments-days-apart.json';
import joinedByAndSpelled from '@/test/fixtures/placement/segments-joined-by-and-spelled.json';
import joinedByAnd from '@/test/fixtures/placement/segments-joined-by-and.json';
import joinedByCommas from '@/test/fixtures/placement/segments-joined-by-commas.json';
import sequelNumeral from '@/test/fixtures/placement/sequel-numeral-in-pack.json';
import sequelsAndParts from '@/test/fixtures/placement/sequels-parts-and-untitled-seasons.json';
import serialPack from '@/test/fixtures/placement/serial-in-show-pack.json';
import sharedTitlePack from '@/test/fixtures/placement/shared-title-pack.json';
import shortFilmsSent from '@/test/fixtures/placement/short-films-sent-for-features.json';
import showNameFirst from '@/test/fixtures/placement/show-name-before-title.json';
import showNamedTitles from '@/test/fixtures/placement/show-named-titles.json';
import showPrefixedTitles from '@/test/fixtures/placement/show-prefixed-titles.json';
import showTitledLaterSeason from '@/test/fixtures/placement/show-titled-pack-later-season.json';
import showsByTitle from '@/test/fixtures/placement/shows-named-by-title.json';
import showsOfOneName from '@/test/fixtures/placement/shows-of-one-name.json';
import byRuntime from '@/test/fixtures/placement/shows-told-apart-by-runtime.json';
import siblingOtherwise from '@/test/fixtures/placement/sibling-named-otherwise.json';
import siblingShows from '@/test/fixtures/placement/sibling-shows.json';
import spanPastTitled from '@/test/fixtures/placement/span-past-titled-episode.json';
import spanishChapters from '@/test/fixtures/placement/spanish-chapter-numbers.json';
import specialsByTitle from '@/test/fixtures/placement/specials-by-title.json';
import spellingVariants from '@/test/fixtures/placement/spelling-variants.json';
import spinOffSpecials from '@/test/fixtures/placement/spin-off-specials.json';
import splitShowGenericTitles from '@/test/fixtures/placement/split-show-generic-titles.json';
import spyFamilyPart2 from '@/test/fixtures/placement/spy-family-part2-relative.json';
import subtitledSpecials from '@/test/fixtures/placement/subtitled-specials.json';
import tagWordsInTitles from '@/test/fixtures/placement/tag-words-in-titles.json';
import tagsBeforeTitles from '@/test/fixtures/placement/tags-before-titles.json';
import tbbtFarewell from '@/test/fixtures/placement/tbbt-farewell-past-both-lists.json';
import titleAfterCountLabel from '@/test/fixtures/placement/title-after-count-label.json';
import versioned from '@/test/fixtures/placement/title-before-version.json';
import titleChecks from '@/test/fixtures/placement/title-checks.json';
import titleEpisodes from '@/test/fixtures/placement/title-episode-numbers.json';
import titleNamesAnotherPart from '@/test/fixtures/placement/title-names-another-part.json';
import titleNumbers from '@/test/fixtures/placement/title-numbers.json';
import titleParts from '@/test/fixtures/placement/title-parts.json';
import gluedInAWord from '@/test/fixtures/placement/titles-glued-in-a-word.json';
import parenthesizedBeforeTags from '@/test/fixtures/placement/titles-in-parentheses.json';
import liveFind from '@/test/fixtures/placement/tmdb-find-tt14986406.json';
import topGear from '@/test/fixtures/placement/top-gear-tvdb-title.json';
import tvdbAlternateOrder from '@/test/fixtures/placement/tvdb-alternate-order.json';
import tvdbDvdOrder from '@/test/fixtures/placement/tvdb-dvd-order-past-anime-index.json';
import tvdbEnglishTitles from '@/test/fixtures/placement/tvdb-english-titles.json';
import tvdbHalvesByRuntime from '@/test/fixtures/placement/tvdb-halves-by-runtime.json';
import tvdbIdsDatedOtherwise from '@/test/fixtures/placement/tvdb-ids-dated-otherwise.json';
import tvdbLooseTitles from '@/test/fixtures/placement/tvdb-loose-titles.json';
import tvdbOnlyTitles from '@/test/fixtures/placement/tvdb-only-titles.json';
import tvdbPartsPastTmdb from '@/test/fixtures/placement/tvdb-parts-past-tmdb.json';
import tvdbRevivalSeasons from '@/test/fixtures/placement/tvdb-revival-seasons.json';
import tvdbSegments from '@/test/fixtures/placement/tvdb-segments.json';
import tvdbSpecialParts from '@/test/fixtures/placement/tvdb-special-in-parts.json';
import tvdbSplitBroadcast from '@/test/fixtures/placement/tvdb-split-broadcast.json';
import yearApart from '@/test/fixtures/placement/tvdb-title-a-year-apart.json';
import tvdbTitledHalves from '@/test/fixtures/placement/tvdb-titled-halves.json';
import tvdbTitlesApart from '@/test/fixtures/placement/tvdb-titles-dated-apart.json';
import tvdbTitlesTmdbLacks from '@/test/fixtures/placement/tvdb-titles-tmdb-lacks.json';
import tvdbWeekAfterSpecial from '@/test/fixtures/placement/tvdb-week-after-tmdb-special.json';
import twoPartRange from '@/test/fixtures/placement/two-part-title-range.json';
import unmarkedFirstParts from '@/test/fixtures/placement/unmarked-first-parts.json';
import unnumberedParts from '@/test/fixtures/placement/unnumbered-parts-and-ranges.json';
import wwe from '@/test/fixtures/placement/wwe-air-dates.json';
import wweNumbered from '@/test/fixtures/placement/wwe-raw-numbered-dates.json';
import yearInName from '@/test/fixtures/placement/year-in-show-name.json';
import { buildAnimeIndex, spelledAlike } from '@/utils/episodePlacement';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/metadataCache', () => ({ getMetadataCache: vi.fn() }));
vi.mock('@/utils/tmdbAuth', async (original) => ({
	...(await original<typeof import('@/utils/tmdbAuth')>()),
	getTmdbAuth: () => ({ headers: {}, apiKey: 'test' }),
}));

/**
 * Real releases (rex-fun's library on fun, 2026-10-16, and rex's hand-read anime cases) and
 * every answer placing them needed, recorded from production: TMDB through DMM's metadata
 * API, IMDb's episodes and the `Anime` titles from dmmdb, the Fribb dataset and manami's
 * synonyms. See src/test/fixtures/placement/README.md.
 */
const recorded = answers as any;
/** content-identifier's recorded answers for these names, as `PlacementSources.identifier` gives them. */
const answered = (r: any, names: string[]) =>
	new Map(names.flatMap((name) => (r.identifier?.[name] ? [[name, r.identifier[name]]] : [])));
const anime = buildAnimeIndex(
	buildFranchiseIndex(recorded.anime.fribb as FribbAnimeEntry[]),
	recorded.anime.titles
);
const sources: PlacementSources = {
	find: async (id) => recorded.find[id] ?? null,
	show: async (id) => recorded.show[id] ?? null,
	season: async (id, n) => recorded.season[`${id}/${n}`] ?? null,
	episodeGroups: async (id) => recorded.episodeGroups?.[id] ?? null,
	episodeGroup: async (id) => recorded.episodeGroup?.[id] ?? null,
	episodeShow: async (id) => recorded.episodeShow[id] ?? null,
	seasonEpisodes: async (show, n) =>
		new Map(
			Object.entries(recorded.seasonEpisodes[`${show}/${n}`] ?? {}).map(([e, t]) => [
				Number(e),
				t as string,
			])
		),
	anime: async () => anime,
	identifier: async (names) => answered(recorded, names),
	searchTv: async (query) => recorded.searchTv?.[query] ?? null,
	imdbSeries: async (id) => recorded.imdbSeries?.[id] ?? null,
};
const identify: Identify = async (list) => list.map(({ name }) => recorded.identify[name] ?? null);
/**
 * Each file's TVDB and IMDb episode ids (`episodeIdsLook`) are left out of the answers the cases below
 * recorded before them; `placeWithIds` keeps them.
 */
const withoutIds = (placed: Awaited<ReturnType<typeof placeReleases>>) => ({
	...placed,
	releases: placed.releases.map((release) => ({
		...release,
		files: release.files.map(
			({ tvdbEpisodeId: _t, imdbEpisodeId: _i, tvdbSeason: _s, tvdbEpisode: _e, ...file }) =>
				file
		),
	})),
});
const place = async (
	requests: PlaceRequest[],
	deadline = Infinity,
	from = sources,
	ask = identify
) => withoutIds(await placeReleases(requests, ask, from, deadline));
const placeWithIds = (requests: PlaceRequest[], from = sources) =>
	placeReleases(requests, identify, from, Infinity);

/** Sources answering what a fixture recorded, nothing else. */
const recordedSources = (r: any): PlacementSources => ({
	find: async (id) => r.find[id] ?? null,
	show: async (id) => r.show[id] ?? null,
	season: async (id, n) => r.season[`${id}/${n}`] ?? null,
	seasonTranslations: async (id, n) => r.seasonTranslations?.[`${id}/${n}`] ?? null,
	episodeGroups: async (id) => r.episodeGroups?.[id] ?? null,
	episodeGroup: async (id) => r.episodeGroup?.[id] ?? null,
	episodeShow: async (id) => r.episodeShow[id] ?? null,
	seasonEpisodes: async (show, n) =>
		new Map(
			Object.entries(r.seasonEpisodes[`${show}/${n}`] ?? {}).map(([e, t]) => [
				Number(e),
				t as string,
			])
		),
	anime: async () => anime,
	identifier: async (names) => answered(r, names),
	searchTv: async (query) => r.searchTv?.[query] ?? null,
	searchMovie: async (query, year) => r.searchMovie?.[`${query}|${year}`] ?? null,
	movie: async (id) => r.movie?.[id] ?? null,
	movieIds: async (id) => r.movieIds?.[id] ?? null,
	episodeIds: async (id, n, e) => r.episodeIds?.[`${id}/${n}/${e}`] ?? null,
	movieTitles: async (id) => r.movieTitles?.[id] ?? null,
	imdbSeries: async (id) => r.imdbSeries?.[id] ?? null,
	namesakeSeries: async (id) => r.namesakeSeries?.[id] ?? null,
	tvdbSeriesOf: async (id) =>
		r.tvdbSeriesOf?.[id]
			? (r.tvdbSeriesOf[id].data ?? []).map((row: any) => row.series.id)
			: null,
	tvdbNamesOf: async (id) =>
		r.tvdbSeriesOf?.[id]
			? (r.tvdbSeriesOf[id].data ?? []).map((row: any) => row.series.name)
			: null,
	tvdbEpisodes: async (id, order, language) =>
		r.tvdbEpisodes?.[[id, order, language].filter(Boolean).join('/')]?.data.episodes ?? null,
	findTvdb: async (id) => r.findTvdbEpisode?.[id] ?? r.findTvdbSeries?.[id] ?? null,
	searchTvdb: async (query, year) => r.searchTvdb?.[`${query}|${year}`] ?? null,
});

describe('a fansub cour counted from its own first episode (SPY x FAMILY Part 2, 2026-12-19)', () => {
	// fun's Erai-raws pack of SPY x FAMILY's second cour, `Part 2 - 01` to `- 13`, TMDB's S1E13-E25:
	// its `- 13`, past the cour's offset of 12, was read as the show's own 13th and sat on S1E13
	// beside `- 01`
	const data = spyFamilyPart2.answers;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from = { ...recordedSources(data), anime: async () => index };
	it('places every file thirteen on, the last on S1E25', async () => {
		const request = spyFamilyPart2.requests[0] as PlaceRequest;
		const {
			releases: [placed],
		} = await place([request], Infinity, from);
		const at = (n: number) =>
			placed.files.find((f) =>
				new RegExp(`Part 2 - ${String(n).padStart(2, '0')} `).test(f.path)
			);
		expect([at(1), at(12), at(13)].map((f) => [f?.season, f?.episode])).toEqual([
			[1, 13],
			[1, 24],
			[1, 25],
		]);
		expect(new Set(placed.files.map((f) => f.episode)).size).toBe(13);
	});
});

describe("anime counted through its seasons under the show's Japanese title (fun, 2026-12-24)", () => {
	// the rules bump of 2026-12-24 left 32 SubsPlease episodes of My Hero Academia and six of Slime
	// unplaced: TMDB names the shows in English, so their Japanese title was read as a side entry's.
	// Fate/strange Fake's first was read as another series' for TMDB dating it by its preview
	const data = animeCounted.answers as any;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from = { ...recordedSources(data), anime: async () => index };
	it.each([
		['Academia - 139', 7, 1],
		['Academia - 170', 8, 11],
		['Datta Ken - 61', 3, 13],
		['Strange Fake - 01', 1, 1],
	])('places %s on S%iE%i', async (name, season, episode) => {
		const request = animeCounted.requests.find((r) => r.name.includes(name)) as PlaceRequest;
		const {
			releases: [placed],
		} = await place([request], Infinity, from);
		expect(placed.files.map((f) => [f.season, f.episode])).toEqual([[season, episode]]);
	});
	it('keeps the start of a season whose first episode TMDB dates by a preview', async () => {
		// Re:Zero's 2nd Season at the dataset's own S1E27, that episode previewed months ahead and TVDB
		// airing the first two together
		const request = animeCounted.requests.find((r) => r.name.includes('Re Zero'))!;
		const [{ path }] = request.files;
		const season = data.season['65942/1'];
		const episodes = season.episodes.map((e: any) =>
			e.episode_number === 27
				? { ...e, air_date: '2020-03-01' }
				: e.episode_number === 28
					? { ...e, air_date: '2020-07-08' }
					: e
		);
		const [id] = Object.keys(data.tvdbEpisodes).filter((key) => key.startsWith('305089'));
		const tvdb = data.tvdbEpisodes[id].data.episodes.map((e: any) =>
			e.seasonNumber === 2 && e.number === 2 ? { ...e, aired: '2020-07-08' } : e
		);
		const preview = {
			...from,
			season: async (show: number, n: number) =>
				show === 65942 && n === 1
					? {
							...season,
							episodes: episodes.filter((e: any) => e.episode_number !== 26),
						}
					: from.season(show, n),
			tvdbEpisodes: async () => tvdb,
		} as PlacementSources;
		const files = [{ path: path.replace('S02E25', 'S02E01'), folder: null }];
		const { releases } = await place(
			[{ ...request, files } as PlaceRequest],
			Infinity,
			preview
		);
		expect(releases[0].files.map((f) => [f.season, f.episode])).toEqual([[1, 27]]);
	});
	it("starts a season where TMDB's air dates do, not where the dataset kept it", async () => {
		// the dataset starts Re:Zero's 2nd Season at TMDB's S1E27, TMDB at S1E26: every episode sat one on,
		// and the last on the next season's premiere
		const request = animeCounted.requests.find((r) => r.name.includes('Re Zero'))!;
		const [{ path }] = request.files;
		const files = ['S02E01', 'S02E13', 'S02E14', 'S02E25'].map((code) => ({
			path: path.replace('S02E25', code),
			folder: null,
		}));
		const at = async (over: object) =>
			(
				await place([{ ...request, ...over } as PlaceRequest], Infinity, from)
			).releases[0].files.map((f) => [f.season, f.episode]);
		expect(await at({ files })).toEqual([
			[1, 26],
			[1, 38],
			[1, 39],
			[1, 50],
		]);
		expect(
			await at({
				name: 'Re.Zero.2.E25.1080p',
				files: [{ path: '[OZR] Re.Zero.2.E25.mkv', folder: null }],
			})
		).toEqual([[1, 50]]);
	});
});

describe('a special numbered in the run of a season', () => {
	const from = recordedSources(christmas.answers as any);
	const at = async (name: string, path: string) => {
		const request = { ...christmas.requests[0], name, files: [{ path, folder: null }] };
		const { releases } = await place([request as PlaceRequest], Infinity, from);
		return releases[0].files.map((f) => [f.season, f.episode])[0];
	};
	it.each([
		['S08E08', 3],
		['S09E09', 4],
		['S13E06', 9],
	])('places %s "At Christmas" on the one aired in that season', async (code, special) => {
		const request = christmas.requests.find((r) => r.name.includes(code))!;
		expect(await at(request.name, request.files[0].path)).toEqual([0, special]);
	});
	it('takes the special of the year the file writes', async () => {
		const dated = 'Would.I.Lie.To.You.S08E08.At.Christmas.2015.720p.HDTV.x264-C4TV';
		expect(await at(dated, `${dated}.mkv`)).toEqual([0, 4]);
	});
	it("takes a part's label for no title, though specials are named so", async () => {
		const parts = {
			...from,
			season: async (show: number, n: number) => {
				const season = await from.season(show, n);
				if (n !== 0) return season;
				const episodes = season.episodes.map((e: any) =>
					e.name === 'At Christmas' ? { ...e, name: 'Part 2' } : e
				);
				return { ...season, episodes };
			},
		};
		const name = 'Would.I.Lie.To.You.S08E08.Part.2.720p.HDTV.x264-C4TV';
		const request = { ...christmas.requests[0], name };
		request.files = [{ path: `${name}.mkv`, folder: null }];
		const { releases } = await place([request as PlaceRequest], Infinity, parts);
		expect(releases[0].files[0].season).not.toBe(0);
	});
	it('leaves a file titled as no special, or not titled, at its numbers', async () => {
		const bare = 'Would.I.Lie.To.You.S08E08.720p.HDTV.x264-C4TV';
		expect(await at(bare, `${bare}.mkv`)).toEqual([8, 8]);
		const other = 'Would.I.Lie.To.You.S08E08.At.Home.720p.HDTV.x264-C4TV';
		expect(await at(other, `${other}.mkv`)).toEqual([8, 8]);
	});
});

describe('a post whose one video is named as another show', () => {
	const data = postedAs.answers as any;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from: PlacementSources = { ...recordedSources(data), anime: async () => index };
	const at = async (request: unknown, sources: PlacementSources = from) => {
		const { releases } = await place([request as PlaceRequest], Infinity, sources);
		const [{ tmdbId, files }] = releases;
		return [tmdbId, files[0].season, files[0].episode];
	};
	const post = (part: string) => postedAs.requests.find((r) => r.files[0].path.includes(part))!;
	it.each([
		['Ashur.S01E01', 240459, 1, 1],
		['Ashur.S01E06', 240459, 1, 6],
		// of TMDB's two shows named so, the one of the year the file gives
		['The.Guilty', 289723, 1, 1],
		['New.Girl', 1420, 4, 7],
		['Alma-chan', 289217, 1, 8],
		['Noble.Reincarnation', 281161, 1, 1],
	])('places %s on the show the video names', async (part, show, season, episode) => {
		expect(await at(post(part))).toEqual([show, season, episode]);
	});
	it("asks again when that show's lists cannot be read", async () => {
		const show = async (id: number) => (id === 240459 ? null : from.show(id));
		const request = post('Ashur.S01E01') as PlaceRequest;
		const { releases } = await place([request], Infinity, { ...from, show });
		expect(releases[0].skipped).toBe(true);
	});
	it('keeps the show TMDB knows by the other name', async () => {
		const search = async (query: string) => {
			const found = await from.searchTv(query);
			return { ...found, results: [...found.results, { id: 253476, name: 'Another name' }] };
		};
		expect((await at(post('Alma-chan'), { ...from, searchTv: search }))[0]).toBe(253476);
	});
	it("keeps the post's show where both write the same episode", async () => {
		const name = 'Journal.with.Witch.S01E08.1080p.CR.WEB-DL.DDP2.0.H.264-Kitsune';
		expect((await at({ ...post('Alma-chan'), name }))[0]).toBe(253476);
	});
	it("keeps the post's show where two shows bear the video's name", async () => {
		const request = post('The.Guilty');
		const files = [{ ...request.files[0], path: request.files[0].path.replace('.2026', '') }];
		expect((await at({ ...request, files }))[0]).toBe(204266);
	});
});

describe("a title before its release's version", () => {
	it('is read without it', async () => {
		// TMDB lists "Wolf and the Amber Melancholy" as S0E2, the file as TVDB's S0E4
		const data = versioned.answers as any;
		const index = buildAnimeIndex(
			buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
			data.anime.titles
		);
		const from = { ...recordedSources(data), anime: async () => index };
		const { releases } = await place(versioned.requests as PlaceRequest[], Infinity, from);
		const special = releases[0].files.find((f) => f.path.includes('S00E04'))!;
		expect([special.season, special.episode, special.tmdbEpisodeId]).toEqual([0, 2, 674653]);
	});
});

describe("a pack titled as a show the release's name does not hold", () => {
	const from = recordedSources(siblingOtherwise.answers as any);
	const [request] = siblingOtherwise.requests as PlaceRequest[];
	it('places it on the show its titles name', async () => {
		const [pack] = (await place([request], Infinity, from)).releases;
		expect(pack.tmdbId).toBe(95477);
		const titled = pack.files.filter((f) => f.season === 1);
		expect(titled.map((f) => f.episode).sort((a, b) => a! - b!)).toEqual(
			Array.from({ length: 19 }, (_, n) => n + 1)
		);
	});
	it('takes no placeholder title for another show', async () => {
		// Elle Maloush Kbeer (121649) lists episodes named "Episode 2" on
		const data = placeholders.answers as any;
		const [pack] = (
			await place(placeholders.requests as PlaceRequest[], Infinity, recordedSources(data))
		).releases;
		expect(pack.tmdbId).toBe(254420);
	});
	it('keeps the show named where too few titles are the other one', async () => {
		const season = async (show: number, n: number) => {
			const list = await from.season(show, n);
			if (show !== 95477 || !list) return list;
			const episodes = list.episodes.map((e: any) =>
				e.episode_number % 2 ? { ...e, name: `Another ${e.episode_number}` } : e
			);
			return { ...list, episodes };
		};
		const [pack] = (await place([request], Infinity, { ...from, season })).releases;
		expect(pack.tmdbId).toBe(1013);
	});
});

describe('a season TMDB lists twice', () => {
	const data = seasonTwice.answers as any;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from = { ...recordedSources(data), anime: async () => index };
	const [request] = seasonTwice.requests as PlaceRequest[];
	const at = async (sources: PlacementSources) =>
		(await place([request], Infinity, sources)).releases[0].files.map((f) => [
			f.season,
			f.episode,
			f.tmdbEpisodeId,
		]);
	it("places its episodes on the listing at TVDB's numbers, which Plex keeps", async () => {
		expect(await at(from)).toEqual([
			[1, 1, 897778],
			[1, 51, 897827],
			[2, 1, 897844],
			[2, 9, expect.any(Number)],
			// TVDB's S2E45 is paired with TMDB's S2E45 itself, not with S1E96
			[2, 45, expect.any(Number)],
			[2, 48, 1033786],
		]);
	});
	it.each([
		[
			'airs on other days',
			(e: any) => (e.episode_number === 5 ? { air_date: '2015-01-01' } : {}),
		],
		['has other titles', (e: any) => ({ name: `Another Story ${e.episode_number}` })],
	])('keeps the one listing where the other season %s', async (_, change) => {
		const other = {
			...from,
			season: async (show: number, n: number) => {
				const season = await from.season(show, n);
				if (n !== 2) return season;
				return {
					...season,
					episodes: season.episodes.map((e: any) => ({ ...e, ...change(e) })),
				};
			},
		};
		expect((await at(other)).map(([s, e]) => [s, e])).toEqual([
			[1, 1],
			[1, 51],
			[1, 52],
			[1, 60],
			[1, 96],
			[1, 99],
		]);
	});
});

describe('files the 2026-12-24 rules left wrong on fun', () => {
	const data = sequelsAndParts.answers as any;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from = { ...recordedSources(data), anime: async () => index };
	it.each([
		// an episode TMDB titles by name in a season of roman numerals, in two files
		['Samurai.Jack', 'S04E04', 4, 6, undefined],
		['Samurai.Jack', 'S04E06', 4, 5, 1],
		['Samurai.Jack', 'S04E07', 4, 5, 2],
		// TVDB's season 5 is TMDB's 10, and TMDB titles its own season 5 "Episode 1" on
		['Happy Tree', 'S05E01', 5, 1, undefined],
		['Happy Tree', 'S05E03', 5, 3, undefined],
		['Happy Tree', 'S05E05', 5, 5, undefined],
		// IMDb's list of the series has lost 35 of its 50 episodes
		['Digimon.Adventure.02.E45', 'e45', 2, 45, undefined],
		['Digimon.Adventure.02.E03', 'e03', 2, 3, undefined],
		// a cour's name with the whole series' number
		['ToonsHub', 'S01E19', 2, 19, undefined],
	])('places %s %s on S%iE%i', async (name, part, season, episode, half) => {
		const request = sequelsAndParts.requests.find((r) => r.name.includes(name));
		const {
			releases: [placed],
		} = await place([request as PlaceRequest], Infinity, from);
		const file = placed.files.find((f) => f.path.includes(part));
		expect([file?.season, file?.episode, file?.part]).toEqual([season, episode, half]);
	});
	// names of these shows a review of the rules above found them to misplace
	it('keeps both halves in one file on their one episode', async () => {
		const request = {
			...sequelsAndParts.requests.find((r) => r.name.includes('Samurai.Jack')),
			files: [{ path: 'Samurai.Jack.S04E06-E07.XLV.Scotsman.Saves.Jack.mkv', folder: null }],
		};
		const [file] = (await place([request as PlaceRequest], Infinity, from)).releases[0].files;
		expect([file.season, file.episode, file.episodeEnd]).toEqual([4, 5, null]);
	});
	it("keeps TVDB's season for a file titled by it", async () => {
		const whole = sequelsAndParts.requests.find((r) => r.name.includes('Happy Tree'))!;
		const path = 'Happy Tree Friends - S05E01 - Still Alive Ep 1 - An Inconvenient Tooth.mp4';
		const request = {
			...whole,
			files: whole.files.map((f) => (f.path.includes('S05E01') ? { ...f, path } : f)),
		};
		const { files } = (await place([request as PlaceRequest], Infinity, from)).releases[0];
		const file = files.find((f) => f.path === path);
		expect([file?.season, file?.episode]).toEqual([10, 3]);
	});
});

describe("Monogatari packs past TMDB's seasons (fun, 2026-12-19)", () => {
	const data = monogatariSpecials.answers;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from = { ...recordedSources(data), anime: async () => index };
	const placedPack = async (hash: string) => {
		const request = monogatariSpecials.requests.find((r) =>
			r.hash?.startsWith(hash)
		) as PlaceRequest;
		const {
			releases: [placed],
		} = await place([request], Infinity, from);
		return (name: string) => {
			const file = placed.files.find((f) => f.path.includes(name));
			return [file?.season, file?.episode];
		};
	};
	// Bakemonogatari's web-only Tsubasa Cat (3)-(5), TVDB's S1E13-E15, are TMDB's S0E2-E4, aired the
	// same days; TMDB's season 1 ends at 12
	it.each([
		['1d12d31b', 'Bakemonogatari - 13v4'],
		['ff13439e', 'Bakemonogatari - 13v3'],
	])("places %s's Bakemonogatari 13-15 on TMDB's specials", async (hash, first) => {
		const at = await placedPack(hash);
		expect([13, 14, 15].map((n) => at(first.replace('13', String(n))))).toEqual([
			[0, 2],
			[0, 3],
			[0, 4],
		]);
	});
	it("places Owarimonogatari's 2nd Season on TMDB's specials, not Off & Monster Season", async () => {
		const at = await placedPack('ff13439e');
		expect([1, 2, 3, 4, 5, 6, 7].map((n) => at(`Owarimonogatari S2 - 0${n}`))).toEqual(
			[35, 36, 37, 38, 39, 40, 41].map((e) => [0, e])
		);
	});
	it("places the two halves of Owarimonogatari's hour-long first episode on it, the rest one on", async () => {
		const at = await placedPack('ff13439e');
		expect(['01', '02', '03', '12', '13'].map((n) => at(`Owarimonogatari S1 - ${n}`))).toEqual([
			[4, 1],
			[4, 1],
			[4, 2],
			[4, 11],
			[4, 12],
		]);
	});
});

describe('an episode pair written as one number (DuckTales (2017), fun, 2026-12-19)', () => {
	// `DuckTales.S01E0102` runs 44 minutes, TMDB's S1E1 "Woo-oo!" (42) alone; the pack's next file is S01E03
	it('places S01E0102 on S1E1 and S01E03 on S1E3', async () => {
		const {
			releases: [placed],
		} = await place(
			[duckTalesJoined.requests[0] as PlaceRequest],
			Infinity,
			recordedSources(duckTalesJoined.answers)
		);
		const at = (name: string) => placed.files.find((f) => f.path.includes(name));
		expect(
			[at('S01E0102'), at('S01E03.')].map((f) => [f?.season, f?.episode, f?.episodeEnd])
		).toEqual([
			[1, 1, null],
			[1, 3, null],
		]);
	});
});

describe('a segment titled with two letters (The Amazing World of Gumball, fun, 2026-12-19)', () => {
	// SA89's `S01E08.Gi-Kiss` is TMDB's S1E15 "The Gi" and S1E16 "The Kiss"
	it('places S01E08.Gi-Kiss on S1E15-E16', async () => {
		const {
			releases: [placed],
		} = await place(
			[gumballShort.requests[0] as PlaceRequest],
			Infinity,
			recordedSources(gumballShort.answers)
		);
		const file = placed.files.find((f) => f.path.includes('Gi-Kiss'));
		expect([file?.season, file?.episode, file?.episodeEnd]).toEqual([1, 15, 16]);
	});
});

describe("TVDB's English titles where its own are in another script (Full Metal Panic!, fun, 2026-12-19)", () => {
	// TVDB titles Full Metal Panic! in Japanese and numbers its season 2 as the releases do, twelve
	// episodes; TMDB lists eleven, its S2E1 joining TVDB's first two, and orders "The Hard Sell Fetish"
	// before "The Pure Yet Impure Grappler". Paired by TVDB's English titles, each numbered file is
	// TMDB's episode of its title, not of its number
	const data = tvdbEnglishTitles.answers;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from = { ...recordedSources(data), anime: async () => index };
	it.each(['3f531143', '33ae6b52'])("places release %s by TVDB's pairing", async (hash) => {
		const request = tvdbEnglishTitles.requests.find((r) =>
			r.hash?.startsWith(hash)
		) as PlaceRequest;
		const {
			releases: [placed],
		} = await place([{ ...request, parts: true }], Infinity, from);
		const at = (n: number) => {
			const file = placed.files.find((f) =>
				new RegExp(`s02e${String(n).padStart(2, '0')}\\b`, 'i').test(f.path)
			);
			return [file?.season, file?.episode, file?.part ?? null];
		};
		expect([1, 2, 3, 4, 5, 6, 7, 11].map(at)).toEqual([
			[2, 1, 1],
			[2, 1, 2],
			[2, 2, null],
			[2, 3, null],
			[2, 5, null],
			[2, 4, null],
			[2, 6, null],
			[2, 10, null],
		]);
	});
});

describe("TVDB's titles worded a little otherwise than TMDB's (Blippi Wonders, fun, 2026-12-19)", () => {
	// Max's releases number Blippi Wonders as TVDB does, its S2 TMDB's S1E14 on and its S3 TMDB's S2,
	// titled as TVDB titles them ("Fruit & Vegetables", "Kangaroo", "Spiderweb"), which TMDB words
	// otherwise ("Fruit or Vegetables", "Kangaroo Race!", "Spider Webs!") and dates months apart
	it('places each file on the episode TVDB pairs its numbers with', async () => {
		const placed = await place(
			tvdbLooseTitles.requests as PlaceRequest[],
			Infinity,
			recordedSources(tvdbLooseTitles.answers)
		);
		const at = (part: string) => {
			const file = placed.releases.flatMap((r) => r.files).find((f) => f.path.includes(part));
			return [file?.season, file?.episode];
		};
		expect(
			[
				'Fruit..Vegetables',
				'Kangaroo',
				'Spiderweb',
				'Sneeze',
				'Ducks',
				'Biggest.Dino',
				'Chocolate.Factory',
				'Islands',
			].map(at)
		).toEqual([
			[1, 15],
			[1, 16],
			[1, 17],
			[1, 18],
			[1, 19],
			[2, 4],
			[1, 14],
			[2, 7],
		]);
	});
});

describe("TVDB's lists against the anime index's numbers (fun, 2026-12-19)", () => {
	const data = tvdbDvdOrder.answers;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from = { ...recordedSources(data), anime: async () => index };
	const placedOf = async (hash: string) => {
		const request = tvdbDvdOrder.requests.find((r) => r.hash?.startsWith(hash)) as PlaceRequest;
		const {
			releases: [placed],
		} = await place([{ ...request, parts: true }], Infinity, from);
		return (part: string) => {
			const file = placed.files.find((f) => f.path.includes(part));
			return [file?.season, file?.episode];
		};
	};
	it("places Spice and Wolf's BD season one on TMDB's episodes by TVDB's DVD order, its extra seventh off them", async () => {
		// Thonk's BD pack numbers thirteen: its S1E07 is the BD's "Wolf and Tail of Happiness", TMDB's
		// special; S1E08-E13 are TMDB's S1E7-E12, not S1E8-E12 with two files on the last
		const at = await placedOf('b21711a1');
		expect(['S1E06 ', 'S1E08 ', 'S1E12 ', 'S1E13 '].map(at)).toEqual([
			[1, 6],
			[1, 7],
			[1, 11],
			[1, 12],
		]);
		expect(at('S1E07 ')).not.toEqual([1, 7]);
	});
	it("keeps Sailor Moon's episodes where TVDB's and TMDB's dates agree, however their titles read", async () => {
		// TVDB's English titles translate the Japanese, TMDB's are the dub's: TVDB's S1E35 "Returning
		// Memories: Usagi and Mamoru's Past" is TMDB's S1E35 of that day, not S1E44 "The Past Returns"
		const at = await placedOf('e5fedb77');
		expect(['35. Returning Memories', "44. Usagi's Awakening"].map(at)).toEqual([
			[1, 35],
			[1, 44],
		]);
	});
});

describe('IMDb series missing from TMDB find', () => {
	const data = giftSeoul.answers;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.anime.fribb as FribbAnimeEntry[]),
		data.anime.titles
	);
	const from = { ...recordedSources(data), anime: async () => index };
	// 2026-12-13. Gift's reported release stem with a reconstructed .mkv suffix,
	// and all twenty paths from the XEBEC pack. The cached finds were both empty.
	it.each([
		[302987, giftSeoul.requests[0], 'Gift', 2026, 473943],
		[239005, giftSeoul.requests[1], 'Seoul Busters', 2024, 436706],
	] as const)('places TMDB show %i via TVDB', async (tmdbId, request, title, year, tvdbId) => {
		const {
			releases: [placed],
		} = await place([request], Infinity, from);
		expect(await titled(placed, from)).toMatchObject({
			kind: 'tv',
			imdbId: request.imdbId,
			tmdbId,
			title,
			year,
			tvdbId,
		});
		const episodes = data.season[`${tmdbId}/1` as const].episodes;
		expect(placed.files.map((f) => [f.season, f.episode, f.tmdbEpisodeId])).toEqual(
			request.files.map((_, i) => [1, i + 1, episodes[i].id])
		);
	});
	it('does not follow an ambiguous TVDB link', async () => {
		const request = giftSeoul.requests[1];
		const {
			releases: [placed],
		} = await place([request], Infinity, {
			...from,
			tvdbSeriesOf: async () => [436706, 473943],
		});
		expect(placed).toMatchObject({ imdbId: request.imdbId, tmdbId: null });
	});

	it.each(giftSeoul.requests)('keeps $imdbId when TVDB is unavailable', async (request) => {
		const {
			releases: [placed],
		} = await place([request], Infinity, { ...from, tvdbSeriesOf: async () => null });
		expect(placed).toMatchObject({ kind: 'tv', imdbId: request.imdbId, tmdbId: null });
		expect(placed.files.map((f) => [f.season, f.episode])).toEqual(
			request.files.map((_, i) => [1, i + 1])
		);
	});
});

describe('a daily show named by its air date', () => {
	// rex#12: WWE's weekly releases name the day they aired and no episode, and came back
	// unplaced, so rex filed every one at S1E1 as versions of one episode. TMDB numbers Raw
	// (4656) 2026-07-27 S34E30 and SmackDown (1549) 2026-08-14 S28E33, as Sonarr does.
	it('places each on the episode TMDB lists as aired that day', async () => {
		const { releases } = await place(
			wwe.requests as PlaceRequest[],
			Infinity,
			recordedSources(wwe.answers)
		);
		expect(
			releases.map((r) => [
				r.tmdbId,
				...r.files.flatMap((f) => [f.season, f.episode, f.tmdbEpisodeId, f.how]),
			])
		).toEqual([
			[4656, 34, 30, 7436669, 'airdate'], // 2026-07-27
			[4656, 34, 32, 7568084, 'airdate'], // 08-10
			[4656, 34, 33, 7568088, 'airdate'], // 08-17
			[4656, 34, 34, 7627958, 'airdate'], // 08-24
			[4656, 34, 35, 7627959, 'airdate'], // 08-31
			[4656, 34, 36, 7682237, 'airdate'], // 09-07
			[4656, 34, 37, 7682238, 'airdate'], // 09-14
			[4656, 34, 38, 7682239, 'airdate'], // 09-21
			[4656, 34, 39, 7682241, 'airdate'], // 09-28
			[4656, 34, 40, 7811068, 'airdate'], // 10-05, the issue's own release
			[4656, 34, 41, 7811072, 'airdate'], // 10-12
			[4656, 34, 42, 7825715, 'airdate'], // 10-19
			// named by its episode as well: its numbers place it, as before
			[4656, 34, 31, 7568066, 'tmdb'],
			[1549, 28, 33, 7547478, 'airdate'], // 2026-08-14
			[1549, 28, 34, 7627961, 'airdate'], // 08-21
			[1549, 28, 35, 7627963, 'airdate'], // 08-28
			[1549, 28, 36, 7682215, 'airdate'], // 09-04
			[1549, 28, 37, 7682216, 'airdate'], // 09-11
			[1549, 28, 38, 7682217, 'airdate'], // 09-18
			[1549, 28, 39, 7682218, 'airdate'], // 09-25
			[1549, 28, 40, 7811080, 'airdate'], // 10-02
			[1549, 28, 43, 7825727, 'airdate'], // 10-23
			[1549, 28, 34, 7627961, 'tmdb'],
		]);
	});
});

describe('a show TMDB lists apart from the TVDB series Plex files it under', () => {
	// zurg#285: TMDB's Kitchen Nightmares 2023 (235884, no TVDB id) numbers the revival from S1;
	// TVDB and Plex keep it as seasons 7-9 of the 2007 series (80552), where Voleo's is S8E3
	it("places the revival's files on TVDB's numbering, with the series' TVDB id", async () => {
		const { releases } = await place(
			[kitchenNightmares.request as PlaceRequest],
			Infinity,
			recordedSources(kitchenNightmares.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 235884, tvdbId: 80552 });
		expect(releases[0].files.map((f) => [f.season, f.episode, f.tmdbEpisodeId, f.how])).toEqual(
			[
				[8, 1, 5767857, 'tvdbSeries'],
				[8, 3, 5896393, 'tvdbSeries'],
			]
		);
	});

	it("keeps TMDB's numbering where TVDB cannot be asked", async () => {
		const { tvdbEpisodes: _, ...withoutTvdb } = recordedSources(kitchenNightmares.answers);
		const { releases } = await place(
			[kitchenNightmares.request as PlaceRequest],
			Infinity,
			withoutTvdb
		);
		expect(releases[0].tvdbId).toBeUndefined();
		expect(releases[0].files.map((f) => [f.season, f.episode])).toEqual([
			[2, 1],
			[2, 3],
		]);
	});
});

describe("a batch's reads of its files' names", () => {
	// c1e2d041 remembered each file's numbers under its release, folder and path joined by NULs,
	// so a NUL moved from one to the next read as the same file: here the second release's file
	// came back placed as the first's
	it('keep each file apart from one whose release and path join alike', async () => {
		const request = (name: string, path: string) =>
			({
				...kitchenNightmares.request,
				name,
				files: [{ path, folder: 'x' }],
			}) as PlaceRequest;
		const { releases } = await place(
			[
				request(
					'Kitchen.Nightmares.2023.S02',
					'Kitchen.Nightmares.2023.S01\u0000Kitchen.Nightmares.2023.E03.mkv'
				),
				request(
					'Kitchen.Nightmares.2023.S02\u0000Kitchen.Nightmares.2023.S01',
					'Kitchen.Nightmares.2023.E03.mkv'
				),
			],
			Infinity,
			recordedSources(kitchenNightmares.answers)
		);
		expect(releases.map((r) => r.files.map((f) => [f.season, f.episode, f.how]))).toEqual([
			[[1, 3, 'tmdb']],
			[[1, 3, 'absolute']],
		]);
	});
});

describe("a batch's reads of its sources", () => {
	// every look read its show again: twelve releases of one show asked for shows 218 times
	// (2026-12-24), each a database row fetched and parsed
	it('ask each question once a batch, and never change an answer', async () => {
		const freeze = (value: any): any => {
			if (value && typeof value === 'object' && !Object.isFrozen(value)) {
				Object.freeze(value);
				Object.values(value).forEach(freeze);
			}
			return value;
		};
		const asked: string[] = [];
		const recorded = recordedSources(freeze(structuredClone(kitchenNightmares.answers))) as any;
		const counted = Object.fromEntries(
			Object.entries(recorded).map(([name, read]: [string, any]) => [
				name,
				async (...args: unknown[]) => {
					const answer = await read(...args);
					if (answer !== null) asked.push(`${name}|${JSON.stringify(args)}`);
					return answer;
				},
			])
		) as unknown as PlacementSources;
		const request = kitchenNightmares.request as PlaceRequest;
		const alone = await place([request], Infinity, recordedSources(kitchenNightmares.answers));
		const { releases } = await place([request, request, request], Infinity, counted);
		expect(releases).toEqual([1, 2, 3].map(() => alone.releases[0]));
		expect(asked).toEqual([...new Set(asked)]);
	});

	// what outlives a batch (TVDB's alignment of a show, its episodes' ids) is kept by the sources
	// themselves: kept by a batch's own, each batch aligned every show again
	it("leave a show's alignment to the next batch", async () => {
		const seasons: string[] = [];
		const recorded = recordedSources(lost.answers);
		const sources = {
			...recorded,
			season: (id: number, n: number) => {
				seasons.push(`${id}/${n}`);
				return recorded.season(id, n);
			},
		};
		const request = { ...lost.requests.rovers, parts: true } as PlaceRequest;
		const first = await place([request], Infinity, sources);
		const asked = seasons.splice(0).length;
		const second = await place([request], Infinity, sources);
		expect(second.releases).toEqual(first.releases);
		expect(seasons.length).toBeLessThan(asked);
	});

	it('ask again for an answer that could not be had', async () => {
		const show = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ name: 'Lost' });
		const sources = readOnce({ show } as unknown as PlacementSources);
		expect(await sources.show(1)).toBeNull();
		expect(await sources.show(1)).toEqual({ name: 'Lost' });
		expect(await sources.show(1)).toEqual({ name: 'Lost' });
		expect(show).toHaveBeenCalledTimes(2);
		expect(readOnce(sources)).toBe(sources);
	});
});

describe('a season TVDB lists otherwise than TMDB (Lost, 2026-11-01)', () => {
	// TMDB's Lost S4 has 13 episodes, its E13 "There's No Place Like Home (2)" 85 minutes; TVDB's
	// has 14, E13 and E14 its two halves, as release groups number them: ROVERS' `S04E14` came back
	// unplaced, so rex had no file for the finale's second half
	const recorded = recordedSources(lost.answers);
	const { tvdbEpisodes: _, ...withoutTvdb } = recorded;
	const placed = async (request: object, parts: boolean, from = recorded) =>
		(
			await place(
				[{ ...(request as PlaceRequest), ...(parts ? { parts: true } : {}) }],
				Infinity,
				from
			)
		).releases[0];
	const files = (release: PlacedRelease) =>
		release.files.map((f) => [f.season, f.episode, f.tmdbEpisodeId, f.how, f.part ?? null]);

	it("places TVDB's S04E14 as the second part of TMDB's S4E13 for a caller that reads parts", async () => {
		expect(files(await placed(lost.requests.rovers, true))).toEqual([
			[4, 11, 333999, 'tmdb', null],
			[4, 12, 334004, 'tmdb', null],
			[4, 13, 334007, 'tmdb', 1],
			[4, 13, 334007, 'aligned', 2],
		]);
	});

	it('answers a caller that does not read parts as before: the second part unplaced', async () => {
		const answer = await placed(lost.requests.rovers, false);
		expect(answer).toEqual(await placed(lost.requests.rovers, false, withoutTvdb));
		expect(files(answer)).toEqual([
			[4, 11, 333999, 'tmdb', null],
			[4, 12, 334004, 'tmdb', null],
			[4, 13, 334007, 'tmdb', null],
			[null, null, null, null, null],
		]);
		expect(answer.files.some((f) => 'part' in f)).toBe(false);
	});

	// TVDB's aired order lists S1 as TMDB does, "Exodus (2)" one 85-minute E24; its DVD order, which
	// HiQVE's BluRay numbers by, has E24 and E25 "Exodus (2)" and "(3)"
	it('reads a season a release numbers past both lists in TVDB DVD order', async () => {
		expect(files(await placed(lost.requests.hiqve, true))).toEqual([
			[1, 23, 333944, 'tmdb', null],
			[1, 24, 333947, 'tmdb', 1],
			[1, 24, 333947, 'aligned', 2],
		]);
		expect(files(await placed(lost.requests.hiqve, false))[2]).toEqual([
			null,
			null,
			null,
			null,
			null,
		]);
	});

	// the Discord user's workaround: `Lost.S01E25` renamed `Lost.S01E24.Part.2`
	it('places a part a file names beside the one file of that episode named none', async () => {
		expect(files(await placed(lost.requests.renamed, true))).toEqual([
			[1, 23, 333944, 'tmdb', null],
			[1, 24, 333947, 'tmdb', 1],
			[1, 24, 333947, 'tmdb', 2],
		]);
	});

	// rex-fun's own Lost releases, numbered where TVDB and TMDB agree or as one multi-episode file
	it.each(['s03', 's04', 's05', 's06'] as const)(
		'answers %s as before, with parts or not',
		async (season) => {
			const before = await placed(lost.requests[season], false, withoutTvdb);
			expect(await placed(lost.requests[season], true)).toEqual(before);
			expect(await placed(lost.requests[season], false)).toEqual(before);
		}
	);
});

describe("a season numbered past both lists, closed by TMDB's episode TVDB files as a special (The Big Bang Theory, 2026-12-19)", () => {
	// TeamHD's BluRay numbers S12 as TVDB airs it, E23 "The Change Constant" and E24 "The Stockholm
	// Syndrome" (the halves of TMDB's S12E23), then `S12E25` "Unraveling the Mystery: A Big Bang
	// Farewell": TMDB's S12E24, TVDB's S0E6. S12E25 came back unplaced, and rex filed it as a show of
	// its own named after the release
	it("places the file past TVDB's season on the episode TMDB closes the season with", async () => {
		const { releases } = await placeWithIds(
			[tbbtFarewell.requests.teamhd as PlaceRequest],
			recordedSources(tbbtFarewell.answers)
		);
		const at = (name: string) => {
			const f = releases[0].files.find((file) => file.path.includes(name))!;
			return [
				f.season,
				f.episode,
				f.tmdbEpisodeId,
				f.how,
				f.part ?? null,
				f.tvdbEpisodeId ?? null,
			];
		};
		expect(at('S12E22.')).toEqual([12, 22, 1779190, 'tmdb', null, 7153508]);
		expect(at('S12E23.')).toEqual([12, 23, 1786931, 'tmdb', 1, 7161279]);
		expect(at('S12E24.')).toEqual([12, 23, 1786931, 'aligned', 2, 7161279]);
		expect(at('S12E25.')).toEqual([12, 24, 2767846, 'aligned', null, 7159758]);
		// every other episode as before; only the gag reel, an extra, is left unplaced
		expect(releases[0].files.filter((f) => f.season === null).map((f) => f.path)).toEqual([
			'The.Big.Bang.Theory.S07.Gag.Reel.1080p.BluRay.Rus.Eng.TeamHD.mkv',
		]);
	});
});

describe("TVDB's halves of a TMDB episode in a season numbered no further than TMDB's (The Big Bang Theory, 2026-12-19)", () => {
	// "The Big Bang Theory S01-S12 + Extras BluRay" numbers S12 as TVDB does and ends it at `E24`, as
	// TMDB's list does: its `E23` (20 minutes) and `E24` (23) are TVDB's "The Change Constant" and "The
	// Stockholm Syndrome", the halves of TMDB's 42-minute S12E23. `E24` went onto TMDB's S12E24, the
	// farewell special, and rex filed The Stockholm Syndrome as a version of the farewell
	const pack = tvdbHalvesByRuntime.requests.pack as PlaceRequest;
	const placed = async (request: PlaceRequest) =>
		(await placeWithIds([request], recordedSources(tvdbHalvesByRuntime.answers))).releases[0];
	const at = (release: PlacedRelease, name: string) => {
		const f = release.files.find((file) => file.path === name)!;
		return [f.season, f.episode, f.tmdbEpisodeId, f.how, f.part ?? null];
	};

	it("places files that run as long as TMDB's episode as its parts", async () => {
		const release = await placed(pack);
		expect(at(release, 'TBBT S12E22.mkv')).toEqual([12, 22, 1779190, 'tmdb', null]);
		expect(at(release, 'TBBT S12E23.mkv')).toEqual([12, 23, 1786931, 'tmdb', 1]);
		expect(at(release, 'TBBT S12E24.mkv')).toEqual([12, 23, 1786931, 'aligned', 2]);
	});

	it('answers a release whose files carry no lengths as before', async () => {
		const release = await placed({
			...pack,
			files: pack.files.map(({ path, folder }) => ({ path, folder })),
		});
		expect(at(release, 'TBBT S12E23.mkv')).toEqual([12, 23, 1786931, 'tmdb', null]);
		expect(at(release, 'TBBT S12E24.mkv')).toEqual([12, 24, 2767846, 'tmdb', null]);
	});

	it('moves no other file of the pack', async () => {
		const [timed, untimed] = await Promise.all([
			placed(pack),
			placed({ ...pack, files: pack.files.map(({ path, folder }) => ({ path, folder })) }),
		]);
		const moved = timed.files.filter(
			(f, n) =>
				f.season !== untimed.files[n].season ||
				f.episode !== untimed.files[n].episode ||
				(f.part ?? null) !== (untimed.files[n].part ?? null)
		);
		expect(moved.map((f) => f.path)).toEqual(['TBBT S12E23.mkv', 'TBBT S12E24.mkv']);
	});
});

describe("TVDB's halves titled (1) and (2) of an episode TMDB gives a shorter runtime (My Name Is Earl, 2026-12-31)", () => {
	// TVDB's S3E7-E8 "Our Other Cops is On! (1)" and "(2)" run 25 minutes each and TMDB gives its S3E6
	// 39, one too few for halves told by runtime: both files came back as S3E6 with no part
	it('places each on its part', async () => {
		const { releases } = await placeWithIds(
			[tvdbTitledHalves.request as PlaceRequest],
			recordedSources(tvdbTitledHalves.answers)
		);
		expect(releases[0].files.map((f) => [f.season, f.episode, f.part ?? null])).toEqual([
			[3, 1, 1],
			[3, 1, 2],
			[3, 6, 1],
			[3, 6, 2],
		]);
	});
});

describe('a multi-episode file in a season TVDB lists otherwise than TMDB (The Office, 2026-11-09)', () => {
	// TMDB's S4E14 "Goodbye Toby" and S7E11 "Classy Christmas" are one episode each; TVDB, and
	// HiQVE's BluRay, number their halves S04E18E19 and S07E11E12. S04E18E19 came back unplaced
	// and S07E11E12 landed on TMDB's S7E11-E12, taking "Ultimatum" with it
	const recorded = recordedSources(office.answers);
	const placed = async (parts: boolean) =>
		(
			await place(
				[{ ...(office.requests.hiqve as PlaceRequest), ...(parts ? { parts: true } : {}) }],
				Infinity,
				recorded
			)
		).releases[0].files.map((f) => [f.season, f.episode, f.episodeEnd, f.tmdbEpisodeId, f.how]);

	it.each([true, false])(
		"places both halves on TMDB's one episode (parts: %s)",
		async (parts) => {
			expect(await placed(parts)).toEqual([
				[4, 13, null, 170236, 'aligned'],
				[4, 14, null, 170233, 'aligned'],
				[7, 10, null, 170274, 'tmdb'],
				[7, 11, null, 170285, 'aligned'],
				[7, 12, null, 170277, 'aligned'],
			]);
		}
	);
});

describe('a pack numbered in another order than TMDB, named by its titles', () => {
	// Firefly on the zen rig: DVD order, TMDB's aired order, three episodes TMDB files as specials
	it('places each file on the TMDB episode its title names', async () => {
		const { releases } = await place(
			[firefly.request as PlaceRequest],
			Infinity,
			recordedSources(firefly.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0303461', tmdbId: 1437 });
		expect(releases[0].files.map((f) => [f.season, f.episode])).toEqual(firefly.byTitle);
		expect(releases[0].files.every((f) => f.how === 'tmdb')).toBe(true);
	});

	// The same files with their titles cut (`Firefly.S01E12.1080p.BRRip.AC3.x264-LESS.mkv`):
	// IMDb's own order, read through TMDB's find, scrambles E12-E14 onto S0E3, S0E1 and S0E2
	it("leaves files IMDb's order would scramble unplaced when no title can say which is which", async () => {
		const untitled = {
			...firefly.request,
			files: firefly.request.files.map(({ path, folder }) => ({
				path: path.replace(/(S01E\d\d)\.[\w.]+?(\.1080p)/, '$1$2'),
				folder,
			})),
		};
		expect(untitled.files[11].path).toBe('Firefly.S01E12.1080p.BRRip.AC3.x264-LESS.mkv');
		const { releases } = await place(
			[untitled as PlaceRequest],
			Infinity,
			recordedSources(firefly.answers)
		);
		const placed = releases[0].files.map((f) => [f.season, f.episode]);
		expect(placed.slice(0, 11)).toEqual(Array.from({ length: 11 }, (_, n) => [1, n + 1]));
		expect(placed.slice(11)).toEqual([
			[null, null],
			[null, null],
			[null, null],
		]);
	});
});

describe("a title's count on an episode TMDB lists whole (production's PlacementMiss)", () => {
	// Cheers' `S11E26`-`E28.One.for.the.Road.1`-`3` are the three parts of its 98-minute S11E25, not
	// three copies of it; Breaking News' `Challenge #5` is no S1E1 beside S1E2 "…Challenge: Episode 2"
	const placed = async (at: number) => {
		const { releases } = await place(
			[arcCountParts.cases[at].request as PlaceRequest],
			Infinity,
			recordedSources(arcCountParts.answers),
			async () => [null]
		);
		return releases[0].files.map((f) => [
			f.path.split(' ')[0],
			f.season,
			f.episode,
			f.part ?? null,
		]);
	};

	it('places the count as its part of a long episode', async () => {
		expect(await placed(0)).toEqual([
			['Cheers.S11E27.One.for.the.Road.2.720p', 11, 25, 2],
			['Cheers.S11E26.One.for.the.Road.1.720p', 11, 25, 1],
			['Cheers.S11E24.Rebecca.Gaines.Rebecca.Loses.2.720p', 11, 23, 2],
			['Cheers.S11E28.One.for.the.Road.3.720p', 11, 25, 3],
		]);
	});

	it('leaves a count TMDB keeps itself unplaced', async () => {
		expect(await placed(1)).toEqual([['Breaking', null, null, null]]);
	});
});

describe("a part written in roman figures or run into its number (production's PlacementMiss)", () => {
	// `Part.II`, `Pt2` and `Part_2` are the parts TMDB writes "(2)", ": Part 2" and "Part II": Tron
	// Uprising's `S01E02.The.Renegade.Part.I` went by its number to S1E2 "The Renegade (2)"
	it.each([
		[0, 'Tron.Uprising.S01E02.The.Renegade.Part.I.', [1, 1, null]],
		[0, 'Tron.Uprising.S01E03.The.Renegade.Part.II.', [1, 2, null]],
		[1, 'America.S01E01.A.New.War.Begins.Part.I.', [1, 1, 1]],
		[1, 'America.S01E02.A.New.War.Begins.Part.II.', [1, 1, 2]],
		[1, 'America.S01E08.When.One.Ends.Another.Begins.Part.II.', [1, 4, 2]],
		[2, 'Bears S02E05 (Wedding Bells - Pt2)', [2, 7, null]],
		[3, 'Roundhouse_S04E07_Family_History_Part_1', [4, 2, null]],
		[3, 'Roundhouse_S04E08_Family_History_Part_2', [4, 3, null]],
		// and a sequel TMDB numbers so is no part: `Halloween Part III` is S3E5 "Halloween III"
		[4, 'Nine-Nine_S03E05_Halloween Part III', [3, 5, null]],
		[4, 'Nine-Nine_S01E06_Halloween.', [1, 6, null]],
	])('places %s: %s', async (at, name, expected) => {
		const { releases } = await place(
			[partFigures.cases[at].request as PlaceRequest],
			Infinity,
			recordedSources(partFigures.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path.includes(name))!;
		expect([file.season, file.episode, file.part ?? null]).toEqual(expected);
	});
});

describe("a season's parts of episodes later seasons title alike (MasterChef S01, production's PlacementMiss)", () => {
	// TMDB lists season 1 as eight 86-minute episodes, the pack as 13 halves: `S01E05.Top.14.Compete.Part.2`
	// is S1E4 "Top 14 Compete" though seasons 2-5 have one too, `S01E10.Top.6.Compete.Part.1` S1E7, not
	// S3E14 "Top 6 Compete, Pt. 1"
	it("places each part on its own season's episode", async () => {
		const { releases } = await place(
			[partsInOwnSeason.request as PlaceRequest],
			Infinity,
			recordedSources(partsInOwnSeason.answers),
			async () => [null]
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt1694423', tmdbId: 40290 });
		expect(releases[0].files.map((f) => [f.season, f.episode, f.part ?? null])).toEqual(
			partsInOwnSeason.placed
		);
	});
});

describe("a part written out after a title spelled as spoken (Married... with Children S02, production's PlacementMiss)", () => {
	// `S02E06.Girls.Just.Wanna.Have.Fun.Part.1` went by its number to S2E6 "Girls Just Want to Have
	// Fun (2)", and `S02E07…Part.2` nowhere
	it.each([
		['S02E06.Girls.Just.Wanna.Have.Fun.Part.1', [2, 5]],
		['S02E07.Girls.Just.Wanna.Have.Fun.Part.2', [2, 6]],
	])('places %s on its own part', async (name, expected) => {
		const { releases } = await place(
			[partSpokenWrittenOut.request as PlaceRequest],
			Infinity,
			recordedSources(partSpokenWrittenOut.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path.includes(name))!;
		expect([file.season, file.episode]).toEqual(expected);
	});
});

describe("a part whose title TMDB spells otherwise (Family Ties, production's PlacementMiss)", () => {
	// the pack numbers season 5 one short of TMDB, and `S05E13 (Oh, Brother - Pt2)` went by its number to
	// S5E13 "O'Brother (1)"; between its titled neighbours it is S5E14 "O'Brother (2)"
	const placed = async () =>
		(
			await place(
				[partsByNumber.request as PlaceRequest],
				Infinity,
				recordedSources(partsByNumber.answers),
				async () => [null]
			)
		).releases[0].files;
	it.each([
		['S05E12 (Oh, Brother - Pt1)', [5, 13, null]],
		['S05E13 (Oh, Brother - Pt2)', [5, 14, null]],
		// and the halves of an episode TMDB lists whole, 48 minutes in a season of 25, are its parts
		['S05E18 (A Battle of the Sexes - Pt1)', [5, 19, 1]],
		['S05E19 (A Battle of the Sexes - Pt2)', [5, 19, 2]],
	])('places %s on its own part', async (name, expected) => {
		const file = (await placed()).find((f) => f.path.includes(name))!;
		expect([file.season, file.episode, file.part ?? null]).toEqual(expected);
	});
});

describe("a file of both parts titled with both (production's placements, 2026-12-05)", () => {
	// `S07E14E15.The.Cadillac.Part.1.and.Part.2` named part 2 last and was kept off S7E14 "The
	// Cadillac (1)" as another part; it holds both, as old placement had it
	it.each([
		[0, 'Seinfeld.S07E14E15.The.Cadillac.Part.1.and.Part.2.', [7, 14, 15]],
		[0, 'Seinfeld.S07E21E22.The.Bottle.Deposit.Part.1.and.Part.2.', [7, 21, 22]],
		[1, 'The.Simpsons.S33E06E07.A.Serious.Flanders.Part.I.and.Part.II.', [33, 6, 7]],
		[2, 'Mad Men S05E01+E02 A Little Kiss Pt 1 + Pt 2', [5, 1, null]],
		[3, 'E_L_Raymond S05E01 (Italy - Pt1, Pt2)', [5, 1, null]],
	])('places %s: %s', async (at, name, expected) => {
		const { releases } = await place(
			[partsNamedTogether.cases[at].request as PlaceRequest],
			Infinity,
			recordedSources(partsNamedTogether.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path.includes(name))!;
		expect([file.season, file.episode, file.episodeEnd ?? null]).toEqual(expected);
	});
});

describe("a title in parentheses before the release's tags (Lab Rats S04 by Solar, production's PlacementMiss)", () => {
	// the pack numbers season 4 otherwise than TMDB, and its titles went unread: `S04e20 (On The Edge
	// Part 2) 720P Dnsy Web X264 Solar` was S4E20 "Ultimate Tailgate Challenge" by its number
	it.each([
		['S04e11 (Space Elevator)', [4, 12, null]],
		['S04e15 (Lab Rats Vs Mighty Med)', [4, 11, null]],
		['S04e20 (On The Edge Part 2)', [4, 19, 2]],
		['S04e21 (Ultimate Tailgate Challenge)', [4, 20, null]],
		['S04e25 (The Vanishing Part 1)', [4, 23, null]],
	])('places %s by its title', async (name, expected) => {
		const { releases } = await place(
			[parenthesizedBeforeTags.request as PlaceRequest],
			Infinity,
			recordedSources(parenthesizedBeforeTags.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path.includes(name))!;
		expect([file.season, file.episode, file.part ?? null]).toEqual(expected);
	});
});

describe("a pack that ends an arc's titles with the arc's count (Blue's Clues S04 on fun, 2026-12-04)", () => {
	// `S04E09.Bugs` takes S4E10 "Bugs!" by its title; `S04E10.Making.Changes.5` is S4E9 "Making Changes"
	it('places each file on the episode its title names, the count aside', async () => {
		const { releases } = await place(
			[arcTitles.request as PlaceRequest],
			Infinity,
			recordedSources(arcTitles.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0163929', tmdbId: 10821 });
		expect(releases[0].files.map((f) => [f.season, f.episode])).toEqual(arcTitles.placed);
		expect(releases[0].files[9]).toMatchObject({
			path: 'Blues.Clues.S04E10.Making.Changes.5.576p.AMZN.WEB-DL.DDP2.0.HEVC-AndreMor.mp4',
			season: 4,
			episode: 9,
		});
	});
});

describe("a title that restates the file's own numbers (Dark Matter S01, production's placements, 2026-12-05)", () => {
	// `S01E03.Episode.#1.3` read as "Episode 1" and an arc's count 3, so E03-E13 all took S1E1 "Episode
	// One", and with most of the pack moved off its numbers the `Pilot.Part.1` and `.2` lost theirs
	it('places every file on its own number', async () => {
		const { releases } = await place(
			[numbersRestated.request as PlaceRequest],
			Infinity,
			recordedSources(numbersRestated.answers),
			async () => [null]
		);
		expect(releases[0].files.map((f) => [f.season, f.episode])).toEqual(
			Array.from({ length: 13 }, (_, n) => [1, n + 1])
		);
	});
});

describe('a title TMDB writes with a heart (SpongeBob S07 on fun, 2026-12-04)', () => {
	it('reads the heart as the file spells it', async () => {
		const { releases } = await place(
			[heartTitle.request as PlaceRequest],
			Infinity,
			recordedSources(heartTitle.answers)
		);
		const placed = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(placed).toEqual(heartTitle.placed);
		expect(placed.find(([path]) => path!.includes('I.Heart.Dancing'))?.[1]).toBe('S7E2');
	});
});

describe('a show whose name carries a year (Reply 1988 on fun, 2026-12-04)', () => {
	// `Reply.1988.S01E01` is no file dated before the show began, as `Buck Rogers 1939 E02` is
	it('places files named with it', async () => {
		const { releases } = await place(
			[yearInName.request as PlaceRequest],
			Infinity,
			recordedSources(yearInName.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt5182866', tmdbId: 64010 });
		expect(
			releases[0].files.map((f) => [
				f.path,
				f.season === null ? null : `S${f.season}E${f.episode}`,
			])
		).toEqual(yearInName.placed);
		expect(releases[0].files.every((f) => f.season === 1)).toBe(true);
	});
});

describe('a two-episode file titled once for both parts (Hey Arnold! on fun, 2026-12-04)', () => {
	// `S05E19-20_The Journal` is TMDB's S5E33-E34, "The Journal (1)" and "The Journal (2)"
	it('places it on the parts its title names', async () => {
		const { releases } = await place(
			[twoPartRange.request as PlaceRequest],
			Infinity,
			recordedSources(twoPartRange.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0600758', tmdbId: 537 });
		expect(releases[0].files.map((f) => [f.season, f.episode, f.episodeEnd])).toEqual(
			twoPartRange.placed
		);
		expect(releases[0].files.at(-1)).toMatchObject({
			path: 'Hey Arnold!_S05E19-20_The Journal.mkv',
			season: 5,
			episode: 33,
			episodeEnd: 34,
		});
	});
});

describe("a title after the show's name and an article (MythBusters S16 on fun, 2026-12-04)", () => {
	// the pack's season 16 is TMDB's season 14; `S16E10_MythBusters-The_Reunion` is its S14E11 "Reunion"
	it('places it on the episode TMDB titles without them', async () => {
		const { releases } = await place(
			[showNameFirst.request as PlaceRequest],
			Infinity,
			recordedSources(showNameFirst.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0768475', tmdbId: 1428 });
		expect(releases[0].files.map((f) => [f.season, f.episode, f.episodeEnd])).toEqual(
			showNameFirst.placed
		);
		expect(releases[0].files.at(-1)).toMatchObject({
			path: 'MythBusters_S16E10_MythBusters-The_Reunion_1080p_rus_eng.mkv',
			season: 14,
			episode: 11,
		});
	});
});

describe("a half-hour's segments TMDB dates apart (Gumball S01 on fun, 2026-12-04)", () => {
	// TMDB dates "The Pressure" and "The Painting", one half-hour's two segments, a week apart; a
	// run needed its episodes aired within a day even where the file titled every one of them
	it('places the file on the run its titles name', async () => {
		const { releases } = await place(
			[segmentsDaysApart.request as PlaceRequest],
			Infinity,
			recordedSources(segmentsDaysApart.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt1942683', tmdbId: 37606 });
		expect(
			releases[0].files.map((f) => [
				f.path,
				f.season === null
					? null
					: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
			])
		).toEqual(segmentsDaysApart.placed);
	});
});

describe('segment titles holding marks of their own (El Tigre on zurg on fun, 2026-12-04)', () => {
	const placed = async () => {
		const { releases } = await place(
			[segmentMarks.request as PlaceRequest],
			Infinity,
			recordedSources(segmentMarks.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 6046 });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(at).toEqual(segmentMarks.placed);
		return (part: string) => at.find(([path]) => path!.includes(part))![1];
	};

	it('reads a comma inside a title as part of it', async () => {
		const at = await placed();
		// TMDB's S1E5 "Fool's Goal" and S1E6 "El Tigre, El Jefe": unplaced before, the comma
		// parting `Fool's Goal-El Tigre` from `El Jefe`, neither a title
		expect(at("Fool's Goal-El Tigre, El Jefe")).toBe('S1E5-6');
		// S1E7 "Zebra Donkey" and S1E8 "Adios Amigos"
		expect(at('Zebra Donkey-Adios, Amigos')).toBe('S1E7-8');
		// S1E28 "Burrito's Little Helper" and S1E29 "Crouching Tigre, Hidden Dragon"
		expect(at("Burrito's Little Helper Crouching Tigre, Hidden Dragon")).toBe('S1E28-29');
	});

	it('parts the titles at a hyphen where one of them names an episode', async () => {
		const at = await placed();
		// TMDB's S1E13 "The Mustache Kid" and S1E14 "Puma Licito", spelled otherwise in the first
		expect(at('The Moustache Kid-Puma Licito')).toBe('S1E13-14');
		// S1E43 "Oso Solo Mio" and S1E44 "Silver Wolf"
		expect(at('Oso Sole Mio-Silverwolf')).toBe('S1E43-44');
		// S1E49 "Back to Escuela" and S1E50 "No Boots, No Belt, No Brero"
		expect(at("Back To Escuela-No Belt, No Boots, No 'Brero")).toBe('S1E49-50');
	});

	it("never reads a release group's name after a hyphen as a segment", async () => {
		// made from the pack's request, no file of it: `Fool's Goal-GRP` is S1E5 alone, never S1E5-E6
		const request = segmentMarks.request as PlaceRequest;
		const path = "El Tigre - The Adventures of Manny Rivera S01E03 - Fool's Goal-GRP.mkv";
		const { releases } = await place(
			[{ ...request, files: [{ path, folder: '' }] }],
			Infinity,
			recordedSources(segmentMarks.answers)
		);
		expect(releases[0].files[0].episodeEnd).toBeNull();
	});
});

describe('a file numbered with a hyphen between season and episode (Happy Days, 2026-12-04)', () => {
	it('reads `3-07` in a season 3 folder as S3E7 and its title after it', async () => {
		const { releases } = await place(
			[seasonHyphen.request as PlaceRequest],
			Infinity,
			recordedSources(seasonHyphen.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null ? null : `S${f.season}E${f.episode}`,
		]);
		expect(at).toEqual(seasonHyphen.placed);
		const on = (part: string) => at.find(([path]) => path!.includes(part))![1];
		// TMDB's S3E7 "Jailhouse Rock", S11E17 "Passages (2)"
		expect(on('3-07 - Jailhouse Rock')).toBe('S3E7');
		expect(on('11-17 Passages 2')).toBe('S11E17');
		// S11E4 "Welcome Home (1)", once S11E1 "Because It's There"
		expect(on('11-04 Welcome Home 1')).toBe('S11E4');
		// the title after `4-04`, not `04 A place…`: TMDB's S4E7 "A Place of His Own"
		expect(on('4-04 - A place of his own')).toBe('S4E7');
	});

	it('reads an ordinal written as a figure as the word TMDB spells', async () => {
		const { releases } = await place(
			[seasonHyphen.request as PlaceRequest],
			Infinity,
			recordedSources(seasonHyphen.answers)
		);
		const file = (part: string) => releases[0].files.find((f) => f.path.includes(part))!;
		// TMDB's S0E2 "The Third Anniversary Show"; unplaced before
		const third = file('4-24 - 3rd Anniversary Show');
		expect([third.season, third.episode]).toEqual([0, 2]);
		// S0E3 is "The Fourth Anniversary Show": a Special is not a Show, so it stays unplaced
		expect(file('4th Anniversary Special').season).toBeNull();
	});
});

describe('a number in brackets before the title (2026-12-04)', () => {
	const placed = async (fixture: typeof bracketedNxm | typeof bracketedNumber) => {
		const { releases } = await place(
			[fixture.request as PlaceRequest],
			Infinity,
			recordedSources(fixture.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null ? null : `S${f.season}E${f.episode}`,
		]);
		expect(at).toEqual(fixture.placed);
		return (part: string) => at.find(([path]) => path!.includes(part))![1];
	};

	it("reads La Femme Nikita's `[1x01] Nikita` as season 1 episode 1", async () => {
		const on = await placed(bracketedNxm);
		// TMDB's S1E1 "Nikita", S3E2 "Someone Else's Shadow", S5E8 "A Time for Every Purpose"
		expect(on('[1x01] Nikita')).toBe('S1E1');
		expect(on("[3x02] Someone Else's Shadow")).toBe('S3E2');
		expect(on('[5x08] A Time For Every Purpose')).toBe('S5E8');
		// a deleted scene is none of them: `Deleted season 2 - ep. 2.01 …` was S2E2
		expect(on("ep. 2.01 Nikita's alternative return")).toBeNull();
	});

	it("reads a Teenage Robot's `Season 1/[10] Speak No Evil` as its season's tenth", async () => {
		const on = await placed(bracketedNumber);
		// TMDB's S1E10 "Speak No Evil", S1E1 "It Came from Next Door"
		expect(on('[10] Speak No Evil')).toBe('S1E10');
		expect(on('[1] It came from next door')).toBe('S1E1');
		// the pack numbers season 2 otherwise: its `[11] Armagedroid` is TMDB's S2E13 "Armagedroid"
		expect(on('[11] Armagedroid')).toBe('S2E13');
	});
});

describe('a file numbered `s01x01` (Spider-Man and His Amazing Friends, 2026-12-04)', () => {
	it('reads it as season 1 episode 1', async () => {
		const { releases } = await place(
			[sBeforeNxm.request as PlaceRequest],
			Infinity,
			recordedSources(sBeforeNxm.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null ? null : `S${f.season}E${f.episode}`,
		]);
		expect(at).toEqual(sBeforeNxm.placed);
		const on = (part: string) => at.find(([path]) => path!.includes(part))![1];
		// TMDB's S1E1 "Triumph of the Green Goblin", S3E1 "Spider-Man Unmasked!"
		expect(on('s01x01')).toBe('S1E1');
		expect(on('s03x01')).toBe('S3E1');
		// S1E6 "7 Little Superheroes", once S1E7 by the number its title starts with
		expect(on('s01x06')).toBe('S1E6');
	});
});

describe('a release of one season complete (Wagon Train S3, 2026-12-04)', () => {
	// `Season 3 complete` read as a name of several seasons, so `01 - The Stage Coach Story` had none
	it('numbers its files in that season', async () => {
		const { releases } = await place(
			[oneSeasonComplete.request as PlaceRequest],
			Infinity,
			recordedSources(oneSeasonComplete.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null ? null : `S${f.season}E${f.episode}`,
		]);
		expect(at).toEqual(oneSeasonComplete.placed);
		const on = (part: string) => at.find(([path]) => path!.includes(part))![1];
		// TMDB's S3E1 "The Stagecoach Story", S3E19 "The Benjamin Burns Story"
		expect(on('01 - The Stage Coach Story')).toBe('S3E1');
		expect(on('19 - The Benjamin Burns Story')).toBe('S3E19');
		// S3E29 "Trial for Murder (1)", once S1E1 "The Willy Moran Story" by the bare number
		expect(on('29 - Trial For Murder pt. 1')).toBe('S3E29');
	});
});

describe("a release whose dub studio's name reads as a season (The Simpsons S24, 2026-12-04)", () => {
	// `Сезон 24 … (2x2 VO-production)`: `2x2` read as season 2 beside 24, so `01. Moonshine River`,
	// a pack's number with no season, had none
	it('numbers its files in the season its name says', async () => {
		const { releases } = await place(
			[dubStudio.request as PlaceRequest],
			Infinity,
			recordedSources(dubStudio.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0096697', tmdbId: 456 });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null ? null : `S${f.season}E${f.episode}`,
		]);
		expect(at).toEqual(dubStudio.placed);
		// TMDB's S24E1 "Moonshine River" to S24E22 "Dangers on a Train"
		expect(at.map(([, place]) => place)).toEqual(
			Array.from({ length: 22 }, (_, n) => `S24E${n + 1}`)
		);
	});
});

describe("a season's episode 0 that names its part in parentheses (Archer S03, 2026-12-04)", () => {
	it('places each part on the special TMDB titles with it', async () => {
		const { releases } = await place(
			[e00Parts.request as PlaceRequest],
			Infinity,
			recordedSources(e00Parts.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null ? null : `S${f.season}E${f.episode}`,
		]);
		expect(at).toEqual(e00Parts.placed);
		// TMDB's S0E3-E5 "Heart of Archness (1)" to "(3)", all three aired before season 3
		expect(at.filter(([path]) => path!.includes('Archness')).map(([, place]) => place)).toEqual(
			['S0E3', 'S0E4', 'S0E5']
		);
	});
});

describe("a season's episode 0 titled as TMDB titles one special (How the West Was Won, 2026-12-04)", () => {
	const placed = async (path: string) => {
		const request = e00Pilot.request as PlaceRequest;
		const { releases } = await place(
			[{ ...request, files: [{ path, folder: '' }] }],
			Infinity,
			recordedSources(e00Pilot.answers)
		);
		const [file] = releases[0].files;
		return file.season === null ? null : `S${file.season}E${file.episode}`;
	};

	it('places a short title on the one special titled so', async () => {
		const { releases } = await place(
			[e00Pilot.request as PlaceRequest],
			Infinity,
			recordedSources(e00Pilot.answers)
		);
		expect(
			releases[0].files.map((f) => [
				f.path,
				f.season === null ? null : `S${f.season}E${f.episode}`,
			])
		).toEqual(e00Pilot.placed);
		// TMDB's S0E1 "Pilot", the season's only special
		expect(await placed('How the West Was Won S01E00 Pilot.mkv')).toBe('S0E1');
	});

	it('leaves an episode 0 no special is titled as unplaced', async () => {
		expect(await placed('How the West Was Won S01E00 Promo.mkv')).toBeNull();
		expect(await placed('How the West Was Won S01E00.mkv')).toBeNull();
	});
});

describe("a running number between a file's episode and its title (Thomas & Friends, 2026-12-04)", () => {
	// `S02E01 - 027 - Thomas, Percy and the Coal`: 027 was read as the end of a range S2E1-27, and as
	// a segment title before "Thomas, Percy and the Coal", which put every file a place early
	it('places each file on its own episode', async () => {
		const { releases } = await place(
			[runningBeforeTitle.request as PlaceRequest],
			Infinity,
			recordedSources(runningBeforeTitle.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0086815', tmdbId: 2304 });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(at).toEqual(runningBeforeTitle.placed);
		// TMDB's S2E1 "Thomas, Percy and the Coal" to S2E26, one file each
		expect(at.map(([, place]) => place)).toEqual(
			Array.from({ length: 26 }, (_, n) => `S2E${n + 1}`)
		);
	});

	it('reads a title starting with a number of its own after the running number as no range', async () => {
		const { releases } = await place(
			[runningBeforeNumbered.request as PlaceRequest],
			Infinity,
			recordedSources(runningBeforeNumbered.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0434665', tmdbId: 30984 });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		// `S06E05 - 114 - Reunion Ichigo and Rukia` is S1E114 "Reunion, Ichigo and Rukia and Soul
		// Reapers" by its running number, not S1E41, which TMDB titles as the file's title alone
		expect(at).toEqual(runningBeforeNumbered.placed);
		const of = (part: string) => at.find(([path]) => path!.includes(part))![1];
		// `S11E02 - 207 - 12th Divisions New Captain` read as S1E207-217 and `S16E01 - 343 - 3rd Year
		// High School Student!` as S1E343-345, which took TMDB's S1E208 "Aizen and the Genius Boy",
		// S1E344 and S1E345 from the files numbered so
		expect(of('S11E02 - 207')).toBe('S1E207');
		expect(of('S11E03 - 208')).toBe('S1E208');
		expect(of('S16E01 - 343')).toBe('S1E343');
		expect(of('S16E02 - 344')).toBe('S1E344');
		expect(of('S16E03 - 345')).toBe('S1E345');
	});
});

describe('segment titles joined by "and" or "&" (production\'s placement misses, 2026-12-04)', () => {
	const placed = async (
		fixture: { request: unknown; answers: unknown; placed: unknown },
		tmdbId: number
	) => {
		const { releases } = await place(
			[fixture.request as PlaceRequest],
			Infinity,
			recordedSources(fixture.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(at).toEqual(fixture.placed);
		return (part: string) => at.find(([path]) => path!.includes(part))![1];
	};

	it('parts the titles at an `&` where each names an episode', async () => {
		const at = await placed(joinedByAnd, 155780);
		// TMDB's S1E31 "Dynamic Du-Oh-No" and S1E32 "To the Batmobile!", unplaced before
		expect(at('Dynamic.Du-Oh-No.&.To.the.Batmobile')).toBe('S1E31-32');
		// S1E6 "Sidekicked to the Curb" and S1E7 "Keep Calm and Roll On", an "and" of its own
		expect(at('Sidekicked.to.the.Curb.&.Keep.Calm.and.Roll.On')).toBe('S1E6-7');
		expect(at('Bibis.Bad.Day.&.A.Jet.Out.of.Water.&.Batty.Body.Swap')).toBe('S1E35-37');
		// S1E16 "Grass Is Greener" and S1E18 "Bam's Clawful Mistake" are no run: the file is the episode
		// its first names, as a file numbered `S01E23E26` is, not the S1E18 between its neighbours'
		expect(at('Grass.is.Greener.&.Bams.Clawful.Mistake')).toBe('S1E16');
	});

	it('parts them at a spelled "and" where each names an episode of a run', async () => {
		const at = await placed(joinedByAndSpelled, 387);
		// TMDB's S8E21 "Patrick's Staycation" and S8E20 "Walking the Plankton", in TMDB's order
		expect(at("Patrick's.Staycation.and.Walking.the.Plankton")).toBe('S8E20-21');
		// S8E40 "Karen 2.0" and S8E36 "InSPONGEiac", S8E49 and S8E51: no runs, the first's episode
		expect(at('Karen.2.0.and.InSpongeiac')).toBe('S8E40');
		expect(at('Team.Up.Is.Go.and.Chum.Fricassee')).toBe('S8E49');
	});

	it('takes a file its title placed nowhere off every episode of a titled run', async () => {
		const at = await placed(joinedByAndSpelled, 387);
		// `S08E12.Barnacle.Face.&.Pet.Sitter.Pat` is S8E13-14; `S08E14.Bubble.Trouble.&.The.Way.of.the.
		// Sponge`, TMDB's S8E28 "Bubble Troubles" and S8E27, went by its number onto S8E14 beside it
		expect(at('Barnacle.Face.&.Pet.Sitter.Pat')).toBe('S8E13-14');
		expect(at('Bubble.Trouble.&.The.Way.of.the.Sponge')).toBeNull();
		// and `S08E21.Squiditis.&.Demolition.Doofus` not onto S8E21, which `S08E08` holds with S8E20, but
		// onto S8E38 "Squiditis", its first segment, TMDB listing "Demolition Doofus" apart from it
		expect(at('Squiditis.&.Demolition.Doofus')).toBe('S8E38');
	});

	it('puts no file between its neighbours onto an episode a titled run holds', async () => {
		const at = await placed(joinedByCommas, 82);
		// `S01E19 - Meatballs or Consequences & A Moving Experience` is S1E42-43 and `S01E21` begins at
		// S1E44: `S01E20 - Hitchcock Opening, Hearts of Twilight & The Boids` (S1E48-49 and an opening
		// TMDB lists not) went between them onto S1E43
		expect(at('S01E19 - Meatballs or Consequences')).toBe('S1E42-43');
		expect(at('S01E20 - Hitchcock Opening')).toBeNull();
	});

	it('reads the titles as the run every word divides into where a mark parts some alone', async () => {
		const at = await placed(joinedByCommas, 82);
		// TMDB's S1E4 "Yakko's World", S1E5 "Cookies for Einstein" and S1E6 "Win Big": cut at the comma
		// alone, `Cookies for Einstein & Win Big` named nothing and the run came out one short
		expect(at("S01E02 - Yakko's World, Cookies for Einstein & Win Big")).toBe('S1E4-6');
		// S3E1 "Deduces Wild" to S3E3 "U.N. Me", unplaced before
		expect(at('S03E03 - Deduces Wild, Rest in Pieces & U.N. Me')).toBe('S3E1-3');
		// S1E87, S1E132 and S1E133 are no run: on S1E87-88 before, which `S01E35` holds; the episode
		// that begins the longest run of its segments, S1E132 "A Christmas Plotz", the opening another's
		expect(at('S01E49 - Very Special Opening, A Christmas Plotz')).toBe('S1E132');
	});
});

describe("segment titles naming a run that holds the file's own number (production's placement misses, 2026-12-04)", () => {
	it('places the file on the whole run, not the one episode at its number', async () => {
		const [c] = segmentRunAtNumber.cases;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(segmentRunAtNumber.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
			f.part ?? null,
		]);
		expect(at).toEqual(c.placed);
		const of = (title: string) => at.find(([path]) => String(path).includes(title))![1];
		// TMDB's S4E2 "First Day of Med School" and S4E3 "Stuffy Gets His Scrubs": on S4E3 alone before,
		// the title agreeing with the episode at its number
		expect(of('S04E03.First.Day.of.Med.School')).toBe('S4E2-3');
		// S4E4 "Night Shift" and S4E5 "Check-Up Chilly"
		expect(of('S04E04.Night.Shift')).toBe('S4E4-5');
		// S4E33 "Lambie Stuffy Switcharoo" and S4E34 "The Sleepwalking King", the first spelled otherwise
		expect(of('S04E19.Lambie.Stuffy.Switcheroo')).toBe('S4E33-34');
	});
});

describe("a title's word that is also a release's tag (production's placement misses, 2026-12-04)", () => {
	it("reads the word as the title's where an episode of the season holds it beside its neighbour", async () => {
		const [c] = tagWordsInTitles.cases;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(tagWordsInTitles.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
			f.part ?? null,
		]);
		expect(at).toEqual(c.placed);
		// TMDB's S10E36 "Pups Save the Elephant Spa" and S10E37 "Pups Save an Underwater Otis": unplaced
		// before, `Spa` read as a Spanish dub's tag and the title cut before it
		expect(at.find(([path]) => String(path).includes('Elephant.Spa'))![1]).toBe('S10E36-37');
	});
});

describe("an unmarked first part beside its marked second (production's placement misses, 2026-12-04)", () => {
	const placed = async (name: string) => {
		const c = unmarkedFirstParts.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(unmarkedFirstParts.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
			f.part ?? null,
		]);
		expect(at).toEqual(c.placed);
		return (title: string) => at.find(([path]) => String(path).includes(title))![1];
	};

	it('places the unmarked one on the "(1)" where the marked one took the "(2)"', async () => {
		// TMDB's S1E3 "Angel of Mercy (1)" and S1E4 "Angel of Mercy (2)": both files were on S1E4
		const ratched = await placed('Ratched');
		expect(ratched('S01E04.Angel.of.Mercy')).toBe('S1E3');
		expect(ratched('S01E05.Angel.of.Mercy.Part.II')).toBe('S1E4');
		// S1E11 "Apprentice (1)" and S1E12 "Apprentice (2)"
		const titans = await placed('Юные Титаны');
		expect(titans('S01E12.Apprentice')).toBe('S1E11');
		expect(titans('S01E13.Apprentice.Pt.II')).toBe('S1E12');
		// a pair already apart stays as it is: S2E12 "Aftershock (1)", S2E13 "Aftershock (2)"
		expect(titans('S02E12.Aftershock')).toBe('S2E12');
		expect(titans('S02E13.Aftershock.Pt.II')).toBe('S2E13');
	});
});

describe("one segment of an episode TMDB titles by its segments (production's placement misses, 2026-12-04)", () => {
	const placed = async (name: string, parts = true) => {
		const c = segmentOfEpisode.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: parts || undefined }],
			Infinity,
			recordedSources(segmentOfEpisode.answers)
		);
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
			f.part ?? null,
		]);
		if (parts) expect(at).toEqual(c.placed);
		return (title: string) => at.find(([path]) => String(path).includes(title))!.slice(1);
	};

	it("places a file titled as one of an episode's segments as that part of it", async () => {
		// TMDB's S1E11 "Occupation / Resistance", 88 minutes
		const terra = await placed('Terra.Nova');
		expect(terra('S01E11 - Occupation')).toEqual(['S1E11', 1]);
		expect(terra('S01E12 - Resistance')).toEqual(['S1E11', 2]);
		// every episode "A / B" (S1E6 "Mr. Flabby Dabby Wabby Jabby / Ice Ice Daddy"), the pack one file
		// a segment: E12-E20 were unplaced and E2-E11 went by their numbers onto episodes they are not
		const jelly = await placed('Jellystone');
		expect(jelly('S01E02.Gorilla.in.Our.Midst')).toEqual(['S1E1', 2]);
		expect(jelly('S01E11.Mr.Flabby.Dabby.Wabby.Jabby')).toEqual(['S1E6', 1]);
		expect(jelly('S01E12.Ice.Ice.Daddy')).toEqual(['S1E6', 2]);
		expect(jelly('S01E20.A.Town.Video.Welcome.to.Jellystone')).toEqual(['S1E10', 2]);
	});

	it('parts a title at a `;` or a bare `/` only of an episode as long as two', async () => {
		// S7E22 "And Lots of Security...; Come on Over for Dinner", 86 minutes in a season of 43
		const housewives = await placed('Desperate Housewives');
		expect(housewives('S07E23 - Come On Over for Dinner')).toEqual(['S7E22', 2]);
		expect(housewives('S08E23 - Finishing the Hat')).toEqual(['S8E22', 2]);
		// S2E2 "Cold Blood, Warm Hearts/The Spider and the Flies" runs 22 minutes like every other: a
		// `/` that may part two names of one title
		const crypt = await placed('Tales from the Cryptkeeper');
		expect(crypt('S02E03 The Spider and the Flies')).toEqual([null, null]);
	});

	it('places no later part for a caller that does not read parts', async () => {
		const terra = await placed('Terra.Nova', false);
		expect(terra('S01E11 - Occupation')).toEqual(['S1E11', null]);
		expect(terra('S01E12 - Resistance')).toEqual([null, null]);
	});
});

/** Each recorded case's files as `[path, 'S3E22', part]`, placed by its fixture's answers alone. */
const placedCases = async (fixture: {
	answers: any;
	cases: { request: unknown; placed: unknown }[];
}) => {
	const out: [string, string | null, number | null][][] = [];
	for (const c of fixture.cases) {
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(fixture.answers)
		);
		out.push(
			releases[0].files.map((f) => [
				f.path,
				f.season === null
					? null
					: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
				f.part ?? null,
			])
		);
	}
	expect(out).toEqual(fixture.cases.map((c) => c.placed));
	return (title: string) =>
		out
			.flat()
			.find(([path]) => path.includes(title))!
			.slice(1);
};

describe("a title TVDB and TMDB date months apart in one season (production's placement misses, 2026-12-05)", () => {
	it("places an untitled file on the episode TMDB titles as TVDB's at its number", async () => {
		const at = await placedCases(tvdbTitlesApart);
		// TVDB's S3E18 "Earshot", dated 1999-04-21 as scheduled, is TMDB's S3E22, dated 1999-09-21 as
		// it aired; `S03E18` was left unplaced, its number another episode's on TMDB (S3E18 "Choices")
		expect(at('Buffy.The.Vampire.Slayer.S03E18.')).toEqual(['S3E22', null]);
		expect(at('Buffy.The.Vampire.Slayer.S03E19.')).toEqual(['S3E18', null]);
		// TVDB's S2E22 "Up on a Roof" (1987-05-06) is TMDB's S2E20 (1987-02-27)
		expect(at('Perfect.Strangers.S02E22.')).toEqual(['S2E20', null]);
	});
});

describe("TVDB's segments of TMDB's half-hours, numbered past TMDB's season (production's placement misses, 2026-12-05)", () => {
	it("places an untitled file on the part of TMDB's episode whose segment TVDB titles at its number", async () => {
		const at = await placedCases(tvdbPartsPastTmdb);
		// TVDB lists Coven Academy's 21 segments on one day, TMDB its 10 half-hours "A / B": TVDB's
		// S1E12 "Between Worlds" is part 1 of TMDB's S1E6 "Between Worlds / What She Saw"
		expect(at('Coven.Academy.S01E12.')).toEqual(['S1E6', 1]);
		expect(at('Coven.Academy.S01E14.')).toEqual(['S1E7', 1]);
		// TVDB lists five Richie Rich segments a day, TMDB titles three: S2E39 "No Substitute for a
		// Watch Dog [Treasure Chest]" is the second of S2E8's, S3E19 "Guard Dog" the third of S3E5's
		expect(at('S02E39 - No Substitute')).toEqual(['S2E8', 2]);
		expect(at('S03E19 - Guard Dog')).toEqual(['S3E5', 3]);
		// but never another segment than the file's title names: TVDB's S4E6 is "The Ends of the
		// Earth", part 2 of S4E3, and this file is titled as its part 1, "The Snowman Cometh"
		expect(at('S04E06 - The Snowman Cometh')).toEqual([null, null]);
	});
});

describe("a revival TVDB numbers on as its series' later seasons, a show of its own on TMDB (production's placement misses, 2026-12-05)", () => {
	it("answers each file as TVDB's episode at its numbers, with the TMDB episode TMDB's find names for it", async () => {
		const at = await placedCases(tvdbRevivalSeasons);
		// TVDB keeps Whose Line Is It Anyway?'s 2013 revival (TMDB 64978, no TVDB id) as seasons 9 on of
		// the 1998 series (76808). MUXED's `S10` pack holds TVDB's 24 episodes of 2014, TMDB's S2:
		// E01-E10 went onto TMDB's S10 (2021) and were answered as TVDB's S18, E11-E24 were unplaced
		expect(at('US.S10E01.')).toEqual(['S10E1', null]);
		expect(at('US.S10E24.')).toEqual(['S10E24', null]);
		// and its `S14` pack named a season TMDB lacks (TVDB's S14 is TMDB's S6)
		expect(at('US.S14E12.')).toEqual(['S14E12', null]);
		const { releases } = await place(
			[tvdbRevivalSeasons.cases[1].request as PlaceRequest],
			Infinity,
			recordedSources(tvdbRevivalSeasons.answers)
		);
		expect(releases[0].tvdbId).toBe(76808);
		// TVDB's S10E1 "Kat Graham" (2014-03-21) is TMDB's S2E1
		const ids = recordedSources(tvdbRevivalSeasons.answers);
		const s2 = await ids.season(64978, 2);
		const first = releases[0].files.find((f) => f.path.includes('US.S10E01.'))!;
		expect(first.how).toBe('tvdbSeries');
		expect(first.tmdbEpisodeId).toBe(s2.episodes.find((e: any) => e.episode_number === 1).id);
	});
});

describe("TVDB's two halves of a Korean broadcast, numbered past TMDB's season (production's placement misses, 2026-12-05)", () => {
	it('places a file on the half of TMDB\'s episode that TVDB lists as "X" and "X Ⅱ" that day', async () => {
		const at = await placedCases(tvdbSplitBroadcast);
		// TVDB's aired order lists Doctor John's 16 episodes as 32 halves: S1E29 "떠나는 사람의 마음" and
		// S1E30 "떠나는 사람의 마음 Ⅱ" (2019-09-06) are TMDB's S1E15 of that day
		expect(at('Doctor.John.2019.S01E30.')).toEqual(['S1E15', 2]);
		expect(at('Doctor.John.2019.S01E20.')).toEqual(['S1E10', 2]);
		// Distorted's halves run 60 and 35 minutes, where TMDB gives its S1E9 30
		expect(at('Distorted.2017.S01E18.')).toEqual(['S1E9', 2]);
	});
});

describe("a dub's season 1 numbered on through TMDB's seasons, as the show's absolute group does (production's placement misses, 2026-12-05)", () => {
	it("places a season 1 number past TMDB's season 1 on the episode the absolute group lists at it", async () => {
		const at = await placedCases(absoluteGroupPastSeason);
		// `Kurulus.Osman.S01.DUB.WEBRip.1080p` runs `S01E001`-`S01E085` where TMDB lists seasons of 27
		// and 37; TMDB's group "ترقيم مستمر" (type 2) lists E036 at S2E9, which TMDB titles "Episode 36"
		expect(at('S01E027.')).toEqual(['S1E27', null]);
		expect(at('S01E028.')).toEqual(['S2E1', null]);
		expect(at('S01E036.')).toEqual(['S2E9', null]);
		expect(at('S01E085.')).toEqual(['S3E21', null]);
	});
});

describe("a pack in TVDB's alternate order, its seasons as long as that order's (production's placement misses, 2026-12-05)", () => {
	it("places each file on the TMDB episode TVDB's alternate order titles at its numbers", async () => {
		const at = await placedCases(tvdbAlternateOrder);
		// TURG's Amazon `The Office S01-S09` runs to 6, 22, 25, 19, 28, 26, 27, 24 and 27, as TVDB's
		// alternate order does, where TMDB lists 23, 14, 26, 24, 24 and 23 in seasons 3 to 9: its
		// `S07E23` is that order's "Goodbye, Michael (2)", the second part of TMDB's S7E21, and was
		// placed on S7E22 "The Inner Circle"; `S07E27` "Search Committee (2)" was unplaced
		expect(at('S07E22.')).toEqual(['S7E21', 1]);
		expect(at('S07E23.')).toEqual(['S7E21', 2]);
		expect(at('S07E24.')).toEqual(['S7E22', null]);
		expect(at('S07E27.')).toEqual(['S7E24', 2]);
		// "A Benihana Christmas (2)", not TMDB's S3E11 "Back from Vacation"
		expect(at('S03E11.')).toEqual(['S3E10', 2]);
		expect(at('S09E27.')).toEqual(['S9E23', 2]);
	});
});

describe("two copies of an episode in one release (production's placement misses, 2026-12-05)", () => {
	it('places a copy named by the show and its numbers alone beside the copy its title placed', async () => {
		const at = await placedCases(episodeCopies);
		// `2018 - The Blacklist Season 05` holds `S05E08 Ian Garvey.mkv` and `The Blacklist S05E08.mkv`
		expect(at('S05E08 Ian Garvey')).toEqual(['S5E8', null]);
		expect(at('The Blacklist S05E08.mkv')).toEqual(['S5E8', null]);
		// Bob's Burgers' `Season 5` folder beside NOMA's season 5
		expect(at('Bobs.Burgers.S05E01.1080p.WEB')).toEqual(['S5E1', null]);
		// a copy named as another show still yields: House Calls is no Ghost Adventures episode
		expect(at('Ghost Adventures S01E01 ')).toEqual(['S1E1', null]);
		expect(at('Ghost.Adventures.House.Calls.S01E01')).toEqual([null, null]);
	});
});

describe("a special TVDB's DVD order numbers in two parts (Star Wars Rebels S01, production's placement misses, 2026-12-05)", () => {
	it('places the two files as the parts of the special TMDB lists whole', async () => {
		const at = await placedCases(tvdbSpecialParts);
		// the BluRay's 15 files are TVDB's DVD order, which opens with "Spark of Rebellion (1)" and "(2)",
		// TMDB's S0E5 "Spark of Rebellion" (45 minutes); both were left unplaced
		expect(at('Star.Wars.Rebels.S01E01.1080p')).toEqual(['S0E5', 1]);
		expect(at('Star.Wars.Rebels.S01E02.1080p')).toEqual(['S0E5', 2]);
		expect(at('Star.Wars.Rebels.S01E03.1080p')).toEqual(['S1E1', null]);
		expect(at('Star.Wars.Rebels.S01E15.1080p')).toEqual(['S1E13', null]);
	});
});

describe("a show's files numbered in another of its series, or another numbering", () => {
	// rex on fun (2026-12-05): 50 Bleach files sat in the wrong series, Thousand-Year Blood War
	// (TMDB's season 2, TVDB's 17) among the 2004 run's episodes and the reverse (see the fixtures README)
	const ask = async (name: string) => {
		const c = bleachSlots.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			{
				...recordedSources(bleachSlots.answers),
				// content-identifier could not be asked when these were recorded
				identifier: async () => null,
				anime: async () =>
					buildAnimeIndex(
						{
							byAnidb: new Map(
								bleachSlots.answers.anime.entries.map((e) => [e.anidbId, e])
							),
						} as never,
						bleachSlots.answers.anime.titles
					),
			},
			async (unknown) => unknown.map(() => null)
		);
		expect(releases[0]).toEqual(c.expect);
		return { before: c.before, files: releases[0].files };
	};
	const at = (files: { season: number | null; episode: number | null }[]) =>
		files.map((f) => [f.season, f.episode]);

	it("keeps a pack named for TVDB's season on the season TMDB numbers its files in", async () => {
		// `Season 17`'s `Bleach (2004) - s02e01 - [Almighty BD]`: TMDB's S2E1, not TVDB's S2E1 (TMDB's S1E21)
		const { before, files } = await ask('Season 17');
		const episodes = files.filter((f) => f.path.includes('[Almighty BD]'));
		expect(before.slice(0, 21)).toEqual(Array.from({ length: 21 }, (_, n) => [1, n + 21]));
		expect(at(episodes)).toEqual(Array.from({ length: 26 }, (_, n) => [2, n + 1]));
	});

	it("counts a file titled the show's name and its own number through the show", async () => {
		// Hulu's `BLEACH.S02E22.Sub.Bleach.22` and `S02E23.Dub.Bleach.23`: TVDB's season 2, the 22nd and 23rd
		expect(at((await ask('BLEACH.S02E22.Sub')).files)).toEqual([[1, 22]]);
		expect(at((await ask('BLEACH.S02E23.Dub')).files)).toEqual([[1, 23]]);
	});

	it("numbers a scene name that titles one of the show's series in that series", async () => {
		expect(at((await ask('Bleach.Thousand.Year.Blood.War.S01E43')).files)).toEqual([[2, 43]]);
		expect(at((await ask('Bleach - Thousand-Year Blood War - S01E01')).files)).toEqual([
			[2, 1],
		]);
		// a group hyphened before the show's name
		expect(at((await ask('Feibanyama-Bleach Thousand Year Blood War S01E44')).files)).toEqual([
			[2, 44],
		]);
	});

	it("reads a one-letter title at the file's number in the other season titled so", async () => {
		// TMDB's S2E27 is "A"; S1E27 is "Release the Death Blow!"
		expect(at((await ask('BLEACH.S01E27.A.')).files)).toEqual([[2, 27]]);
		expect(at((await ask('BLEACH.S01E41.GOD.OF.THUNDER')).files)).toEqual([[2, 41]]);
	});

	it('keeps a file on the running number its code agrees with, whatever its title names', async () => {
		// `S06E05 - 114 - Reunion Ichigo and Rukia`: S1E114 "Reunion, Ichigo and Rukia and Soul
		// Reapers", not S1E41 "Reunion, Ichigo and Rukia"
		const { before, files } = await ask('Bleach (2004)');
		const n = files.findIndex((f) => f.path.includes(' - 114 - '));
		expect(before[n]).toEqual([1, 41]);
		expect(at([files[n]])).toEqual([[1, 114]]);
		// nor is a number its title begins with a range's end, once the running number is read: `S11E02 -
		// 207 - 12th Divisions…` was S1E207-217 and kept `- 208 -` off its episode, `S16E01 - 343 - 3rd
		// Year…` S1E343-345 and kept `- 344 -` and `- 345 -` off theirs
		const fixed = [207, 208, 343, 344, 345].map((count) =>
			files.findIndex((f) => f.path.includes(` - ${count} - `))
		);
		expect(fixed.map((m) => [files[m].season, files[m].episode, files[m].episodeEnd])).toEqual([
			[1, 207, null],
			[1, 208, null],
			[1, 343, null],
			[1, 344, null],
			[1, 345, null],
		]);
		// and no other file of the pack moves
		const others = (_: unknown, m: number) => m !== n && !fixed.includes(m);
		expect(at(files).filter(others)).toEqual(before.filter(others));
	});

	it('still places a file by a title that names another episode outright, running number or not', async () => {
		// Firefly's DVD-ordered `S01E01.Serenity` is TMDB's S1E11; a `- 001 -` before the title changes nothing
		const { releases } = await place(
			[
				{
					...(firefly.request as PlaceRequest),
					files: [{ path: 'Firefly - S01E01 - 001 - Serenity.mkv', folder: '' }],
				},
			],
			Infinity,
			recordedSources(firefly.answers)
		);
		expect(at(releases[0].files)).toEqual([[1, 11]]);
	});
});

describe('placeReleases over real releases', () => {
	it.each(cases.map((c) => [c.request.files[0].path, c] as const))('%s', async (_, c) => {
		const { releases, complete } = await place([c.request as PlaceRequest]);
		expect(complete).toBe(true);
		expect(releases[0]).toEqual(c.expect);
	});

	const named = (name: string) => cases.find((c) => c.request.name.startsWith(name))!;

	// zurg reads exactly this as "skipped, ask again next pass" when `complete` is false, and
	// stores nothing for it
	const skippedShape = (request: PlaceRequest) => ({
		kind: null,
		imdbId: null,
		tmdbId: null,
		files: request.files.map(({ path }) => ({
			path,
			season: null,
			episode: null,
			episodeEnd: null,
			how: null,
			tmdbEpisodeId: null,
		})),
		skipped: true,
	});

	it('answers a release past the time budget in the shape zurg asks again for, files in order', async () => {
		const family = named('Family Guy').request as PlaceRequest;
		const foodWars = named('[Reza] Food Wars').request as PlaceRequest;
		const { releases, complete } = await place([family, foodWars], 0);
		expect(complete).toBe(false);
		expect(releases).toEqual([skippedShape(family), skippedShape(foodWars)]);
	});

	it('answers skipped when TMDB could not be asked', async () => {
		const family = named('Family Guy').request as PlaceRequest;
		const down = { ...sources, find: async () => null };
		expect(await place([family], Infinity, down)).toEqual({
			releases: [skippedShape(family)],
			complete: false,
		});
		const noShow = { ...sources, show: async () => null };
		expect((await place([family], Infinity, noShow)).releases[0]).toEqual(skippedShape(family));
	});

	it('answers a release whose id TMDB cannot use with the id sent, so it never reads as skipped', async () => {
		// zurg pushed tt10710138, which TMDB's find knows nothing by: IMDb's own list numbers it
		const abridged = named('[iKaos] TFS Dragon Ball Z Abridged');
		expect(recorded.find[abridged.request.imdbId!]).toEqual({
			movie_results: [],
			tv_results: [],
			tv_episode_results: [],
		});
		const { releases, complete } = await place([abridged.request as PlaceRequest]);
		expect(complete).toBe(true);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt10710138', tmdbId: null });
		expect(releases[0].skipped).toBeUndefined();
	});

	it('answers skipped when the identifier could not be asked about a name', async () => {
		const hibike = named('[Erai-raws] Hibike Euphonium 3').request as PlaceRequest;
		const { releases, complete } = await place(
			[{ ...hibike, imdbId: null }],
			Infinity,
			sources,
			async (list) => list.map(() => undefined)
		);
		expect(complete).toBe(false);
		expect(releases[0].skipped).toBe(true);
	});

	it('holds a fansub release back while the anime index cannot load, rather than place it on its own numbers', async () => {
		const hibike = named('[Erai-raws] Hibike Euphonium 3').request as PlaceRequest;
		const family = named('Family Guy').request as PlaceRequest;
		const { releases } = await place([hibike, family], Infinity, {
			...sources,
			anime: async () => null,
		});
		expect(releases[0].skipped).toBe(true);
		expect(releases[1]).toMatchObject({ kind: 'tv', files: [{ season: 11, episode: 16 }] });
	});

	it("names a show the anime index found by that show's own IMDb id, never the one sent", async () => {
		// zurg pushed tt2922300 (Monogatari Series: Second Season), a title TMDB's find knows nothing by
		const second = named('[smol] Monogatari Series Second Season');
		expect(second.request.imdbId).toBe('tt2922300');
		expect(second.expect).toMatchObject({ kind: 'tv', imdbId: 'tt1480925', tmdbId: 46195 });
	});

	it("takes a file its title did not place off an episode another file's title names", async () => {
		// TMDB's S6E16 is "The One with Unagi", the pack's S06E17
		const friends = named('Friends.S06');
		expect(friends.expect.files.map((f) => [f.season, f.episode])).toEqual([
			[null, null],
			[6, 16],
		]);
	});

	it('reads an episode id as its show and a film id on a release of seasons as a name to identify', async () => {
		const ben10 = named('Ben 10 Omniverse');
		expect(recorded.episodeShow[ben10.request.imdbId!]).toBe('tt2293002');
		expect(ben10.expect).toMatchObject({ imdbId: 'tt2293002', tmdbId: 46922 });
		// DMM's hash map files Star Wars: The Clone Wars S02 under the 2008 film
		const cloneWars = named('Star.Wars.The.Clone.Wars');
		expect(recorded.find[cloneWars.request.imdbId!].movie_results).toEqual([{ id: 12180 }]);
		expect(cloneWars.expect).toMatchObject({ kind: 'tv', imdbId: 'tt0458290', tmdbId: 4194 });
	});
});

/** A recorded case by the start of its release's name, sent with its IMDb id or without. */
const recordedCase = (name: string, withId = true) =>
	cases.find((c) => c.request.name.startsWith(name) && Boolean(c.request.imdbId) === withId)!;
const placedAt = (release: { files: { season: number | null; episode: number | null }[] }) =>
	release.files.map((f) => [f.season, f.episode]);

describe('a release whose IMDb id names a show TMDB no longer has', () => {
	// zurg pushed tt14986406 (IMDb's own title for Thousand-Year Blood War); DMM's cached find
	// names show 335660, which TMDB answers with a 404
	const tybw = [
		['[Lazier] Bleach Thousand-Year Blood War - 27', [2, 27]],
		['Bleach.Thousand-Year.Blood.War.S17E45', [2, 45]],
		['BLEACH.Thousand-Year.Blood.War.S04E01', [2, 41]],
		['[ToonsHub] Bleach - Thousand-Year Blood War - S17E20', [2, 20]],
		['[Feibanyama] Bleach Thousand Year Blood War S01E47', [2, 47]],
	] as const;

	it("is placed on Bleach's season 2 by its name, never answered skipped", async () => {
		expect(recorded.find.tt14986406.tv_results).toEqual([{ id: 335660 }]);
		expect(recorded.show['335660'].status_code).toBe(34);
		for (const [name, at] of tybw) {
			const { releases, complete } = await place([
				recordedCase(name).request as PlaceRequest,
			]);
			expect(complete).toBe(true);
			expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0434665', tmdbId: 30984 });
			expect(placedAt(releases[0])).toEqual([at]);
		}
	});

	it("is placed the same when TMDB's find names its one-episode stub instead", async () => {
		// TMDB's own find today: `Bleach: Sennen Kessen-hen`, one season holding an E13 alone
		expect(liveFind.tt14986406.tv_results).toEqual([{ id: 336301 }]);
		expect(recorded.show['336301'].seasons).toEqual([
			{ season_number: 1, episode_count: 1, air_date: null },
		]);
		const live = {
			...sources,
			find: async (id: string) => (liveFind as any)[id] ?? recorded.find[id] ?? null,
		};
		for (const [name, at] of tybw) {
			const request = recordedCase(name).request as PlaceRequest;
			const { releases } = await place([request], Infinity, live);
			expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 30984 });
			expect(placedAt(releases[0])).toEqual([at]);
		}
	});

	it("reads a part's season as its cour: TYBW's S04E01 is the Calamity's first", async () => {
		const mythicore = recordedCase('BLEACH.Thousand-Year.Blood.War.S04E01');
		const { releases } = await place([mythicore.request as PlaceRequest]);
		expect(releases[0].files[0]).toMatchObject({ season: 2, episode: 41, how: 'anime' });
		// TMDB's S2E41 is "GOD OF THUNDER", which VARYG's `S01E41.GOD.OF.THUNDER` names
		const s2 = recorded.season['30984/2'].episodes;
		expect(s2.find((e: any) => e.episode_number === 41).name).toBe('GOD OF THUNDER');
	});

	it("tells TMDB's 404 from a read that failed, which is asked again", async () => {
		const getTmdbTvInfo = vi.fn();
		vi.mocked(getMetadataCache).mockReturnValue({ getTmdbTvInfo } as any);
		getTmdbTvInfo.mockRejectedValueOnce(
			Object.assign(new Error('Request failed with status code 404'), {
				response: { status: 404, data: recorded.show['335660'] },
			})
		);
		expect(await cachedSources.show(335660)).toEqual(recorded.show['335660']);
		getTmdbTvInfo.mockRejectedValueOnce(new Error('timeout of 10000ms exceeded'));
		expect(await cachedSources.show(335660)).toBeNull();
	});

	// `anime` reads TMDB's keywords off the show record placement already asks for, in that one call
	it("asks for a show's record with its keywords", async () => {
		const getTmdbTvInfo = vi.fn().mockResolvedValue({});
		vi.mocked(getMetadataCache).mockReturnValue({ getTmdbTvInfo } as any);
		await cachedSources.show(30983);
		expect(getTmdbTvInfo).toHaveBeenCalledTimes(1);
		expect(getTmdbTvInfo.mock.calls[0][1].split(',')).toContain('keywords');
	});
});

describe('a scene release no IMDb id or identifier names', () => {
	it('is named by the anime index when its files are numbered episodes', async () => {
		const ep = recordedCase('Detective.Conan.EP1212', false);
		expect(recorded.identify[ep.request.name]).toBeNull();
		const { releases } = await place([ep.request as PlaceRequest]);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0131179', tmdbId: 30983 });
		expect(releases[0].files[0]).toMatchObject({ season: 1, episode: 1212, how: 'absolute' });
	});

	it('is left to the identifier when nothing says it is anime', async () => {
		// Netflix's Korean Kingdom, which the identifier does not name; the anime index's
		// `Kingdom` would put it on the anime's season 2
		const kingdom = recordedCase('Kingdom.S02E06', false);
		expect(recorded.identify[kingdom.request.name]).toBeNull();
		const { releases, complete } = await place([kingdom.request as PlaceRequest]);
		expect(complete).toBe(true);
		expect(releases[0]).toMatchObject({ kind: null, imdbId: null, tmdbId: null });
		expect(placedAt(releases[0])).toEqual([[null, null]]);
	});
});

describe('a fansub cour TMDB knows only as a film', () => {
	it("is placed on the show's episodes the anime index numbers it as", async () => {
		// tt43383343 is TMDB's movie 1669841, `Bleach: Thousand-Year Blood War - The Calamity`
		expect(recorded.find.tt43383343).toEqual({
			movie_results: [{ id: 1669841 }],
			tv_results: [],
			tv_episode_results: [],
		});
		for (const [name, at] of [
			['[Onalrie].Bleach.Sennen.Kessen.Hen', [2, 48]],
			['[Sakurato].Bleach', [2, 47]],
		] as const) {
			const { releases } = await place([recordedCase(name).request as PlaceRequest]);
			expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt0434665', tmdbId: 30984 });
			expect(placedAt(releases[0])).toEqual([at]);
		}
	});
});

describe('a batch whose title the parser cut short', () => {
	it("names `Motto To Love-Ru` by its whole title and keeps the batch's extras unplaced", async () => {
		const motto = recordedCase('[KH] Motto To Love-Ru');
		const { releases } = await place([motto.request as PlaceRequest]);
		expect(releases[0]).toMatchObject({ kind: 'tv', imdbId: 'tt1216222', tmdbId: 34742 });
		const byPath = new Map(releases[0].files.map((f) => [f.path, [f.season, f.episode]]));
		for (const extra of [
			'Menu - 01.mkv',
			'Menu - 06.mkv',
			'NCED - 01.mkv',
			'NCED - 02.mkv',
			'NCOP.mkv',
		]) {
			expect(byPath.get(extra)).toEqual([null, null]);
		}
		const episodes = releases[0].files.filter((f) => f.path.startsWith('[KH] Motto'));
		expect(episodes.map((f) => [f.season, f.episode])).toEqual(
			Array.from({ length: 12 }, (_, n) => [2, n + 1])
		);
	});
});

describe('a series of its own that TMDB files inside a show', () => {
	it("is never counted through the show's seasons when the anime index does not know it", async () => {
		// TMDB files Aim to be a Pokémon Master as Pokémon's S25E47-E57; nothing maps it there
		const pm = recordedCase('[Some-Stuffs] Pocket Monsters - Aim to be a Pokémon Master 10');
		const s25 = recorded.show['60572'].seasons.find((s: any) => s.season_number === 25);
		expect(s25.episode_count).toBe(57);
		const { releases } = await place([pm.request as PlaceRequest]);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 60572 });
		expect(placedAt(releases[0])).toEqual([[null, null]]);
	});
});

describe('a file named with its season, its episode and the show running number', () => {
	it('is left unplaced where TMDB counts the episode its season and episode lead to otherwise', async () => {
		// `S11E01 - 286` is the French dub's numbering; IMDb's S11E01 is TMDB's S1E271
		const vf = recordedCase('Détective.Conan.-.Inédits.VF');
		expect(recorded.seasonEpisodes['tt0131179/11']['1']).toBe('tt1015287');
		expect(recorded.find.tt1015287.tv_episode_results).toEqual([
			{ show_id: 30983, season_number: 1, episode_number: 271 },
		]);
		const { releases } = await place([vf.request as PlaceRequest]);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 30983 });
		expect(placedAt(releases[0])).toEqual([
			[null, null],
			[null, null],
			[null, null],
		]);
	});
});

describe('which title a release is, when the id sent places nothing or no id is sent', () => {
	// rex-fun's unmatched releases (2026-10-22) and every answer placing them needed, content-identifier's
	// own included: the ids came from DMM's hash map, which zurg fills from Plex's matcher
	const checks = titleChecks as any;
	const from = recordedSources(checks.answers);
	const ask: Identify = async (list) =>
		list.map(({ name }) => checks.answers.identify[name] ?? null);
	const check = (name: string) => checks.cases.find((c: any) => c.request.name.startsWith(name));
	const placeCase = async (name: string) =>
		(await place([check(name).request as PlaceRequest], Infinity, from, ask)).releases[0];

	it.each([
		// the id sent, and the show the identifier is sure of, where all the files place
		['The.Magicians.S03', 'tt7326322', 64432],
		['The.100.S04', 'tt6464966', 48866],
		['Love death robots - season 3', 'tt14586350', 86831],
	])(
		'drops the id sent for %s when its show holds none of the files',
		async (name, sent, show) => {
			expect(check(name).request.imdbId).toBe(sent);
			const placed = await placeCase(name);
			expect(placed).toEqual(check(name).expect);
			expect(placed.tmdbId).toBe(show);
			expect(placed.files.every((f: any) => f.season !== null)).toBe(true);
		}
	);

	it.each([
		// filed as Chihayafuru; its files read Dragon Ball Z Abridged, which TMDB's find does not know
		['Season 3', 'tt10710138'],
		// filed as Power Rangers HyperForce; Dino Charge numbers itself as the franchise's season 22
		['Power Rangers Dino Charge', 'tt3521854'],
	])(
		'names %s as the title the identifier is sure of, unplaced, when TMDB cannot number it',
		async (name, imdbId) => {
			const placed = await placeCase(name);
			expect(placed).toEqual(check(name).expect);
			expect(placed).toMatchObject({ kind: 'tv', imdbId, tmdbId: null });
		}
	);

	it.each([
		// unsure answers that spell the name's own title, whose show holds the files
		['ReZERO.-Starting.Life.in.Another.World-.S04E13', 65942],
		['Fairy.Tail.E180.', 46261],
		['JJBA - S06E05', 45790],
	])('names %s by the title it spells, checked by its files placing', async (name, show) => {
		const placed = await placeCase(name);
		expect(placed).toEqual(check(name).expect);
		expect(placed.tmdbId).toBe(show);
		expect(placed.files[0].season).not.toBeNull();
	});

	it('names an unnumbered release as the one film it spells', async () => {
		const placed = await placeCase('BOCCHI THE ROCK! Recap Part 2');
		expect(placed).toMatchObject({ kind: 'movie', imdbId: 'tt32576588', tmdbId: 1201387 });
	});

	it.each([
		// the release names its show; its file `The Avengers (EMH)` reads as the 1961 Avengers
		['Marvels THE AVENGERS', 33623],
		// sequels TMDB files under their show
		['[ARC] Mushishi Zoku Shou', 26867],
		['[smol] Monogatari Series Second Season', 46195],
	])('keeps the show of %s', async (name, show) => {
		const placed = await placeCase(name);
		expect(placed).toEqual(check(name).expect);
		expect(placed.tmdbId).toBe(show);
	});
});

describe('packs on fun numbered otherwise than TMDB (2026-10-22)', () => {
	// zurg's own requests for releases rex-fun showed unmatched, and the answers placing them
	// needed, anime dataset entries included (see the fixtures README)
	const from: PlacementSources = {
		...recordedSources(fun1022.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(fun1022.answers.anime.fribb as FribbAnimeEntry[]),
				fun1022.answers.anime.titles
			),
	};
	const placedHere = async (name: string) => {
		const c = fun1022.cases.find((c) => c.request.name.startsWith(name))!;
		return (await place([c.request as PlaceRequest], Infinity, from)).releases[0];
	};

	it.each(fun1022.cases.map((c) => [c.request.name, c] as const))('%s', async (_, c) => {
		const { releases, complete } = await place([c.request as PlaceRequest], Infinity, from);
		expect(complete).toBe(true);
		expect(releases[0]).toEqual(c.expect);
	});

	it("reads a fansub's version tag as no part of the title", async () => {
		// `[CyC] Mushishi v2.1`'s `Mushishi 01v2`: the anime index knows `Mushishi`, not
		// `Mushishi v2 1`, and TMDB's season 1 has the 26 episodes; its two DVD specials stay
		const release = await placedHere('[CyC] Mushishi');
		expect(placedAt(release)).toEqual(
			release.files.map((f) => {
				const at = /Mushishi (\d{2})v/.exec(f.path);
				return at ? [1, Number(at[1])] : [null, null];
			})
		);
	});

	it('cuts a scene word between the title and the tags', async () => {
		// the Frys pack numbers SpongeBob's segments on from TMDB's: `S10E24.Kenny.the.Cat.REPACK.1080p`
		// is TMDB's S9E15 "Kenny the Cat", which "kenny the cat repack" named nowhere
		const release = await placedHere('SpongeBob.SquarePants.1999.S10');
		const at = (title: string) =>
			placedAt(release)[release.files.findIndex((f) => f.path.includes(title))];
		expect(at('.Kenny.the.Cat.')).toEqual([9, 15]);
		expect(at('.Squid.Baby.')).toEqual([8, 46]);
	});

	it("places a file whose number after its episode is TMDB's title, not the show's count", async () => {
		const avengers = await placedHere('Marvels THE AVENGERS');
		const at = (release: Awaited<ReturnType<typeof placedHere>>, title: string) =>
			placedAt(release)[release.files.findIndex((f) => f.path.includes(title))];
		expect(at(avengers, 'S01 E15 - 459')).toEqual([1, 15]);
		expect(at(await placedHere('Family Guy - Seasons'), 'S07E12 - 420')).toEqual([7, 12]);
	});

	it('matches a title without its leading article and with its part spelled either way', async () => {
		const at = async (name: string, title: string) => {
			const release = await placedHere(name);
			return placedAt(release)[release.files.findIndex((f) => f.path.includes(title))];
		};
		expect(await at('Ben 10 Omniverse', 'S02E01 - Showdown Part 1')).toEqual([3, 1]);
		expect(await at('Marvels THE AVENGERS', 'Breakout, Part 2 of 2')).toEqual([1, 2]);
		expect(await at('QI', 'VG (Part 2)')).toEqual([10, 16]);
		expect(await at('Teenage Mutant Ninja Turtles', 'Tale of Master Yoshi')).toEqual([4, 19]);
	});

	it("numbers an English dub's seasons by TMDB's Dub Order", async () => {
		// TMDB's Dub Order for Medabots: the dub's season 2 is TMDB's season 1 out of order, its
		// season 3 TMDB's season 2 (Damashii), where S02E01 had been placed on Damashii's first
		const release = await placedHere('[Rillant] Medabots');
		const at = (code: string) =>
			placedAt(release)[release.files.findIndex((f) => f.path.includes(code))];
		expect([at('S01E06'), at('S02E01'), at('S03E01')]).toEqual([
			[1, 7],
			[1, 6],
			[2, 1],
		]);
	});

	it("reads a show's production code with its segment, the group's tag aside", async () => {
		// `The Amazing World of Gumball - 105a - The Pressure (720p.x264.ac3-5.1) [449]`: TMDB
		// lists the show by segment, S1E9 "The Pressure"; `[449]` had been read as the episode
		const release = await placedHere('The Amazing World of Gumball');
		const at = (code: string) =>
			placedAt(release)[release.files.findIndex((f) => f.path.includes(code))];
		expect([at('105a'), at('105b'), at('118b'), at('201a')]).toEqual([
			[1, 9],
			[1, 10],
			[1, 36],
			[2, 1],
		]);
	});
});

describe('a release whose titled files name another show than the one it was placed on', () => {
	// rex-fun's unmatched releases (2026-10-22) and every answer placing them needed, TMDB's TV
	// search and content-identifier's own answers included
	const sib = siblingShows as any;
	const from = recordedSources(sib.answers);
	const ask: Identify = async (list) =>
		list.map(({ name }) => sib.answers.identify[name] ?? null);
	const check = (name: string) => sib.cases.find((c: any) => c.request.name.startsWith(name));
	const placeCase = async (name: string) =>
		(await place([check(name).request as PlaceRequest], Infinity, from, ask)).releases[0];
	const at = (placed: any, path: string) => placed.files.find((f: any) => f.path.endsWith(path));

	it("moves Dino Charge's pack onto TMDB's Power Rangers, whose season 22 it is", async () => {
		// TMDB's find knows nothing by Dino Charge's IMDb id; Power Rangers titles S22E02 as the file does
		expect(sib.answers.find.tt3521854.tv_results).toEqual([]);
		const placed = await placeCase('Power Rangers Dino Charge');
		expect(placed).toEqual(check('Power Rangers Dino Charge').expect);
		expect(placed.tmdbId).toBe(2328);
		expect(
			at(placed, 'S22E02 - Past, Present and Fusion (480p x265 EDGE2020).mkv')
		).toMatchObject({
			season: 22,
			episode: 2,
		});
	});

	it("moves Batman TAS's seasons 2-3 onto The New Batman Adventures, which TMDB lists apart", async () => {
		const placed = await placeCase('Batman TAS Seasons 2-3');
		expect(placed).toEqual(check('Batman TAS Seasons 2-3').expect);
		// never the 1966 Batman its files spell (`Batman - 086 - Holiday Knights`): an unsure
		// answer overrides no id, and a show is taken here only by its episodes' titles
		expect(placed.tmdbId).toBe(4625);
		expect(at(placed, 'Batman - 086 - Holiday Knights   [DarkDream].mkv')).toMatchObject({
			season: 1,
			episode: 1,
		});
	});

	it('moves the 2003 Berenstain Bears off the 1985 show of the same name', async () => {
		const placed = await placeCase('Berenstain Bears (Cartoon');
		expect(placed).toEqual(check('Berenstain Bears (Cartoon').expect);
		expect(placed.tmdbId).toBe(4665);
		expect(at(placed, 'E54 (The Big Election).mp4')).toMatchObject({ season: 3, episode: 16 });
		// a title TMDB does not list is not counted onto another episode
		expect(at(placed, 'E53 (New Neighbors).mp4')).toMatchObject({
			season: null,
			episode: null,
		});
	});

	it.each([
		['[CyC] Mushishi v2.1', 26867],
		// TMDB's Monogatari, by Owarimonogatari's anime entry (smol's `S07E01` is its S4E1)
		['[smol] Owarimonogatari', 46195],
		['The Crocodile Hunter', 1904],
		// TMDB's search for Friends answers Among Friends and Thomas & Friends, no show of its name
		['Friends.1994', 1668],
	])('keeps %s on its show', async (name, show) => {
		const placed = await placeCase(name);
		// numbers only: the recorded anime index is older than the live one, which says `anime`
		// where this one says `absolute` for the same episodes
		const numbersOf = (r: any) => r.files.map((f: any) => [f.season, f.episode]);
		expect(numbersOf(placed)).toEqual(numbersOf(check(name).expect));
		expect(placed.tmdbId).toBe(show);
	});
});

describe("a series TMDB cannot use, numbered on IMDb's own list (zurg on fun, 2026-10-23)", () => {
	// TMDB has deleted Dragon Ball Z Abridged (tt10710138; tv/337297 answers status_code 34) and
	// its find knows neither it nor Digimon Adventure 02 (tt0243694); IMDb lists both by season
	// and episode, as Plex's agent does (plex://show/5d9c0885ef619b00204806bd, seasons 1-3 of
	// 12/22/33; Digimon Adventure 02 one season of 50)
	const from = {
		...recordedSources(imdbSeries.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(imdbSeries.answers.anime.fribb as FribbAnimeEntry[]),
				imdbSeries.answers.anime.titles
			),
	};
	const placedHere = async (name: string, imdbId?: string) => {
		const c = imdbSeries.cases.find(
			(c) => c.request.name.startsWith(name) && (!imdbId || c.request.imdbId === imdbId)
		)!;
		return (await place([c.request as PlaceRequest], Infinity, from)).releases[0];
	};
	const at = (release: Awaited<ReturnType<typeof placedHere>>, part: string) => {
		const file = release.files.find((f) => f.path.includes(part))!;
		return [file.season, file.episode, file.how];
	};

	it.each(imdbSeries.cases.map((c) => [c.request.name, c] as const))('%s', async (_, c) => {
		const { releases, complete } = await place([c.request as PlaceRequest], Infinity, from);
		expect(complete).toBe(true);
		expect(releases[0]).toEqual(c.expect);
	});

	it("places a pack's files by their titles on IMDb's seasons, and by TFS's count through its parts", async () => {
		const pack = await placedHere('[iKaos] TFS Dragon Ball Z Abridged Collection');
		expect(pack).toMatchObject({ kind: 'tv', imdbId: 'tt10710138', tmdbId: null });
		expect(at(pack, '025 - Nail Is Piccolo')).toEqual([2, 15, 'imdb']);
		expect(at(pack, '055 - It')).toEqual([3, 25, 'imdb']);
		// IMDb spells its S2E1 `Loolike the Z-Warriors…`: TFS's count, which the titles agree with
		expect(at(pack, '011 - Looks Like The Z-Fighters')).toEqual([2, 1, 'imdb']);
		// a side series' number and a deleted scene's are no episodes of the show
		expect(at(pack, 'DragonShortZ - 001')).toEqual([null, null, null]);
		expect(at(pack, '001 - Deleted Scene Episode 3')).toEqual([null, null, null]);
		const series = await placedHere('TFS Dragon Ball Z Abridged - Complete');
		// TFS's `Episode 11` is IMDb's S2E1: IMDb lists its 10, 30 and 60 as Parts 1-3 each
		expect(at(series, 'Episode 9 -')).toEqual([1, 9, 'imdb']);
		expect(at(series, 'Episode 10 Part 3')).toEqual([1, 12, 'imdb']);
		expect(at(series, 'Episode 11 -')).toEqual([2, 1, 'imdb']);
		expect(at(series, 'Episode 30 Part 2')).toEqual([2, 21, 'imdb']);
		expect(at(series, 'Episode 31 -')).toEqual([3, 1, 'imdb']);
		expect(at(series, 'Episode 60 - Part 3')).toEqual([3, 32, 'imdb']);
		// beside its parts no part of it (IMDb's S3E33 "Die, Robot" by a title it does not carry),
		// nor a count of another series' (`Dragon Ball Top 24 Villains Part 1`), nor a film
		expect(at(series, 'Episode 60 - Epilogue')).toEqual([null, null, null]);
		expect(at(series, 'Top 24 Villains Part 1')).toEqual([null, null, null]);
		expect(at(series, 'Top 24 Movies and Specials 04-01')).toEqual([null, null, null]);
		expect(at(series, 'MOVIE Lord Slug')).toEqual([null, null, null]);
	});

	it("takes a file's name when the id sent is another show's episode", async () => {
		// `Season 3` came with tt2741248, an episode of Chihayafuru, and landed on its S3E1-E24
		const third = await placedHere('Season 3');
		expect(third).toMatchObject({ imdbId: 'tt10710138', tmdbId: null });
		expect(at(third, 'S03E25')).toEqual([3, 25, 'imdb']);
	});

	it("numbers a one-season series by its episodes' own numbers", async () => {
		// the identifier reads Digimon Adventure 02 as TMDB's Digimon: Digital Monsters, whose
		// season 1 is the 1999 series; `E03` had been placed there
		const digimon = await placedHere('Digimon.Adventure.02.E03');
		expect(digimon).toMatchObject({ imdbId: 'tt0243694', tmdbId: null });
		expect(at(digimon, 'e03.1080p.mkv')).toEqual([1, 3, 'imdb']);
	});

	it("counts through IMDb's list up to its first gap only", async () => {
		const series = imdbSeries.answers.imdbSeries.tt0243694;
		const gapped = {
			...from,
			imdbSeries: async () => ({
				...series,
				episodes: series.episodes.filter((row) => row.episode !== 4),
			}),
		} as PlacementSources;
		const at = async (name: string) => {
			const c = imdbSeries.cases.find((c) => c.request.name.startsWith(name))!;
			const { releases } = await place([c.request as PlaceRequest], Infinity, gapped);
			return [releases[0].files[0].season, releases[0].files[0].episode];
		};
		expect(await at('Digimon.Adventure.02.E03')).toEqual([1, 3]);
		expect(await at('Digimon.Adventure.02.E45')).not.toEqual([1, 46]);
	});

	it('keeps a show TMDB lists that the titles name as well', async () => {
		// Plex's agent knows Dino Charge only as Power Rangers' season 22, not by tt3521854
		expect(await placedHere('Power Rangers Dino Charge')).toMatchObject({ tmdbId: 2328 });
	});
});

describe("a placed file's TMDB episode id", () => {
	// Plex numbers Re:ZERO's TMDB S1E84 as its S4E18, so rex matches Plex's episode by the TMDB
	// episode id its rows carry (`tmdb://`), never by the index; TMDB's season lists carry the id
	it('is the id of the episode TMDB lists at the placed season and episode, on every rule', async () => {
		for (const c of cases) {
			const { releases } = await place([c.request as PlaceRequest]);
			for (const file of releases[0].files) {
				const listed = recorded.season[`${releases[0].tmdbId}/${file.season}`]?.episodes;
				const id = listed?.find((row: any) => row.episode_number === file.episode)?.id;
				expect(file.tmdbEpisodeId).toBe(file.episode === null ? null : (id ?? null));
			}
		}
	});

	it("is null on IMDb's numbering, which names no TMDB episode", async () => {
		const abridged = cases.find((c) =>
			c.request.name.startsWith('[iKaos] TFS Dragon Ball Z Abridged')
		)!;
		const { releases } = await place([abridged.request as PlaceRequest]);
		expect(releases[0].files.find((f) => f.path.includes('025 - Nail'))).toMatchObject({
			season: 2,
			episode: 15,
			how: 'imdb',
			tmdbEpisodeId: null,
		});
	});
});

describe('what rex-fun still could not match on 2026-10-23', () => {
	// zurg's requests for the releases behind rex-fun's unmatched episode rows after its morning
	// re-placement, and every answer placing them needed (see the fixtures README)
	const from: PlacementSources = {
		...recordedSources(fun1023.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(fun1023.answers.anime.fribb as FribbAnimeEntry[]),
				fun1023.answers.anime.titles
			),
	};
	const ask: Identify = async (list) =>
		list.map(({ name }) => (fun1023.answers.identify as any)?.[name] ?? null);
	// the case of that release holding a file named so, where one release has several cases
	const placedHere = async (name: string, file = '') => {
		const c = fun1023.cases.find(
			(c) =>
				c.request.name.startsWith(name) &&
				c.request.files.some((f) => f.path.includes(file))
		)!;
		return (await place([c.request as PlaceRequest], Infinity, from, ask)).releases[0];
	};
	const at = (release: Awaited<ReturnType<typeof placedHere>>, part: string) => {
		const file = release.files.find((f) => f.path.includes(part))!;
		return [file.season, file.episode];
	};

	it.each(fun1023.cases.map((c) => [c.request.name, c] as const))('%s', async (_, c) => {
		const { releases, complete } = await place(
			[c.request as PlaceRequest],
			Infinity,
			from,
			ask
		);
		expect(complete).toBe(true);
		expect(releases[0]).toEqual(c.expect);
	});

	it("reads a word like `Special` or `Op` after an episode's number as its title", async () => {
		const pack = await placedHere('[Anime Time] One Piece (0001-1071+Movies+Specials)');
		expect(at(pack, '0700 - The Ultimate Power! The Secret of the Op-Op Fruit!')).toEqual([
			17, 700,
		]);
		expect(at(pack, '0918 - It')).toEqual([21, 918]);
	});
	it("places a special by its own title on TMDB's season 0", async () => {
		// `[KH] Teasing Master Takagi-san - OVA - Water Slide` is TMDB's S0E1 "Water Slide"
		expect(at(await placedHere('[KH] Teasing Master Takagi-san'), 'Water Slide')).toEqual([
			0, 1,
		]);
		const chicken = await placedHere('Robot Chicken (2005-2020)');
		expect(at(chicken, 'Robot Chicken Star Wars II.mkv')).toEqual([0, 7]);
		// TMDB's S0E4 is "Robot Chicken: Star Wars", no title the file has: no special
		expect(at(chicken, 'Robot Chicken Star Wars I.mkv')).toEqual([null, null]);
	});
	it('numbers a show by an episode group TMDB names after TheTVDB', async () => {
		// Detective Conan's "Aired Order (TheTVDB)": Crunchyroll's `S33E26` is TMDB's S1E1173
		const ghost = await placedHere('Detective.Conan.S33E26.a.Ghost');
		expect(ghost.files[0]).toMatchObject({ season: 1, episode: 1173, how: 'tvdb' });
	});
	it('moves a release to a show TMDB lists under its own title when that show holds more of it', async () => {
		// the id sent names the 11-episode Nodame Cantabile drama; the anime of that name has 23
		expect(await placedHere('[HEVC] Nodame Cantabile')).toMatchObject({ tmdbId: 45527 });
		// Bunny Girl Senpai's season 2 is named "Rascal Does Not Dream of Santa Claus"
		const rascal = await placedHere('[Delta] Rascal');
		expect(rascal).toMatchObject({ tmdbId: 82739 });
		expect(at(rascal, 'S02E13')).toEqual([2, 13]);
	});
	it("numbers a cour's files in the packer's own seasons by the cour the release names", async () => {
		// smol's `S07` is no season TVDB numbers the Monogatari series in: Owarimonogatari's own
		const owari = await placedHere('[smol] Owarimonogatari');
		expect(owari).toMatchObject({ tmdbId: 46195 });
		expect(at(owari, 'S07E01')).toEqual([4, 1]);
	});
	it('places a number TMDB titles an episode with', async () => {
		// TMDB titles Sesame Street's episodes with their production numbers
		const street = await placedHere('Sesame Street', 'Episode 3815');
		expect(at(street, "Episode 3815 - Oscar's trash sale - Part 1")).toEqual([30, 30]);
		// counted through the seasons it had landed on S11E95 "Episode 1410"
		expect(at(street, 'Episode 1364 - C-3PO')).toEqual([11, 49]);
		// no TMDB title carries 1969
		expect(at(street, 'Episode 1969')).toEqual([null, null]);
	});
	it("numbers a pack by the episode group its seasons match, not TMDB's aired seasons", async () => {
		// the Polish pack's seasons 7-10 are TMDB's "Digital Order": 13 each, where TMDB airs 26s and 10s
		const pack = await placedHere('Futurama HD PL');
		expect(at(pack, 'Futurama.s07e01.pl')).toEqual([6, 1]);
		expect(at(pack, 'Futurama.s08e11.pl')).toEqual([6, 24]);
		expect(at(pack, 'Futurama.s10e13.pl')).toEqual([7, 26]);
		expect(at(pack, 'Futurama.s01e01.pl')).toEqual([1, 1]);
		// its 16 `s06` files are no S6E1-E16, which its `s07` and `s08` hold: that order's season 6 is
		// the four films, which the files cut in parts unnamed
		expect(at(pack, 'Futurama.s06e01.pl')).toEqual([null, null]);
		expect(at(pack, 'Futurama.s06e16.pl')).toEqual([null, null]);
	});
	it("names a film inside a show's release on its own", async () => {
		const academia = await placedHere('My Hero Academia S01-04P1+Movies');
		expect(
			academia.files.find((f) => f.path.includes('[Movie 02] Heroes Rising'))
		).toMatchObject({
			season: null,
			kind: 'movie',
			imdbId: 'tt11107074',
			tmdbId: 592350,
		});
		// a game played through, titled as no film, and three pilot films read as one
		const beavis = await placedHere('Beavis and Butt-head S08E09');
		expect(
			beavis.files.find((f) => f.path.includes('Virtual Stupidity'))!.kind
		).toBeUndefined();
		const bionic = await placedHere('The Six Million Dollar Man');
		expect(
			bionic.files.find((f) => f.path.includes('Wine, Women and War'))!.kind
		).toBeUndefined();
	});
	it("reads `Behind` after a scene episode token as the episode's title", async () => {
		// the identifier offers One Piece (1999) and (2023) alike; only the 1999 show holds E1154
		const ep = await placedHere('One.Piece.EP1154');
		expect(ep).toMatchObject({ tmdbId: 37854 });
		expect(ep.files[0]).toMatchObject({ season: 22, episode: 1154 });
	});
	it("titles a release's one file named by a hash as the release", async () => {
		// `SpongeBob.SquarePants.S10E24.Kenny.the.Cat.…` holds `060332c365c0452ca9c51192416150af.mkv`
		const kenny = await placedHere('SpongeBob.SquarePants.S10E24.Kenny.the.Cat');
		expect(kenny.files[0]).toMatchObject({ season: 9, episode: 15 });
	});
	it('numbers a release on the run of episodes TMDB names after it', async () => {
		// smol's `S04E01`-`E23` are TMDB's season 3 "Monogatari Series: Second Season", not its
		// season 4 (Owarimonogatari), where `E01`-`E12` had landed by number
		const second = await placedHere('[smol] Monogatari Series Second Season');
		expect(second.files.filter((f) => f.season === 3)).toHaveLength(23);
		expect(second.files.some((f) => f.season === 4)).toBe(false);
		// `S10E01`-`E06` are S0E42-E47 "Zoku Owarimonogatari: Koyomi Reverse (1)"-"(6)"
		const zoku = await placedHere('[smol] Zoku Owarimonogatari');
		expect(zoku.files.filter((f) => f.season === 0).map((f) => f.episode)).toEqual([
			42, 43, 44, 45, 46, 47,
		]);
	});
});

describe('what rex-fun still could not match on 2026-10-24', () => {
	// zurg's requests for the releases behind rex-fun's unmatched rows, built as zurg builds them
	// from its .zurgtorrent, and every answer placing them needed (see the fixtures README)
	const from: PlacementSources = {
		...recordedSources(fun1024.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(fun1024.answers.anime.fribb as FribbAnimeEntry[]),
				fun1024.answers.anime.titles
			),
	};
	const ask: Identify = async (list) =>
		list.map(({ name }) => (fun1024.answers.identify as any)?.[name] ?? null);
	const placedHere = async (name: string) => {
		const c = fun1024.cases.find((c) => c.request.name.startsWith(name))!;
		return (await place([c.request as PlaceRequest], Infinity, from, ask)).releases[0];
	};
	const at = (release: Awaited<ReturnType<typeof placedHere>>, part: string) => {
		const file = release.files.find((f) => f.path.includes(part))!;
		return [file.season, file.episode];
	};

	it.each(fun1024.cases.map((c) => [c.request.name, c] as const))('%s', async (_, c) => {
		const { releases, complete } = await place(
			[c.request as PlaceRequest],
			Infinity,
			from,
			ask
		);
		expect(complete).toBe(true);
		expect(releases[0]).toEqual(c.expect);
	});

	it("places a special by TMDB's title with the show's name after it", async () => {
		// "The Making of the Series: The World at War" (2026-11-10)
		const placed = await placedHere('The World at War (1973)');
		expect(at(placed, 'S00E01 - The Making of the Series')).toEqual([0, 9]);
	});

	it('reads `&` as `and`, `vs` as `versus` and an article anywhere as none', async () => {
		// TMDB's S12E11 "Gary & Spot"
		expect(at(await placedHere('SpongeBob.SquarePants.S12'), 'S12E11.Gary.and.Spot')).toEqual([
			12, 11,
		]);
		// TMDB's S5E4 "Pups Save the Hum-Mover", S5E5 "Sea Patrol: Pups Save a Sunken Sloop"
		const five = await placedHere('Paw Patrol Season 5');
		expect(at(five, 'S05E04.Pups.Save.a.Hum-Mover')).toEqual([5, 4]);
		expect(at(five, 'S05E05.Sea.Patrol.Pups.Save.the.Sunken.Sloop')).toEqual([5, 5]);
		// TMDB's S1E8 "The Crab and the Urchin", S1E5 "Hulk Versus the World"
		expect(at(await placedHere('Octonauts'), 'S01E03 - Crab and Urchin')).toEqual([1, 8]);
		expect(at(await placedHere('Marvels THE AVENGERS'), 'S01 E02 - Hulk vs the World')).toEqual(
			[1, 5]
		);
	});
	it("reads a title past TMDB's years after it and a broadcast's `HD` tag", async () => {
		// TMDB's S0E5 "Hitler's Germany: The People's Community (1933–1939)"
		const war = await placedHere('The World at War (1973)');
		expect(at(war, "S00E02 - Hitler's Germany - The People's Community")).toEqual([0, 5]);
		expect(at(war, "S00E03 - Hitler's Germany - Total War")).toEqual([0, 6]);
		// TMDB's S1E23 "Pups and the Ghost Pirate", S1E30 "Pups Save Christmas"
		const one = await placedHere('PAW.Patrol.Season1');
		expect(at(one, '12. Pups and the Ghost Pirate.HD.rus.eng')).toEqual([1, 23]);
		expect(at(one, '16. Pups Save Christmas.HD.rus.eng')).toEqual([1, 30]);
	});
	it('keeps a numbered file of a season TMDB numbers on through the one before', async () => {
		// TMDB has no season 2: S2E1 is its S1E26 by title and by number alike, so the titles do not
		// say the pack is numbered otherwise, and S02E03, titled otherwise, keeps its number
		const frontier = await placedHere('Shangri-La.Frontier.S02');
		expect(at(frontier, 'S02E03.Accelerating.Meetings')).toEqual([1, 28]);
		expect(at(frontier, 'S02E08.The.Lion.Catches.a.Rabbit')).toEqual([1, 33]);
	});
	it('places a file its title missed between the episodes its neighbours were titled onto', async () => {
		// TMDB's S1E19 is "Hindering and Restoration"; S02E05 and S02E07 are its S1E18 and S1E20
		const paradise = await placedHere('Hells.Paradise.S02');
		expect(at(paradise, 'S02E06.Conflict.and.Growing.Together')).toEqual([1, 19]);
		// a file numbered by nothing, between no titled neighbours, stays off every episode
		const zenki = await placedHere('[DmonHiro] Kishin Douji Zenki');
		expect(at(zenki, 'Clean Opening I.mkv')).toEqual([null, null]);
	});
});

describe('single episodes rex-fun showed as shows of their own on 2026-10-25', () => {
	// zurg-usenet's requests for one-episode releases DMM left unnamed, a Discord report's file, and
	// every answer placing them needed (see the fixtures README)
	const from: PlacementSources = {
		...recordedSources(fun1025.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(fun1025.answers.anime.fribb as FribbAnimeEntry[]),
				fun1025.answers.anime.titles
			),
	};
	const ask: Identify = async (list) =>
		list.map(({ name }) => (fun1025.answers.identify as any)?.[name] ?? null);
	const placedHere = async (name: string) => {
		const c = fun1025.cases.find((c) => c.request.name.startsWith(name))!;
		return (await place([c.request as PlaceRequest], Infinity, from, ask)).releases[0];
	};
	const at = async (name: string) => {
		const { tmdbId, files } = await placedHere(name);
		return [tmdbId, files[0].season, files[0].episode];
	};

	it.each(fun1025.cases.map((c) => [c.request.name, c] as const))('%s', async (_, c) => {
		const { releases, complete } = await place(
			[c.request as PlaceRequest],
			Infinity,
			from,
			ask
		);
		expect(complete).toBe(true);
		expect(releases[0]).toEqual(c.expect);
	});

	it('takes the one of two same-named shows whose episode the title names', async () => {
		// Animaniacs of 1993 (82) and of 2020 (107124) both have an S1E25; the 1993 one's is the title
		expect(await at('Animaniacs - S01E25 - Garage Sale of the Century')).toEqual([82, 1, 25]);
		// the 1993 OVA (60862) reaches S01E07 only by counting through its two seasons
		expect(await at('JoJos.Bizarre.Adventure.S01E07.Sorrowful.Successor')).toEqual([
			45790, 1, 7,
		]);
		// Fruits Basket of 2019 (85991); the 2001 series (36941) titles its S1E26 "Let's Go Home"
		expect(await at('Fruits Basket S01E08 See You When You Get Back')).toEqual([85991, 1, 8]);
		expect(await at('Fruits Basket S01E24 Let')).toEqual([85991, 1, 24]);
	});
	it('reads a title written as UTF-8 and read as Latin-1', async () => {
		// the file is `Fruits Basket S01E19 Iâ\u0080\u0099m So Sorry!.mkv`, TMDB's S1E19 "I'm So Sorry!"
		expect(await at('Fruits Basket S01E19 I')).toEqual([85991, 1, 19]);
	});
	it('takes a title TMDB spells as the name where IMDb spells it otherwise', async () => {
		// an alternative title of KONOSUBA - God's blessing on this wonderful world!
		expect(await at('KonoSuba.S02E01.German')).toEqual([65844, 2, 1]);
		// "Would I Lie to You? (AU)", which the identifier ranks below the British show (4775)
		expect(await at('Would.I.Lie.To.You.AU.S01E03')).toEqual([158741, 1, 3]);
		// IMDb's Karakai Jouzu no Takagi-san; the 2024 drama of TMDB's name (235913) has no S1E9
		expect(await at('Teasing.Master.Takagi-san.S01E09')).toEqual([75865, 1, 9]);
		expect(await at('Teasing.Master.Takagi-san.S02E01')).toEqual([75865, 2, 1]);
	});
	it('leaves a file two same-named shows hold alike, with no title naming one, unplaced', async () => {
		for (const name of [
			// the 2018 anime and the 2024 drama both have an S1E1
			'Teasing.Master.Takagi-san.S01E01',
			// no title, and both Fruits Baskets have an S1E6
			'Fruits.Basket.S01E06',
			// TMDB titles the 2012 series' S1E5 "The Dark Knights", the OVA's another way
			'JoJos.Bizarre.Adventure.S01E05.Black.Knights',
		]) {
			expect(await placedHere(name)).toMatchObject({
				kind: null,
				imdbId: null,
				tmdbId: null,
			});
		}
	});
});

describe('a film id sent for a release of numbered episodes', () => {
	// zurg-usenet sent tt0117579, the 1996 film Second Chance, for an eleven-episode release, and
	// rex-fun showed the film eleven times (2026-11-01; see the fixtures README)
	const [secondChance] = fun1101.cases;

	it('places none of the episodes as that film', async () => {
		const { releases, complete } = await place(
			[secondChance.request as PlaceRequest],
			Infinity,
			recordedSources(fun1101.answers),
			async (list) =>
				list.map(({ name }) => (fun1101.answers.identify as any)?.[name] ?? null)
		);
		expect(complete).toBe(true);
		expect(releases[0].kind).toBeNull();
		expect(releases[0]).toEqual(secondChance.expect);
	});

	it('places them on the show TVDB names by its title and year where TMDB names it only in Japanese', async () => {
		// TMDB titles the 1995 TBS drama (130211) only `セカンド．チャンス`; TVDB (342780) names it
		// Second Chance in English and links TMDB's id (2026-11-10)
		const [real] = secondChanceTvdb.cases;
		const { releases } = await place(
			[real.request as PlaceRequest],
			Infinity,
			recordedSources(secondChanceTvdb.answers),
			async (list) =>
				list.map(({ name }) => (secondChanceTvdb.answers.identify as any)?.[name] ?? null)
		);
		expect(releases[0].files.map((f) => [f.path.slice(14, -4), f.season, f.episode])).toEqual([
			...Array.from({ length: 12 }, (_, n) => [String(n + 1).padStart(2, '0'), 1, n + 1]),
			// naming no number or title, the one special TMDB lists (1996-12-20)
			['SP', 0, 1],
		]);
		expect(releases[0]).toEqual(real.expect);
	});
});

describe('a miniseries sent with its namesake film', () => {
	// issinoho_23951's zurg (2026-11-03) sent tt0083069, the TV film Shogun, and tt0218390, the 2002
	// film The Last Place on Earth, for the 1980 and 1985 miniseries, and rex filed every episode as
	// a film (card 630; see the fixtures README)
	const [shogun, lastPlace, film, extras] = namesakes.cases;
	const ask = (cases: (typeof namesakes.cases)[number][]) =>
		place(
			cases.map((c) => ({ ...(c.request as PlaceRequest), parts: true as const })),
			Infinity,
			recordedSources(namesakes.answers),
			async (list) =>
				list.map(({ name }) => (namesakes.answers.identify as any)[name] ?? null)
		);
	const numbers = (release: PlacedRelease) => release.files.map((f) => [f.season, f.episode]);

	it('places their episodes on the miniseries IMDb titles as the film', async () => {
		const { releases, complete } = await ask([shogun, lastPlace]);
		expect(complete).toBe(true);
		expect([releases[0].kind, releases[0].imdbId]).toEqual(['tv', 'tt0080274']);
		expect(numbers(releases[0])).toEqual([1, 2, 3, 4].map((e) => [1, e]));
		expect([releases[1].kind, releases[1].imdbId]).toEqual(['tv', 'tt0088551']);
		expect(numbers(releases[1])).toEqual([1, 2, 3, 4, 5, 6, 7].map((e) => [1, e]));
		expect(releases).toEqual([shogun.expect, lastPlace.expect]);
	});

	it('keeps a film of one file, and one with its featurettes, a film', async () => {
		const { releases } = await ask([film, extras]);
		expect(releases.map((r) => [r.kind, r.imdbId])).toEqual([
			['movie', 'tt1179933'],
			['movie', 'tt0101507'],
		]);
		expect(releases).toEqual([film.expect, extras.expect]);
	});
});

describe('a film neither the id sent nor the identifier names', () => {
	// zurg-usenet on fun (2026-11-09): Chaplin's shorts and other films the identifier reads as
	// other titles, which TMDB's search for the name's title in its year finds (see the fixtures README)
	const ask = (name: string) => {
		const c = filmsByTitle.cases.find((c) => c.request.name === name)!;
		return place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(filmsByTitle.answers),
			async (list) =>
				list.map(({ name }) => (filmsByTitle.answers.identify as any)[name] ?? null)
		).then(({ releases }) => [releases[0], c.expect] as const);
	};

	it.each([
		['The.Bank.1915.1080p.BluRay.x265.Garshasp', 'tt0004936', 53410],
		// a file named by a hash, as the release
		['The.Immigrant.1917.1080p.BluRay.REMUX.AVC.DD.2.0-BHD', 'tt0008133', 47653],
		// TMDB spells it with an article the name leaves out: A Burlesque on Carmen
		['Burlesque.on.Carmen.1915.720p.BluRay.x264', 'tt0005077', 53415],
		// and with an apostrophe: Entr'acte
		['Entracte 1924 1080p BluRay AAC2.0 x264-CALiGARi', 'tt0014872', 44473],
		['Un.Chien.Andalou.1929.1080p.BluRay.REMUX.AVC.FLAC.2.0-EPSILON', 'tt0020530', 626],
		// two films of 2024 TMDB titles The Kingdom: the one whose original title is it, not Le Royaume
		['The.Kingdom.2024.2160p.NF.WEB-DL.AAC2.0.H.265-YODA', 'tt34798877', 1379922],
	])('names %s by TMDB title and year', async (name, imdbId, tmdbId) => {
		const [placed, expected] = await ask(name);
		expect([placed.kind, placed.imdbId, placed.tmdbId]).toEqual(['movie', imdbId, tmdbId]);
		expect(placed).toEqual(expected);
	});

	it.each([
		// TMDB lists two films of 1922 titled Pay Day
		'Pay.Day.1922.1080p.HMAX.WEB-DL.DD2.0.H.264-alfaHD',
	])('leaves %s unnamed where TMDB names no one film of it', async (name) => {
		const [placed, expected] = await ask(name);
		expect([placed.kind, placed.imdbId, placed.tmdbId]).toEqual([null, null, null]);
		expect(placed).toEqual(expected);
	});
});

describe('an episode named by its bare E number, sent with a film id', () => {
	// fun's film library (2026-12-05): zurg sent The Kingdom II (1998, also Lars von Trier's The
	// Kingdom on TMDB) for the anime Kingdom's `Kingdom.2.E14`, the Calamity's film for Bleach's
	// `Part.4.E03`, Diamond Is Unbreakable's for JoJo's `Steel.Ball.Run.E06` and Peri Masalı for
	// `Fairy.Tail.E199` (see the fixtures README); `Part 1`, `cd1`, `Vol.2` and `Chapter.2` stay films
	const ask = (c: (typeof episodesSentFilmIds.cases)[number]) =>
		place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(episodesSentFilmIds.answers),
			async (list) => list.map(() => null)
		).then(({ releases }) => releases[0]);

	it.each(episodesSentFilmIds.cases.map((c) => [c.request.name, c] as const))(
		'answers %s',
		async (_, c) => {
			const placed = await ask(c);
			if (c.expect.kind === null) expect(placed.kind).toBeNull();
			expect(placed).toEqual(c.expect);
		}
	);
});

describe('a short film sent for videos that run more than twice as long', () => {
	// fun's film library (2026-12-05): zurg sent the 10-minute Yuki's Revenge for Kill Bill: The
	// Whole Bloody Affair (242 minutes), the 2-minute King John of 1899 for the 2015 one (152), a
	// 3-minute A Silent Voice for the 2016 film (130) and a 27-minute Ninninger film for Ninja Scroll
	// (92): each is named by its name instead, or left unnamed; shorts that run as long as TMDB
	// lists them stay (see the fixtures README)
	it.each(shortFilmsSent.cases.map((c) => [c.request.name, c] as const))(
		'answers %s',
		async (_, c) => {
			const { releases } = await place(
				[c.request as PlaceRequest],
				Infinity,
				recordedSources(shortFilmsSent.answers),
				async (list) => list.map(() => null)
			);
			expect(releases[0]).toEqual(c.expect);
		}
	);
});

describe('a film its own file name gives the id of', () => {
	// fun's film library and production's placement misses (2026-12-05): the 36 Radarr-named films
	// of a Marvel box set the identifier names nothing, 82 Jellyfin-named films of the Eclipse Series
	// and Blade Runner's Final Cut in a pack sent with Blade Runner: Black Lotus' id, all left
	// unplaced; a show's id in a file name names no film (see the fixtures README)
	const from = recordedSources(filmsByIdInFile.answers);
	const ask = (c: (typeof filmsByIdInFile.cases)[number]) =>
		place([c.request as PlaceRequest], Infinity, from, async (list) =>
			list.map(() => null)
		).then(({ releases }) => releases[0]);

	it.each(filmsByIdInFile.cases.map((c) => [c.request.name, c] as const))(
		'answers %s',
		async (_, c) => {
			expect(await ask(c)).toEqual(c.expect);
		}
	);

	it("titles each film of a release named nothing, as zurg names the film's folder", async () => {
		const box = filmsByIdInFile.cases.find((c) => c.request.name.startsWith('Marvel'))!;
		const placed = await titled(await ask(box), from);
		expect(placed.kind).toBeNull();
		expect(placed.files.filter((file) => file.kind === 'movie' && file.year)).toHaveLength(36);
		expect(placed.files[0]).toMatchObject({
			kind: 'movie',
			imdbId: 'tt0478970',
			title: 'Ant-Man',
			year: 2015,
		});
	});
});

describe('a fansub name written all in brackets', () => {
	// zurg-usenet on fun (2026-11-09): philosophy-raws' Samurai Champloo, its title the name's second
	// bracket, which DMM read as no title, so the anime index never named it (see the fixtures README)
	const from: PlacementSources = {
		...recordedSources(bracketed.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(bracketed.answers.anime.fribb as FribbAnimeEntry[]),
				bracketed.answers.anime.titles
			),
	};
	const ask: Identify = async (list) =>
		list.map(({ name }) => (bracketed.answers.identify as any)[name] ?? null);

	it.each(bracketed.cases.map((c) => [c.request.name, c] as const))('%s', async (_, c) => {
		const { releases, complete } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			from,
			ask
		);
		expect(complete).toBe(true);
		expect([releases[0].imdbId, releases[0].tmdbId]).toEqual(['tt0423731', 1063]);
		expect(releases[0].files[0].season).toBe(1);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('titles the identifier offers, spelled as DMM reads the name', () => {
	// zurg-usenet on fun (2026-11-09): names the identifier reads on past their title, so none of the
	// titles it offers was spelled as the name (see the fixtures README)
	const from: PlacementSources = {
		...recordedSources(spelled.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(spelled.answers.anime.fribb as FribbAnimeEntry[]),
				spelled.answers.anime.titles
			),
	};
	const ask: Identify = async (list) =>
		list.map(({ name }) => (spelled.answers.identify as any)[name] ?? null);
	const placedAs = async (name: string) => {
		const c = spelled.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			from,
			ask
		);
		expect(releases[0]).toEqual(c.expect);
		const [file] = releases[0].files;
		return [releases[0].tmdbId, file.season, file.episode, file.episodeEnd];
	};

	it('reads a hyphen-joined episode code as no part of the title', async () => {
		// `Would I Lie to You-S16E03-Shirley Ballas…` to the identifier; the British show, which alone
		// of the two Would I Lie to You? holds a season 16
		expect(await placedAs('Would.I.Lie.to.You-S16E03')).toEqual([4775, 16, 3, null]);
		expect(await placedAs('Would.I.Lie.to.You-S16E10')).toEqual([4775, 16, 10, null]);
	});

	it('reads the titles after a run of episodes as no part of the title', async () => {
		// AndreMor's `S05E22E23E24.A.Flea.in.Her.Dome..The.Donut.of.Shame..The.Krusty.Plate.MULTI` is
		// TMDB's S5E18-E20, by those three titles
		expect(await placedAs('SpongeBob.SquarePants.S05E22E23E24')).toEqual([387, 5, 18, 20]);
	});

	it("takes a show TMDB titles as DMM reads the file's name", async () => {
		// TMDB's alternative title for Digimon: Digital Monsters; the anime index makes Zero Two its
		// season 2
		expect(await placedAs('Digimon.Adventure.Zero.Two.Episode.08')).toEqual([
			31654,
			2,
			8,
			null,
		]);
	});
});

describe('a season TVDB lists under the show and TMDB as a show of its own', () => {
	// zurg-usenet on fun (2026-11-09): TVDB keeps The Wonderfully Weird World of Gumball (2025) as
	// The Amazing World of Gumball's season 7, TMDB as 291904 with no TVDB id (see the fixtures README)
	const ask = (name: string) => {
		const c = revival.cases.find((c) => c.request.name.startsWith(name))!;
		return place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(revival.answers),
			async () => [null]
		).then(({ releases }) => [releases[0], c.expect] as const);
	};

	it.each([
		['The.Amazing.World.of.Gumball.S07E01.The.Burger', 1, 6247731],
		['The.Amazing.World.Of.Gumball.S07E26.1080p.WEB.h264-iVy', 26, 6710497],
	])("places %s on TMDB's own show by TVDB's numbers", async (name, episode, id) => {
		const [placed, expected] = await ask(name);
		expect([placed.tmdbId, placed.imdbId, placed.tvdbId]).toEqual([
			291904,
			'tt36985473',
			248482,
		]);
		const [file] = placed.files;
		expect([file.season, file.episode, file.how, file.tmdbEpisodeId]).toEqual([
			7,
			episode,
			'tvdbSeries',
			id,
		]);
		expect(placed).toEqual(expected);
	});

	it('leaves a number neither lists where it was', async () => {
		// TVDB's season 6 ends at E44, as TMDB's does
		const [placed, expected] = await ask('The.Amazing.World.of.Gumball.S06E45');
		expect([placed.tmdbId, placed.files[0].season]).toEqual([37606, null]);
		expect(placed).toEqual(expected);
	});
});

describe("a fansub number past every episode of its cour's season", () => {
	// zurg-usenet on fun (2026-11-09): [DB]'s Gintama numbers its files by the show's run, and names
	// the year of the cour after the one they are (see the fixtures README)
	it("counts it through the show's seasons", async () => {
		const [c] = pastCour.cases;
		const { releases, complete } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			{
				...recordedSources(pastCour.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(pastCour.answers.anime.fribb as FribbAnimeEntry[]),
						pastCour.answers.anime.titles
					),
			},
			async () => [null]
		);
		expect(complete).toBe(true);
		// `Gintama (2017)_-_317_` to `_328_`: TMDB's season 8, Gintama., not season 9, Gintama. (2017)
		expect(releases[0].files.map((f) => [f.season, f.episode, f.how])).toEqual(
			Array.from({ length: 12 }, (_, n) => [8, n + 1, 'absolute'])
		);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a title with Saga in it', () => {
	// zurg on fun (2026-11-09): `[sam] Vinland Saga [BD 1080p FLAC]`, whose title DMM read as
	// Vinland, so the anime index named nothing and its 24 episodes stayed unplaced (see the fixtures README)
	it('places the episodes by the anime index', async () => {
		const [c] = saga.cases;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			{
				...recordedSources(saga.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(saga.answers.anime.fribb as FribbAnimeEntry[]),
						saga.answers.anime.titles
					),
			},
			async () => [null]
		);
		expect(releases[0].files.slice(0, 24).map((f) => [f.season, f.episode])).toEqual(
			Array.from({ length: 24 }, (_, n) => [1, n + 1])
		);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('One Pace', () => {
	// fun's zurg held One Piece's IMDb id for its One Pace releases (DMM's hash list), and DMM
	// placed them as One Piece: `[One Pace][101-105] Reverse Mountain`'s two files on One Piece's
	// S1E1 and S1E2 (fun, 2026-11-09). One Pace is its own show, numbered by its own list.
	const asked = (onePaceFun.releases as PlaceRequest[]).filter((r) => r.imdbId === 'tt0388629');

	it('is numbered by its own list, never as the One Piece its id names', async () => {
		const find = vi.fn(sources.find);
		const ask = vi.fn(identify);
		const { releases, complete } = await place(
			asked,
			Infinity,
			{ ...sources, find, onePace: () => onePaceList as OnePaceCatalogue },
			ask
		);
		expect(complete).toBe(true);
		expect(find).not.toHaveBeenCalled();
		expect(ask).not.toHaveBeenCalled();
		const reverse = releases[asked.findIndex((r) => r.name.includes('Reverse Mountain'))];
		expect(reverse).toMatchObject({ kind: null, imdbId: null, tmdbId: null, anime: true });
		expect(reverse.series).toMatchObject({ key: 'onepace', title: 'One Pace' });
		expect(reverse.series!.seasons.map((s) => [s.season, s.title])).toEqual([
			[8, 'Reverse Mountain'],
		]);
		// its 01 covers 101-103, a cut One Pace has since redone as 101-102: still its 01
		expect(
			reverse.files.map((f) => [f.season, f.episode, f.series?.season, f.series?.episode])
		).toEqual([
			[null, null, 8, 1],
			[null, null, 8, 2],
		]);
		expect(releases.every((r) => r.kind === null && r.tmdbId === null)).toBe(true);
		expect(
			releases
				.flatMap((r) => r.files)
				.every((f) => f.season === null && f.tmdbEpisodeId === null)
		).toBe(true);
	});
});

describe('a film named by a show that first aired later', () => {
	// zurg-usenet on fun (2026-11-09): the ids zurg sent with three silent films name shows of the
	// same title from decades later, which hold none of them (see the fixtures README)
	it.each([
		['[1+9] - Wings.1927.1080p.BluRay.REMUX.AVC.DTS.HD.MA.5.1.PTer.par2', 'tt0018578', 28966],
		['The.Great.Train.Robbery.1903.1080p.BluRay-LAMA', 'tt0000439', 5698],
		['Behind.The.Screen.1916.1080p.Bluray.REMUX.AVC.LPCM.2.0-Atomic', 'tt0006414', 53419],
	])('names %s by TMDB title and year', async (name, imdbId, tmdbId) => {
		const c = filmsBeforeShows.cases.find((c) => c.request.name === name)!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(filmsBeforeShows.answers),
			async () => [null]
		);
		expect([releases[0].kind, releases[0].imdbId, releases[0].tmdbId]).toEqual([
			'movie',
			imdbId,
			tmdbId,
		]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a film TMDB lists under an id IMDb lists as an episode', () => {
	// zurg-usenet on fun (2026-11-09): stage recordings TMDB keeps as films and IMDb as episodes of
	// Live from Lincoln Center and Great Performances (see the fixtures README)
	it.each([
		['Falsettos.2017.1080p.AMZN.WEB-DL.DDP5.1.H.264-QOQ', 'tt7140738', 609261],
		// a file named by a hash, as the release; the Polish Makbet of 2010 aside
		['Macbeth.2010.1080p.AMZN.WEB-DL.DD.2.0.H.264-monkee', 'tt1570337', 133448],
		[
			'Rodgers.and.Hammersteins.Carousel.Live.From.Lincoln.Center.2013.1080p.WEBRip.x264-NGP',
			'tt2845166',
			408974,
		],
	])("names %s as TMDB's film", async (name, imdbId, tmdbId) => {
		const c = filmsOfEpisodes.cases.find((c) => c.request.name === name)!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(filmsOfEpisodes.answers),
			async (list) =>
				list.map(({ name }) => (filmsOfEpisodes.answers.identify as any)[name] ?? null)
		);
		expect([releases[0].kind, releases[0].imdbId, releases[0].tmdbId]).toEqual([
			'movie',
			imdbId,
			tmdbId,
		]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a film named by its title before a colon', () => {
	// zurg-usenet on fun (2026-11-09): names that leave out the subtitle TMDB titles the film with
	// (see the fixtures README)
	it.each([
		['Berlin.1927.1080p.Bluray.Remux.AVC.PCM2.0', 'tt0017668', 222],
		// a file named by a hash, as the release
		['Puffs.2018.1080p.AMZN.WEBRip.DDP5.1.x264-QOQ', 'tt9856680', 523427],
	])('names %s by TMDB title and year', async (name, imdbId, tmdbId) => {
		const c = filmsBeforeColons.cases.find((c) => c.request.name === name)!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(filmsBeforeColons.answers),
			async (list) =>
				list.map(({ name }) => (filmsBeforeColons.answers.identify as any)[name] ?? null)
		);
		expect([releases[0].kind, releases[0].imdbId, releases[0].tmdbId]).toEqual([
			'movie',
			imdbId,
			tmdbId,
		]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a film named by one of the titles its name gives apart', () => {
	// zurg-usenet on fun (2026-11-10): `High Voltage - Vergebung ist keine Option aka Asian Cops`,
	// its German and English titles beside the original (see the fixtures README)
	it('names it by the one TMDB titles so in that year', async () => {
		const c = filmsTitledApart.cases[0];
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(filmsTitledApart.answers),
			async (list) =>
				list.map(({ name }) => (filmsTitledApart.answers.identify as any)[name] ?? null)
		);
		expect([releases[0].kind, releases[0].imdbId, releases[0].tmdbId]).toEqual([
			'movie',
			'tt0113144',
			99582,
		]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a release DMM names nothing, on the show TMDB titles as it', () => {
	// zurg-usenet on fun (2026-11-09): numbered episodes the identifier reads as a film or is unsure
	// of, of shows TMDB lists several of under the name (see the fixtures README)
	const ask = async (name: string) => {
		const c = showsByTitle.cases.find((c) => c.request.name === name)!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(showsByTitle.answers),
			async (list) =>
				list.map(({ name }) => (showsByTitle.answers.identify as any)[name] ?? null)
		);
		expect(releases[0]).toEqual(c.expect);
		return releases[0];
	};

	it('places an episode only one of them has', async () => {
		// the 2012 series, not the 13-episode OVA of 1993
		const placed = await ask('JoJos.Bizarre.Adventure.E25.MULTi.1080p.WEB.x264-AMB3R');
		expect([placed.tmdbId, placed.files[0].season, placed.files[0].episode]).toEqual([
			45790, 1, 25,
		]);
	});

	it('places one several have on the one made for the service the name says', async () => {
		// Netflix's Korean Kingdom, beside three other Kingdoms with an S02E02
		const placed = await ask('Kingdom.S02E02.1080p.NF.WEB-DL.Atmos.DDP5.1.x264-ExREN');
		expect([placed.tmdbId, placed.files[0].season, placed.files[0].episode]).toEqual([
			70593, 2, 2,
		]);
	});

	it.each([
		'JoJos.Bizarre.Adventure.E01.MULTi.1080p.WEB.x264-AMB3R',
		'Kingdom.S02E10.1280x720.Hi10p.AAC-Obfuscated',
		// a site's scene of 21 March 2025, not episode 25 of the 2026 series Freeze
		'Freeze.25.03.21.J.Pop.Fanatic.1080p',
	])('leaves %s unnamed where nothing tells the shows apart', async (name) => {
		expect((await ask(name)).kind).toBe(null);
	});
});

describe('releases zurg asked about that DMM placed nowhere (PlacementMiss, 2026-12-24)', () => {
	const ask = async (from: typeof showsOfOneName | typeof fileTokens, name: string) => {
		const c = from.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(from.answers),
			async (list) => list.map(({ name }) => (from.answers.identify as any)[name] ?? null)
		);
		return [releases[0].tmdbId, ...releases[0].files.map((f) => [f.season, f.episode])];
	};

	it.each([
		// the Korean drama: the other Big Mouth is Netflix's own, and this is off Disney+
		['Big.Mouth.S01E01.1080p.DSNP', [155226, [1, 1]]],
		// Channel 4's Shameless by the service, the same by TVDB's title, and Showtime's by TMDB's
		['Shameless.S01E04.1080p.ALL4', [1906, [1, 4]]],
		['Shameless.S06E05.Miscarriage.of.Marriage', [1906, [6, 5]]],
		['Shameless.S07E05.Own.Your.Shit', [34307, [7, 5]]],
		// a country after the title: named as the American Survivor before
		['Survivor AU S11E23', [10957, [9, 23]]],
		['Love.Island.US.S05E05', [90521, [5, 5]]],
		// the year the series began, or the one its episode aired
		['Deal.or.No.Deal.2023.S03E11', [239962, [3, 11]]],
		['The.Equalizer.2023.S03E10', [95205, [3, 10]]],
		['24.S06E10', [1973, [6, 10]]],
		// a year that is the title's own
		['Space.1999.S02', [134, [2, 1], [2, 2]]],
		// a show TMDB names otherwise, by its episode's title
		['101.Dalmatians.S02E21', [2198, [2, 21]]],
		['Spider.Man.S01E12.Halloween.Moon', [72705, [1, 11]]],
	])('names the show of %s', async (name, expected) => {
		expect(await ask(showsOfOneName, name)).toEqual(expected);
	});

	it.each([
		// both MacGyvers are on Prime Video, and neither was made for it
		'MacGyver S01E12 1080p AMZN',
		// of the two begun in 2023 only the South African lists it, a British contestant's episode
		'Deal.or.No.Deal.2023.S02E114.Dave',
		// and only the series of 2005 this one
		'Deal.or.No.Deal.2023.S03E23-Geri',
		// an Office whose S1E5 is another story in every one TMDB lists
		'The.Office.S01E05.Village.Trouble',
	])('leaves %s unnamed', async (name) => {
		expect(await ask(showsOfOneName, name)).toEqual([null, [null, null]]);
	});

	it.each(packsOfOneName.cases.map((c) => [c.request.name, c] as const))(
		'gives a pack to the show that places most of it, in the year named: %s',
		async (_name, { request, placed }) => {
			const { releases } = await place(
				[request as PlaceRequest],
				Infinity,
				recordedSources(packsOfOneName.answers),
				async (list) => list.map(() => null)
			);
			expect({
				tmdbId: releases[0].tmdbId,
				files: releases[0].files.map((f) => [f.season, f.episode]),
			}).toEqual(placed);
		}
	);

	// names made up from the recorded releases of the same shows, over the answers recorded for those
	const askAs = async (like: string, name: string, path = `${name}.mkv`, duration?: number) => {
		const { request } = showsOfOneName.cases.find((c) => c.request.name.startsWith(like))!;
		const { releases } = await place(
			[{ ...(request as PlaceRequest), name, files: [{ path, folder: '', duration }] }],
			Infinity,
			recordedSources(showsOfOneName.answers),
			async (list) => list.map(() => null)
		);
		return [releases[0].tmdbId, releases[0].files[0].season, releases[0].files[0].episode];
	};

	it.each([
		// a dub's title differs from both English lists; the Russian Shameless titles nothing
		['Shameless.S01E04', 'Shameless.S01E04.Tres.Chicos.1080p.AMZN.WEB-DL'],
		// India's 24, beside the one show titled just so
		['24.S06E10', '24.2013.S06E10.Hindi.1080p.WEB-DL'],
		// one Deal or No Deal began in 2009, and none aired its S3E20 then
		['Deal.or.No.Deal.2023.S03E11', 'Deal.or.No.Deal.2009.S03E20.1080p.WEB-DL'],
		// the country leaves the year to be read: 2005's series lists it, 2023's not yet
		['Deal.or.No.Deal.2023.S03E23', 'Deal.or.No.Deal.UK.2023.S03E23-Geri.1080p.WEB-DL'],
		['Deal.or.No.Deal.2023.S02E114', 'Deal.or.No.Deal.S2025.E114.Dave.1080p.WEB-DL'],
		// John of 2023's S2E10 is not TheTVDB's of S3E18, which TMDB does not list yet
		['Deal.or.No.Deal.2023.S03E23', 'Deal.or.No.Deal.2023.S03E18-John.1080p.WEB-DL'],
		// nor is 2005's S3E23 this one, which TheTVDB lists on the revival
		['Deal.or.No.Deal.2023.S03E23', 'Deal.or.No.Deal.UK.S03E23-Geri.1080p.WEB-DL'],
		// a first name is some other episode's too, at other numbers
		['Deal.or.No.Deal.2023.S02E114', 'Deal.or.No.Deal.S02E114.Dave.1080p.WEB-DL'],
		// the series of 1994 titles its S1E11 so, and that of 2017 its S1E24
		['Spider.Man.S01E12', 'Spider.Man.2017.S01E24.The.Hobgoblin.1.1080p.DSNP.WEB-DL'],
	])('and takes no show only for want of another: %s as %s', async (like, name) => {
		expect(await askAs(like, name)).toEqual([null, null, null]);
	});

	it('weighs the year a show began no more than the year its episode aired', async () => {
		// the American series began in 2011, the British aired this one then, on the service named
		const name = 'Shameless.2011.S08E01.The.Night.Before.1080p.ALL4.WEB-DL';
		expect(await askAs('Shameless.S01E04', name)).toEqual([1906, 8, 1]);
	});

	it('takes the show that titles the episode so over the one that aired its own that year', async () => {
		const name = 'Shameless.2010.S07E05.Own.Your.Shit.1080p.AMZN.WEB-DL';
		expect(await askAs('Shameless.S07E05', name)).toEqual([34307, 7, 5]);
	});

	it('tells shows apart by running time where a dub titles the episode', async () => {
		const name = 'Big.Mouth.S01E02.Todos.Sangran.1080p.WEB-DL';
		expect(await askAs('Big.Mouth.S01E01', name, undefined, 1500)).toEqual([74204, 1, 2]);
	});

	it.each([
		// TheTVDB titles the Korean series' own so, which says only its number
		[
			'Big.Mouth.S01E01',
			'Big.Mouth.2017.S01E02.1080p.NF.WEB-DL',
			'S01E02 - 2화.mkv',
			1500,
			[74204, 1, 2],
		],
		// every show has a pilot; the release titles it as the Australian series does
		[
			'The.Office.S01E05',
			'The.Office.2024.S01E01.IRL.1080p.AMZN.WEB-DL',
			'S01E01 - Pilot.mkv',
			1380,
			[256480, 1, 1],
		],
		// the American series of that year ended years ago with no season 11
		[
			'Deal.or.No.Deal.2023.S03E11',
			'Deal.or.No.Deal.2005.S11E02.1080p.ALL4.WEB-DL',
			undefined,
			undefined,
			[2462, 11, 2],
		],
	] as const)(
		'keeps what was placed rightly before: %s as %s',
		async (like, name, path, duration, placed) => {
			expect(await askAs(like, name, path, duration)).toEqual(placed);
		}
	);

	it('takes the year a special aired for its year', async () => {
		const name = 'The.Office.2003.S00E01E02.DVDRip.XviD';
		expect(await askAs('The.Office.S01E05', name)).toEqual([2996, 0, 1]);
	});

	it('takes the year of any episode of a pack for its year', async () => {
		// S9E9 aired in December 2012, S9E10 in January 2013
		const { request } = showsOfOneName.cases.find((c) =>
			c.request.name.startsWith('The.Office')
		)!;
		const { releases } = await place(
			[
				{
					...(request as PlaceRequest),
					name: 'The.Office.S09.2013.1080p.WEB-DL',
					files: ['S09E09.mkv', 'S09E10.mkv'].map((path) => ({ path, folder: '' })),
				},
			],
			Infinity,
			recordedSources(showsOfOneName.answers),
			async (list) => list.map(() => null)
		);
		expect([releases[0].tmdbId, ...releases[0].files.map((f) => f.episode)]).toEqual([
			2316, 9, 10,
		]);
	});

	it.each([
		['Big.Mouth.S01E02.1080p.NF.WEB-DL', '[S01E02] Big Mouth.mkv'],
		['Big.Mouth.S01E02.Todos.Sangran.1080p.NF.WEB-DL', undefined],
	])("takes the service's own show where no title agrees: %s", async (name, path) => {
		expect(await askAs('Big.Mouth.S01E01', name, path)).toEqual([74204, 1, 2]);
	});

	it('takes the show that aired the episode in the year named where the one begun then lists none', async () => {
		// the American Shameless of 2011 aired its S7E5 in 2016. The Danish one, which has no season 7,
		// is given that year as its first here: no recorded show of the name began in it
		const { request } = showsOfOneName.cases.find((c) =>
			c.request.name.startsWith('Shameless.S07E05')
		)!;
		const answers = structuredClone(showsOfOneName.answers) as any;
		answers.show['120399'].first_air_date = '2016-01-01';
		const name = 'Shameless.2016.S07E05.1080p.WEB-DL';
		const { releases } = await place(
			[{ ...(request as PlaceRequest), name, files: [{ path: `${name}.mkv`, folder: '' }] }],
			Infinity,
			recordedSources(answers),
			async (list) => list.map(() => null)
		);
		expect([releases[0].tmdbId, releases[0].files[0].season]).toEqual([34307, 7]);
	});

	it.each([
		['South.Park.S13', [2190, [13, 1], [13, 2]]],
		['Futurama Przygody', [615, [3, 1], [3, 4]]],
		['Outback Opal Hunters S16', [77974, [16, 10], [16, 11]]],
		['House.Hunters.International.S197E01', [29173, [197, 1]]],
		// a year in the name that is its pilot's, two before the first season
		['A Bit of Fry and Laurie 1987', [192, [1, 1], [2, 2]]],
		['The.Chosen.(2017).S02E01', [85077, [2, 1]]],
	])('places the files of %s', async (name, expected) => {
		expect(await ask(fileTokens, name)).toEqual(expected);
	});
});

describe('a fansub episode titled the show and then one of its seasons', () => {
	// zurg-usenet on fun (2026-11-10): [ANi]'s Ascendance of a Bookworm episodes, titled as TMDB
	// names the show in Taiwan and its season 2 in Hong Kong, which the anime index does not know;
	// season 1's 36 episodes hold an E21 too (see the fixtures README)
	const from: PlacementSources = {
		...recordedSources(seasonSubtitles.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(seasonSubtitles.answers.anime.fribb as FribbAnimeEntry[]),
				seasonSubtitles.answers.anime.titles
			),
	};

	it.each(seasonSubtitles.cases.map((c) => [c.request.name, c] as const))(
		'places %s in that season',
		async (_, c) => {
			const { releases } = await place(
				[{ ...(c.request as PlaceRequest), parts: true }],
				Infinity,
				from
			);
			expect(releases[0]).toEqual(c.expect);
			const episode = Number(/ - (\d+) \[/.exec(c.request.files[0].path)![1]);
			expect([
				releases[0].tmdbId,
				releases[0].files[0].season,
				releases[0].files[0].episode,
			]).toEqual([91768, 2, episode]);
		}
	);
});

describe('a Chinese title naming its season', () => {
	// zurg-usenet on fun (2026-11-10): [ANi]'s `入間同學入魔了！第四季 - 20` and `- 23`, Welcome to Demon
	// School! Iruma-kun (91801) as Taiwan names it, then 第四季, "fourth season", which the name
	// parser left in the title, so the anime index never found the show (see the fixtures README)
	const from: PlacementSources = {
		...recordedSources(cjkSeasons.answers),
		anime: async () =>
			buildAnimeIndex(
				buildFranchiseIndex(cjkSeasons.answers.anime.fribb as FribbAnimeEntry[]),
				cjkSeasons.answers.anime.titles
			),
	};

	it.each(cjkSeasons.cases.map((c) => [c.request.name, c] as const))(
		'places %s in season 4',
		async (_, c) => {
			const { releases } = await place(
				[{ ...(c.request as PlaceRequest), parts: true }],
				Infinity,
				from,
				async (list) =>
					list.map(({ name }) => (cjkSeasons.answers.identify as any)[name] ?? null)
			);
			expect(releases[0]).toEqual(c.expect);
			const episode = Number(/ - (\d+) \[/.exec(c.request.files[0].path)![1]);
			expect([
				releases[0].tmdbId,
				releases[0].files[0].season,
				releases[0].files[0].episode,
			]).toEqual([91801, 4, episode]);
		}
	);
});

describe('same-named shows told apart by the title TheTVDB gives them', () => {
	// a sponsor's zurg (Discord, 2026-11-01) held `Top.Gear.S29E03.1080p.WEB.H264-CBFM` unplaced:
	// TMDB names the 2002 BBC series (45) and the original (4498) both Top Gear, and both hold an
	// S29E03; TVDB titles the original `Top Gear (1978)`; see the fixtures README
	const ask = async (c: (typeof topGear.cases)[number]) =>
		(
			await place(
				[c.request as PlaceRequest],
				Infinity,
				recordedSources(topGear.answers),
				async (list) =>
					list.map(({ name }) => (topGear.answers.identify as any)[name] ?? null)
			)
		).releases[0];

	it.each(topGear.cases.map((c) => [c.request.name, c] as const))('%s', async (_, c) => {
		expect(await ask(c)).toEqual(c.expect);
	});

	it('places a Top Gear named with no year on the 2002 series', async () => {
		for (const c of topGear.cases) {
			const placed = await ask(c);
			expect([placed.tmdbId, placed.imdbId]).toEqual([45, 'tt1628033']);
		}
	});

	it('leaves the tie where TVDB cannot be asked', async () => {
		const [c] = topGear.cases;
		const placed = (
			await place(
				[c.request as PlaceRequest],
				Infinity,
				{ ...recordedSources(topGear.answers), tvdbNamesOf: async () => null },
				async (list) =>
					list.map(({ name }) => (topGear.answers.identify as any)[name] ?? null)
			)
		).releases[0];
		expect(placed.tmdbId).toBeNull();
	});
});

describe('same-named shows told apart by how long their episodes run', () => {
	// zurg-usenet on fun (2026-11-10): `JoJos.Bizarre.Adventure.E01…` to `E12`, which both of TMDB's
	// JoJo's Bizarre Adventure hold, sent with each video's length from zurg's stored probe (E06's
	// probe failed); see the fixtures README
	const ask = async (c: (typeof byRuntime.cases)[number]) =>
		(
			await place(
				[c.request as PlaceRequest],
				Infinity,
				recordedSources(byRuntime.answers),
				async (list) =>
					list.map(({ name }) => (byRuntime.answers.identify as any)[name] ?? null)
			)
		).releases[0];

	it.each(byRuntime.cases.map((c) => [c.request.name, c] as const))('%s', async (_, c) => {
		expect(await ask(c)).toEqual(c.expect);
	});

	it("places the 24-minute files on the 2012 series, not the 1993 OVA's 35-minute episodes", async () => {
		const timed = byRuntime.cases.filter((c) => 'duration' in c.request.files[0]);
		expect(timed).toHaveLength(11);
		for (const c of timed) {
			const placed = await ask(c);
			const episode = Number(/\.E(\d+)\./.exec(c.request.name)![1]);
			expect([placed.tmdbId, placed.files[0].season, placed.files[0].episode]).toEqual([
				45790,
				1,
				episode,
			]);
		}
	});

	it('leaves a file sent without its length unnamed', async () => {
		const [e06] = byRuntime.cases.filter((c) => !('duration' in c.request.files[0]));
		expect((await ask(e06)).kind).toBe(null);
	});
});

describe('a year-numbered episode titled otherwise than TMDB titles it', () => {
	// zurg on fun (2026-11-09): two MythBusters packs numbered in TVDB's years, whose titles are
	// TMDB's with more words, the show's name, or the episode's myths (see the fixtures README)
	it.each([
		['MythBusters.2004e17.Viewers choice - Christmas Special [Special].mkv', [2, 17]],
		// "End" is a release word where it opens a title
		['MythBusters.2008e19.End with a bang.mkv', [6, 19]],
		['MythBusters.2016e11.MythBusters - The Reunion.mkv', [14, 11]],
		["Smyth S2004E02 Explosive Decompression, Frog Giggin', Rear Axle.mp4", [2, 1]],
		['Smyth S2010E06 No Pain No Gain, Propane Tank Rocket.mp4', [8, 6]],
		['Smyth S2008E08 Shark Week 2008.mp4', [6, 8]],
	])('places %s', async (path, [season, episode]) => {
		const c = mythbusters.cases.find((c) => c.request.files.some((f) => f.path === path))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(mythbusters.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path === path)!;
		expect([file.season, file.episode]).toEqual([season, episode]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a year-numbered episode titled as TMDB titles one of another year', () => {
	// zurg on fun (2026-11-10): `Streamlined Mythbusters Complete` numbers TVDB's years, whose
	// `S2007E18 Myth Evolution` (TVDB's "Myth Evolution!", aired 2007-09-05) took TMDB's S7E18 "Myth
	// Evolution" of 2009 from `S2009E18 Myth Evolution 2`, and `S2008E20 Viewer Special Threequel`
	// (aired 2008-11-19) TMDB's S0E17, the 2010 Buster's Cut (see the fixtures README)
	it.each([
		['Smyth S2007E18 Myth Evolution.mp4', [5, 18]],
		['Smyth S2009E18 Myth Evolution 2.mp4', [7, 18]],
		['Smyth S2008E20 Viewer Special Threequel.mp4', [0, 11]],
	])('places %s on an episode of its year', async (path, [season, episode]) => {
		const c = mythbusters.cases.find((c) => c.request.files.some((f) => f.path === path))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(mythbusters.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path === path)!;
		expect([file.season, file.episode]).toEqual([season, episode]);
	});
});

describe('a year-numbered episode titled as TVDB titles it', () => {
	// zurg on fun (2026-11-10): the MythBusters packs title TVDB's year seasons as TVDB does, and
	// TMDB titles those episodes otherwise; TMDB aired one that day (see the fixtures README)
	it.each([
		['Smyth S2011E01 Mission Impossible Face Off.mp4', [9, 1]], // "Mission Impossible Mask"
		['Smyth S2015E01 The Simpsons Special.mp4', [13, 1]], // "The Simpsons: D'oh!"
		['Smyth S2008E01 James Bond Special Part 1.mp4', [6, 1]], // "James Bond (1)"
		['Smyth S2004E10 Scuba Diver, Car Capers.mp4', [2, 7]], // "Scuba Diver and Car Capers"
		['Smyth S2008E20 Viewer Special Threequel.mp4', [0, 11]], // "Viewers' Special Threequel"
		['MythBusters.2009e23.Mini-Myths mayhem.mkv', [7, 23]], // TVDB's "Mini Myth Mayhem"
		// TVDB's "Pirate Special" is the other part
		['MythBusters.2007e23.Pirates Special (2).mkv', [5, 23]],
	])('places %s on the episode TMDB aired that day', async (path, [season, episode]) => {
		const c = mythbusters.cases.find((c) => c.request.files.some((f) => f.path === path))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(mythbusters.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path === path)!;
		expect([file.season, file.episode]).toEqual([season, episode]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a title TMDB writes with an accent', () => {
	// zurg on fun (2026-11-09): `Pokemon Ultimate Journeys S25 1080p`'s last file, numbered E53 and
	// titled as TMDB's S25E57 "The Rainbow and the Pokémon Master!" (see the fixtures README)
	it('places the file by its title', async () => {
		const [c] = accented.cases;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(accented.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path.startsWith('S25E53'))!;
		expect([file.season, file.episode, file.how]).toEqual([25, 57, 'tmdb']);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('files between two files their titles placed', () => {
	// zurg on fun (2026-11-09): [bonkai77]'s Bleach pack numbers on through the show under `(Season 2)`,
	// and six files' titles are not TMDB's (see the fixtures README)
	it('places them between the episodes those titles name', async () => {
		const [c] = betweenTitled.cases;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			{
				...recordedSources(betweenTitled.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(betweenTitled.answers.anime.fribb as FribbAnimeEntry[]),
						betweenTitled.answers.anime.titles
					),
			},
			async () => [null]
		);
		// `Episode.21` to `Episode.41`: TMDB's S1E21 to S1E41, `32`, `33` and `35`-`38` among them
		expect(releases[0].files.map((f) => [f.season, f.episode])).toEqual(
			Array.from({ length: 21 }, (_, n) => [1, n + 21])
		);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('an episode TVDB and TMDB date apart, between two they pair', () => {
	// zurg on fun (2026-11-09): TVDB dates Bleach's S2E13 two days before TMDB's S1E33, so the
	// alignment of the two lists paired neither (see the fixtures README)
	const ask = async (name: string) => {
		const c = betweenPairs.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			{
				...recordedSources(betweenPairs.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(betweenPairs.answers.anime.fribb as FribbAnimeEntry[]),
						betweenPairs.answers.anime.titles
					),
			},
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return releases[0];
	};

	it('places it between them', async () => {
		const placed = await ask('Bleach.2004.S02E13');
		expect([placed.files[0].season, placed.files[0].episode, placed.files[0].how]).toEqual([
			1,
			33,
			'aligned',
		]);
	});

	it('leaves one aired two weeks off the episode between them where it is', async () => {
		// TVDB's S11E1 "From Pork to Tofu" is not TMDB's S11E1 "Pub Grub and More": no TMDB episode
		// between them, but TVDB's own, an episode TMDB lists nowhere (2026-12-18)
		const placed = await ask('Diners Drive-Ins and Dives Collection');
		const file = placed.files.find((f) => f.path.includes('From Pork to Tofu'))!;
		expect([file.season, file.episode, file.how, file.tmdbEpisodeId]).toEqual([
			11,
			1,
			'tvdbSeries',
			null,
		]);
	});
});

describe('an episode number left at the end of a title', () => {
	// zurg-usenet on fun (2026-11-09): `Dragonball.Z.061.1080p.BluRay…`, its one file named by a hash;
	// the name parser reads the title as Dragonball Z 061 (see the fixtures README)
	it("places the file on the show the identifier offers, by the title's number", async () => {
		const [c] = titleEpisodes.cases;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(titleEpisodes.answers),
			async (list) =>
				list.map(({ name }) => (titleEpisodes.answers.identify as any)[name] ?? null)
		);
		// Dragon Ball Z's 61st episode: TMDB's S2E22, its season 1 holding 39
		expect([
			releases[0].tmdbId,
			releases[0].files[0].season,
			releases[0].files[0].episode,
		]).toEqual([12971, 2, 22]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a segment letter joined to the episode number', () => {
	// zurg on fun (2026-11-09): `SpongeBob SquarePants S01E01B Reef Blower`, a pack numbering the
	// half-hours and lettering their segments, which TMDB lists one by one (see the fixtures README)
	it("places each segment on the TMDB episode its title names, never on the half-hour's number", async () => {
		const [c] = segmentLetters.cases;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(segmentLetters.answers)
		);
		const at = (name: string) => {
			const file = releases[0].files.find((f) => f.path.includes(name))!;
			return [file.season, file.episode];
		};
		expect(at('S01E01B Reef Blower')).toEqual([1, 2]);
		expect(at('S01E01C Tea at the Treedome')).toEqual([1, 3]);
		// read as `B Plankton!`, it went to the half-hour's number, TMDB's S1E2 "Reef Blower"
		expect(at('S01E02B Plankton!')).toEqual([1, 7]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe("TVDB's segments of one TMDB episode", () => {
	// zurg on fun (2026-11-09): Freakazoid, which TVDB lists by segment (34 in season 1) and TMDB by
	// half-hour, titling each by its segments (S1E1 "Five Day Forecast / Dance of Doom / Hand Man")
	const placed = async (name: string, parts = true) => {
		const c = tvdbSegments.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), ...(parts ? { parts: true as const } : {}) }],
			Infinity,
			recordedSources(tvdbSegments.answers),
			async () => [null]
		);
		return { release: releases[0], expect: c.expect };
	};
	const at = (release: PlacedRelease, name: string) => {
		const f = release.files.find((f) => f.path.includes(name))!;
		return [f.season, f.episode, f.episodeEnd, f.part ?? null];
	};

	it('places each segment as its part of the half-hour', async () => {
		const { release, expect: expected } = await placed('Freakazoid! (1995)');
		expect(at(release, '1x01 - Five Day Forecast')).toEqual([1, 1, null, 1]);
		expect(at(release, '1x02 - Dance of Doom')).toEqual([1, 1, null, 2]);
		// a title TMDB spells otherwise ("Freak's French Lesson") by TVDB's number alone
		expect(at(release, '1x13 - Frenching with Freakazoid')).toEqual([1, 4, null, 3]);
		// its first segment cut before the part it names is not TMDB's "The Chip: Part 1"
		expect(at(release, '1x20 - The Chip (2)')).toEqual([1, 7, null, 1]);
		expect(at(release, '1x34 - The Wrath of Guitierrez')).toEqual([1, 13, null, null]);
		// a special by its title after `Special N`, the show's name in both: S0E1 "Freakazoid: The
		// Original Freak"
		expect(at(release, 'Special 1 - Freakazoid The Original Freak')).toEqual([
			0,
			1,
			null,
			null,
		]);
		expect(release).toEqual(expected);
	});

	it('places a file of every segment of a half-hour as that episode', async () => {
		const five = await placed('Freakazoid.S01E14-E15-E16-E17-E18');
		expect(at(five.release, 'S01E14')).toEqual([1, 5, null, null]);
		const two = await placed('Freakazoid.S01E30-E31');
		expect(at(two.release, 'S01E30')).toEqual([1, 11, null, null]);
		expect(two.release).toEqual(two.expect);
	});

	it('leaves a later segment unplaced for a caller that does not read parts', async () => {
		const { release } = await placed('Freakazoid! (1995)', false);
		expect(at(release, '1x01 - Five Day Forecast')).toEqual([1, 1, null, null]);
		expect(at(release, '1x02 - Dance of Doom')).toEqual([null, null, null, null]);
	});
});

describe("a release's SD tag after a title", () => {
	// zurg on fun (2026-11-09): Animaniacs' `5x13 - Punchline - The Chicken or the Egg - SD DVD`, a
	// pack numbered otherwise than TMDB, whose titles name its episodes (see the fixtures README)
	it('places each file on the episode its title names, the tag left out of the title', async () => {
		const [c] = releaseTags.cases;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(releaseTags.answers)
		);
		const at = (name: string) => {
			const file = releases[0].files.find((f) => f.path.includes(name))!;
			return [file.season, file.episode];
		};
		expect(at('5x13 - Punchline - The Chicken or the Egg')).toEqual([5, 18]);
		expect(at('5x15 - Hooray for North Hollywood (1)')).toEqual([5, 11]);
		// read with `sd` as their titles' last word, these went by their numbers
		expect(at('5x12 - Punchline - Why did the Chicken Cross the Road')).toEqual([5, 16]);
		expect(at('5x16 - Hooray for North Hollywood (2)')).toEqual([5, 12]);
		// TVDB's S5E24, an episode TMDB lists not at all (2026-12-18)
		expect(at('5x22 - Star Warners')).toEqual([5, 24]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a file holding segments TMDB lists one by one', () => {
	// zurg on fun (2026-11-09): half-hours of two segments, titled by both (`Tutoring Torvald +
	// Gerald Comes Over`, `Robin Brain, The Mummy`), of shows TMDB lists by segment
	const placed = async (name: string) => {
		const c = segmentTitles.cases.find((c) => c.request.name === name)!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(segmentTitles.answers),
			async () => [null]
		);
		return { release: releases[0], expect: c.expect };
	};
	const at = (release: PlacedRelease, name: string) => {
		const f = release.files.find((f) => f.path.includes(name))!;
		return [f.season, f.episode, f.episodeEnd];
	};

	it('places the file on the run of episodes its segments name', async () => {
		const arnold = await placed('Hey Arnold! Season 1 1080p');
		// "6th Grade Girls" is titled otherwise; "The Baseball" is TMDB's S1E10, aired the same day
		expect(at(arnold.release, 'S01E05 - Sixth Grade Girls - The Baseball')).toEqual([1, 9, 10]);
		expect(arnold.release).toEqual(arnold.expect);
		// rex-fun 2026-12-18 (the content checked: the science-fair title card, the game show of
		// "Kaboom", the German "Die Liga des Bösen" parts 1 and 2 in one 47-minute file): TMDB's S2E17
		// "Foul Bull" and S2E18 "The Science Fair Affair", each spelled otherwise; S0E5 "Win, Lose, and
		// Kaboom!", whose second and third parts the pack holds; S0E7 "League of Villains", the `& S03E10`
		// read as its title before; each a stray show of the release's name
		const neutron = await placed('The Adventures of Jimmy Neutron - Boy Genius');
		const part = (name: string) => {
			const f = neutron.release.files.find((f) => f.path.includes(name))!;
			return [f.season, f.episode, f.episodeEnd, f.part ?? null];
		};
		expect(part('S02E15 - Fowl Bull; The Science Fair After')).toEqual([2, 17, 18, null]);
		expect(part('Win, Lose, Kaboom! (Part 2)')).toEqual([0, 5, null, 2]);
		expect(part('Win, Lose, Kaboom! (Part 3)')).toEqual([0, 5, null, 3]);
		expect(part('The League of Villains (Part 1 & 2)')).toEqual([0, 7, null, null]);
		// and the parts of the specials a file names, beside each other on the special
		expect(part('Egg-Pire Strikes Back (Part 2)')).toEqual([0, 2, null, 2]);
		// the double the titles do not say stays unplaced: TMDB's S1E27 and S1E22
		expect(part('Professor Calamitous; Journey to the Center of Carl')).toEqual([
			null,
			null,
			null,
			null,
		]);
		expect(neutron.release).toEqual(neutron.expect);
		const brain = await placed('Pinky and the Brain Complete collection');
		// TMDB's S2E10 "The Mummy" and S2E11 "Robin Brain"
		expect(at(brain.release, 'S2E5 E6 - Robin Brain, The Mummy')).toEqual([2, 10, 11]);
		// placed by its numbers on S2E10-E11 before, which its titles are not
		expect(at(brain.release, 'A Little Off the Top, Megalomaniacs Anonymous')).toEqual([
			2, 8, 9,
		]);
		expect(brain.release).toEqual(brain.expect);
		const jimmy = await placed('The Adventures of Jimmy Neutron - Boy Genius');
		expect(at(jimmy.release, 'S01E11 - Saftey First; Crime Sheen Investigation')).toEqual([
			1, 20, 21,
		]);
		// "Journey to the Center of Carl" is S1E22, "Professor Calamitous, I Presume" S1E27: no run
		expect(at(jimmy.release, 'S01E12 - Professor Calamitous')).toEqual([null, null, null]);
		expect(jimmy.release).toEqual(jimmy.expect);
	});

	it('reads no segment out of a title in parentheses', async () => {
		// `Блуи S3E01 - Идеально (англ. Perfect)`: the English title is no second segment
		const bluey = await placed('Bluey season 3');
		expect(at(bluey.release, 'S3E01 - Идеально')).toEqual([3, 1, null]);
		expect(bluey.release).toEqual(bluey.expect);
	});
});

describe("a segment title with an abbreviation's period", () => {
	// zurg on fun (2026-11-10): a period after `vs`, `Mr`, `Dr` or `No` ended a segment, so
	// `Harold vs. Patty - Rich Guy` read as three titles and `Hungarian Rhapsody No. 6` left a
	// segment `6`, and their files were placed on one segment or none
	const placed = async (name: string) => {
		const c = segmentAbbreviations.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(segmentAbbreviations.answers),
			async (list) =>
				list.map(({ name }) => (segmentAbbreviations.answers.identify as any)[name] ?? null)
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode, f.episodeEnd];
		};
	};

	it('reads the title on past the period', async () => {
		const arnold = await placed('Hey Arnold! 576p');
		// TMDB's S5E23 "Harold vs. Patty" and S5E24 "Rich Guy"
		expect(arnold('S05E11_Harold vs. Patty - Rich Guy')).toEqual([5, 23, 24]);
		// placed on "Ghost Bride" alone before
		expect(arnold('S05E08_Ghost Bride - Gerald vs. Jamie O')).toEqual([5, 37, 38]);
		const mickey = await placed('[M-KV2501] Mickey Mouse Works');
		// TMDB's S1E20 "Maestro Minnie: Hungarian Rhapsody No. 6" to S1E23 "Pluto's Kittens"
		expect(mickey('1x05 (05) Hungarian Rhapsody No. 6')).toEqual([1, 20, 23]);
		expect(mickey('1x06 (06) Remote Controlled Laser Lawn Mower; Pluto Vs.')).toEqual([
			1, 24, 27,
		]);
	});

	it('places a run of segments TMDB lists in another season', async () => {
		// TMDB counts Mickey Mouse Works' first season to `1x08`; its S2E5-E9 are `1x10`'s segments
		const mickey = await placed('[M-KV2501] Mickey Mouse Works');
		expect(mickey('1x10 (10) Street Cleaner')).toEqual([2, 5, 9]);
		expect(mickey('2x11 (24) Vending Machine')).toEqual([3, 10, 13]);
		// "Hansel and Gretel" and "Mickey's Mechanical House" are each two of TMDB's season 2, and count
		// where "Donald on Ice" (S2E3) puts the run: S2E1-E4 (rex-fun 2026-12-18, on S1E9 under the
		// 12-17 rules, null after)
		expect(mickey('1x09 (09) Rock Climbing')).toEqual([2, 1, 4]);
		// its last segment's title before the source's tag: "A Midsummer Night's Dream", not "… vhsrip"
		expect(mickey('1x11 (11) Cages And Cannons')).toEqual([2, 10, 13]);
		// and a title before a cut's note: "Mickey and the Seagull", S2E39
		expect(mickey('2x04 (17) Mickey And The Seagull {cut}')).toEqual([2, 39, null]);
		// the JHS pack's `S11E01.Spot.ReturnsThe.Check-Up` is TMDB's S10E17-E18
		const c = runTogether.cases.find((c) =>
			c.request.name.startsWith('Spongebob.Squarepants.S11')
		)!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(runTogether.answers),
			async () => [null]
		);
		const spot = releases[0].files.find((f) => f.path.includes('S11E01.Spot.Returns'))!;
		expect([spot.season, spot.episode, spot.episodeEnd]).toEqual([10, 17, 18]);
	});

	it('places a pack already in the corpus the same way', async () => {
		const c = fun1024.cases.find((c) => c.request.name.startsWith('[TV] Hey Arnold!'))!;
		const { releases } = await place([c.request as PlaceRequest], Infinity, {
			...recordedSources(fun1024.answers),
			anime: async () =>
				buildAnimeIndex(
					buildFranchiseIndex(fun1024.answers.anime.fribb as FribbAnimeEntry[]),
					fun1024.answers.anime.titles
				),
		});
		const f = releases[0].files.find((f) => f.path.includes('Harold vs. Patty + Rich Guy'))!;
		expect([f.season, f.episode, f.episodeEnd]).toEqual([5, 23, 24]);
	});
});

describe('segment titles run together with no mark between them', () => {
	// zurg-usenet on fun (2026-11-10): the JHS SpongeBob packs write each half-hour's two titles as
	// one (`Drive.HappyOld.Man.Patrick`), which TMDB lists as two episodes; read as one title they
	// placed nothing, and the packs' files went by their numbers onto episodes they do not hold
	const placed = async (name: string) => {
		const c = runTogether.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(runTogether.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode, f.episodeEnd];
		};
	};

	it('places the file on the run its titles divide into', async () => {
		const eleven = await placed('Spongebob.Squarepants.S11');
		// TMDB's S11E20 "Drive Happy" and S11E21 "Old Man Patrick"
		expect(eleven('S11E11.Drive.HappyOld.Man.Patrick')).toEqual([11, 20, 21]);
		// TMDB's S11E13 "Cuddle E. Hugs" and S11E17 "Pat the Horse" are no run: the first, as for
		// titles glued apart with no capital between (by its number on S11E5 "Feral Friends" before,
		// then on none; rex-fun 2026-12-18)
		expect(eleven('S11E09.Cuddle.E.HugsPat.the.Horse')).toEqual([11, 13, null]);
		// `Spin.the.BottleTheres.a.Sponge.in.My.Soup`: S10E20 "Spin the Bottle", S11E12 its second
		expect(eleven('S11E07.Spin.the.BottleTheres.a.Sponge.in.My.Soup')).toEqual([10, 20, null]);
		// TMDB's S11E44 "Appointment TV" and S11E45 "Karen's Virus": `TVKarens` read as one word before
		expect(eleven('S11E22.Appointment.TVKarens.Virus')).toEqual([11, 44, 45]);
		const thirteen = await placed('Spongebob.Squarepants.S13');
		// TMDB's S13E47 "Hot Crossed Nuts" and S13E48 "Sir Urchin and Snail Fail"
		expect(thirteen('S13E17.Hot.Crossed.Nuts.Sir.Urchin.and.Snail.Fail')).toEqual([13, 47, 48]);
		// three titles, TMDB's S13E34-E36; by its number on S13E12 "Plankton's Intern" before
		expect(thirteen('S13E12.Welcome.to.Binary.Bottom')).toEqual([13, 34, 36]);
		// on S13E10 "Squidward's Sick Daze" before
		expect(thirteen('S13E10.Captain.Pipsqueak.Plane.to.Sea')).toEqual([13, 30, 31]);
		// one title spelled otherwise beside one TMDB gives: TMDB's S13E26 "Food PBBFT! Truck" and S13E27
		// "Upturn Girls", S13E43 "The Flower Plot" and S13E44 "SpongeBob's on Parade", whose title cards
		// the files show (rex-fun 2026-12-18; a stray show of the release's name before)
		expect(thirteen('S13E08.Food.PBFTT.Truck.Upturn.Girls')).toEqual([13, 26, 27]);
		expect(thirteen('S13E15.The.Flower.Plot.SpongeBob.on.Parade')).toEqual([13, 43, 44]);
	});
});

describe("a special numbered as a season's film", () => {
	// zurg on fun and DMM's PlacementMiss (2026-11-10): one uploader numbers a show's TV films and
	// compilations `S1M1`, `S08M01`, which name no episode, before the film's title
	const placed = async (name: string) => {
		const c = filmNumbered.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(filmNumbered.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode, f.episodeEnd];
		};
	};
	it('places it by the title after the number among the specials', async () => {
		const wood = await placed('The Animals of Farthing Wood');
		// TMDB's S0E1-E3, the video compilations of season 1 (82-87 minutes each)
		expect(wood('S1M1 - The Journey Begins')).toEqual([0, 1, null]);
		expect(wood('S1M3  - On to White Deep Park')).toEqual([0, 3, null]);
		const murder = await placed('Diagnosis Murder');
		// TMDB's S0E4 "Town Without Pity", a TV film after season 8
		expect(murder('S08M01 Town Without Pity')).toEqual([0, 4, null]);
		expect(murder('S00M01 Diagnosis of Murder')).toEqual([0, 1, null]);
	});
});

describe('a file its name dates before the show began', () => {
	// zurg on fun (2026-11-10): a pack of 1979's Buck Rogers in the 25th Century carries the 1939
	// serial's chapters (`Buck Rogers 1939 E02 Tragedy on Saturn`), twice; by their numbers E02 and
	// E04 landed on the 1979 show's S1E2 and S1E4, which other files' titles left free
	const placed = async (name: string) => {
		const c = serialPack.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(serialPack.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode, f.episodeEnd];
		};
	};
	it("places it on none of the show's episodes", async () => {
		const buck = await placed('Buck Rogers in the 25th Century');
		expect(buck(' Buck Rogers 1939 E02 Tragedy on Saturn')).toEqual([null, null, null]);
		expect(buck(' Buck Rogers 1939 E04 The Sky Patrol')).toEqual([null, null, null]);
	});
});

describe("a special TMDB titles with an article before the show's name", () => {
	// zurg on fun (2026-11-10): Robot Chicken's `S07E16 Bitch Pudding Special` is TMDB's S0E14 "The
	// Robot Chicken Bitch Pudding Special"; the show's name was looked for at the title's start only
	const placed = async (name: string) => {
		const c = articleShows.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(articleShows.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode, f.episodeEnd];
		};
	};
	it('places the file on it', async () => {
		const chicken = await placed('Robot Chicken (2005-2020)');
		expect(chicken('S07E16 Bitch Pudding Special')).toEqual([0, 14, null]);
	});
});

describe("a title after the release's tags in parentheses", () => {
	// zurg on fun (2026-11-10): `Star.Wars.The.Clone.Wars.-.S01E01.-.PGor.-.(BD-Rip.1080p…).Ambush`
	// read as titled `PGor`, which names no episode, so the pack numbered as TheTVDB does and two
	// files were unplaced, two others on runs they do not hold
	const placed = async (name: string) => {
		const c = tagsBeforeTitles.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(tagsBeforeTitles.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode, f.episodeEnd];
		};
	};
	it('places the file where that title names the episode at its number', async () => {
		const wars = await placed('Star.Wars.The.Clone.Wars.-.S01');
		expect(wars('S01E01.-.PGor')).toEqual([1, 1, null]);
		expect(wars('S01E17.-.PGor')).toEqual([1, 17, null]);
		// on S1E1-E2 before
		expect(wars('S01E02.-.PGor')).toEqual([1, 2, null]);
	});
});

describe('a special named by its title', () => {
	// zurg on fun and DMM's PlacementMiss (2026-11-09): specials numbered as a season's E00, named
	// after a season alone, or titled by the segments TMDB titles them by (see the fixtures README)
	const placed = async (name: string) => {
		const c = specialsByTitle.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(specialsByTitle.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode];
		};
	};

	it("places a season's E00 by the title after it", async () => {
		const archer = await placed('Archer.2009.S01-S14');
		// TMDB's S0E3-E5 "Heart of Archness (1)"-"(3)"
		expect(archer('S03E00.Heart.of.Archness,Pt.1')).toEqual([0, 3]);
		expect(archer('S03E00.Heart.of.Archness,Pt.3')).toEqual([0, 5]);
		const who = await placed('Doctor.Who.2023.S02E00.Joy.to.the.World');
		expect(who('S02E00')).toEqual([0, 5]);
	});

	it('places a special named after a season alone by the title after it', async () => {
		const wilty = await placed('Would I Lie to You');
		// TMDB's S0E5 "Children in Need (Series 10)"
		expect(wilty('S10 - Children in Need Special')).toEqual([0, 5]);
	});

	it('places a special titled by its segments', async () => {
		const darkness = await placed('[KH] To Love-Ru Darkness');
		expect(darkness('OVA - 01 - Prologue - Pollen Plan - Body touch')).toEqual([0, 7]);
		expect(darkness('OVA - 02 - Nostalgia - The Changing Heart - Flower')).toEqual([0, 8]);
		expect(darkness('OVA - 03 - Exchange - It feels')).toEqual([0, 9]);
	});
});

describe('an OVA numbered and titled', () => {
	// zurg on fun (2026-11-10): Anime Time's Fairy Tail pack titles its OVAs after their numbers,
	// `Fairy Tail - OVA 1 - Welcome To Fairy Hills!!` (see the fixtures README)
	const placed = async (name: string) => {
		const c = fairyTail.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			{
				...recordedSources(fairyTail.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(fairyTail.answers.anime.fribb as FribbAnimeEntry[]),
						fairyTail.answers.anime.titles
					),
			},
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode];
		};
	};

	it("places each on TMDB's special of that title", async () => {
		const pack = await placed('[Anime Time] Fairy Tail Complete Series');
		// TMDB's S0E1-E9, "Welcome to Fairy Hills!!" to "Fairies' Christmas"
		expect(pack('OVA 1 - Welcome To Fairy Hills!!')).toEqual([0, 1]);
		expect(pack('OVA 3 - Memory Days')).toEqual([0, 3]);
		expect(pack('OVA 8 - Natsu vs. Mavis')).toEqual([0, 8]);
		expect(pack("OVA 9 - Fairies' Christmas")).toEqual([0, 9]);
	});

	it("places one titled with the show's name", async () => {
		// TMDB's S0E6 "Fairy Tail x Rave"
		const pack = await placed('[Anime Time] Fairy Tail Complete Series');
		expect(pack('OVA 6 - Fairy Tail x Rave')).toEqual([0, 6]);
	});

	it('places one whose title says "and" in Japanese', async () => {
		// TMDB's S0E2 "Fairy Academy: Yankee-kun and Yankee-chan"
		const pack = await placed('[Anime Time] Fairy Tail Complete Series');
		expect(pack('OVA 2 - Fairy Academy Yankee-Kun To Yankee-Chan')).toEqual([0, 2]);
	});

	// the Tsuki release as zurg asks it: the OVAs its season map could not number carry its `-other`
	it("places OVAs under zurg's mark by the numbers the anime dataset gives Fairy Tail OVA", async () => {
		// anidb 8132 "Fairy Tail OVA" is TMDB's season 0 from its first episode
		const ova = await placed('[Tsuki-Hatsuyuki-Kaitou]_Fairy_Tail_OVA-Movie');
		expect(ova('OVA_-_01_')).toEqual([0, 1]);
		expect(ova('OVA_-_05_')).toEqual([0, 5]);
	});

	it("places one under zurg's mark titled with the show's name before the word", async () => {
		// `Fairy_Tail_x_Rave_OVA_-_06_[DVD]…-other` is TMDB's S0E6 "Fairy Tail x Rave"
		const ova = await placed('[Tsuki-Hatsuyuki-Kaitou]_Fairy_Tail_OVA-Movie');
		expect(ova('Fairy_Tail_x_Rave_OVA_-_06_')).toEqual([0, 6]);
	});

	it("answers the film and its prologue in the release as TMDB's two films", async () => {
		// the release names a film and its files no film word or year; TMDB titles the 12-minute
		// prologue "Phoenix Priestess - The First Morning", in the US "…Movie Prologue: Phoenix Priestess…"
		await placed('[Tsuki-Hatsuyuki-Kaitou]_Fairy_Tail_OVA-Movie');
		const c = fairyTail.cases.find((c) => c.request.name.startsWith('[Tsuki'))!;
		const films = c.expect.files.filter((f) => f.path.includes('Phoenix_Priestess'));
		expect(
			films.map((f) => [f.path.includes('(Prologue)'), (f as any).tmdbId, (f as any).imdbId])
		).toEqual([
			[true, 592072, 'tt16606636'],
			[false, 135531, 'tt2085795'],
		]);
	});
});

describe('an OVA named by its show and season alone', () => {
	// zurg on fun (2026-11-10): fansub OVAs named by the season they follow and no title, beside that
	// season's episodes or alone (see the fixtures README)
	const placed = async (name: string) => {
		const c = seasonOvas.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			{
				...recordedSources(seasonOvas.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(seasonOvas.answers.anime.fribb as FribbAnimeEntry[]),
						seasonOvas.answers.anime.titles
					),
			},
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode];
		};
	};

	it("places it on the first special after the season's episodes the release holds", async () => {
		// DanMachi III ended 2020-12-19; S0E4 (2021-04-28, 27 minutes) comes before S0E5 (2022-07-09)
		const third = await placed(
			'[sam] Dungeon ni Deai wo Motomeru no wa Machigatteiru Darou ka III'
		);
		expect(third('III - OVA v2')).toEqual([0, 4]);
		// a creditless ending is no OVA
		expect(third('III - OVA - NCED')).toEqual([null, null]);
		// Durarara!!x2 Shou is TMDB's S2E1-12, Ten its S2E13-24: S0E3 follows the one, S0E4 the other
		expect((await placed('[YURI] Durarara!!x2 Shou'))('Shou OVA')).toEqual([0, 3]);
		expect((await placed('Durarara!!x2_Ten_'))('Ten - OVA')).toEqual([0, 4]);
	});

	it('places one of a release of OVAs by the season its name gives, as long as the file', async () => {
		const oads = await placed('[Commie] Haikyuu!! OADs');
		// S0E1 "Lev Appears!", not the four-minute picture dramas aired after season 1
		expect(oads('Haikyuu!! - OAD')).toEqual([0, 1]);
		expect(oads('Second Season - OAD')).toEqual([0, 2]);
		// season 3 by TMDB's name for it
		expect(oads('Shiratorizawa Academy - OAD')).toEqual([0, 3]);
	});

	it('places numbered ones in turn among the specials as long as them', async () => {
		const ovas = await placed('[MTBB] Asobi Asobase OVAs');
		// five-minute S0E1 and S0E2, the 13-minute S0E3
		expect(ovas('OVA1')).toEqual([0, 1]);
		expect(ovas('OVA2')).toEqual([0, 2]);
		expect(ovas('OAD')).toEqual([0, 3]);
	});
});

describe('a special titled before the subtitle TMDB gives it', () => {
	// zurg-usenet on fun (2026-11-10): `[MiniMTBB].SteinsGate.0.S1.BD.1080p` (see the fixtures README)
	it("places it on TMDB's special of that title, and no file by a number TMDB's list lacks", async () => {
		const c = subtitledSpecials.cases[0];
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			Infinity,
			{
				...recordedSources(subtitledSpecials.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(
							subtitledSpecials.answers.anime.fribb as FribbAnimeEntry[]
						),
						subtitledSpecials.answers.anime.titles
					),
			},
			async (list) =>
				list.map(({ name }) => (subtitledSpecials.answers.identify as any)[name] ?? null)
		);
		expect(releases[0]).toEqual(c.expect);
		const at = (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode];
		};
		// TMDB's S0E1 "Valentine's of Crystal Polymorphism -Bittersweet Intermedio-", numbered S00E02
		expect(at("S00E02 - Valentine's of Crystal Polymorphism")).toEqual([0, 1]);
		// the original series' Episode 23β, which Steins;Gate 0's specials do not list, is not S0E1
		expect(at('S00E01 - Episode 23β')).toEqual([null, null]);
	});
});

describe("TMDB's title with the show's name before it", () => {
	// zurg on fun (2026-11-09): files titled without the show's name TMDB titles them with, or with
	// the show's name TMDB titles them without (see the fixtures README)
	const placed = async (name: string) => {
		const c = showNamedTitles.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(showNamedTitles.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode];
		};
	};

	it('places a file on the episode titled as it with the show named first', async () => {
		// TMDB's S0E13 "Ed, Edd n Eddy's Big Picture Show"
		expect(
			(await placed('Ed, Edd n Eddy (1999) Season 6'))('S00E05 - Big Picture Show')
		).toEqual([0, 13]);
		// TMDB's S0E1 "Odd Taxi Picture Drama", the title in brackets after the number
		expect((await placed('[Anime Time] Odd Taxi'))('S00E14 [Picture Drama]')).toEqual([0, 1]);
	});

	it("places a file titled with the show's name on the episode titled without it", async () => {
		const dark = await placed('Are You Afraid Of The Dark Complete Series');
		// TMDB's S1E1 "The Tale of the Phantom Cab"
		expect(dark('-01 Are You Afraid of the Dark - The Tale of the Phantom Cab')).toEqual([
			1, 1,
		]);
		expect(dark('-13 Are You Afraid of the Dark - The Tale of the Pinball Wizard')).toEqual([
			1, 13,
		]);
	});
});

describe('a part of the episode its title names', () => {
	// zurg on fun (2026-11-09): two Star Wars Rebels season 2 packs, each with `The.Siege.of.Lothal`
	// in two files (`Part1`, `Part2`), TMDB's one 44-minute special S0E6 (see the fixtures README)
	const placed = async (name: string, parts: boolean) => {
		const c = titleParts.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), ...(parts ? { parts: true as const } : {}) }],
			Infinity,
			recordedSources(titleParts.answers),
			async () => [null]
		);
		if (parts) expect(releases[0]).toEqual(c.expect);
		return (name: string) => {
			const f = releases[0].files.find((f) => f.path.includes(name))!;
			return [f.season, f.episode, f.part ?? null];
		};
	};

	it("places each file as its part of TMDB's episode", async () => {
		const nogrp = await placed('Star.Wars.Rebels.S02.1080p.BluRay.REMUX.AVC.DD5.1-NOGRP', true);
		expect(nogrp('S02E01.The.Siege.of.Lothal.Part1')).toEqual([0, 6, 1]);
		expect(nogrp('S02E02.The.Siege.of.Lothal.Part2')).toEqual([0, 6, 2]);
		const privatehd = await placed('Star.Wars.Rebels.S02.1080p.BluRay.REMUX.AVC.DD.5.1', true);
		expect(privatehd('S02E01.The.Siege.of.Lothal.Part2')).toEqual([0, 6, 2]);
	});

	it('leaves a later part unplaced for a caller that does not read parts', async () => {
		const nogrp = await placed(
			'Star.Wars.Rebels.S02.1080p.BluRay.REMUX.AVC.DD5.1-NOGRP',
			false
		);
		expect(nogrp('S02E01.The.Siege.of.Lothal.Part1')).toEqual([0, 6, null]);
		expect(nogrp('S02E02.The.Siege.of.Lothal.Part2')).toEqual([null, null, null]);
	});
});

describe("a film in a show's release, by the identifier's answer", () => {
	// zurg on fun and DMM's PlacementMiss (2026-11-09): films in releases placed on a show, whose
	// titles differ from the show's by a number, an article or the film's number in the series
	const films = async (name: string) => {
		const c = filmsInShows.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(filmsInShows.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		return releases[0].files.flatMap((f) => (f.kind ? [[f.imdbId, f.tmdbId]] : []));
	};

	it('names a film titled as the show and a number', async () => {
		// JUJUTSU KAISEN 0 (2021), the release's one file, sent with the show's id
		expect(await films('[RaptoR] Jujutsu Kaisen 0 (2021)')).toEqual([['tt14331144', 810693]]);
	});

	it('names a film whose title has an article or a number the name leaves out', async () => {
		// "Ranma ½: The Movie, Big Trouble in Nekonron, China", "Ranma ½: The Movie 2, Nihao My Concubine"
		expect(await films('[Exiled-Destiny]_Ranma')).toEqual([
			['tt0101583', 37024],
			['tt0104604', 37021],
		]);
	});

	it("names a release's one file the identifier is sure is a film", async () => {
		expect(await films('Deadpool')).toEqual([['tt6263850', 533535]]);
	});
});

describe("a film titled as the show and the file's own words", () => {
	// zurg on fun (2026-11-09): films in releases placed on a show, no identifier answer naming them,
	// which TMDB titles as the show and the words the file names beyond it (see the fixtures README)
	const film = async (name: string, part?: string) => {
		const c = filmsTitledByShow.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			{
				...recordedSources(filmsTitledByShow.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(
							filmsTitledByShow.answers.anime.fribb as FribbAnimeEntry[]
						),
						filmsTitledByShow.answers.anime.titles
					),
			},
			async (list) =>
				list.map(({ name }) => (filmsTitledByShow.answers.identify as any)?.[name] ?? null)
		);
		expect(releases[0]).toEqual(c.expect);
		const f = releases[0].files.find((f) => !part || f.path.includes(part))!;
		return [f.kind ?? null, f.tmdbId ?? null];
	};

	it("names a fansub's film by the words after its title", async () => {
		// "Kaiju No. 8: Mission Recon" (2025), the release sent with the show's id
		expect(await film('[SubsPlease] Kaijuu 8-gou - Mission Recon')).toEqual(['movie', 1326106]);
		// "Non Non Biyori Vacation" (2018)
		expect(await film('[Erai-raws] Non Non Biyori - Vacation - Movie')).toEqual([
			'movie',
			494471,
		]);
		// "Fate/kaleid liner Prisma☆Illya: Prisma☆Phantasm" (2019)
		expect(await film('[Arid] Fate kaleid liner')).toEqual(['movie', 658436]);
	});

	it("names a pack's film numbered as a special by the words after the show's", async () => {
		// "My Hero Academia: Two Heroes" (2018), not TMDB's S0E4 "All Might: Rising"
		expect(
			await film(
				'[Tenrai-Sensei] My Hero Academia',
				'S00E04 - My Hero Academia The Movie The Two Heroes'
			)
		).toEqual(['movie', 505262]);
	});
});

describe("a director's cut's prime after a fansub's number", () => {
	// zurg on fun (2026-11-09): `[Sephirotic] Evangelion - 21' [MULTI]…`, the pack's only copies of
	// episodes 21-24 (see the fixtures README)
	it('places the file on the episode it numbers', async () => {
		const [c] = directorsCuts.cases;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			{
				...recordedSources(directorsCuts.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(directorsCuts.answers.anime.fribb as FribbAnimeEntry[]),
						directorsCuts.answers.anime.titles
					),
			},
			async () => [null]
		);
		const at = (name: string) => {
			const f = releases[0].files.find((f) => f.path.includes(name))!;
			return [f.season, f.episode];
		};
		expect(at("Evangelion - 21' [MULTI]")).toEqual([1, 21]);
		expect(at("Evangelion - 24' [MULTI]")).toEqual([1, 24]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a title whose last word is as short as an extension', () => {
	// zurg on fun (2026-11-10): the title reader took the last word of a name already cut from its
	// extension for another one, so `the.crocodile.hunter.s02e07.where.devils.run.wild` read "Where
	// Devils Run", TMDB's S2E6 "Where the Devils Run Wild" nothing, and `s08e05.tigers.of.shark.bay`
	// "Tigers of Shark", which IMDb's numbers placed on S5E6 "They Shoot Crocodiles, Don't They?"
	const at = async (fixture: any, name: string, path: string, parts: boolean) => {
		const c = fixture.cases.find((c: any) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[parts ? { ...(c.request as PlaceRequest), parts: true } : (c.request as PlaceRequest)],
			Infinity,
			recordedSources(fixture.answers),
			async (list) => list.map(({ name }) => fixture.answers.identify?.[name] ?? null)
		);
		const f = releases[0].files.find((f) => f.path === path)!;
		return [f.season, f.episode];
	};

	it('reads the whole title', async () => {
		const croc = 'The Crocodile Hunter';
		expect(
			await at(
				spellingVariants,
				croc,
				'the.crocodile.hunter.s02e07.where.devils.run.wild.avi',
				true
			)
		).toEqual([2, 6]);
		expect(
			await at(
				siblingShows,
				croc,
				'the.crocodile.hunter.s08e05.tigers.of.shark.bay.avi',
				false
			)
		).toEqual([5, 10]);
		expect(
			await at(
				siblingShows,
				croc,
				'the.crocodile.hunter.s08e08.they.shoot.crocodiles.dont.they.avi',
				false
			)
		).toEqual([5, 6]);
		expect(
			await at(siblingShows, croc, 'the.crocodile.hunter.s08e03.crocs.in.the.city.avi', false)
		).toEqual([5, 8]);
	});

	it("takes no title of the show aired before the release's year", async () => {
		// DMM's PlacementMiss (2026-11-10): Channel 4's 2023 series, which TMDB lists apart (87012),
		// asked with the BBC show's id (34549); read whole, `S14E02-Biscuit.Week` is TMDB's 2016 S7E2
		// "Biscuit Week" by title alone, where the name says 2023
		const name = 'The.Great.British.Bake.Off-S14';
		const c = splitShowGenericTitles.cases.find((c: any) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(splitShowGenericTitles.answers),
			async () => [null]
		);
		const placed = releases[0].files.filter(
			(f) => f.season === 7 && releases[0].tmdbId === 34549
		);
		expect(placed).toEqual([]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe("a part titled as its other part's number", () => {
	// zurg on fun (2026-11-10): Married... with Children's pack numbers each two-part episode one
	// later than TMDB, and the title reader took `Poppy's By the Tree (1)` at S02E02 for TMDB's S2E2
	// "Poppy's by the Tree (2)", part numbers aside, which left the pack's `(2)` beside it; `Girls
	// Just Wanna Have Fun (1)` and `(2)` are TMDB's "Girls Just Want to Have Fun (1)" and "(2)"
	it.each([
		["S02E02 - Poppy's By the Tree (1)", [2, 1]],
		["S02E03 - Poppy's By the Tree (2)", [2, 2]],
		['S02E06 - Girls Just Wanna Have Fun (1)', [2, 5]],
		['S02E07 - Girls Just Wanna Have Fun (2)', [2, 6]],
	])('places %s on its own part', async (part, [season, episode]) => {
		const [c] = partTitlesSpoken.cases;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(partTitlesSpoken.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path.includes(part))!;
		expect([file.season, file.episode]).toEqual([season, episode]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe('a release sent with the IMDb id of an episode TMDB lists as a film', () => {
	// zurg on fun (2026-11-10): stage recordings IMDb lists as episodes of anthology series, sent with
	// that id, which DMM resolved to the series and placed no file of (see the fixtures README)
	it.each([
		['Company (Raul Esparza).avi', 'tt1160997', 31020], // Company: A Musical Comedy (2008)
		['into-the-woods-1991', 'tt0099851', 23378], // Into the Woods (1991)
	])('places %s as the film', async (name, imdbId, tmdbId) => {
		const c = filmsOfSentEpisodeIds.cases.find((c) => c.request.name === name)!;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(filmsOfSentEpisodeIds.answers),
			async () => [null]
		);
		expect(releases[0]).toMatchObject({ kind: 'movie', imdbId, tmdbId });
		expect(releases[0]).toEqual(c.expect);
	});
});

describe("a season's episode 0", () => {
	// zurg on fun and DMM's PlacementMiss (2026-11-10): `S15E00` read the tags after it as S2E64
	// (`H.264`), TMDB titles fourteen specials "At Christmas", Call the Midwife's names its year, and
	// King of the Road's is S1E1 (see the fixtures README)
	it.each([
		['Would.I.Lie.to.You.S15E00', [0, 12]], // "At Christmas 2021", aired between series 14 and 15
		['call.the.midwife.s11e00.christmas.special.2022', [0, 13]], // "Christmas Special 2022"
		['King.Of.The.Road.US.S01E00', [1, 1]], // "Highway to Hell: 10 Years on the Road"
	])('places %s', async (start, [season, episode]) => {
		const c = seasonZeroSpecials.cases.find((c) =>
			c.request.files.some((f) => f.path.startsWith(start))
		)!;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(seasonZeroSpecials.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path.startsWith(start))!;
		expect([file.season, file.episode]).toEqual([season, episode]);
		expect(releases[0]).toEqual(c.expect);
	});
});

describe("QI's numbered specials", () => {
	// zurg on fun (2026-11-10): QI's Specials folder titles its specials by series (see the fixtures README)
	const placedAt = async (start: string) => {
		const [c] = qiNumberedSpecials.cases;
		const { releases } = await place(
			[c.request as PlaceRequest],
			Infinity,
			recordedSources(qiNumberedSpecials.answers),
			async () => [null]
		);
		expect(releases[0]).toEqual(c.expect);
		const file = releases[0].files.find((f) => f.path.startsWith(start))!;
		return [file.season, file.episode];
	};

	it("reads a number's leading zeros as none", async () => {
		// "Series 1 Bonus Bits & Bloopers"
		expect(await placedAt('QI - s00e10 - Series 01')).toEqual([0, 14]);
	});

	it('agrees no title by the one word its first segment keeps before a number', async () => {
		// `Series 03` is no "Series 2 Banter Part 1" (S0E12): "Series 3 Bonus Bits & Bloopers"
		expect(await placedAt('QI - s00e12 - Series 03')).toEqual([0, 16]);
		// `Series 02` is no "Series 1 Bonus Bits & Bloopers" (S0E14): "Series 2 Banter Part 2"
		expect(await placedAt('QI - s00e14 - Series 02 - Banter (Part 2)')).toEqual([0, 13]);
	});

	it("places a special titled with the show's two letters before TMDB's title", async () => {
		// S0E11 "Comic Relief 2022 Special"; the whole pack put it on S0E7 "Bonus Bits & Bloopers -
		// Series 1" by its number
		expect(await placedAt('QI - s00e07 - QI Comic Relief 2022 Special')).toEqual([0, 11]);
	});
});

describe('a title TMDB spells otherwise', () => {
	// zurg on fun (2026-11-10): files placement left unplaced, their numbers being no TMDB
	// episode's, titled as one of their season's or the next but for a spelling (see the fixtures README)
	const spelled = async (name: string, file: string) => {
		const c = spellingVariants.cases.find((c) => c.request.name.startsWith(name))!;
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true }],
			Infinity,
			recordedSources(spellingVariants.answers),
			async (list) =>
				list.map(({ name }) => (spellingVariants.answers.identify as any)?.[name] ?? null)
		);
		expect(releases[0]).toEqual(c.expect);
		const f = releases[0].files.find((f) => f.path.includes(file))!;
		return [f.season, f.episode];
	};

	it('places a file by a title spelled with figures or British spelling', async () => {
		// "Attack of the Fifty-Foot Worman"
		expect(await spelled('The Backyardigans', 'Attack of the 50 Foot Worman')).toEqual([4, 12]);
		// "Journey to the Red Center", the season after the file's
		expect(await spelled('The Crocodile Hunter', 'Journey to the Red Centre')).toEqual([4, 4]);
		// "What Does Blue Wanna Do On a Rainy Day?"
		expect(await spelled("Blue's Clues", 'Want to Do on a Rainy Day')).toEqual([2, 12]);
	});

	it('places a file by a title one word of which is mistyped', async () => {
		// "The Unbelievable Wrongness of Talking"
		expect(await spelled('Becker (1998)', 'Unbearable Wrongness of Talking')).toEqual([6, 6]);
		// "Genie Meanie Minie Moe"
		expect(await spelled('The Fairly OddParents', 'Genie Meanie Minie Mo')).toEqual([4, 20]);
	});

	it('takes no number for a slip, no short title, and no title two episodes are alike', () => {
		const list = (...names: string[]) => names.map((name) => ({ name }));
		expect(spelledAlike('Treehouse of Horror V', list('Treehouse of Horror VI'))).toBeNull();
		expect(spelledAlike('Showdown Part 2', list('Showdown Part 1'))).toBeNull();
		expect(spelledAlike('Mo', list('Moe'))).toBeNull();
		expect(spelledAlike('Bart the Genius', list('Bart the General'))).toBeNull();
		expect(
			spelledAlike(
				'Genie Meanie Minie Mo',
				list('Genie Meanie Minie Moe', 'Genie Meanie Minie Mob')
			)
		).toBeNull();
	});
});

describe("a file of another show in a show's release", () => {
	// zurg on fun (2026-11-10): packs placed whole on one show, holding files of another, which DMM
	// left unplaced (see the fixtures README)
	const placed = async (name: string, shows = true) => {
		const c = otherShows.cases.find((c) => c.request.name.startsWith(name))!;
		const from = recordedSources(otherShows.answers);
		const { releases } = await place(
			[{ ...(c.request as PlaceRequest), parts: true, ...(shows ? { shows: true } : {}) }],
			Infinity,
			from,
			async (list) =>
				list.map(({ name }) => (otherShows.answers as any).identify?.[name] ?? null)
		);
		if (shows) expect(releases[0]).toEqual(c.expect);
		const answer = await titled(releases[0], from);
		return (part: string) => {
			const f = answer.files.find((f) => f.path.includes(part))!;
			return [
				f.kind ?? null,
				f.tmdbId ?? answer.tmdbId,
				f.season,
				f.episode,
				f.title ?? null,
			];
		};
	};

	it('answers a file named as another show as its episode', async () => {
		// a Batman: The Animated Series (2098) pack; "Holiday Knights" is The New Batman Adventures' S1E1
		const pack = await placed('BATMAN The Animated Series (1992-1999)');
		expect(pack('Holiday Knights')).toEqual(['tv', 4625, 1, 1, 'The New Batman Adventures']);
		expect(pack('Heart of Ice')).toEqual([null, 2098, 1, 3, null]);
		// TMDB's S2E9 "Judgment Day"
		expect(pack('Judgement Day')).toEqual(['tv', 4625, 2, 9, 'The New Batman Adventures']);
	});

	it('answers a file of the show the id sent named, which most of the pack is not', async () => {
		// the pack is placed on The New Batman Adventures; "Sideshow" is Batman: The Animated Series' S2E7
		const pack = await placed('Batman TAS Seasons 2-3');
		expect(pack('066 - Sideshow')).toEqual(['tv', 2098, 2, 7, 'Batman: The Animated Series']);
		expect(pack('086 - Holiday Knights')).toEqual([null, 4625, 1, 1, null]);
	});

	it("answers a season TVDB numbers on and TMDB keeps as a revival as the revival's", async () => {
		// TMDB's 2013 Whose Line Is It Anyway? (64978), numbered as TVDB's series 76808 numbers it
		const pack = await placed('Whose Line Is It Anyway (US)');
		expect(pack('S09E01 - Lauren Cohan')).toEqual([
			'tv',
			64978,
			9,
			1,
			'Whose Line Is It Anyway?',
		]);
		expect(pack('S08E01')).toEqual([null, 61018, 8, 1, null]);
	});

	it('leaves such a file unplaced for a caller that does not read it', async () => {
		const pack = await placed('BATMAN The Animated Series (1992-1999)', false);
		expect(pack('Holiday Knights')).toEqual([null, 2098, null, null, null]);
	});
});

describe("a run a file's numbers stretch past the episode its title names (production's placements, 2026-12-05)", () => {
	// `placed` records each release as placed today, not as TMDB titles it: the runs numbers stretch
	// (`S14E03 - 16 Chefs Compete` on S14E3-16) are each one TMDB episode, and wrong
	// `placed` is each release's files' season and episodes: the runs their numbers stretched past the
	// episode their titles name (`S14E03 - 16 Chefs Compete` on S14E3-16, `S06E04-E05.Niagara` on
	// S6E4-5, Night Gallery's `S02E22-E25` on S2E8-11) end before an episode another file holds
	const placed = async (
		fixture: { request: unknown; answers: unknown; placed: unknown },
		tmdbId: number
	) => {
		const { releases } = await place(
			[fixture.request as PlaceRequest],
			Infinity,
			recordedSources(fixture.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(at).toEqual(fixture.placed);
		return (part: string) => at.find(([path]) => path!.includes(part))![1];
	};

	it('keeps a file with a title TMDB lacks on its number', async () => {
		const at = await placed(runByNumbersFinale, 2370);
		// `S14E03 - 16 Chefs Compete` reads as the run S14E3-16 by its numbers, its title naming S14E3
		// alone; `S14E16 - Finale`, TMDB's S14E16 "Winner Chosen", is no episode its title holds
		expect(at('S14E16 - Finale')).toBe('S14E16');
		expect(at('S14E03 - 16 Chefs Compete')).toBe('S14E3');
	});

	it('keeps the file after a double episode on the episode TMDB titles as it', async () => {
		const at = await placed(runByNumbersDoubles, 2316);
		// TMDB lists each double once: S4E1 "Fun Run", S4E2 "Dunder Mifflin Infinity", S6E4 "Niagara",
		// S6E5 "Mafia", S7E11 "Classy Christmas", S7E12 "Ultimatum"
		expect(at('S04E03-E04.Dunder.Mifflin.Infinity')).toBe('S4E2');
		expect(at('S06E06.Mafia')).toBe('S6E5');
		expect(at('S07E13.Ultimatum')).toBe('S7E12');
		// and the double its title names is that one episode, TVDB's halves both lying on it
		expect(at('S04E01-E02.Fun.Run')).toBe('S4E1');
		expect(at('S06E04-E05.Niagara')).toBe('S6E4');
		expect(at('S07E11-E12.Classy.Christmas')).toBe('S7E11');
		expect(at('S06E04-E05.Niagara')).toBe('S6E4');
		expect(at('S07E11-E12.Classy.Christmas')).toBe('S7E11');
	});

	it("ends a titled file's span before the episode another file holds", async () => {
		const at = await placed(spanPastTitled, 1908);
		// TMDB's S1E1 "Brother's Keeper" is the whole pilot and S1E2 "Heart of Darkness" the pack's
		// `S01E03`; S2E1 "The Prodigal Son" and S2E2 "Whatever Works" likewise
		expect(at("S01E01-E02 Brother's Keeper")).toBe('S1E1');
		expect(at('S01E03 Heart of Darkness')).toBe('S1E2');
		expect(at('S02E01-E02 The Prodigal Son')).toBe('S2E1');
		expect(at('S02E03 Whatever Works')).toBe('S2E2');
	});

	it('keeps a file of segments on the one episode TMDB titles by them', async () => {
		const at = await placed(runByNumbersSegments, 4318);
		// TMDB's S2E9 "House, with Ghost / A Midnight Visit to the Neighborhood Blood Bank / Dr.
		// Stringfellow's Rejuvenator / Hell's Bells" and S2E17 "The Miracle at Camafeo / The Ghost of
		// Sorworth Place", beside `S02E22-E25` read as S2E8-11 and `S02E46-E48` as S2E16-18
		expect(at('S02E26-E29.House.with.Ghost')).toBe('S2E9');
		expect(at('S02E49-E50.The.Ghost.of.Sorworth.Place')).toBe('S2E17');
		// and a file its title places is the one episode TMDB titles so, not the run its numbers stretch
		expect(at('S02E22-E25.The.Diary')).toBe('S2E8');
		expect(at('S02E46-E48.Lindemanns.Catch')).toBe('S2E16');
	});
});

/** Each file of a fixture's releases as `S5E7` (`S1E7-8` for a run), or null, beside its path. */
const placedFiles = async (fixture: {
	request?: unknown;
	requests?: unknown[];
	answers: unknown;
}) => {
	const { releases } = await place(
		(fixture.requests ?? [fixture.request]) as PlaceRequest[],
		Infinity,
		recordedSources(fixture.answers)
	);
	return releases.map((r) =>
		r.files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		])
	);
};

describe("Spanish scene's chapter numbers (2026-12-05)", () => {
	it('reads `[Cap.507]` as the season before the episode', async () => {
		// TMDB's The Boys S5E7 "The Frenchman, the Female, and the Man Called Mother's Milk", The
		// Bear S5E3 "Mint", The Simpsons S23E2 "Bart Stops to Smell the Roosevelts" (the release's
		// `[Cap 2302]`, its file `LSimpsons2302`), Chicago Fire S12E1 "Barely Gone"
		const files = await placedFiles(spanishChapters);
		expect(files).toEqual(spanishChapters.placed);
		expect(files.map((release) => release[0][1])).toEqual(['S5E7', 'S5E3', 'S23E2', 'S12E1']);
	});
});

describe('a daily show named by its year, running number, day and month (2026-12-05)', () => {
	it('places each on the episode TMDB lists as aired that day', async () => {
		// `WWE.Raw.2001.398.08.01.WEB.h264-WD` is Raw's 398th, 8 January 2001: TMDB's S9E2 "Raw - Jan
		// 08, 2001"; `…2001.404.19.02…` 19 February, S9E8; `…2001.422.25.06…` 25 June, S9E26
		const files = await placedFiles(wweNumbered);
		expect(files).toEqual(wweNumbered.placed);
		const of = (name: string) =>
			files[wweNumbered.requests.findIndex((r) => r.name.startsWith(name))][0][1];
		expect(of('WWE.Raw.2001.398.08.01')).toBe('S9E2');
		expect(of('WWE.Raw.2001.404.19.02')).toBe('S9E8');
		expect(of('WWE.Raw.2001.422.25.06')).toBe('S9E26');
		expect(files.every(([[, at]]) => at !== null)).toBe(true);
	});
});

describe('an episode token written another way (2026-12-05)', () => {
	it('reads look-alike letters, a token run into the name, `T01E02` and a season in halves', async () => {
		const files = await placedFiles(tokensOtherwise);
		expect(files).toEqual(tokensOtherwise.placed);
		const of = (part: string) => files.flat().find(([path]) => path!.includes(part))![1];
		// Scrubs' Cyrillic `3х05`, listed by Real-Debrid as `3õ05`: TMDB's S3E5 "My Brother, Where Art Thou?"
		expect(of('3õ05 My Brother')).toBe('S3E5');
		expect(of('3õ18 His Story II')).toBe('S3E18');
		expect(of('StrangerThingsS03x03')).toBe('S3E3');
		// The Eternaut's Cyrillic `Е`: S1E6 "Cold Tomato Juice"
		expect(of('S01Е06')).toBe('S1E6');
		// Silicon Valley's `T01E03 - Contrato social`: S1E3 "Articles of Incorporation"
		expect(of('T01E03 - Contrato social')).toBe('S1E3');
		// Vikings' second half by its titles: S6E15 "All at Sea", S6E20 "The Last Act"
		expect(of('S06P01E09.Resurrection')).toBe('S6E9');
		expect(of('S06P02E05.All.At.Sea')).toBe('S6E15');
		expect(of('S06P02E10.The.Last.Act')).toBe('S6E20');
	});

	it("never places a half's file by its own count alone", async () => {
		// untitled, `S06P02E05` is no S6E5, which is the first half's "The Key"
		const request = {
			...tokensOtherwise.requests[4],
			files: [
				{ path: 'Vikings.S06P02E05.1080p.AMZN.WEB-DL.DDP5.1.H.264-WADU.mkv', folder: '' },
			],
		};
		const [[[, at]]] = await placedFiles({ request, answers: tokensOtherwise.answers });
		expect(at).toBeNull();
	});
});

describe('a season folder written `Season #3` (2026-12-05)', () => {
	it("reads the folder's season before the file's code", async () => {
		const [files] = await placedFiles(seasonHashFolders);
		expect(files).toEqual(seasonHashFolders.placed);
		const of = (part: string) => files.find(([path]) => path!.startsWith(part))![1];
		// `Season #3/330 - Leatherhead - Terror of the Swamp` is TMDB's S3E30, `Season #10/1001 - The
		// Return of Dregg` its S10E1; `419 - Were-Rats from Channel 6` its S4E20 by its title, not S2E1
		expect(of('330 - Leatherhead')).toBe('S3E30');
		expect(of('1001 - The Return of Dregg')).toBe('S10E1');
		expect(of('419 - Were-Rats')).toBe('S4E20');
		expect(of('101 - Turtle Tracks')).toBe('S1E1');
	});
});

describe('a season folder named by its number alone (2026-12-05)', () => {
	it("reads it as the season where the file's code starts with it", async () => {
		const [files] = await placedFiles(seasonNumberFolders);
		expect(files).toEqual(seasonNumberFolders.placed);
		const of = (part: string) => files.find(([path]) => path!.startsWith(part))![1];
		// `Penn & Teller - Bullshit!/1/101 Talking to the dead` is TMDB's S1E1 "Talking to the Dead",
		// `…/8/806 - Area 51` its S8E6 "Area 51"
		expect(of('101 Talking to the dead')).toBe('S1E1');
		expect(of('806 - Area 51')).toBe('S8E6');
		expect(files.filter(([, at]) => at === null)).toEqual([]);
	});
});

describe("TVDB's segments of an episode TMDB titles by them (2026-12-05)", () => {
	it('places a file of both segments on the one episode', async () => {
		const files = await placedFiles(segmentTitled);
		expect(files).toEqual(segmentTitled.placed);
		const of = (part: string) => files.flat().find(([path]) => path!.includes(part))![1];
		// TMDB's S1E7 "Loud Colors / Tied up in Knots" is TVDB's S1E13 and S1E14, whole: no S1E7-8
		expect(of('S01E13E14 - Loud Colors')).toBe('S1E7');
		// untitled too: TVDB's S2E9 "Stitch Marks" and S2E10 "Friends Forever" are TMDB's S2E5, S3E15
		// "Book Club" and S3E16 "Treasure Hunt" its S3E8
		expect(of('Stillwater.S02E09E10')).toBe('S2E5');
		expect(of('Stillwater.S03E15-E16')).toBe('S3E8');
	});
});

describe("TVDB's title a year off, where TVDB lists TMDB's episode at its own number (2026-12-05)", () => {
	it('keeps the episode on the number both list it at', async () => {
		// TMDB's S18E41 "Mystery Box Challenge: The Judge's Fridge" (2026-06-29) is TVDB's S18E41
		// "Invention Test: The Judge's Fridge" of that day, not TVDB's S17E9 of 2025 titled as TMDB's
		const files = await placedFiles(yearApart);
		expect(files).toEqual(yearApart.placed);
		expect(
			files
				.slice(0, 2)
				.flat()
				.filter(([path]) => !path!.includes('sample'))
				.sort()
		).toEqual([
			['masterchef.australia.s18e41.1080p.hdtv.h264-ferengi.mkv', 'S18E41'],
			['masterchef.australia.s18e41.720p.hdtv.x264-orenji.mkv', 'S18E41'],
		]);
	});

	it('pairs the title a year off where TVDB titles its episode at that number otherwise', async () => {
		// TMDB's Popeye S2E36 "Seer-ring Is Believer-ring" (1961) is TVDB's S1E35 (1960): TVDB's S2E36
		// of TMDB's day is "The Wiffle Bird's Revenge", another cartoon
		const files = await placedFiles(yearApart);
		const of = (part: string) => files[2].find(([path]) => path!.includes(part))![1];
		expect(of('s01e35')).toBe('S2E36');
	});
});

describe('a pack numbered in its own order, titled before an audio tag (Miraculous S01, rex on fun)', () => {
	it('places each file on the episode TMDB titles as it, `AAC5.1` no word of its title', async () => {
		const { releases } = await place(
			[miraculousOrder.request as PlaceRequest],
			Infinity,
			recordedSources(miraculousOrder.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 65334 });
		const at = (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(`.${part}.AAC5.1`))!;
			return [f.season, f.episode];
		};
		// PoF numbers season 1 in production order: its `S01E03.Copycat` is TMDB's S1E9 "Copycat", its
		// `S01E07.The.Pharaoh` TMDB's S1E3 "The Pharaoh"; `S01E01.Stormy.Weather` is S1E1 either way
		expect(at('S01E03.Copycat')).toEqual([1, 9]);
		expect(at('S01E07.The.Pharaoh')).toEqual([1, 3]);
		expect(at('S01E19.Kung.Food')).toEqual([1, 14]);
		expect(at('S01E26.Volpina')).toEqual([1, 24]);
		expect(at('S01E01.Stormy.Weather')).toEqual([1, 1]);
		// one file on each of TMDB's 26
		const held = releases[0].files.map((f) => `${f.season}|${f.episode}`);
		expect(new Set(held).size).toBe(26);
	});
});

describe('a release word between a title and its tags (Blippi Wonders, zurg-usenet on fun)', () => {
	it('places a one-file release by its title, `MULTI` no word of it', async () => {
		const { releases } = await place(
			multiBeforeTags.requests as PlaceRequest[],
			Infinity,
			recordedSources(multiBeforeTags.answers)
		);
		// AndreMor's `S02E01.Chocolate.Factory.MULTI.1080p` is TMDB's S1E14 "Chocolate Factory!" (its
		// S2E1 is "Monter Trucks"), `S03E03.Whiskers.MULTI.1080p` TMDB's S2E3 "Whiskers" (its S3E3 is
		// "Blippi Mobile")
		expect(releases.map((r) => [r.tmdbId, r.files[0].season, r.files[0].episode])).toEqual([
			[155063, 1, 14],
			[155063, 2, 3],
		]);
	});
});

describe('a title that begins as the episode at its number, then names another (Full Metal Panic!, rex on fun)', () => {
	it('places the file on the episode TMDB titles word for word', async () => {
		const { releases } = await place(
			[titleNamesAnotherPart.request as PlaceRequest],
			Infinity,
			recordedSources(titleNamesAnotherPart.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 39379 });
		const at = (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode];
		};
		// Sav1or numbers Fumoffu as TVDB does, one ahead of TMDB from `S02E03` on: its `S02E08 - A Goddess
		// Comes to Japan (Part 1 The Suffering)` is TMDB's S2E7 "…(Part 1: The Suffering)", and was on
		// S2E8 "…(Part 2: The Hot Spring)" beside `S02E09`, which is
		expect(at('S02E08 - A Goddess')).toEqual([2, 7]);
		expect(at('S02E09 - A Goddess')).toEqual([2, 8]);
		expect(at('S02E07 - The War Cry')).toEqual([2, 6]);
	});
});

describe('one title most files of a pack carry (Blue Planet II, rex on fun)', () => {
	it('places those files by their numbers, not all on the episode the title names', async () => {
		const { releases } = await place(
			[sharedTitlePack.request as PlaceRequest],
			Infinity,
			recordedSources(sharedTitlePack.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 74313 });
		// EPSiLON titles each of `S01E01`-`S01E06` "Coasts", TMDB's S1E6: all six sat there. TMDB's
		// S1E1-E5 are "One Ocean", "The Deep", "Coral Reefs", "Big Blue" and "Green Seas"
		expect(releases[0].files.map((f) => [f.season, f.episode])).toEqual(
			Array.from({ length: 7 }, (_, n) => [1, n + 1])
		);
	});
});

describe("two files each titled, misspelled, as the other's episode (History's Greatest Mysteries S04)", () => {
	it('trades their places', async () => {
		const { releases } = await place(
			[misspelledSwapped.request as PlaceRequest],
			Infinity,
			recordedSources(misspelledSwapped.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 113085 });
		const at = (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode];
		};
		// TMDB's S4E9 is "Decoding the Mysterious Antikythera Mechanism", its S4E10 "The Puzzling
		// Pyramids of Egypt"; the files spell them `Antikytheria` and `Egpt`, numbered the other way
		expect(at('S04E09 The Puzzling Pyramids of Egpt')).toEqual([4, 10]);
		expect(at('S04E10 Decoding the Mysterious Antikytheria Mechanism')).toEqual([4, 9]);
		// the rest keep their numbers, those misspelled on their own episode too (`Pheonix`, `Eldorado`)
		expect(at('S04E05 The Pheonix Lights')).toEqual([4, 5]);
		expect(at('S04E17 The Search for Eldorado')).toEqual([4, 17]);
		expect(at('S04E25 The Gardner Museum')).toEqual([4, 25]);
	});
});

describe("a title after the file's count and a label (Clannad S02, rex on fun)", () => {
	it('places the file on the special TMDB titles so, not on the one its number gives', async () => {
		const { releases } = await place(
			[titleAfterCountLabel.request as PlaceRequest],
			Infinity,
			recordedSources(titleAfterCountLabel.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 24835 });
		const at = (part: string) => {
			const f = releases[0].files.find((f) => f.path.includes(part))!;
			return [f.season, f.episode];
		};
		// ChucksMux's `S00E03.Episode.49.OVA2.Another.World.Kyou.Chapter` is TMDB's S0E5 "Another World:
		// Kyou Chapter"; it sat on S0E3 "The Event from One Year Before" beside `S02E23`, which IMDb's
		// numbers place there
		expect(at('S00E03.Episode.49')).toEqual([0, 5]);
		expect(at('S02E23')).toEqual([0, 3]);
		expect(at('S02E01')).toEqual([2, 1]);
	});
});

describe("a dated title cut at its year (the code review's sweep of real packs, 2026-12-05)", () => {
	// `placed` is each file's season and episode, recorded with the fix
	const placed = async () => {
		const { releases } = await place(
			[datedTitleYear.request as PlaceRequest],
			Infinity,
			recordedSources(datedTitleYear.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 1549 });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(at).toEqual(datedTitleYear.placed);
		return (part: string) => at.find(([path]) => path!.includes(part))![1];
	};

	it("places a file on its own season's day, not another year's of the same date", async () => {
		const at = await placed();
		// the file's title cut before its year and TMDB's with its year dropped, `SmackDown - Jan. 02`
		// read as S5E1 "SmackDown - Jan. 02, 2003" and `May. 26` as S7E21 "SmackDown - May. 26, 2005"
		expect(at('2009 S11E1 - ')).toBe('S11E1');
		expect(at('2009 S11E10 - ')).toBe('S11E10');
		expect(at('2006 S8E21 - ')).toBe('S8E21');
		expect(at('2010 S12E1 - ')).toBe('S12E1');
		// and the first SmackDown, TMDB's S1E1 "SmackDown - Apr. 29, 1999", no longer one of two
		expect(at('1999 S0E1 - ')).toBe('S1E1');
	});
});

describe("a segment the title does not name before the file's own episode (the code review's sweep of real packs, 2026-12-05)", () => {
	// `placed` is each release's files' season and episodes, recorded with the fix
	const placed = async (n: number, tmdbId: number) => {
		const { releases } = await place(
			[segmentBeforeOwn.requests[n] as PlaceRequest],
			Infinity,
			recordedSources(segmentBeforeOwn.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(at).toEqual(segmentBeforeOwn.placed[n]);
		return (part: string) => at.find(([path]) => path!.includes(part))![1];
	};

	it("places a file titled after the show's name on its own episode alone", async () => {
		const at = await placed(0, 73021);
		// the show's name read as a segment before the title, every file claimed the episode before
		// its own too (`[S01.E02]` on S1E1-2); and `[S01.E01]`, its season's `01` read as its number,
		// was titled `E01] Disenchantment - …` and left unplaced
		expect(at('[S01.E01]')).toBe('S1E1');
		expect(at('[S01.E02]')).toBe('S1E2');
		expect(at('[S01.E10]')).toBe('S1E10');
		// TMDB numbers the second part on through season 1: S1E12 "Stairway to Hell"
		expect(at('[S02.E02]')).toBe('S1E12');
	});

	it("places a file titled after the show's subtitle on its own episode alone", async () => {
		const at = await placed(1, 225335);
		// `Tour de France - Unchained - No Mercy` was S2E1-3
		expect(at('[S2.Ep2]')).toBe('S2E2');
		expect(at('[S2.Ep3]')).toBe('S2E3');
		expect(at('[S2.Ep8]')).toBe('S2E8');
	});

	it('places a file titled after its category on its own episode alone', async () => {
		const at = await placed(2, 11105);
		// `07x20 - Sex Crimes - Telltale Tracks` was S7E19-20, so `07x19 - Serial Killers - Sip of
		// Sins` was left unplaced
		expect(at('07x19 - ')).toBe('S7E19');
		expect(at('07x20 - ')).toBe('S7E20');
		expect(at('09x14 - ')).toBe('S9E14');
	});
});

describe("a segment title with an initial's period (the code review's sweep of real packs, 2026-12-05)", () => {
	// `placed` is each release's files' season and episodes, recorded with the fix
	const placed = async (n: number, tmdbId: number) => {
		const { releases } = await place(
			[segmentInitials.requests[n] as PlaceRequest],
			Infinity,
			recordedSources(segmentInitials.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(at).toEqual(segmentInitials.placed[n]);
		return (part: string) => at.find(([path]) => path!.includes(part))![1];
	};

	it('reads an abbreviation of initials as one title', async () => {
		const at = await placed(0, 82);
		// `H.M.S. Yakko` parted at `S. ` made four segments and the run S1E6-9, over S01E02's "Win Big"
		expect(at('S01E02 ')).toBe('S1E4-6');
		expect(at('S01E03 ')).toBe('S1E7-9');
	});

	it("reads a name's initial as part of it", async () => {
		const at = await placed(1, 387);
		// `Stanely S. Squarepants` parted at `S. ` made three segments and the run S5E32-34, over
		// S05E17's S5E34 "20,000 Patties Under the Sea"
		expect(at('S05E20 ')).toBe('S5E32-33');
		expect(at('S05E17 ')).toBe('S5E34');
	});
});

describe("a number that begins a title (the code review's sweep of real packs, 2026-12-05)", () => {
	// `placed` is each release's files' season and episodes, recorded with the fix
	const placed = async (n: number, tmdbId: number) => {
		const { releases } = await place(
			[titleNumbers.requests[n] as PlaceRequest],
			Infinity,
			recordedSources(titleNumbers.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		expect(at).toEqual(titleNumbers.placed[n]);
		return (part: string) => at.find(([path]) => path!.includes(part))![1];
	};

	it("reads a title's own number after the episode as no range's end", async () => {
		const at = await placed(0, 2370);
		// `S15E08 - 10 Chefs Compete (1)` read as S15E8-10, and `S15E09 - 10 Chefs Compete (2)` as
		// S15E9-10 titled onto S15E8 "10 Chefs Compete": TMDB's S15E8 and S15E9 "10 Chefs Again"
		expect(at('S15E08 - 10 Chefs Compete (1)')).toBe('S15E8');
		expect(at('S15E09 - 10 Chefs Compete (2)')).toBe('S15E9');
		expect(at('S15E03 - 16 Chefs Compete')).toBe('S15E3');
	});

	it('places a file titled with a year TMDB titles its episode with', async () => {
		const at = await placed(1, 8592);
		// `2017`, read as the show's running number and cut from the title as a year, was no count
		// of S7E1, TMDB's "2017"
		expect(at('S07E01 - 2017')).toBe('S7E1');
	});
});

describe("a folder of extras named beside other words (the code review's sweep of real packs, 2026-12-05)", () => {
	it('places no file of it as an episode', async () => {
		const { releases } = await place(
			[extrasNamedSo.request as PlaceRequest],
			Infinity,
			recordedSources(extrasNamedSo.answers)
		);
		expect(releases[0]).toMatchObject({ kind: 'tv', tmdbId: 4271 });
		const at = releases[0].files.map((f) => [
			f.path,
			f.season === null
				? null
				: `S${f.season}E${f.episode}${f.episodeEnd ? `-${f.episodeEnd}` : ''}`,
		]);
		// `placed` is each file's season and episode, recorded with the fix
		expect(at).toEqual(extrasNamedSo.placed);
		const of = (part: string) => at.find(([path]) => path!.includes(part))![1];
		// `Farscape Extras/Season 02 Extras` read as a season's folder: its deleted scenes were titled
		// onto their episodes beside the episodes themselves, and the scenes of a part took the part
		expect(of('Deleted Scene - Episode 01 - Mind The Baby')).toBeNull();
		expect(of('Directors Cut - Episode 01 - Mind The Baby')).toBeNull();
		expect(of('S02E01 Mind the Baby')).toBe('S2E1');
		expect(of('S02E11 Look at the Princess Part I')).toBe('S2E11');
		// and an extra TMDB lists as a special is that special still
		expect(of('Directors Cut - Broadcast Comparison - Episode 01')).toBe('S0E20');
	});
});

describe('Stone Ocean packs that name the show in their own ways', () => {
	// a sponsor's zurg (2026-12-07), and the other Stone Ocean packs TorBox holds (see the fixtures README)
	const placeAll = async () =>
		(
			await place(
				partBeforeEpisode.cases.map((c) => c.request as PlaceRequest),
				Infinity,
				recordedSources(partBeforeEpisode.answers)
			)
		).releases;
	const byNumber = (releases: PlacedRelease[], named: RegExp) =>
		releases.flatMap((release, at) =>
			named.test(partBeforeEpisode.cases[at].request.name)
				? release.files.map((file) => [file.path, file.season, file.episode])
				: []
		);
	const ownNumbers = (named: RegExp) =>
		partBeforeEpisode.cases.flatMap((c) =>
			named.test(c.request.name)
				? c.request.files.map((file) => [
						file.path,
						5,
						Number(/(\d{2})\.mkv$/.exec(file.path)![1]),
					])
				: []
		);

	it("reads no number of a part of the show before the episode's as the episode's", async () => {
		// Anime Time's `JoJo's Bizarre Adventure Part 6 - Stone Ocean - 06`: the 6 of `Part 6` was taken
		// for the episode's number, `Stone Ocean - 06` after it for its title, which is TMDB's S5E1
		// "Stone Ocean", so the sixth took the first's place and left it unplaced
		const anime = /^\[Anime Time\]/;
		expect(byNumber(await placeAll(), anime)).toEqual(ownNumbers(anime));
	});

	it("places a file naming the show's part on it where its release misspells the show", async () => {
		// `Jojo Bizzare Adventure Part 6  Stone's Ocean` holds `JoJo's Bizarre Adventure STONE OCEAN
		// Episode 13` to 24, which were counted through the show to Phantom Blood's S1E13
		const misspelt = /Bizzare/;
		expect(byNumber(await placeAll(), misspelt)).toEqual(ownNumbers(misspelt));
	});

	it("reads no file's subtitle under a release that names an entry", async () => {
		// `Monogatari (season1-4+SP+Movie)` names Bakemonogatari's entry: read by their own subtitle, its
		// `[Season-3] Monogatari Series - 05` and the rest were filed on Bakemonogatari's S1E2 to E12,
		// beside the pack's own Bakemonogatari files there
		const releases = await placeAll();
		const at = partBeforeEpisode.cases.findIndex((c) =>
			c.request.name.startsWith('Monogatari')
		);
		const onFirst = releases[at].files.filter(
			(file) => file.path.startsWith('Monogatari Series') && file.season === 1
		);
		expect(onFirst.map((file) => file.path)).toEqual([]);
		// rex-fun 2026-12-18: the pack's `Monogatari Series - 01`-`23` are "Monogatari Series: Second
		// Season", TMDB's S3E1-E23, the one season named so that holds 23; its `Nisemonogatari`,
		// `Owarimonogatari` the seasons TMDB names so, and `Hanamonogatari`, `Nekomonogatari_(Kuro)`,
		// `Tsukimonogatari` the specials TMDB titles after them, never Bakemonogatari's S1E1 on
		const byName = (lead: string) =>
			releases[at].files
				.filter((file) => file.path.startsWith(`${lead} - `))
				.sort((a, b) => a.path.localeCompare(b.path))
				.map((file) => [file.season, file.episode]);
		expect(byName('Monogatari Series')).toEqual(
			Array.from({ length: 23 }, (_, n) => [3, n + 1])
		);
		expect(byName('Nisemonogatari')).toEqual(Array.from({ length: 11 }, (_, n) => [2, n + 1]));
		expect(byName('Owarimonogatari')).toEqual(Array.from({ length: 12 }, (_, n) => [4, n + 1]));
		expect(byName('Hanamonogatari')).toEqual([13, 14, 15, 16, 17].map((e) => [0, e]));
		expect(byName('Nekomonogatari_(Kuro)')).toEqual([6, 7, 8, 9].map((e) => [0, e]));
		expect(byName('Tsukimonogatari')).toEqual([18, 19, 20, 21].map((e) => [0, e]));
		// and Bakemonogatari's web episodes past its twelve (`13_[SP]`) no Nisemonogatari, but TMDB's
		// specials Tsubasa Cat (3)-(5), aired the days TVDB airs its S1E13-E15
		expect(
			releases[at].files
				.filter((file) => file.path.includes('[SP]'))
				.map((f) => [f.season, f.episode])
		).toEqual([
			[0, 4],
			[0, 3],
			[0, 2],
		]);
	});

	it('answers each pack as recorded', async () => {
		const releases = await placeAll();
		releases.forEach((release, at) =>
			expect(release).toEqual(partBeforeEpisode.cases[at].expect)
		);
	});
});

describe('a first season TMDB names as the show', () => {
	// rex-fun 2026-12-17: TMDB names Overlord's seasons "Overlord", "Overlord II"..., Chihayafuru's
	// "Chihayafuru", "Chihayafuru 2"..., so a release titled by the show alone read as one named
	// after its first season: YURASUKA's `Overlord.S04E01`-`E13` and cappybara's `Chihayafuru -
	// S02E01`-`E25` were placed on S1E1-E13 and S1E1-E25. Overlord's release came with the id of
	// TMDB's S1E1 (tt4875502), Chihayafuru's with the show's.
	const data = seasonNamedAsShow;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.answers.anime.fribb as FribbAnimeEntry[]),
		data.answers.anime.titles
	);
	const from = { ...recordedSources(data.answers), anime: async () => index };
	it.each([
		[0, 64196, 4],
		[1, 45247, 2],
	] as const)('keeps release %i on its own season', async (at, tmdbId, season) => {
		const request = data.requests[at] as PlaceRequest;
		const {
			releases: [placed],
		} = await place([{ ...request, parts: true, shows: true }], Infinity, from);
		expect(placed.tmdbId).toBe(tmdbId);
		const own = (path: string) => Number(/S0?(\d)E(\d{2})/i.exec(path)![2]);
		expect(placed.files.map((f) => [f.season, f.episode])).toEqual(
			request.files.map((f) => [season, own(f.path)])
		);
	});
});

describe('a sequel numeral after the show in a pack', () => {
	// rex-fun 2026-12-17: `Meteor Garden Complete Series` holds `meteor_garden_epNN-[jem].avi` and
	// `meteor_garden_ii_epNN-[jem].avi`; TMDB lists Meteor Garden II as the show's season 2, yet
	// each `_ii_` file was placed on the first series' episode of its number, as a second copy.
	it('places the second series on season 2', async () => {
		const request = sequelNumeral.requests[0] as PlaceRequest;
		const {
			releases: [placed],
		} = await place(
			[{ ...request, parts: true, shows: true }],
			Infinity,
			recordedSources(sequelNumeral.answers)
		);
		expect(placed.tmdbId).toBe(8082);
		const byPath = new Map(placed.files.map((f) => [f.path, [f.season, f.episode]]));
		for (const file of request.files) {
			const [, ii, n] = /meteor_garden_(ii_)?ep(\d+)/.exec(file.path)!;
			expect([file.path, byPath.get(file.path)]).toEqual([
				file.path,
				[ii ? 2 : 1, Number(n)],
			]);
		}
	});
});

describe("a fansub pack titled by the show, holding its later season's scene numbers", () => {
	// rex-fun 2026-12-17: `[Okay-Subs] Fate Zero (BD 1080p)` holds `Fate Zero - 01`-`13` and
	// `FateZero (2011) - s02e01`-`s02e12`. AniDB keeps the second cour on TVDB's season 1 at offset
	// 13, TMDB lists it as season 2, and each `s02e` file was placed on season 1's episode of its
	// number as a second copy of the first cour.
	it('places the s02 files on TMDB season 2', async () => {
		const data = showTitledLaterSeason;
		const index = buildAnimeIndex(
			buildFranchiseIndex(data.answers.anime.fribb as FribbAnimeEntry[]),
			data.answers.anime.titles
		);
		const request = data.requests[0] as PlaceRequest;
		const {
			releases: [placed],
		} = await place([{ ...request, parts: true, shows: true }], Infinity, {
			...recordedSources(data.answers),
			anime: async () => index,
		});
		expect(placed.tmdbId).toBe(45845);
		for (const f of placed.files) {
			const later = /s02e(\d{2})/.exec(f.path);
			const first = /Fate Zero - (\d{2})/.exec(f.path);
			expect([f.path, f.season, f.episode]).toEqual([
				f.path,
				later ? 2 : 1,
				Number((later ?? first)![1]),
			]);
		}
	});
});

describe('episode titles TMDB begins with the show', () => {
	// rex-fun 2026-12-17: TMDB titles Octonauts' season 4 "Octonauts and the Baby Gator" and so on,
	// in another order than the pack's `S04E11 - Baby Gator.mkv`, which was placed by its number
	// on S4E11 "Octonauts and the Crawfish".
	it('places each file on the episode its title names', async () => {
		const request = showPrefixedTitles.requests[0] as PlaceRequest;
		const {
			releases: [placed],
		} = await place(
			[{ ...request, parts: true, shows: true }],
			Infinity,
			recordedSources(showPrefixedTitles.answers)
		);
		const tmdb = (showPrefixedTitles.answers.season as any)['37472/4'].episodes as {
			episode_number: number;
			name: string;
		}[];
		const key = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');
		const byTitle = new Map(
			tmdb.map((row) => [
				key(row.name.replace(/^Octonauts and (the )?/i, '')),
				row.episode_number,
			])
		);
		const season4 = placed.files.filter((f) => f.path.startsWith('S04E'));
		expect(season4.length).toBe(24);
		for (const f of season4) {
			const title = key(/^S04E\d+ - (.*)\.mkv$/.exec(f.path)![1]);
			const expected = byTitle.get(title);
			if (expected !== undefined)
				expect([f.path, f.season, f.episode]).toEqual([f.path, 4, expected]);
		}
		expect(season4.find((f) => f.path.includes('Baby Gator'))).toMatchObject({
			season: 4,
			episode: 23,
		});
	});
});

describe('a numbered repack tag after the title', () => {
	// rex-fun 2026-12-17: `SpongeBob.SquarePants.S01E15.Hall.Monitor.REPACK2.1080p.AMZN.WEB-DL…`
	// read its title as "Hall Monitor Repack2", which names no episode, so its number placed it on
	// S1E15 "Jellyfish Jam"; TMDB's "Hall Monitor" is S1E14.
	it('places the file on the episode its title names', async () => {
		const {
			releases: [placed],
		} = await place(
			[{ ...(numberedRepack.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(numberedRepack.answers)
		);
		expect(placed.files.map((f) => [f.season, f.episode])).toEqual([[1, 14]]);
	});
});

describe("a pack's arcs TMDB keeps among the specials", () => {
	// rex-fun 2026-12-17: `[MTBB] Monogatari Series (BD 1080p)` holds `[MTBB] Hanamonogatari - 01v2`,
	// `Tsukimonogatari - 01`, `Zoku Owarimonogatari - 01v2` and `Nekomonogatari (Black) - 01v2`, AniDB
	// entries the Fribb list files on TMDB's specials with no offset, so each arc's first episode was
	// placed on S0E1 "Ghostory (Monstory)". TMDB titles each arc's run among the specials.
	it.each([
		['Nekomonogatari (Black)', [6, 7, 8, 9]],
		['Hanamonogatari', [13, 14, 15, 16, 17]],
		['Tsukimonogatari', [18, 19, 20, 21]],
		['Zoku Owarimonogatari', [42, 43, 44, 45, 46, 47]],
	] as const)('places %s on its run of specials', async (arc, episodes) => {
		const data = arcSpecials;
		const index = buildAnimeIndex(
			buildFranchiseIndex(data.answers.anime.fribb as FribbAnimeEntry[]),
			data.answers.anime.titles
		);
		const {
			releases: [placed],
		} = await place(
			[{ ...(data.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			{ ...recordedSources(data.answers), anime: async () => index }
		);
		const files = placed.files
			.filter((f) => f.path.startsWith(`[MTBB] ${arc} - `))
			.sort((a, b) => a.path.localeCompare(b.path));
		expect(files.map((f) => [f.season, f.episode])).toEqual(episodes.map((e) => [0, e]));
	});
});

describe('a release naming the show, then a season TMDB names so, then a bare episode', () => {
	// rex-fun 2026-12-17: `JoJos.Bizarre.Adventure.Steel.Ball.Run.E06` was placed on S1E6, though TMDB
	// names JoJo's season 6 "STEEL BALL RUN". `Bleach.Thousand-Year.Blood.War.Part.4.E03`, TMDB's
	// S2E43 by the anime index, is unchanged.
	const data = seasonNamedInRelease;
	const index = buildAnimeIndex(
		buildFranchiseIndex(data.answers.anime.fribb as FribbAnimeEntry[]),
		data.answers.anime.titles
	);
	const from = { ...recordedSources(data.answers), anime: async () => index };
	it.each([
		[0, 6, 6],
		[1, 2, 43],
	] as const)('places release %i on S%iE%i', async (at, season, episode) => {
		const {
			releases: [placed],
		} = await place(
			[{ ...(data.requests[at] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			from
		);
		expect(placed.files.map((f) => [f.season, f.episode])).toEqual([[season, episode]]);
	});
});

describe('a series IMDb lists whole and TMDB as a show for each season', () => {
	// rex-fun 2026-12-17: Tyrell's `Monster.S02E01.Blame.It.on.the.Rain` to `E09`, sent with IMDb's
	// Monster (tt13207736), came back numbered on IMDb's list with no TMDB show or episode: TMDB's
	// find knows the series not at all, and keeps its seasons as DAHMER (113988), Monsters: The Lyle
	// and Erik Menendez Story (225634) and Monster: The Ed Gein Story (286801). IMDb's own id of each
	// episode finds 225634's. zurg held the answer as unplaced, and rex kept the files as Digimon's.
	it('places each file on the TMDB show its IMDb episode finds', async () => {
		const ids = [
			4407525, 5538406, 5538407, 5538408, 5538409, 5538410, 5538411, 5538412, 5540912,
		];
		const { releases } = await place(
			imdbSeriesSplit.requests.map((r) => ({
				...(r as PlaceRequest),
				parts: true,
				shows: true,
			})),
			Infinity,
			recordedSources(imdbSeriesSplit.answers)
		);
		for (const [at, placed] of releases.entries()) {
			const episode = Number(/S02E(\d{2})/.exec(imdbSeriesSplit.requests[at].name)![1]);
			expect(placed).toMatchObject({ kind: 'tv', imdbId: 'tt13207736', tmdbId: 225634 });
			expect(placed.files.map((f) => [f.season, f.episode, f.tmdbEpisodeId])).toEqual([
				[2, episode, ids[episode - 1]],
			]);
		}
	});
});

describe('episodes TMDB titles with roman numerals alone', () => {
	// rex-fun 2026-12-17: TMDB titles Samurai Jack's episodes "IV", "VII", "V"... by air date, and
	// "The Trilogy" for I-III; BTN's `Samurai.Jack.S01E04.IV.Jack.the.Woolies…` was placed on S1E4
	// "V" by its number, `S01E02.II.The.Samurai.Called.Jack` on S1E2 "IV". A numeral too short to
	// read as a title named nothing.
	it('places each file on the episode its numeral names, and none where none is', async () => {
		const {
			releases: [placed],
		} = await place(
			[{ ...(romanTitles.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(romanTitles.answers)
		);
		const at = (numeral: string) =>
			placed.files.find((f) => new RegExp(`S01E\\d{2}\\.${numeral}\\.`).test(f.path))!;
		const expected: [string, number | null][] = [
			['IV', 2],
			['V', 4],
			['VI', 9],
			['VII', 3],
			['VIII', 7],
			['IX', 5],
			['X', 6],
			['XI', 8],
			['XII', 10],
			['XIII', 11],
		];
		for (const [numeral, episode] of expected)
			expect([numeral, at(numeral).episode]).toEqual([numeral, episode]);
		// and I-III the three parts of S1E1 "The Trilogy" (72 minutes), TVDB's S1E1-E3 of 24, 23 and 24
		// minutes aired one day (rex-fun 2026-12-18: the files run 24:00, 23:43 and 24:00, II and III
		// opening "Previously…"; Plex's own list is "The Trilogy" and IV at E2; unplaced before)
		for (const [numeral, part] of [
			['I', 1],
			['II', 2],
			['III', 3],
		] as const)
			expect([numeral, at(numeral).season, at(numeral).episode, at(numeral).part]).toEqual([
				numeral,
				1,
				1,
				part,
			]);
	});
});

describe("a pack whose seasons hold as many episodes as TMDB's", () => {
	// rex-fun 2026-12-17: Exiled-Destiny's `Monster Farm` pack numbers `s02e01`-`s02e22` and
	// `s03e01`-`s03e25`, as many as TMDB's Monster Rancher seasons 2 and 3 hold. The Fribb list files
	// the second Japanese series on TMDB's season 3, so the `s02` files were placed on S3E1-E22 beside
	// the pack's own `s03` ones.
	it("places each season on TMDB's season of that number", async () => {
		const data = packSeasonsSized;
		const index = buildAnimeIndex(
			buildFranchiseIndex(data.answers.anime.fribb as FribbAnimeEntry[]),
			data.answers.anime.titles
		);
		const {
			releases: [placed],
		} = await place(
			[{ ...(data.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			{
				...recordedSources(data.answers),
				anime: async () => index,
			}
		);
		const coded = placed.files.filter((f) => /s0[23]e\d{2}/.test(f.path));
		expect(coded.length).toBe(47);
		for (const f of coded) {
			const [, s, e] = /s0([23])e(\d{2})/.exec(f.path)!;
			expect([f.path, f.season, f.episode]).toEqual([f.path, Number(s), Number(e)]);
		}
	});
});

describe("a pack's season of the films an episode group lists, each cut in parts", () => {
	// rex-fun 2026-12-17: `Futurama HD PL` numbers seasons as TMDB's "Digital Order" does, whose
	// season 6 is the four films (TMDB's specials 1, 3, 5 and 6, 88-90 minutes); the pack's 16 `s06`
	// files, 22 minutes each, are those films in four parts, and were left unplaced.
	it('places each file as its part of the film', async () => {
		const {
			releases: [placed],
		} = await place(
			[{ ...(filmsInParts.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(filmsInParts.answers)
		);
		const films = [1, 3, 5, 6];
		const s06 = placed.files
			.filter((f) => f.path.includes('.s06e'))
			.sort((a, b) => a.path.localeCompare(b.path));
		expect(s06.map((f) => [f.season, f.episode, f.part])).toEqual(
			Array.from({ length: 16 }, (_, n) => [0, films[Math.floor(n / 4)], (n % 4) + 1])
		);
		// the group's other seasons stay as they were: `s07e01` is TMDB's S6E1
		expect(placed.files.find((f) => f.path.endsWith('s07e01.pl.mkv'))).toMatchObject({
			season: 6,
			episode: 1,
		});
	});
});

describe("a pack's files of another show its name dates years apart", () => {
	// rex-fun 2026-12-17: RD's `Buck Rogers in the 25th Century` holds the 1979 series and the 1939
	// serial, `Buck Rogers 1939 E01 Tomorrow's World` to `E12`, which were left unplaced and filed as
	// unmatched episodes of the 1979 show. TMDB keeps the serial as Buck Rogers (342652, 1939).
	it('places each chapter its title names on the serial', async () => {
		const {
			releases: [placed],
		} = await place(
			[{ ...(datedSerial.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(datedSerial.answers)
		);
		const serial = placed.files.filter((f) => /(^|\/)Buck Rogers 1939 E/.test(f.path));
		expect(serial.length).toBeGreaterThanOrEqual(12);
		for (const f of serial) {
			const n = Number(/1939 E(\d{2})/.exec(f.path)![1]);
			// `E07 Primative Urge` is TMDB's E7 "Primitive Urge" but for a letter
			expect([f.path, f.kind, f.tmdbId, f.season, f.episode]).toEqual([
				f.path,
				'tv',
				342652,
				1,
				n,
			]);
		}
		expect(placed.files.find((f) => f.path.includes('1979 S01E01+E02'))).toMatchObject({
			season: 1,
			episode: 1,
		});
	});
});

describe("files of a spin-off TMDB keeps among the show's specials", () => {
	// rex-fun 2026-12-17: `audiobooks/QI/The QI Quickies - s05e01 - Engineering.wmv` to `s05e13` were
	// placed on QI's S5E1-E13 beside the series' own files, their titles being the episodes' of
	// series E; TMDB lists them as QI's specials 47-59, "QI Quickies - E01 Engineering" and on.
	it('places each on the special its show and number name', async () => {
		const {
			releases: [placed],
		} = await place(
			[{ ...(spinOffSpecials.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(spinOffSpecials.answers)
		);
		const quickies = placed.files.filter((f) => f.path.includes('The QI Quickies - s05e'));
		expect(quickies.length).toBeGreaterThanOrEqual(12);
		for (const f of quickies) {
			const n = Number(/s05e(\d{2})/.exec(f.path)![1]);
			expect([f.path, f.season, f.episode]).toEqual([f.path, 0, 46 + n]);
		}
		expect(
			placed.files.find((f) => f.path.endsWith('QI - s05e01 - Engineering.mkv'))
		).toMatchObject({
			season: 5,
			episode: 1,
		});
	});
});

describe("a season TMDB numbers by the show's running count", () => {
	// rex-fun 2026-12-17: Coalgirls' Hunter x Hunter numbers its run on through `001`-`062`,
	// `s02e63`-`s02e136` and `s03e137`-`s03e148`, as TMDB's seasons do (S2 lists E63-E136). TVDB's
	// season 2 counts from 1, so `s02e63` was aligned as TVDB's S2E63, TMDB's S2E121, beside the
	// pack's own `s02e121`.
	it("places each file on TMDB's episode of its own number", async () => {
		const data = runningCountSeasons;
		const index = buildAnimeIndex(
			buildFranchiseIndex(data.answers.anime.fribb as FribbAnimeEntry[]),
			data.answers.anime.titles
		);
		const {
			releases: [placed],
		} = await place(
			[{ ...(data.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			{
				...recordedSources(data.answers),
				anime: async () => index,
			}
		);
		const coded = placed.files.filter((f) => /s0[23]e\d+/.test(f.path));
		expect(coded.length).toBe(86);
		for (const f of coded) {
			const [, s, e] = /s0([23])e(\d+)/.exec(f.path)!;
			expect([f.path, f.season, f.episode]).toEqual([f.path, Number(s), Number(e)]);
		}
	});
});

describe("each placed episode's TVDB id beside TMDB's", () => {
	// rex-fun 2026-12-17: Plex's agent lists no TMDB id on Animaniacs' S1E44-E47, so rex could not
	// find Plex's row by `tmdb_episode` and filed EDGE2020's `S01E44.Four.Score…` on Plex's S1E45
	// "Wakko's America" by TMDB's numbers. Plex's rows carry TVDB's episode ids (series 72879).
	it("answers TVDB's episode of each file", async () => {
		const {
			releases: [placed],
		} = await placeWithIds(
			[{ ...(episodeIdsBeside.requests[0] as PlaceRequest), parts: true, shows: true }],
			recordedSources(episodeIdsBeside.answers)
		);
		const at = (title: string) => placed.files.find((f) => f.path.includes(title))!;
		// and TVDB's numbers, as Plex numbers its rows, where no row lists either id: TMDB's S1E66
		// "Jockey for Position" is TVDB's S1E65 (2026-12-18)
		expect([
			at('S01E65.Jockey.for.Position').tvdbSeason,
			at('S01E65.Jockey.for.Position').tvdbEpisode,
		]).toEqual([1, 65]);
		expect([at('S01E44.Four.Score').tvdbSeason, at('S01E44.Four.Score').tvdbEpisode]).toEqual([
			1, 44,
		]);
		expect(
			[
				'S01E44.Four.Score',
				'S01E45.Wakkos.America',
				'S01E46.Davy.Omelette',
				'S01E47.The.Flame',
			].map((title) => [title, at(title).tmdbEpisodeId, at(title).tvdbEpisodeId])
		).toEqual([
			['S01E44.Four.Score', 1906438, 101963],
			['S01E45.Wakkos.America', 1906437, 101964],
			['S01E46.Davy.Omelette', 1906435, 101965],
			['S01E47.The.Flame', 1004884, 4360683],
		]);
	});
});

describe('files whose numbers only a part, a sequel range or a roman part give', () => {
	// rex-fun 2026-12-18: under the rules of 2026-12-17.1 (and every build since 2026-11-10) these
	// came back unplaced, and rex filed each as a show of its own: King (1978)'s three single-file
	// releases `King.1978.Part.1`, `Part2` and `Part3` (the last two holding a file named by a hash),
	// `meteor_garden_ii_ep30-31#[jem].avi` and `Freakazoid.S01E19.The.Chip.I`, TMDB's S1E6 "The Chip:
	// Part 1". The untitled `Freakazoid.S01E19.720p` numbers neither TMDB's 13-episode season nor
	// TVDB's (whose S1E19 is "The Cloud / Candle Jack"), and stays unplaced.
	it.each([
		['King.1978.Part.1.', [[1, 1, null]]],
		['King.1978.Part2.', [[1, 2, null]]],
		['King.1978.Part3.', [[1, 3, null]]],
		['meteor garden ii ep30-31', [[2, 30, 31]]],
		['Freakazoid.S01E19.The.Chip.I', [[1, 6, null]]],
		['Freakazoid.S01E19.720p', [[null, null, null]]],
	] as const)('places %s', async (name, expected) => {
		const request = unnumberedParts.requests.find((r) =>
			r.name.startsWith(name)
		) as PlaceRequest;
		const {
			releases: [placed],
		} = await place(
			[{ ...request, parts: true, shows: true }],
			Infinity,
			recordedSources(unnumberedParts.answers)
		);
		expect(placed.files.map((f) => [f.season, f.episode, f.episodeEnd])).toEqual(expected);
	});
});

describe('a file titled as an episode TVDB lists and TMDB does not', () => {
	// rex-fun 2026-12-18: EDGE2020's `Animaniacs.S05E24.Star.Warners` and `Diners Drive-Ins and Dives
	// S11E01 From Pork to Tofu (HDTV)` came back unplaced, and rex filed each as a show of its own.
	// TMDB lists neither title (Animaniacs' season 5 ends at E23; its Diners S11E1 is "Pub Grub and
	// More"); TVDB's are S5E24 "Star Warners" (102348) and S11E1 "From Pork to Tofu" (8096235), as Plex
	// numbers them. The packs' other files stay where they were.
	it.each([
		['Animaniacs.S05', 'Star.Warners', 5, 24, 102348],
		['Diners Drive-Ins', 'From Pork to Tofu', 11, 1, 8096235],
	] as const)("places %s %s on TVDB's episode", async (name, title, season, episode, tvdb) => {
		const request = tvdbOnlyTitles.requests.find((r) =>
			r.name.startsWith(name)
		) as PlaceRequest;
		const before = await place(
			[{ ...request, parts: true, shows: true }],
			Infinity,
			recordedSources(tvdbOnlyTitles.answers)
		);
		const {
			releases: [placed],
		} = await placeWithIds(
			[{ ...request, parts: true, shows: true }],
			recordedSources(tvdbOnlyTitles.answers)
		);
		expect(placed.files.find((f) => f.path.includes(title))).toMatchObject({
			season,
			episode,
			how: 'tvdbSeries',
			tmdbEpisodeId: null,
			tvdbEpisodeId: tvdb,
		});
		expect(before.releases[0].files.filter((f) => f.season === null)).toEqual([]);
	});
});

describe("a series TMDB's find does not know, whose seasons' episodes it does", () => {
	// rex-fun 2026-12-18: `Feibanyama-Bleach Thousand Year Blood War S01E44`-`E48`, sent with IMDb's
	// Bleach: Thousand-Year Blood War (tt14986406), came back with no show and no file placed: TMDB's
	// find knows that id not at all, and the group joined to the name hid the anime index's title.
	// IMDb's first episode of each of its four seasons is Bleach's (30984) S2E1, E14, E27 and E41.
	it.each([44, 45, 46, 48])('places S01E%i on Bleach', async (n) => {
		const request = imdbSeriesByEpisodes.requests.find((r) =>
			r.name.includes(`S01E${n}`)
		) as PlaceRequest;
		const data = imdbSeriesByEpisodes;
		const index = buildAnimeIndex(
			buildFranchiseIndex(data.answers.anime.fribb as FribbAnimeEntry[]),
			data.answers.anime.titles
		);
		const {
			releases: [placed],
		} = await place([{ ...request, parts: true, shows: true }], Infinity, {
			...recordedSources(data.answers),
			anime: async () => index,
		});
		expect([placed.tmdbId, placed.files[0].season, placed.files[0].episode]).toEqual([
			30984,
			2,
			n,
		]);
	});
});

describe('a second title that places fewer of the files than the id sent', () => {
	// rex-fun 2026-12-18: `Die.schweizer.Familie.Robinson.S01.GERMAN.DUBBED`, 50 files sent with
	// Flone of the Mysterious Island (tt0168341, TMDB 37799, 50 episodes), all placed there; their
	// German titles name none of TMDB's English ones, so the identifier was asked, offered the 1975
	// Swiss Family Robinson (20 episodes) by its German title, and the release moved there with 31
	// files left unplaced.
	it('keeps the release on the show the id sent', async () => {
		const request = secondTitleFewer.requests[0] as PlaceRequest;
		const {
			releases: [placed],
		} = await place(
			[{ ...request, parts: true, shows: true }],
			Infinity,
			recordedSources(secondTitleFewer.answers),
			async (list) =>
				list.map(({ name }) => (secondTitleFewer.answers as any).identify?.[name] ?? null)
		);
		expect(placed.tmdbId).toBe(37799);
		expect(placed.files.filter((f) => f.season === null)).toEqual([]);
	});
});

describe('two segment titles a file glues together', () => {
	// rex-fun 2026-12-18: JHS's SpongeBob season 12 numbers its own half-hours, each file naming its two
	// segments with no mark between (`S12E03.FarmerBob.Gary.Spot`), where TMDB lists each segment
	// on its own. `S12E03` was placed on TMDB's S12E3 "The Krusty Slammer" and `S12E08.Shell.Games.
	// Senior.Discount` on S12E8 "Broken Alarm" by their numbers; three others came back unplaced.
	it.each([
		['S12E01.The.Krusty.Slammer.Pineapple.RV', 12, 3],
		['S12E03.FarmerBob.Gary.Spot', 11, 48],
		['S12E07.Broken.Alarm.Karens.Baby', 12, 8],
		['S12E08.Shell.Games.Senior.Discount', 12, 30],
		['Cabin.in.the.Kelp.The.Hankering', 12, 22],
		// the episode at its number is one of the two: it stays there
		['S12E04.Garys.Got.Legs.King.Plankton', 12, 4],
	] as const)('places %s on its first segment', async (name, season, episode) => {
		const {
			releases: [placed],
		} = await place(
			[{ ...(gluedSegments.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			recordedSources(gluedSegments.answers)
		);
		expect(placed.files.find((f) => f.path.includes(name))).toMatchObject({ season, episode });
	});
});

describe("a by-name title that places fewer of a release's files than the id it holds", () => {
	// zurg's acquisition guard asks DMM's name lookup, which answered the 1975 Swiss Family Robinson
	// (tt0072573) for `Die.schweizer.Familie.Robinson.S01.GERMAN.DUBBED`, holding Flone of the
	// Mysterious Island's id (tt0168341), which places all 50 of its files (2026-12-18)
	it('yields to the id the release holds', async () => {
		const request = secondTitleFewer.requests[0] as PlaceRequest;
		const from = recordedSources(secondTitleFewer.answers);
		expect(await namedPlacesFewer(request, 'tt0072573', from, Infinity)).toBe(true);
		// the id it holds is never "fewer" than itself, and a release with no id has nothing to keep
		expect(await namedPlacesFewer(request, request.imdbId!, from, Infinity)).toBe(false);
		expect(
			await namedPlacesFewer({ ...request, imdbId: null }, 'tt0072573', from, Infinity)
		).toBe(false);
	});
});

describe('two codes joined by a plus and a title naming both parts', () => {
	// rex-fun 2026-12-18: Zoku's One Piece Whole Cake pack holds `One Piece - 807 + 808 - A Heartbreaking
	// Duel! Luffy vs Sanji! - Part 1+2`, TMDB's S19E807 "... (1)" and S19E808 "... (2)", beside titled
	// files numbered as TMDB does (`783 - Sanji's Homecoming!...`); its title read as "808 ... part 1 2"
	// named neither, so it was left unplaced. The pack's `-other` World Navigation clips are extras.
	it('places it on both parts', async () => {
		const data = pairedPartList;
		const index = buildAnimeIndex(
			buildFranchiseIndex(data.answers.anime.fribb as FribbAnimeEntry[]),
			data.answers.anime.titles
		);
		const {
			releases: [placed],
		} = await place(
			[{ ...(data.requests[0] as PlaceRequest), parts: true, shows: true }],
			Infinity,
			{
				...recordedSources(data.answers),
				anime: async () => index,
			}
		);
		expect(placed.files.find((f) => f.path.includes('807 + 808'))).toMatchObject({
			season: 19,
			episode: 807,
			episodeEnd: 808,
		});
		// and the pack's own `s19e807` and `s19e808` stay where their numbers place them
		expect(
			placed.files.filter((f) => /s19e80[78]/.test(f.path)).map((f) => [f.season, f.episode])
		).toEqual([
			[19, 807],
			[19, 808],
		]);
	});
});

describe('a pack numbered two ways alike', () => {
	// rex-fun 2026-12-18: the `My Hero Academia` pack holds `[Episode 01] Izuku Midoriya：Origin` to
	// `[Episode 76]`, each titled and counted through the show, and iAHD's `My.Hero.Academia.S01E01`,
	// `S02E11`, … second copies of some of them; the titled copy took each episode and the iAHD one,
	// named only by the show and its code, was left on none (live: every file unplaced)
	const placeIt = async () =>
		(
			await place(
				numberedAlike.requests as PlaceRequest[],
				Infinity,
				recordedSources(numberedAlike.answers)
			)
		).releases[0];

	it('keeps a code where the titled copy beside it counts to the same episode', async () => {
		const release = await placeIt();
		const at = (part: string) => {
			const file = release.files.find((f) => f.path.includes(part))!;
			return [file.season, file.episode];
		};
		expect(at('My.Hero.Academia.S01E01.')).toEqual([1, 1]);
		expect(at('My.Hero.Academia.S02E11.')).toEqual([2, 11]);
		expect(at('My.Hero.Academia.S02E16.')).toEqual([2, 16]);
		expect(at('My.Hero.Academia.S03E18.')).toEqual([3, 18]);
		expect(at('[Episode 24] Fight on, Iida')).toEqual([2, 11]);
		// the films beside them are no episodes
		expect(at('[Movie 02] Heroes Rising')).toEqual([null, null]);
		expect(release.files.filter((f) => f.season !== null)).toHaveLength(103);
	});
});

describe("a title TVDB lists where TMDB's numbers hold another of TVDB's", () => {
	// rex-fun 2026-12-18: TMDB's As Told by Ginger S3E1 is "Wicked Game", TVDB's S3E4, so TMDB lacks
	// TVDB's S3E1-E3 "Far From Home (1)"-"(3)" and S3E7 "No Turning Back (1)", which the EDGE2020 pack
	// names; TMDB's Invader ZIM specials lack TVDB's S0E3 and S0E4, its own S0E3 being TVDB's S0E6
	const placeAll = async () =>
		(
			await place(
				tvdbTitlesTmdbLacks.requests as PlaceRequest[],
				Infinity,
				recordedSources(tvdbTitlesTmdbLacks.answers)
			)
		).releases;
	const at = (release: PlacedRelease, part: string) => {
		const file = release.files.find((f) => f.path.includes(part))!;
		return [file.season, file.episode, file.how];
	};

	it("places each on TVDB's episode", async () => {
		const [ginger, zim] = await placeAll();
		expect(at(ginger, 'S03E01.Far.From.Home.1')).toEqual([3, 1, 'tvdbSeries']);
		expect(at(ginger, 'S03E03.Far.From.Home.3')).toEqual([3, 3, 'tvdbSeries']);
		expect(at(ginger, 'S03E07.No.Turning.Back.1')).toEqual([3, 7, 'tvdbSeries']);
		expect(at(zim, 'S00E03 - The Unseen Seconds')).toEqual([0, 3, 'tvdbSeries']);
		expect(at(zim, 'S00E04 - An Introduction to Kevin Manthei')).toEqual([0, 4, 'tvdbSeries']);
	});

	it("leaves TMDB's own titles on TMDB's episodes", async () => {
		const [ginger, zim] = await placeAll();
		expect(at(ginger, 'S03E04.Wicked.Game')).toEqual([3, 1, 'tmdb']);
		expect(at(zim, 'S00E06 - The Writers of Zim')).toEqual([0, 3, 'tmdb']);
	});
});

describe('two titles glued inside one word', () => {
	// rex-fun 2026-12-18: the JHS packs glue a half-hour's two titles with no mark but the second's
	// capital (`S10E01.WhirlybrainsMermaidPants`): TMDB's S9E43 "Whirlybrains" and S9E45
	// "MermaidPants", apart, so the first, as for titles glued between words
	it('places the file on the first title', async () => {
		const { releases } = await place(
			gluedInAWord.requests.map((r) => ({
				...(r as PlaceRequest),
				parts: true,
				shows: true,
			})),
			Infinity,
			recordedSources(gluedInAWord.answers),
			async () => [null]
		);
		const file = releases[0].files.find((f) => f.path.includes('WhirlybrainsMermaidPants'))!;
		expect([file.season, file.episode, file.episodeEnd]).toEqual([9, 43, null]);
		const shrink = releases[0].files.find((f) => f.path.includes('Shrinking.SpongeSportz'))!;
		expect([shrink.season, shrink.episode]).toEqual([11, 16]);
	});
});

describe("TVDB's id of an episode TVDB titles as another", () => {
	// rex-fun 2026-12-18: TVDB titles Diners, Drive-Ins and Dives' S3E9 (2008-05-12) "American Classics",
	// which TMDB titles its S3E7 (2008-05-26), and TMDB gives that episode TVDB's S3E7 (652571, dated
	// 2008-05-26), as Plex does; the answer paired them by title, so rex took the file titled "American
	// Classics" for TVDB's 652601, Plex's "The Memphis BBQ Tour"
	it("answers TMDB's own TVDB id where TVDB dates its pairing otherwise", async () => {
		const { releases } = await placeWithIds(
			tvdbIdsDatedOtherwise.requests as PlaceRequest[],
			recordedSources(tvdbIdsDatedOtherwise.answers)
		);
		const ids = (part: string) => {
			const file = releases[0].files.find((f) => f.path.includes(part))!;
			return [file.season, file.episode, file.tmdbEpisodeId, file.tvdbEpisodeId];
		};
		expect(ids('S03E09 American Classics')).toEqual([3, 7, 283798, 652571]);
		expect(ids('S03E12 In the Family')).toEqual([3, 12, 283801, 652641]);
		expect(ids('S04E05 Brain Freeze')).toEqual([4, 5, 283806, 652741]);
		expect(ids('S04E04 Where the Locals Eat')).toEqual([4, 4, 283807, 652691]);
		expect(ids('S03E07 The Memphis Barbecue Tour')).toEqual([3, 9, 283796, 652601]);
		// TVDB's numbers of that id beside it
		const classics = releases[0].files.find((f) => f.path.includes('American Classics'))!;
		expect([classics.tvdbSeason, classics.tvdbEpisode]).toEqual([3, 7]);
	});
});

describe('a file naming an entry of the show its pack does not', () => {
	// rex-fun 2026-12-18: Anime Time's JoJo pack names the 1993 OVA, and its `Thus Spoke Kishibe Rohan -
	// 01`-`04` were counted through the show onto S1E1-E4, beside Phantom Blood's own; the index files
	// the Rohan OVA among JoJo's specials, which TMDB titles "Thus Spoke Kishibe Rohan #5: Millionaire
	// Village", "#2: Mutsukabe Hill", "#16: At a Confessional", "#9: The Run"
	it('places it on the specials TMDB titles after that entry', async () => {
		const { releases } = await place(
			entryNamedByFile.requests.map((r) => ({
				...(r as PlaceRequest),
				parts: true,
				shows: true,
			})),
			Infinity,
			{
				...recordedSources(entryNamedByFile.answers),
				// production's anime index, which files the pack's own name under the 1993 OVA
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(
							entryNamedByFile.answers.anime.fribb as FribbAnimeEntry[]
						),
						entryNamedByFile.answers.anime.titles
					),
			},
			async () => [null]
		);
		const rohan = releases[0].files
			.filter((f) => f.path.includes('Kishibe Rohan'))
			.map((f) => [f.season, f.episode]);
		expect(rohan).toEqual([
			[0, 1],
			[0, 2],
			[0, 6],
			[0, 7],
		]);
	});
});

describe("TVDB's ids of two episodes TVDB airs the same day", () => {
	// rex-fun 2026-12-18: TMDB's JoJo S0E6 "Thus Spoke Kishibe Rohan #16: At a Confessional" and S0E7
	// "#9: The Run" both aired 2020-03-25, which TVDB numbers the other way round (S0E6 "#09 ザ・ラン",
	// S0E7 "#16 懺悔室"); the dates agreeing, the answer paired them by number, and rex put "#9: The
	// Run" (the file's own subtitles: "EPISODE #09 — THE RUN") on Plex's "At a Confessional"
	it("answers TMDB's own TVDB id for each", async () => {
		const { releases } = await placeReleases(
			entryNamedByFile.requests.map((r) => ({
				...(r as PlaceRequest),
				parts: true,
				shows: true,
			})),
			async () => [null],
			{
				...recordedSources(entryNamedByFile.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(
							entryNamedByFile.answers.anime.fribb as FribbAnimeEntry[]
						),
						entryNamedByFile.answers.anime.titles
					),
			},
			Infinity
		);
		const ids = (part: string) => {
			const file = releases[0].files.find((f) => f.path.includes(part))!;
			return [file.season, file.episode, file.tmdbEpisodeId, file.tvdbEpisodeId];
		};
		expect(ids('Kishibe Rohan - 03')).toEqual([0, 6, 2211290, 7665422]);
		expect(ids('Kishibe Rohan - 04')).toEqual([0, 7, 2211280, 7665421]);
		// TMDB agreeing with the pairing: Golden Wind's last two, aired the same day
		const at = (episode: number) =>
			new Set(
				releases[0].files
					.filter((f) => f.season === 4 && f.episode === episode)
					.map((f) => f.tvdbEpisodeId)
			);
		expect([...at(38)]).toEqual([6844909]);
		expect([...at(39)]).toEqual([6844910]);
	});
});

describe("TVDB's id of an episode both title alike, TVDB airing another that day", () => {
	// the replay of 2026-12-18's fix for episodes TVDB airs on one day: Mickey Mouse Works' TMDB S2E26
	// "Pluto Gets the Paper: Vending Machine" is TVDB's S2E1 so titled (1999-11-06), which airs another
	// that day; TMDB's own id for it is TVDB's S2E6 "Goofy's Big Kitty"
	it('keeps the episode the titles pair', async () => {
		const c = segmentAbbreviations.cases.find((c) =>
			c.request.name.startsWith('[M-KV2501] Mickey Mouse Works')
		)!;
		const { releases } = await placeReleases(
			[{ ...(c.request as PlaceRequest), parts: true, shows: true }],
			async (list) =>
				list.map(
					({ name }) => (segmentAbbreviations.answers.identify as any)[name] ?? null
				),
			recordedSources(segmentAbbreviations.answers),
			Infinity
		);
		const vending = releases[0].files.find((f) => f.path.includes('2x01 (14)'))!;
		expect([vending.season, vending.episode, vending.tvdbEpisodeId]).toEqual([2, 26, 28889]);
	});
});

describe("TVDB's ids of TMDB's episodes whose numbers TVDB gives a part of another", () => {
	// Samurai Jack's TVDB S1E1-E3 are the parts of TMDB's S1E1 "The Trilogy": TMDB's S1E2 "IV" is TVDB's
	// S1E4, the one TVDB episode aired that day (TMDB's own id, asked instead in the replay of
	// 2026-12-19, gave Freakazoid's S1E6 "The Chip: Part 1" TVDB's S1E19 "The Cloud / Candle Jack")
	it('answers the one TVDB episode aired that day', async () => {
		const jack = await placeReleases(
			[{ ...(romanTitles.requests[0] as PlaceRequest), parts: true, shows: true }],
			async (list) => list.map(() => null),
			recordedSources(romanTitles.answers),
			Infinity
		);
		const iv = jack.releases[0].files.find((f) => /S01E04\.IV\./.test(f.path))!;
		expect([iv.season, iv.episode, iv.tvdbEpisodeId]).toEqual([1, 2, 165913]);
	});
});

describe("a film's release whose files each name another film", () => {
	// rex-fun 2026-12-18: GJ.Y's Demon Slayer recaps, sent with the id of one, "Tsuzumi Mansion Arc",
	// stood in Plex as that film five times
	it('answers each file found as its own film, and the release as none', async () => {
		const { releases } = await place(
			filmsNamedApart.requests as PlaceRequest[],
			Infinity,
			recordedSources(filmsNamedApart.answers),
			async () => [null]
		);
		const [release] = releases;
		expect([release.kind, release.imdbId]).toEqual([null, null]);
		const film = (part: string) => {
			const file = release.files.find((f) => f.path.includes(part))!;
			return [file.kind ?? null, file.imdbId ?? null];
		};
		expect(film('Asakusa Arc')).toEqual(['movie', 'tt16492636']);
		expect(film('Tsuzumi Mansion Arc')).toEqual(['movie', 'tt16492678']);
		// TMDB's "… Mt. Natagumo Arc" (138 minutes) and "… - Sibling's Bond", which its search finds only
		// asked "Mt. Natagumo" and "Sibling's Bond" (the files' own subtitles name both; rex-fun
		// 2026-12-18, a stray show of the release's name before)
		expect(film('Mount Natagumo Arc')).toEqual(['movie', 'tt14888874']);
		expect(film("Sibling's Bond Arc")).toEqual(['movie', 'tt14888860']);
		// TMDB titles no film so: the content is "The Hashira Meeting Arc", which its name does not say
		expect(film('Tanjiro Kamado Unwavering Resolve Arc')).toEqual([null, null]);
	});
});

describe("TVDB's week of episodes TMDB lists after a special the day before", () => {
	// rex-fun 2026-12-18: TMDB opens Mister Rogers' Neighborhood's season 12 with "Mister Rogers Talks
	// to Parents About Discipline" (S12E1, 1982-02-28), and lists two more such specials undated
	// before its Pets and Make-Believe weeks; TVDB lists none of them, and the "Seasons 10-31" pack
	// numbers as TVDB. The special aired the day before the week, its run counted 6 of TMDB's to TVDB's
	// 5, nothing paired, and the pack's S12E01 (the content: how people make piano rolls, TVDB's
	// S12E1) stood on the parents' special, each after it one episode early
	it("pairs each of TVDB's with TMDB's aired that day", async () => {
		const { releases } = await place(
			tvdbWeekAfterSpecial.requests.map((r) => ({
				...(r as PlaceRequest),
				parts: true,
				shows: true,
			})),
			Infinity,
			recordedSources(tvdbWeekAfterSpecial.answers)
		);
		const at = (part: string) => {
			const file = releases[0].files.find((f) => f.path.includes(part))!;
			return [file.season, file.episode];
		};
		expect(at('S12E01 - Discipline Doing One Thing Well')).toEqual([12, 2]);
		expect(at('S12E05 - Discipline What Kind')).toEqual([12, 6]);
		expect(at('S12E06 - Pets Making Stuffed Animals')).toEqual([12, 8]);
		expect(at('S12E10 - Pets A Visit with Real Pandas')).toEqual([12, 12]);
		expect(at('S12E11 - Creativity Spoons')).toEqual([12, 14]);
		expect(at('S12E15 - Creativity A Neighborhood Opera')).toEqual([12, 18]);
		// the weeks TMDB already lists as TVDB stay where they were
		expect(at('S11E01 - Divorce')).toEqual([11, 1]);
		expect(at('S13E11 - Day Care')).toEqual([13, 12]);
	});
});

describe("an anime special the dataset numbers past TMDB's specials", () => {
	// rex-fun 2026-12-18: `[Holomux] Gintama° Love Potion Arc 01`/`02` are AniDB's OVA 11850, which the
	// dataset files at the specials past 12, TVDB's S0E13-E14; TMDB lists eleven specials, and the
	// files stood as a stray show. The content: 01 has Hotaru, Tsukuyo and "a rare medicine" in
	// Yoshiwara; 02 shows 永遠の花 on screen, TVDB's S0E14 and TMDB's S0E9 "An Everlasting Flower"
	it("places each on TMDB's special aired the day of TVDB's", async () => {
		const { releases } = await placeReleases(
			animeSpecialPastTmdb.requests.map((r) => ({
				...(r as PlaceRequest),
				parts: true,
				shows: true,
			})),
			async () => [null],
			{
				...recordedSources(animeSpecialPastTmdb.answers),
				anime: async () =>
					buildAnimeIndex(
						buildFranchiseIndex(
							animeSpecialPastTmdb.answers.anime.fribb as FribbAnimeEntry[]
						),
						animeSpecialPastTmdb.answers.anime.titles
					),
			},
			Infinity
		);
		expect(releases[0].files.map((f) => [f.season, f.episode, f.tmdbEpisodeId])).toEqual([
			[0, 8, 1163755],
			[0, 9, 1163756],
		]);
	});
});

describe('films by their own names (zurgde, 2026-12-24)', () => {
	const asked = (like: string) =>
		packsOfFilms.cases.find((c) => c.request.name.startsWith(like))!.request as PlaceRequest;
	const answer = async (request: PlaceRequest, deadline = Infinity) => {
		const { releases } = await place(
			[request],
			deadline,
			recordedSources(packsOfFilms.answers),
			async (list) => list.map((r) => (packsOfFilms.answers.identify as any)[r.name] ?? null)
		);
		return releases[0];
	};
	const films = async (request: PlaceRequest) =>
		Object.fromEntries(
			(await answer(request)).files.map((f) => [f.path, f.kind === 'movie' ? f.tmdbId : null])
		);

	it('places each film of a pack that is no one title, its year first', async () => {
		const placed = await answer(asked('The James Bond Collection'));
		expect(placed).toMatchObject({ kind: null, tmdbId: null });
		expect(placed.files.map((f) => [f.kind, f.imdbId, f.tmdbId])).toEqual([
			['movie', 'tt0830515', 10764],
			['movie', 'tt0057076', 657],
			['movie', 'tt0055928', 646],
			['movie', 'tt0113189', 710],
		]);
	});

	it.each([
		['Wes Anderson. Collection', [83666, 11545, 10315]],
		['Collection Disney Pixar', [301528, 10193, null, 10895]],
		['The Lord of the Rings - Complete', [121, 122, 120]],
	])('leaves out the number a pack counts its films by: %s', async (like, ids) => {
		expect(Object.values(await films(asked(like)))).toEqual(ids);
	});

	it('names no film by its franchise and year alone', async () => {
		expect(Object.values(await films(asked('Batman DC Filmy')))).toEqual([
			null,
			null,
			null,
			null,
		]);
	});

	it('leaves the files of a pack alone for a caller that reads no film of a file', async () => {
		const { shows: _, ...request } = asked('The James Bond Collection');
		expect(Object.values(await films(request))).toEqual([null, null, null, null]);
	});

	it.each(['Extras', 'Bonus Disc', 'James Bond/Featurettes'])(
		'takes nothing in a folder of extras for a film: %s',
		async (folder) => {
			const request = asked('The James Bond Collection');
			const files = request.files.map((f, at) => (at ? f : { ...f, folder }));
			expect(Object.values(await films({ ...request, files }))).toEqual([
				null,
				657,
				646,
				710,
			]);
		}
	);

	it('answers "ask again", never half a pack, where the time runs out on its films', async () => {
		const request = asked('The James Bond Collection');
		const now = vi.spyOn(Date, 'now');
		const sources = recordedSources(packsOfFilms.answers);
		const from = Date.now();
		const { releases, complete } = await place(
			[{ ...request, files: Array.from({ length: 40 }, () => request.files).flat() }],
			from + 1000,
			{
				...sources,
				searchMovie: async (query, year) => {
					now.mockReturnValue(from + 2000);
					return sources.searchMovie!(query, year);
				},
			},
			async (list) => list.map(() => null)
		).finally(() => now.mockRestore());
		expect(complete).toBe(false);
		expect(releases[0].skipped).toBe(true);
	});

	it.each([
		['Faithful%201996', 47502],
		['Tire%20Pas', 566126],
		['Watchmen%20-%20Chapter', 1155058],
	])('reads a name left URL-encoded, and answers under the paths asked: %s', async (like, id) => {
		const request = asked(like);
		const placed = await answer(request);
		expect(placed).toMatchObject({ kind: 'movie', tmdbId: id });
		expect(placed.files.map((f) => f.path)).toEqual(request.files.map((f) => f.path));
	});

	// names made up on the recorded films, each a file that is no such film
	const packed = (path: string, folder = '') =>
		answer({
			name: 'A Mixed Folder',
			hash: null,
			imdbId: null,
			shows: true,
			files: [
				{ path, folder },
				{ path: 'Rushmore (1998).mkv', folder: '' },
			],
		});
	it.each([
		'2012.Moonrise.Kingdom.S01E01.Ambush.mkv',
		'Toy Story 4 (2019) E04.mkv',
		'Quantum.Of.Solace.2008-trailer.mp4',
		'Toy Story 4 (2019) - Deleted Scenes.mkv',
		'GoldenEye (1995) - Tina Turner (Official Music Video).mp4',
		'02 - Toy Story 4 (2019) - Animation Breakdown.mp4',
		'Toy Story 4 (2019) E04-E05.mkv',
		'2012.Moonrise.Kingdom.E01-E02.mkv',
		'Toy Story 4 (2019) - 04.mkv',
		'GoldenEye (1995)-deleted.mkv',
		'GoldenEye (1995)-behindthescenes.mkv',
		'2012.Moonrise.Kingdom.1x1.1080p.mkv',
		'2012.Moonrise.Kingdom.01of05.1080p.mkv',
		'Toy Story 4 (2019) 01-02.mkv',
		'Toy Story 4 (2019) - Extended Scenes.mp4',
		'GoldenEye (1995) - Director’s Introduction.mkv',
		'Trailers/GoldenEye (1995).mp4',
	])('takes no episode, extra or lesson for the film it names: %s', async (path) => {
		const { files } = await packed(path);
		expect(files.map((f) => f.tmdbId ?? null)).toEqual([null, 11545]);
	});

	it.each([
		'1995.GoldenEye.1080p.H.265.mkv',
		'GoldenEye.1995.1080p.WEB-DL.DDP5.1.H.264.mkv',
		'GoldenEye (1995) - BluRay 1080p.mkv',
		'GoldenEye (1995) - Extended Cut.mkv',
		'GoldenEye (1995) - Director’s Cut.mkv',
		'GoldenEye (1995) - 10-bit HEVC 1080p BluRay.mkv',
		'GoldenEye.1995.5.1.DTS.1080p.BluRay.x264.mkv',
	])('reads no codec, source or edition as an episode or an extra: %s', async (path) => {
		const { files } = await packed(path);
		expect(files.map((f) => f.tmdbId ?? null)).toEqual([710, 11545]);
	});

	it('reads a folder of extras left URL-encoded', async () => {
		const { files } = await packed('GoldenEye%20%281995%29.mkv', 'Deleted%20Scenes');
		expect(files.map((f) => f.tmdbId ?? null)).toEqual([null, 11545]);
	});

	it('names no film of a pack where two of its year have the title', async () => {
		const request = asked('The James Bond Collection');
		const sources = recordedSources(packsOfFilms.answers);
		const { releases } = await place(
			[request],
			Infinity,
			{
				...sources,
				searchMovie: async (query, year) => {
					const found: any = await sources.searchMovie!(query, year);
					const [row] = found.results;
					return {
						results: [...found.results, { ...row, id: 1, original_title: 'Another' }],
					} as any;
				},
			},
			async (list) => list.map(() => null)
		);
		expect(releases[0].files.map((f) => f.tmdbId ?? null)).toEqual([null, null, null, null]);
	});

	it.each(['searchMovie', 'movieIds', 'find'] as const)(
		'answers "ask again" where TMDB could not be asked for one film: %s',
		async (asks) => {
			const sources = recordedSources(packsOfFilms.answers);
			let asked1 = 0;
			const { releases } = await place(
				[asked('The James Bond Collection')],
				Infinity,
				{
					...sources,
					[asks]: async (...args: [any, any]) =>
						asked1++ ? (sources[asks] as any)(...args) : null,
				},
				async (list) => list.map(() => null)
			);
			expect(releases[0].skipped).toBe(true);
		}
	);

	it('keeps the films ids name where the time runs out on the others', async () => {
		const request = asked('The James Bond Collection');
		const sources = recordedSources(packsOfFilms.answers);
		const now = vi.spyOn(Date, 'now');
		const from = Date.now();
		const { releases } = await place(
			[
				{
					...request,
					files: [
						{ path: 'Quantum of Solace (2008) {imdb-tt0830515}.mkv', folder: '' },
						...request.files.slice(1),
					],
				},
			],
			from + 1000,
			{
				...sources,
				find: async () => {
					now.mockReturnValue(from + 2000);
					return { movie_results: [{ id: 10764 }] } as any;
				},
			},
			async (list) => list.map(() => null)
		).finally(() => now.mockRestore());
		expect(releases[0].files.map((f) => f.tmdbId ?? null)).toEqual([10764, null, null, null]);
	});

	it('reads an encoded slash as no folder', async () => {
		const path = '1995.GoldenEye.1080p%20%5BENG%2FGER%5D.mkv';
		const { files } = await packed(path);
		expect(files[0]).toMatchObject({ path, tmdbId: 710 });
	});
});
