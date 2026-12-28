import { getMetadataCache } from '@/services/metadataCache';

/** A title's TMDB id, or undefined when TMDB has none or does not answer. */
export async function tmdbIdOf(imdbId: string, isShow: boolean): Promise<number | undefined> {
	try {
		const found = await getMetadataCache().searchTmdbByImdb(imdbId);
		const id = (isShow ? found?.tv_results : found?.movie_results)?.[0]?.id;
		return Number.isInteger(id) ? id : undefined;
	} catch (error) {
		console.warn('TMDB id lookup failed for HTTP streams:', { imdbId, error });
		return undefined;
	}
}
