import { getMagnetFiles, getMagnetStatusAd, isAdStatusReady } from '@/services/allDebrid';
import { castsAsShow } from '@/services/castTitleKind';
import { repository as db } from '@/services/repository';
import { sendAllDebridApiError } from '@/utils/allDebridApiError';
import { generateAllDebridUserId } from '@/utils/allDebridCastApiHelpers';
import { selectSortedVideos } from '@/utils/allDebridCastClientPipeline';
import { planLibraryCast } from '@/utils/castLibraryPlan';
import { typedTitleOrRefuse } from '@/utils/castTypedTitle';
import { readProviderKey } from '@/utils/providerKeyHeader';
import { getStremioDetailUrl } from '@/utils/stremioLinks';
import { NextApiRequest, NextApiResponse } from 'next';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	res.setHeader('access-control-allow-origin', '*');

	const { magnetIdPlusHash, imdbId: userProvidedImdbId } = req.query;
	const apiKey = readProviderKey(req, ['apiKey']);

	if (!apiKey) {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Missing or invalid AllDebrid API key',
		});
		return;
	}

	if (!magnetIdPlusHash || typeof magnetIdPlusHash !== 'string') {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Missing or invalid magnetId',
		});
		return;
	}

	const [magnetIdStr, hash] = magnetIdPlusHash.split(':');
	const magnetId = parseInt(magnetIdStr, 10);
	if (isNaN(magnetId)) {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Invalid magnet ID',
		});
		return;
	}

	try {
		const status = await getMagnetStatusAd(apiKey, magnetId);
		if (!status || !isAdStatusReady(status)) {
			res.status(400).json({
				status: 'error',
				errorMessage: 'Magnet is not ready',
			});
			return;
		}

		const filesResult = await getMagnetFiles(apiKey, [magnetId]);
		const magnetFiles = filesResult.magnets?.[0];
		if (!magnetFiles || magnetFiles.error || !magnetFiles.files) {
			res.status(400).json({
				status: 'error',
				errorMessage: 'Failed to get magnet files from AllDebrid',
			});
			return;
		}

		const videoFiles = selectSortedVideos(magnetFiles.files);
		if (videoFiles.length === 0) {
			res.status(400).json({
				status: 'error',
				errorMessage: 'No video files found in magnet',
			});
			return;
		}

		let userid: string;
		try {
			userid = await generateAllDebridUserId(apiKey);
		} catch (error) {
			sendAllDebridApiError(error, res);
			return;
		}

		const magnetHash = status.hash || hash;

		let imdbid = '';
		try {
			imdbid = (await db.getIMDBIdByHashAd(magnetHash)) || '';
		} catch (error) {
			console.error('Failed to retrieve IMDB ID from database:', error);
			res.status(500).json({
				status: 'error',
				errorMessage: 'Database error: Failed to retrieve IMDB ID from hash',
			});
			return;
		}

		if (!imdbid && userProvidedImdbId && typeof userProvidedImdbId === 'string') {
			if (!/^tt\d{7,}$/.test(userProvidedImdbId)) {
				res.status(400).json({
					status: 'error',
					errorMessage: 'Invalid IMDB ID format. Expected format: tt1234567',
				});
				return;
			}

			try {
				// the typed title becomes the release's title for everyone: check it first
				const typed = await typedTitleOrRefuse(
					res,
					userProvidedImdbId,
					magnetHash,
					[status.filename],
					videoFiles
				);
				if (!typed) return;
				// an id the library identified from the filename casts but is not filed under
				// the hash: it would come back as a page-add row agreeing with the identifier
				if (req.query.identified !== '1') {
					await db.saveIMDBIdMapping(magnetHash, typed);
				}
				imdbid = typed;
			} catch (error) {
				console.error('Failed to save IMDB ID mapping:', error);
				res.status(500).json({
					status: 'error',
					errorMessage: 'Database error: Failed to save IMDB ID mapping',
				});
				return;
			}
		}

		if (!imdbid) {
			res.status(200).json({
				status: 'need_imdb_id',
				torrentInfo: {
					title: status.filename,
					filename: status.filename,
					hash: magnetHash,
					files: videoFiles.map((f) => ({
						path: f.path,
						bytes: f.size,
					})),
				},
			});
			return;
		}

		// `fileIndex` is the position in `videoFiles`, which is the order the play
		// endpoint reconstructs, so it has to survive the planner's filtering.
		const plan = planLibraryCast(
			imdbid,
			videoFiles.map((file, index) => ({ file, index })),
			({ file }) => ({ filename: file.path, size: file.size }),
			await castsAsShow(imdbid)
		);

		for (const { file: entry, stremioKey } of plan) {
			const filename = entry.file.path.split('/').pop() || 'Unknown';
			const fileSize = Math.round(entry.file.size / 1024 / 1024);

			await db.saveAllDebridCast(
				stremioKey,
				userid,
				magnetHash,
				filename,
				entry.file.link,
				fileSize,
				magnetId,
				entry.index
			);
		}

		const season = plan[0]?.season != null ? String(plan[0].season) : '';
		const episode = plan[0]?.episode != null ? String(plan[0].episode) : '';

		let redirectUrl = getStremioDetailUrl(imdbid);
		let mediaType = 'movie';

		if (season && episode) {
			redirectUrl = getStremioDetailUrl(imdbid, { season, episode });
			mediaType = 'series';
		}

		res.status(200).json({
			status: 'success',
			redirectUrl,
			imdbId: imdbid,
			mediaType,
			season: season || undefined,
			episode: episode || undefined,
		});
	} catch (error) {
		sendAllDebridApiError(error, res);
	}
}
