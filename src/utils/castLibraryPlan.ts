import ptt from 'parse-torrent-title';

export type PlannedCast<T> = {
	file: T;
	/** The Stremio id this file is served under. */
	stremioKey: string;
	season?: number;
	episode?: number;
};

type Describe<T> = (file: T) => { filename: string; size: number };

export type FileEpisode = { season: number; episode: number };

const SEASON_IN_CHAPTER = /\bcap(?:[ií]tulo)?[ ._]?(\d{1,2})(\d{2})(?!\d)/i;

/**
 * A show's episode from one file's name, with season 1 when the name gives none.
 *
 * Plenty of releases number episodes and never name a season: `[BigBoss]My Love
 * Eun Dong 6 серия.mp4`, `Show Episode 5`, a fansub's `Show - 05 (1080p)`. The
 * parser finds the episode and no season, and every cast path used to read that
 * as no episode at all - a library cast kept only the biggest file, under the
 * movie key. On a show that is season 1, which is also what the anime cast has
 * always done for absolutely numbered fansubs. A movie's file never comes here:
 * `Part 2` of a film is not an episode.
 */
export const showEpisodeOf = (filename: string): Readonly<FileEpisode> | null => {
	const name = filename.split('/').pop() || filename;
	const known = readEpisodes.get(name);
	if (known !== undefined) return known;
	const episode = readShowEpisode(name);
	if (readEpisodes.size >= MAX_READ_EPISODES) readEpisodes.clear();
	readEpisodes.set(name, episode);
	return episode;
};

/**
 * Names already read. The season page asks for every file of every pack each
 * time it draws, once per provider's copy of the list, and parsing them again
 * made each key typed in its search box take over a second.
 */
const readEpisodes = new Map<string, Readonly<FileEpisode> | null>();
const MAX_READ_EPISODES = 50_000;

const readShowEpisode = (name: string): FileEpisode | null => {
	const info = ptt.parse(name);
	if (info.episode == null) return null;
	if (info.season != null) return { season: info.season, episode: info.episode };
	// Spanish releases fold the season into the chapter number: `Slow Horses
	// [Cap.603]` is S06E03 and `[Cap.1012]` S10E12, which the parser reads as
	// episode 603 of no season.
	const chapter = SEASON_IN_CHAPTER.exec(name);
	if (chapter) return { season: Number(chapter[1]), episode: Number(chapter[2]) };
	return { season: 1, episode: info.episode };
};

/** Season and episode only when the name states both: the reading for an unknown title. */
const statedEpisodeOf = (filename: string): FileEpisode | null => {
	const info = ptt.parse(filename.split('/').pop() || filename);
	return info.season != null && info.episode != null
		? { season: info.season, episode: info.episode }
		: null;
};

const episodeOf = (filename: string, isShow: boolean) =>
	isShow ? showEpisodeOf(filename) : statedEpisodeOf(filename);

/**
 * Keeps one file per episode: the biggest.
 *
 * The cast tables are unique on `(imdbId, userId, hash)`, so two files of one
 * release that parse to the same episode are written to the same row and the
 * second replaces the first. An Internet Archive torrent always has such a pair:
 * the Archive derives a compressed .mp4 from every uploaded .mkv under the same
 * name, and the derivative sorts after its source, so a cast loop kept the
 * copy. Biggest is the same call the movie key already makes for extras, and it
 * is the source over its re-encode and 1080p over 720p in a mixed pack.
 *
 * Files with no season and episode are returned unchanged and in place: what to
 * do with those is the caller's decision.
 */
export const oneFilePerEpisode = <T>(files: T[], describe: Describe<T>, isShow: boolean): T[] => {
	const keys = files.map((file) => {
		const episode = episodeOf(describe(file).filename, isShow);
		return episode ? `${episode.season}:${episode.episode}` : null;
	});
	const biggest = new Map<string, number>();
	keys.forEach((key, index) => {
		if (key === null) return;
		const current = biggest.get(key);
		if (current === undefined || describe(files[index]).size > describe(files[current]).size) {
			biggest.set(key, index);
		}
	});
	return files.filter((_, index) => keys[index] === null || biggest.get(keys[index]!) === index);
};

/**
 * Decides which files a library cast writes, and under which Stremio id.
 *
 * The cast tables are unique on `(imdbId, userId, hash)`, so every file that
 * lands on the same key overwrites the one before it. A movie with extras, a
 * featurette reel or a BDMV has no suffix to give, so the old loop wrote every
 * video file to the bare imdb id and kept only whichever happened to be last.
 * A cast of a 102-stream BDMV left one row, pointing at an Extras disc. Two
 * files of the same episode collide the same way under their `:season:episode`
 * key; see `oneFilePerEpisode`.
 *
 * So: every episode is written under its own key, once, and the files with no
 * episode of their own contribute exactly one row - the biggest, which is the
 * feature rather than a trailer. That also stops the caller minting N-1
 * download links it is about to throw away.
 *
 * `info.season && info.episode` was the old test, which reads season 0 and
 * episode 0 as absent and drops specials onto the movie key with everything
 * else; a present-check keeps them.
 *
 * `isShow` says the title is a series: then a file with an episode number and no
 * season is that episode of season 1 (see `showEpisodeOf`). For a movie, or a
 * title whose type is unknown, only a stated season and episode count.
 */
export const planLibraryCast = <T>(
	imdbId: string,
	files: T[],
	describe: Describe<T>,
	isShow: boolean
): PlannedCast<T>[] => {
	const planned: PlannedCast<T>[] = [];
	const featureless: { file: T; size: number }[] = [];

	for (const file of oneFilePerEpisode(files, describe, isShow)) {
		const { filename, size } = describe(file);
		const info = episodeOf(filename, isShow);
		if (info) {
			planned.push({
				file,
				stremioKey: `${imdbId}:${info.season}:${info.episode}`,
				season: info.season,
				episode: info.episode,
			});
		} else {
			featureless.push({ file, size });
		}
	}

	if (featureless.length > 0) {
		const biggest = featureless.reduce((prev, current) =>
			prev.size >= current.size ? prev : current
		);
		planned.push({ file: biggest.file, stremioKey: imdbId });
	}

	return planned;
};
