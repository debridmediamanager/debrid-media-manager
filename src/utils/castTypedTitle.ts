import { biggestFileNames, REFUSAL_MESSAGES } from '@/services/database/releaseTitleCheck';
import { repository as db } from '@/services/repository';
import type { NextApiResponse } from 'next';

/**
 * The title a library cast is filed under when the member names it, checked the way a page's
 * availability report is (`misfiledReleases.titleToRecord`). A typed title becomes the
 * release's DMM title for every member and puts the cast in that title's shared list, so a
 * slip of the picker files it for everyone: an adult clip compilation cast from a TorBox
 * library as Shawshank (2026-11-29) was offered on Shawshank to every TorBox Cast user.
 *
 * Answers the title to use: the typed one, or the one the junk cleaner kept the release under
 * instead. On a refusal it answers 400 with the reason, so the member can pick again, and
 * returns null.
 */
export async function typedTitleOrRefuse(
	res: NextApiResponse,
	imdbId: string,
	hash: string,
	releaseNames: (string | null | undefined)[],
	files: { path: string; size: number }[]
): Promise<string | null> {
	const fileNames = biggestFileNames(
		files.map((file) => ({ path: file.path, bytes: file.size }))
	);
	// a provider that lists no release name still names its folder in the file paths
	const names = releaseNames.filter((name): name is string => !!name);
	const decision = await db.titleToRecord(
		imdbId,
		hash,
		names.length > 0 ? names : fileNames.slice(0, 1),
		fileNames
	);
	if ('refused' in decision) {
		res.status(400).json({
			status: 'error',
			errorMessage: `${REFUSAL_MESSAGES[decision.refused]}. Pick the title this release is.`,
		});
		return null;
	}
	return decision.imdbId;
}
