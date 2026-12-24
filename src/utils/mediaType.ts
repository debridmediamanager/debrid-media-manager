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

export const getTypeByNameAndFileCount = (filename: string): 'tv' | 'movie' => {
	if (
		/(season|episode)s?.?\d/i.test(filename) ||
		/[se]\d\d/i.test(filename) ||
		/\b(tv|complete)/i.test(filename) ||
		/\b(saison|stage).?\d/i.test(filename) ||
		/[a-z]\s?\-\s?(?!(?:19|20)\d\d\b)\d{2,4}\b/.test(filename) ||
		/\d{2,4}\s?\-\s?\d{2,4}\b/.test(filename)
	) {
		return 'tv';
	}
	return 'movie';
};

/**
 * Whether a name states a season or an episode outright, as "One Piece - 890" does.
 * Stricter than the guesses above, which take "Apollo-13", "Catch-22" and
 * "Dune Complete UHD BluRay" for shows.
 */
export const namesEpisodes = (filename: string): boolean =>
	/(?:^|[^\p{L}\p{N}])(?:s\d\d|saison[ ._]?\d+|stage[ ._]?\d+)(?!\p{N})/iu.test(filename) ||
	/[\s_]-[\s_](?!(?:19|20)\d\d(?!\d)|(?:480|576|720|1080|2160)(?!\d))\d{2,4}(?:v\d)?(?![\p{L}\p{N}]|[ ._-]?bits?(?!\p{L}))/iu.test(
		filename
	);
