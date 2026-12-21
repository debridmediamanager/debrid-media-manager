import { resolveStreamTarget } from '@/services/anime/stremioAnime';
import { recordCastUse } from '@/services/castTelemetry';
import { checkPremiumizeCache } from '@/services/premiumize';
import { withRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import { sendStreamError, sendStreamFailure } from '@/utils/castAddonResponses';
import { biggestOtherStreams } from '@/utils/castOtherStreams';
import { effectiveOtherStreamsLimit } from '@/utils/castOtherStreamsLimit';
import { premiumizeReleasesWithoutVideo } from '@/utils/premiumizeNoVideo';
import {
	audioLanguages,
	extractStreamMetadata,
	formatStremioStreamTitle,
	generateStreamName,
} from '@/utils/streamMetadata';
import { releaseBingeGroup } from '@/utils/stremioBingeGroup';
import { NextApiRequest, NextApiResponse } from 'next';

// lists all available streams for a movie or show (Premiumize version)
async function handler(req: NextApiRequest, res: NextApiResponse) {
	res.setHeader('access-control-allow-origin', '*');

	const { userid, mediaType, imdbid } = req.query;

	if (typeof userid !== 'string' || typeof imdbid !== 'string' || typeof mediaType !== 'string') {
		res.status(400).json({
			status: 'error',
			errorMessage: 'Invalid "userid", "imdbid" or "mediaType" query parameter',
		});
		return;
	}

	if (req.method === 'OPTIONS') {
		return res.status(200).end();
	}

	let profile;
	try {
		profile = await db.getPremiumizeCastProfile(userid);
	} catch (error) {
		sendStreamError(res, 'pm', error);
		return;
	}
	if (!profile) {
		// An install whose profile is gone: say so on the stream list, where
		// the member is looking, instead of a 500 on every title they open.
		sendStreamFailure(res, 'pm', 'not-connected');
		return;
	}
	recordCastUse('pm', userid, req.headers['user-agent']);

	const imdbidStr = imdbid.replace(/\.json$/, '');
	// An anime id (`kitsu:46474:5`) resolves to the AniDB key its casts are
	// filed under; an IMDb id keeps its own.
	const target = await resolveStreamTarget(imdbidStr, mediaType, process.env.DMM_ORIGIN);
	if (!target) {
		res.status(200).json({ streams: [], cacheMaxAge: 0 });
		return;
	}
	const { castKey, typeSlug, externalUrl } = target;

	const streams: any[] = [];

	if (!profile.hideCastOption) {
		streams.push({
			name: 'DMM Cast PM ✨',
			title: 'Cast a file inside a torrent',
			externalUrl,
			behaviorHints: { bingeGroup: `dmm-pm:${imdbidStr}:cast` },
		});
	}

	try {
		const maxSize = typeSlug === 'movie' ? profile.movieMaxSize : profile.episodeMaxSize;
		// Above 5 only while the sponsorship that saved it is still active.
		const otherStreamsLimit = await effectiveOtherStreamsLimit(
			'pm',
			userid,
			profile.otherStreamsLimit
		);

		const [userCastItems, otherItems, troveCandidates] = await Promise.all([
			db.getPremiumizeUserCastStreams(castKey, userid, 5),
			db.getPremiumizeOtherStreams(
				castKey,
				userid,
				otherStreamsLimit,
				maxSize > 0 ? maxSize : undefined,
				profile.hide4k
			),
			// The scraped pool behind the DMM detail page: every release for the
			// title, offered once Premiumize confirms the hash is cached. This is
			// the same probe the page runs to paint its green tokens.
			target.trove(maxSize > 0 ? maxSize : undefined, profile.hide4k),
		]);

		// Premiumize is the one provider that can answer "will this actually
		// play?" before offering it: `cache/check` is free, non-destructive and
		// batched, so a hash that has fallen out of the cache is dropped here
		// rather than handed over as a stream that errors on click.
		const candidates = [...userCastItems, ...otherItems];
		const offeredHashes = new Set(candidates.map((item) => item.hash.toLowerCase()));
		const troveCandidatesToProbe = troveCandidates.filter(
			(item) => !offeredHashes.has(item.hash.toLowerCase())
		);
		const uniqueHashes = Array.from(
			new Set([
				...candidates.map((item) => item.hash),
				...troveCandidatesToProbe.map((i) => i.hash),
			])
		);
		const cached = new Set<string>();
		/** Cached hashes Premiumize did not mark `transcoded`, lowercased. */
		const untranscoded = new Set<string>();
		let cacheProbeFailed = false;
		if (uniqueHashes.length > 0) {
			try {
				const results = await checkPremiumizeCache(profile.apiKey, uniqueHashes);
				for (const result of results) {
					if (result.cached) cached.add(result.hash.toLowerCase());
					if (result.cached && result.transcoded === false) {
						untranscoded.add(result.hash.toLowerCase());
					}
				}
			} catch (error) {
				// A failed probe must not empty the list - fall back to offering
				// every *cast* and let play report the truth. Trove releases get no
				// such pass: nobody chose them, so an unverified one is noise, not
				// a fallback.
				cacheProbeFailed = true;
				console.error(
					'[Stremio-PM Stream] Cache probe failed, offering casts unfiltered:',
					error instanceof Error ? error.message : 'Unknown error'
				);
				uniqueHashes.forEach((hash) => cached.add(hash.toLowerCase()));
			}
		}

		// A cached release can still hold only a disc image or an archive. The
		// member's own casts point at a video they picked, so only the shared
		// and scraped releases are checked.
		const noVideo = await premiumizeReleasesWithoutVideo(
			profile.apiKey,
			[...otherItems, ...troveCandidatesToProbe]
				.map((item) => item.hash)
				.filter((hash) => untranscoded.has(hash.toLowerCase()))
		);
		const isPlayable = (hash: string) => cached.has(hash.toLowerCase());
		const isOffered = (hash: string) => isPlayable(hash) && !noVideo.has(hash.toLowerCase());
		const playableUserItems = userCastItems.filter((item) => isPlayable(item.hash));
		const playableOtherItems = otherItems.filter((item) => isOffered(item.hash));
		const playableTrove = cacheProbeFailed
			? []
			: troveCandidatesToProbe.filter((item) => isOffered(item.hash));

		const snapshots = await db.getSnapshotsByHashes(uniqueHashes);
		const snapshotMap = new Map(snapshots.map((s) => [s.hash, s]));

		console.log('[Stremio-PM Stream] Stream stats:', {
			totalStreams: playableUserItems.length + playableOtherItems.length,
			troveStreams: playableTrove.length,
			droppedUncached:
				candidates.length - (playableUserItems.length + playableOtherItems.length),
			droppedNoVideo: noVideo.size,
			uniqueHashes: uniqueHashes.length,
			snapshotsFound: snapshots.length,
		});

		const push = (
			item: (typeof playableUserItems)[number],
			isOwn: boolean,
			bingeGroup: string | undefined
		) => {
			const snapshot = snapshotMap.get(item.hash);
			const metadata = snapshot ? extractStreamMetadata(snapshot.payload) : null;
			streams.push({
				name: generateStreamName(item.size, metadata),
				title: formatStremioStreamTitle(
					item.filename ?? 'Unknown Title',
					item.size,
					metadata,
					isOwn,
					'PM'
				),
				url: `${process.env.DMM_ORIGIN}/api/stremio-pm/${userid}/play/${item.hash}?file=${encodeURIComponent(item.path ?? item.filename ?? '')}`,
				behaviorHints: { bingeGroup, audioLanguages: audioLanguages(metadata) },
			} as any);
		};

		for (const item of playableUserItems) {
			push(item, true, releaseBingeGroup('dmm-pm', item.hash));
		}
		// No `?file=` for a scraped release: the play route resolves the release
		// and picks the feature file, exactly as it does for a cast row without a
		// stored path.
		const pushTrove = (item: (typeof playableTrove)[number]) => {
			const snapshot = snapshotMap.get(item.hash);
			const metadata = snapshot ? extractStreamMetadata(snapshot.payload) : null;
			streams.push({
				name: generateStreamName(item.sizeMb, metadata),
				title: formatStremioStreamTitle(item.title, item.sizeMb, metadata, false, 'PM'),
				url: `${process.env.DMM_ORIGIN}/api/stremio-pm/${userid}/play/${item.hash}`,
				behaviorHints: {
					bingeGroup: releaseBingeGroup('dmm-pm', item.hash),
					audioLanguages: audioLanguages(metadata),
				},
			} as any);
		};
		for (const pick of biggestOtherStreams(
			playableOtherItems,
			playableTrove,
			otherStreamsLimit
		)) {
			if (pick.cast) push(pick.cast, false, releaseBingeGroup('dmm-pm', pick.cast.hash));
			else pushTrove(pick.trove);
		}

		res.status(200).json({ streams, cacheMaxAge: 0 });
	} catch (error) {
		sendStreamError(res, 'pm', error);
		return;
	}
}

export default withRateLimit(handler);
