type TmdbSize = 'w342' | 'w500' | 'w780' | 'w1280';

const TMDB_IMAGE = /^(https:\/\/image\.tmdb\.org\/t\/p\/)(original|w\d+)(\/[^/]+)$/;

/**
 * The same TMDB image at a size made for where it is drawn. The APIs hand out
 * `original` posters: on Dune's page one took 24 MB of memory once decoded, 2000 x 3000
 * pixels for a box 200 wide (2026-12-24). A crop (`w1920_and_h800_multi_faces`) and any
 * other host's URL come back as they are, and so does an image already smaller.
 */
export function tmdbImageAt(url: string, size: TmdbSize): string {
	const [, base, current, path] = url.match(TMDB_IMAGE) ?? [];
	if (!base) return url;
	if (current !== 'original' && Number(current.slice(1)) <= Number(size.slice(1))) return url;
	return `${base}${size}${path}`;
}
