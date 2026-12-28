export const cleanSearchQuery = (search: string): string => {
	return search
		.split(/[\s\(\)\[\]\{\}\+\\\^\|·\?,\/:;"!]/) // split the search query into an array of elements
		.filter((e) => e !== '') // filter out any empty elements
		.map((e) => e.toLowerCase()) // convert each element to lowercase
		.join(' ') // join the remaining elements with a single space
		.replace(/[áàäâ]/gi, 'a') // replace certain characters with their equivalent
		.replace(/[éèëê]/gi, 'e')
		.replace(/[íìïî]/gi, 'i')
		.replace(/[óòöô]/gi, 'o')
		.replace(/[úùüû]/gi, 'u')
		.replaceAll(':', ' ')
		.replace(/\s+/gi, ' ') // replace multiple spaces with a single space
		.trim();
};

export const liteCleanSearchQuery = (search: string): string => {
	return search
		.split(/[\s:;"',]/) // split the search query into an array of elements
		.filter((e) => e !== '') // filter out any empty elements
		.map((e) => e.toLowerCase()) // convert each element to lowercase
		.join(' ')
		.trim();
};

export const tokenizeString = (search: string): string[] => {
	return search
		.split(/[\s\(\)\[\]\{\}\+\\\^\|·\?,\/:;"!]/) // split the search query into an array of elements
		.filter((e) => e !== '') // filter out any empty elements
		.map((e) => e.toLowerCase());
};

// `4x4` is more often a car than an episode, so only a search that found nothing reads it as one.
const EPISODE_TAG =
	/[\s._([-](?:s\d{1,2}[\s._-]?e\d|s\d{1,2}(?![\p{L}\p{N}])|(?!4x4(?!\d))\d{1,2}x\d{1,2}(?![\p{L}\p{N}])|season[\s._-]?\d{1,2}[\s._,-]{0,3}ep(?:isode)?[\s._-]?\d)/iu;
const MAYBE_EPISODE = /[\s._([-](?:(?:season|episode)[\s._-]?\d|4x4(?!\d))/iu;
// No file system takes a longer name, and it bounds what the trimming can cost.
const LONGEST_NAME = 300;

const titleBefore = (name: string, tag: RegExp): string | null => {
	const at = name.slice(0, LONGEST_NAME).search(tag);
	const title = at < 0 ? '' : name.slice(0, at).replace(/[\s._([-]+$/, '');
	return /[\p{L}\p{N}]/u.test(title) ? title : null;
};

/** What stands before `S02E06`, `S02` or `2x06` in a name; null when it has none. */
export const titleBeforeEpisode = (name: string): string | null => titleBefore(name, EPISODE_TAG);

/**
 * The show of a title search that found nothing, which is what an episode in it causes: every
 * word is required. A bare `Season 2` counts here only, as "Open Season 2" is a film's title.
 */
export const showTitleOfQuery = (query: string): string | null =>
	titleBeforeEpisode(query) ?? titleBefore(query, MAYBE_EPISODE);
