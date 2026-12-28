import {
	flattenAndRemoveDuplicates,
	sortByFileSize,
	type ScrapeSearchResult,
} from '@/services/mediasearch';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import {
	cleanMovieResultsInBackground,
	firstSeenDates,
	withoutTrashedResults,
} from '@/services/scrapedVerdicts/job';
import { enrichFromAioStreamsInBackground } from '@/utils/aioStreamsEnrich';
import { checkCanary, respondAsNeverScraped } from '@/utils/canaryGuard';
import type { DebridioTarget } from '@/utils/debridioBackfill';
import {
	backfillFromDebridioNow,
	refreshDebridioAvailabilityInBackground,
} from '@/utils/debridioBackfill';
import { byNewest } from '@/utils/firstSeen';
import { validateProblemToken } from '@/utils/problemToken';
import { NextApiHandler } from 'next';

/** How many of the newest releases `sort=newest` answers with. */
const NEWEST_RESULTS = 100;
/** How many it reads to find them, as size and trust settings drop some. */
const NEWEST_READ = 500;

// returns scraped results or marks the imdb id as requested
const handler: NextApiHandler = async (req, res) => {
	const { imdbId, dmmProblemKey, solution, onlyTrusted, maxSize, page, sort } = req.query;

	if (
		!dmmProblemKey ||
		!(typeof dmmProblemKey === 'string') ||
		!solution ||
		!(typeof solution === 'string')
	) {
		res.status(403).json({ errorMessage: 'Authentication not provided' });
		return;
	} else if (!validateProblemToken(dmmProblemKey, solution)) {
		res.status(403).json({ errorMessage: 'Authentication error' });
		return;
	}

	if (!imdbId || !(typeof imdbId === 'string')) {
		res.status(400).json({ errorMessage: 'Missing "imdbId" query parameter' });
		return;
	}

	// Impossible titles: no browser session can produce these ids, so a hit is
	// proof of enumeration rather than a signal to weigh. Answer exactly as a
	// never-scraped title does and, crucially, do not queue a scrape for it.
	if (await checkCanary(req, imdbId)) {
		respondAsNeverScraped(res);
		return;
	}

	try {
		const maxSizeInGB = maxSize ? parseInt(maxSize.toString()) : 0;
		const pageNum = page ? parseInt(page.toString()) : 0;
		const dates = await firstSeenDates(imdbId.trim());
		// Pages run biggest first, so the newest copies of a film in cinemas, small
		// as they are, can be pages away: they are asked for by hash instead.
		const isNewest = sort === 'newest';
		const hashes = isNewest
			? [...dates]
					.sort(([, a], [, b]) => b.getTime() - a.getTime())
					.slice(0, NEWEST_READ)
					.map(([hash]) => hash)
			: undefined;
		const withDates = (rows: ScrapeSearchResult[]) => {
			const dated = rows.map((row): ScrapeSearchResult & { firstSeen?: string } => {
				const at = dates.get(row.hash.toLowerCase());
				return at ? { ...row, firstSeen: at.toISOString() } : row;
			});
			return {
				results: isNewest ? byNewest(dated).slice(0, NEWEST_RESULTS) : dated,
				...(dates.size > 0 ? { dated: dates.size } : {}),
			};
		};
		const promises = [
			// A trusted release under its Russian title is this title's own, so the
			// page shows it. The untrusted read below keeps dropping them.
			db.getScrapedTrueResults<any[]>(
				`movie:${imdbId.toString().trim()}`,
				maxSizeInGB,
				pageNum,
				{ showCyrillicLed: true, hashes }
			),
		];
		if (onlyTrusted !== 'true') {
			promises.push(
				db.getScrapedResults<any[]>(
					`movie:${imdbId.toString().trim()}`,
					maxSizeInGB,
					pageNum,
					...(hashes ? [{ hashes }] : [])
				)
			);
		}
		const results = await Promise.all(promises);
		// should contain both results
		let searchResults = [...(results[0] || []), ...(results[1] || [])];

		// An empty page only means "never scraped" when nothing narrowed the query.
		// Later pages run out by design, and maxSize/onlyTrusted can filter a
		// well-scraped title down to nothing - neither should queue a scrape.
		const isUnfilteredFirstPage =
			!isNewest && pageNum === 0 && maxSizeInGB === 0 && onlyTrusted !== 'true';

		const trimmedImdbId = imdbId.toString().trim();
		const debridioTarget = {
			imdbId: trimmedImdbId,
			key: `movie:${trimmedImdbId}`,
			kind: 'movie',
		} satisfies DebridioTarget;
		// Comet, StremThru, MediaFusion and the rest, through AIOStreams; once a
		// day per page, in the background, merged into the page for next time.
		enrichFromAioStreamsInBackground(debridioTarget);

		if (searchResults.length === 0 && isUnfilteredFirstPage) {
			// Debridio answers in about a second what the heavy scrapers queue
			// for minutes, so a first view fills the table on this very request.
			// An empty result (disabled, already in flight, unknown title) falls
			// through to the request queue exactly as before.
			searchResults = await backfillFromDebridioNow(debridioTarget);
			if (searchResults.length > 0) {
				// The heavy scrapers still deepen coverage afterwards.
				await db.saveScrapedResults(`requested:${trimmedImdbId}`, []);
			} else {
				const isProcessing = await db.keyExists(`processing:${trimmedImdbId}`);
				if (isProcessing) {
					res.setHeader('status', 'processing').status(204).end();
					return;
				}

				await db.saveScrapedResults(`requested:${trimmedImdbId}`, []);
				res.setHeader('status', 'requested').status(204).end();
				return;
			}
		}

		try {
			// Get reported hashes to filter out
			const reportedHashes = await db.getReportedHashes(imdbId.toString().trim());

			// Filter out reported torrents before any processing
			const unreported = searchResults.filter((torrent) => {
				if (!torrent.hash) return true; // Keep torrents without hash (shouldn't happen, but safe fallback)
				const isReported = reportedHashes.includes(torrent.hash);
				return !isReported;
			});
			// Results judged not to be this movie, until the background pass
			// below has moved them off the page.
			const filteredResults = await withoutTrashedResults(trimmedImdbId, unreported);

			// Process the filtered results
			let processedResults = flattenAndRemoveDuplicates(filteredResults);
			processedResults = sortByFileSize(processedResults);
			// Keeps the debridio ⚡ availability markers for this title fresh
			// without holding the response; no-ops inside its TTL.
			void refreshDebridioAvailabilityInBackground(debridioTarget);
			// Judges whatever is new on this page so the next visit is clean.
			void cleanMovieResultsInBackground(trimmedImdbId);
			res.status(200).json(withDates(processedResults));
		} catch (error: any) {
			console.error(
				'Error filtering reported hashes:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			// If filtering fails, continue with unfiltered results
			let processedResults = flattenAndRemoveDuplicates(searchResults);
			processedResults = sortByFileSize(processedResults);
			res.status(200).json(withDates(processedResults));
		}
	} catch (error: any) {
		console.error(
			'Encountered a database issue:',
			error instanceof Error ? error.message : 'Unknown error'
		);
		res.status(500).json({ errorMessage: 'An internal error occurred' });
	}
};

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.torrents);
