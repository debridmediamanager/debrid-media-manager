import outerLimits from '@/test/fixtures/internetArchive/outer-limits-s2-archive-torrent.json';
import myLoveEunDong from '@/test/fixtures/torbox/my-love-eun-dong-checkcached.json';
import { isVideo } from '@/utils/selectable';
import { describe, expect, it } from 'vitest';
import { oneFilePerEpisode, planLibraryCast, showEpisodeOf } from './castLibraryPlan';

type F = { name: string; size: number };
const describeFile = (f: F) => ({ filename: f.name, size: f.size });
const plan = (files: F[]) => planLibraryCast('tt123', files, describeFile, false);
const planShow = (files: F[]) => planLibraryCast('tt123', files, describeFile, true);

describe('planLibraryCast', () => {
	it('gives every episode its own Stremio key', () => {
		expect(
			plan([
				{ name: 'Show.S01E01.mkv', size: 10 },
				{ name: 'Show.S01E02.mkv', size: 10 },
			]).map((p) => p.stremioKey)
		).toEqual(['tt123:1:1', 'tt123:1:2']);
	});

	// Regression: the cast tables are unique on (imdbId, userId, hash), so every
	// file without a :season:episode suffix landed on the bare imdb id and the
	// loop overwrote its own previous write. A 102-stream BDMV left one row.
	it('writes one row for a movie that ships with extras, and it is the feature', () => {
		const result = plan([
			{ name: 'Trailer.mkv', size: 200 },
			{ name: 'Movie.2019.2160p.mkv', size: 90_000 },
			{ name: 'Behind.The.Scenes.mkv', size: 800 },
		]);

		expect(result).toHaveLength(1);
		expect(result[0].stremioKey).toBe('tt123');
		expect(result[0].file.name).toBe('Movie.2019.2160p.mkv');
	});

	it('does not let a stray extra overwrite an episode', () => {
		const result = plan([
			{ name: 'Show.S01E01.mkv', size: 10 },
			{ name: 'readme-sample.mkv', size: 1 },
		]);

		expect(result.map((p) => p.stremioKey).sort()).toEqual(['tt123', 'tt123:1:1']);
	});

	// `info.season && info.episode` reads 0 as absent, which drops specials onto
	// the movie key alongside everything else.
	it('keeps specials numbered from zero on their own key', () => {
		expect(plan([{ name: 'Show.S00E01.mkv', size: 10 }])[0].stremioKey).toBe('tt123:0:1');
	});

	it('returns nothing for an empty file list', () => {
		expect(plan([])).toEqual([]);
	});

	it('matches on the basename, not the directory', () => {
		expect(plan([{ name: 'Show.S02.1080p/Show.S02E07.mkv', size: 10 }])[0].stremioKey).toBe(
			'tt123:2:7'
		);
	});

	// Regression: an Internet Archive torrent carries every uploaded episode next
	// to the compressed .mp4 the Archive derives from it, under the same name. Both
	// parse to the same episode, so both were written to the same key and the
	// second write - the derivative, which sorts after the .mkv - replaced the
	// source. The release is the real torrent of an Archive season upload.
	it('casts the source episode, not the compressed copy the Archive derives from it', () => {
		const videos = outerLimits.files.filter((f) => isVideo({ path: f.path }));
		const result = planLibraryCast(
			outerLimits.imdbId,
			videos,
			(f) => ({ filename: f.path, size: f.bytes }),
			true
		);

		expect(result).toHaveLength(17);
		expect(new Set(result.map((p) => p.stremioKey)).size).toBe(17);
		for (const { file } of result) {
			expect(file.iaSource).toBe('original');
			expect(file.path).toMatch(/\.mkv$/);
		}
		expect(result.find((p) => p.stremioKey === 'tt0056777:2:1')?.file.id).toBe(9);
	});
});

describe('oneFilePerEpisode', () => {
	const describeFile = (f: F) => ({ filename: f.name, size: f.size });

	it('keeps the biggest file of each episode, wherever it sits in the list', () => {
		const kept = oneFilePerEpisode(
			[
				{ name: 'Show.S01E01.mp4', size: 300 },
				{ name: 'Show.S01E01.mkv', size: 400 },
				{ name: 'Show.S01E02.mkv', size: 410 },
				{ name: 'Show.S01E02.mp4', size: 290 },
			],
			describeFile,
			true
		);

		expect(kept.map((f) => f.name)).toEqual(['Show.S01E01.mkv', 'Show.S01E02.mkv']);
	});

	it('passes files with no episode through for the caller to decide', () => {
		const kept = oneFilePerEpisode(
			[
				{ name: 'Show.S01E01.mkv', size: 400 },
				{ name: 'Trailer.mkv', size: 10 },
				{ name: 'Featurette.mkv', size: 20 },
			],
			describeFile,
			true
		);

		expect(kept.map((f) => f.name)).toEqual([
			'Show.S01E01.mkv',
			'Trailer.mkv',
			'Featurette.mkv',
		]);
	});
});

// Regression: a release that numbers its episodes and never names a season
// (`[BigBoss]My Love Eun Dong 6 серия.mp4`, TorBox's real file list of
// 4e22e733…, filed under the series tt4791426) parsed to an episode with no
// season, so a library cast read every file as an extra and kept one row - the
// biggest, episode 6 - under the movie key.
describe('a show whose files name no season', () => {
	const videos = myLoveEunDong.torrent.files.filter((f) => isVideo({ path: f.name }));
	const castShow = (isShow: boolean) =>
		planLibraryCast(
			myLoveEunDong.imdbId,
			videos,
			(f) => ({ filename: f.name, size: f.size }),
			isShow
		);

	it('casts every episode as season 1 when the title is a show', () => {
		const result = castShow(true);

		expect(videos).toHaveLength(16);
		expect(result).toHaveLength(16);
		for (const { file, stremioKey } of result) {
			const number = /Eun Dong (\d+) серия\.mp4$/.exec(file.name)![1];
			expect(stremioKey).toBe(`tt4791426:1:${number}`);
		}
		expect(result.find((p) => p.stremioKey === 'tt4791426:1:6')?.file.id).toBe(
			videos.find((f) => f.name.endsWith(' 6 серия.mp4'))!.id
		);
	});

	it('keeps a movie on its one biggest file: a number in a film name is no episode', () => {
		const result = castShow(false);

		expect(result).toHaveLength(1);
		expect(result[0].stremioKey).toBe('tt4791426');
		expect(result[0].file.name).toMatch(/ 6 серия\.mp4$/);
	});

	it('reads the common no-season episode forms as season 1', () => {
		expect(
			planShow([
				{ name: 'Show Episode 5 1080p.mkv', size: 10 },
				{ name: '[SubsPlease] Frieren - 07 (1080p) [ABCD1234].mkv', size: 10 },
				{ name: 'Show.Ep.08.Title.mkv', size: 10 },
				{ name: 'Dragon.Ball.Recut.E35.v2.mkv', size: 10 },
			]).map((p) => p.stremioKey)
		).toEqual(['tt123:1:5', 'tt123:1:7', 'tt123:1:8', 'tt123:1:35']);
	});

	it('keeps a stated season over the default', () => {
		expect(planShow([{ name: 'Show 2x05 720p.mkv', size: 10 }])[0].stremioKey).toBe(
			'tt123:2:5'
		);
	});
});

describe('showEpisodeOf', () => {
	it.each([
		['[BigBoss]My Love Eun Dong 1 серия.mp4', { season: 1, episode: 1 }],
		['Моя любимая Ын Дон/[BigBoss]My Love Eun Dong 16 серия.mp4', { season: 1, episode: 16 }],
		['Show.S03E04.mkv', { season: 3, episode: 4 }],
		['One Piece - 1100 [1080p].mkv', { season: 1, episode: 1100 }],
		// Spanish chapter numbers carry the season: Cap.603 is S06E03, not E603
		['Slow Horses [4k 2160p][Cap.603].mkv', { season: 6, episode: 3 }],
		['VisionQuest [HDTV 1080p][Cap.105].mkv', { season: 1, episode: 5 }],
		['Show [HDTV 720p][Cap.1012].mkv', { season: 10, episode: 12 }],
	])('%s', (name, expected) => {
		expect(showEpisodeOf(name)).toEqual(expected);
	});

	// a year, a resolution or a codec is no episode number
	it.each([
		'Show 2015 1080p.mkv',
		'Show (2015) - 1080p.mkv',
		'Show.720p.x264.mkv',
		'Show - 2160p HDR.mkv',
		'Show.2019.DDP5.1.mkv',
		'Movie Part 2 1080p.mkv',
		'Show.S01.Extras.mkv',
	])('%s has no episode', (name) => {
		expect(showEpisodeOf(name)).toBeNull();
	});
});
