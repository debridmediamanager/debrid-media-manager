// `Show - 05` is an episode; `big-buck-bunny-2008` is a film's year, not episode 2008.
export const getTypeByName = (filename: string): 'tv' | 'movie' => {
	return /(season|episode)s?.?\d?/i.test(filename) ||
		/[se]\d\d/i.test(filename) ||
		/\b(tv|complete)/i.test(filename) ||
		/\b(saison|stage).?\d/i.test(filename) ||
		/[a-z]\s?\-\s?(?!(?:19|20)\d\d\b)\d{2,4}\b/.test(filename) ||
		/\d{2,4}\s?\-\s?\d{2,4}\b/.test(filename)
		? 'tv'
		: 'movie';
};

/** Whether a name numbers an episode or a season, as "One Piece - 890" does. */
export const namesEpisodes = (filename: string): boolean =>
	/(season|episode)s?.?\d/i.test(filename) ||
	/[se]\d\d/i.test(filename) ||
	/\b(saison|stage).?\d/i.test(filename) ||
	/[a-z]\s?\-\s?(?!(?:19|20)\d\d\b)\d{2,4}\b/.test(filename) ||
	/\d{2,4}\s?\-\s?\d{2,4}\b/.test(filename);

export const getTypeByNameAndFileCount = (filename: string): 'tv' | 'movie' =>
	namesEpisodes(filename) || /\b(tv|complete)/i.test(filename) ? 'tv' : 'movie';
