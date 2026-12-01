import { repository as db } from '@/services/repository';
import { isShowTitleType } from '@/utils/imdbTitleTypes';

/**
 * Whether a library cast files its title as a show, from the IMDb title type.
 *
 * A library cast is handed only an imdb id, and the file names alone cannot say
 * whether `Name 6.mp4` is episode 6 or a film: a show's files with an episode
 * number and no season are cast as season 1, a movie's never. A title missing
 * from the IMDb dump, or a lookup that fails, keeps the old reading - only a
 * stated season and episode make an episode.
 */
export async function castsAsShow(imdbId: string): Promise<boolean> {
	try {
		return isShowTitleType(await db.getImdbTitleType(imdbId));
	} catch {
		return false;
	}
}
