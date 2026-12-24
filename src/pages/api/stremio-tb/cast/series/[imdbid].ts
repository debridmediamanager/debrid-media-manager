import { repository as db } from '@/services/repository';
import { getTorBoxStreamUrlKeepTorrent, readyTorBoxTorrent } from '@/utils/getTorBoxStreamUrl';
import { readProviderKey } from '@/utils/providerKeyHeader';
import { generateTorBoxUserId, logTorBoxCastError } from '@/utils/torboxCastApiHelpers';
import { NextApiRequest, NextApiResponse } from 'next';

/** Links asked of TorBox together: a season's one by one took 8 s, and up to a minute. */
const FILES_AT_ONCE = 4;
/** Of a pack too long for TorBox's 80 links a minute, four links start this often: past the 80,
 * `torbox.ts` fails a link rather than wait longer than 5 s. */
const PACED_FILES = 60;
const PACED_MS = 3_200;

// SERIES cast: gets stream URLs for multiple episodes from TorBox and saves them to the database
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	res.setHeader('access-control-allow-origin', '*');

	const { imdbid, hash, fileIds } = req.query;
	const apiKey = readProviderKey(req, ['apiKey']);
	if (!apiKey || !hash || !fileIds) {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Missing "apiKey", "hash", or "fileIds" query parameter',
		});
		return;
	}
	if (typeof imdbid !== 'string' || typeof hash !== 'string') {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Invalid "apiKey" or "hash" query parameter',
		});
		return;
	}

	const fileIdArray = Array.isArray(fileIds) ? fileIds : [fileIds];

	try {
		const userid = await generateTorBoxUserId(apiKey);
		// one lookup for the season; a failed one is asked once more, then by the next files
		let torrent: ReturnType<typeof readyTorBoxTorrent> | undefined;
		const lookUp = () => {
			if (!torrent) {
				const asked = readyTorBoxTorrent(apiKey, hash)?.catch(() =>
					readyTorBoxTorrent(apiKey, hash)
				);
				torrent = asked;
				asked?.catch(() => {
					if (torrent === asked) torrent = undefined;
				});
			}
			return torrent;
		};

		/** One file's save, or what to call the file where it has no link to save. */
		const linkFile = async (fileIdStr: string): Promise<string | (() => Promise<unknown>)> => {
			const fileId = parseInt(fileIdStr, 10);
			if (isNaN(fileId)) return `Invalid fileId: ${fileIdStr}`;

			try {
				const [streamUrl, seasonNumber, episodeNumber, fileSize, torrentId, , filename] =
					await getTorBoxStreamUrlKeepTorrent(apiKey, hash, fileId, 'series', lookUp());

				// The bare imdb id is the movie key and TorBoxCast is unique on
				// (imdbId, userId, hash), so an unparsed episode overwrites
				// whatever this torrent cast before it.
				if (streamUrl && (seasonNumber < 0 || episodeNumber < 0)) {
					return `File ${fileId} (no episode number in filename)`;
				}

				if (!streamUrl) return `File ${fileId}`;
				const episodeImdbId = `${imdbid}:${seasonNumber}:${episodeNumber}`;

				return () =>
					db.saveTorBoxCast(
						episodeImdbId,
						userid,
						hash,
						filename, // url field stores the filename for display
						streamUrl, // link field stores the actual stream URL
						fileSize,
						torrentId,
						fileId
					);
			} catch (e) {
				logTorBoxCastError(`cast file ${fileId}`, e);
				return `File ${fileId}`;
			}
		};

		const errorEpisodes: string[] = [];
		for (let start = 0; start < fileIdArray.length; start += FILES_AT_ONCE) {
			const batch = fileIdArray.slice(start, start + FILES_AT_ONCE);
			const last = start + FILES_AT_ONCE >= fileIdArray.length;
			const pace =
				fileIdArray.length > PACED_FILES && !last
					? new Promise((resolve) => setTimeout(resolve, PACED_MS))
					: null;
			// saved in order: two files of one episode share a row, and the later one keeps it
			for (const [at, linked] of (await Promise.all(batch.map(linkFile))).entries()) {
				if (typeof linked === 'string') {
					errorEpisodes.push(linked);
					continue;
				}
				try {
					await linked();
				} catch (e) {
					logTorBoxCastError(`cast file ${batch[at]}`, e);
					errorEpisodes.push(`File ${parseInt(batch[at], 10)}`);
				}
			}
			await pace;
		}

		res.status(200).json({
			status: errorEpisodes.length === 0 ? 'success' : 'partial',
			errorEpisodes,
		});
	} catch (e) {
		logTorBoxCastError('series cast', e);
		res.status(500).json({
			status: 'error',
			errorMessage: 'Failed to cast series',
		});
	}
}
