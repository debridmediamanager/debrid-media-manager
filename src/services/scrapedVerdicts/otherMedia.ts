import { VIDEO } from '@/services/contentIdentifier';
import { namedEpisodes, namedSeasons } from '@/utils/seasonNaming';
import { fold, foundTitles, yearsIn } from './rules';

/**
 * What the model's media answer removes from a show's page besides porn. Until
 * 2026-12-25 only ADULT removed anything: the first season of Harry Potter (2026)
 * kept 20 audiobooks, 9 games, 2 books and 17 film releases the model had named as
 * such, because the show shares its title with all of them.
 *
 * Measured on the 24,305 names of 1,064 shows the model answered AUDIO, BOOK_IMAGES,
 * GAME_SOFTWARE or FILM for between 2026-12-19 and 12-25.
 */
export type ShowFacts = {
	titles: string[];
	year: number;
	/** The seasons IMDb lists. */
	seasons: Set<number>;
	/** The years of films IMDb lists under one of the show's titles. */
	filmYears: number[];
};

/**
 * `HARRY POTTER SERIES 1-7 1080p BluRay`: a film series counted, on the page of a
 * show without that many seasons. Only the word `series` with a range from 1 says
 * so. A season past IMDb's count means nothing by itself: IMDb files many anime as
 * one long season, and `S2 - 07` reads as seasons 2 to 7. A longer count, or one of a
 * `Complete Series`, is of episodes: `Fullmetal Alchemist Complete Series 1-51`. So is
 * `Series 1 - 5 of 5`, and `Series 1 - 5.1` is a season and its sound.
 */
const SERIES_RANGE =
	/(?:^|[^a-z])(?<!(?:complete|mini)[ ._-]*)series[ ._-]*0?1-(\d{1,2})(?![\da-z]|\.\d(?!\d)|[ ._]*of(?![a-z]))/i;
const MOST_FILMS = 9;

export function countsMoreThanSeasons(title: string, seasons: Set<number>): boolean {
	const last = Number(title.match(SERIES_RANGE)?.[1] ?? 0);
	if (seasons.size === 0 || last <= Math.max(...seasons) + 1 || last > MOST_FILMS) return false;
	return namedEpisodes(title).size === 0 && !/(?:^|[^a-z0-9])s\d{1,2}(?!\d)/i.test(title);
}

/** Words for a set of films. `Collection`, `Saga` and `Complete` name season sets as often. */
const FILM_SET =
	/trilog|quadrilog|tetralog|hexalog|antholog|трилог|квадр[ио]лог|антолог|(?<!\d\.?)(?:[2-9]|1\d)[ ._-]*(?:movies|films|movie[ ._-]*(?:series|collection|pack|set))(?![a-z])/i;
/** The show itself with films added: `The X-Files Complete Series + 2 Movies`. */
const FILMS_ADDED =
	/(?<![a-z])(?:complete|full|entire|whole|tv)[ ._-]*series(?![a-z])|(?:[+&]|(?<![a-z])(?:and|plus|with))[ ._-]*(?:the[ ._-]*)?(?:\d{1,2}[ ._-]*(?:movies|films)|trilogy)/i;
const YEAR_RANGE = /(?<!\d)(?:19|20)\d\d\s*[-–]\s*((?:19|20)\d\d)(?!\d)/;

/** An episode by its bare number: `The World at War - 07 - On Our Way`. */
const NUMBERED = / - \d{2,3} - /;

/**
 * Whether a FILM answer is right that the release is not the show. Alone it is not
 * enough: `Spawn(1997) BDRip`, `[Hi10]_Inuyashiki_[BD_720p]` and `Primal (2019)` are
 * the shows. The name must also say so: a set of films, years that ended before the
 * show began, or the year of a film of the same title that came before it. The year
 * needs that film, as `Dragon Ball Z (1989)` and `Happy Tree Friends 1999` are the
 * shows themselves, older than the start IMDb gives.
 */
function filmNotShow(title: string, show: ShowFacts): boolean {
	if (countsMoreThanSeasons(title, show.seasons)) return true;
	if (foundTitles(title, show.titles).length === 0) return false;
	if (
		FILM_SET.test(title) &&
		!FILMS_ADDED.test(title) &&
		!show.titles.some((t) => FILM_SET.test(t))
	) {
		return true;
	}
	const ended = Number(title.match(YEAR_RANGE)?.[1] ?? 0);
	const years = yearsIn(title);
	// a range beside the show's own year is what an episode is about: `(1973) - 07 - U.S.A. (1939 - 1942)`
	if (ended > 0) return !NUMBERED.test(title) && Math.max(ended, ...years) < show.year - 2;
	return (
		years.length > 0 &&
		Math.max(...years) < show.year - 1 &&
		years.some((y) => show.filmYears.some((film) => Math.abs(film - y) <= 1))
	);
}

/** Whether the name carries a title of the show, those too short for foundTitles (24) included. */
function carriesTitle(title: string, titles: string[]): boolean {
	const name = fold(title);
	return (
		foundTitles(title, titles).length > 0 ||
		titles.some((t) => fold(t).trim() !== '' && name.includes(fold(t)))
	);
}

/** Nothing but the show's title and numbers: `Donkey Kong Country (1998)`, `LASSIE 526-528`. */
function onlyTheTitle(title: string, titles: string[]): boolean {
	const name = fold(title);
	return titles.some((t) => {
		const own = fold(t);
		return own.trim() !== '' && name.startsWith(own) && !/\p{L}/u.test(name.slice(own.length));
	});
}

/**
 * An episode the season parser does not read: `Harrow 1×10`, which some sites give as
 * `1&#215;10`, and the season and episode run together right after the show's title,
 * `Doctor Who - 813 - Last Christmas`. Two digits there number a book as often.
 */
function numbersEpisode(title: string, titles: string[]): boolean {
	if (/(?<!\d)\d{1,2}(?:×|&#215;)\d{2}(?!\d)/.test(title)) return true;
	const at = title.search(/ - \d{3} - /);
	return at > 0 && titles.some((t) => fold(title.slice(0, at)).endsWith(fold(t)));
}

/** Words for a video's sound or subtitles: `Sex Education (2019) | Audio Español Latino` is the show. */
const TRACK =
	/(?<![a-z])(?:(?:dual|multi)[ ._-]*audio|audio[ ._-]*(?:espa|castell|lat|ingl|hindi|ital|engl|dual)|dub(?:bed|s)?|dublado|legendado|subs?|subbed|subtitles|vostfr)(?![a-z]*book)/i;

/**
 * Whether the model's answer takes the release off the show's page. A release naming
 * a season or an episode stays whatever the answer, and so does one that carries the
 * show's title and a video or language tag but was read as a game, music or a book:
 * `Dragon Ball Z BOX1 [LIMITED_EDITION][DVD]` and `Onegai Teacher [OP.ED][BDRemux]`
 * are the shows'.
 */
export function isOtherMedia(
	title: string,
	media: string | null | undefined,
	show: ShowFacts
): boolean {
	const counted = countsMoreThanSeasons(title, show.seasons);
	if (!counted && (namedSeasons(title).size > 0 || namedEpisodes(title).size > 0)) return false;
	if (numbersEpisode(title, show.titles)) return false;
	switch (media) {
		case 'FILM':
			return filmNotShow(title, show);
		case 'AUDIO':
		case 'GAME_SOFTWARE':
		case 'BOOK_IMAGES':
			if (onlyTheTitle(title, show.titles)) return false;
			return !(
				(VIDEO.test(title.replace(/_/g, ' ')) || TRACK.test(title)) &&
				carriesTitle(title, show.titles)
			);
		default:
			return false;
	}
}
