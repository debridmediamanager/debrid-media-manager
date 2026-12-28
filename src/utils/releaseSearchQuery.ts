import { filenameParse } from './filenameParse';
import { namesEpisodes } from './mediaType';
import { titleBeforeEpisode } from './search';

/**
 * The title search for a release: its title, with the year for a film. Never the episode or
 * the release group, as the search requires every word and no title holds one. The library
 * opens every popup as a movie, so a show is told by the episode left in its title too.
 */
export const buildSearchQueryFromFilename = (
	filename: string | undefined,
	mediaType: 'movie' | 'tv' | 'other' = 'movie'
) => {
	const trimmed = filename?.trim();
	if (!trimmed) return null;

	try {
		const film = filenameParse(trimmed);
		const filmTitle = film.title?.trim() ?? '';
		// With no year in the name, the parser answers a trailing `[HashMiner]` as the year.
		const year = /^\[?(\d{4})\]?$/.exec(film.year ?? '')?.[1];
		// A stated year outranks a guess from numbers: "Catch - 22 (1970)", "Open Season 2 2008".
		const isShow =
			titleBeforeEpisode(filmTitle) ||
			(!year && mediaType === 'tv') ||
			((!year || trimmed.startsWith('[')) && namesEpisodes(filmTitle));
		if (isShow) {
			const title = filenameParse(trimmed, true).title?.trim();
			return title ? (titleBeforeEpisode(title) ?? title) : trimmed;
		}
		if (!filmTitle) return trimmed;
		return [filmTitle, year].filter(Boolean).join(' ');
	} catch {
		return trimmed;
	}
};
