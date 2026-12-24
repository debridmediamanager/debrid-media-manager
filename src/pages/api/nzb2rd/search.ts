import type { UsenetResult } from '@/services/nzb2rd';
import { isValidImdbId, loadIndexers, searchUsenet } from '@/services/nzb2rd';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import { withoutBlockedReleases } from '@/services/takedown/blocklist';
import { resolveTvdbId } from '@/services/tvdbLookup';
import { recordCopies } from '@/services/usenetCopies';
import { sealResults } from '@/services/usenetReleaseIds';
import { validateOwnPageRequest } from '@/utils/ownPageRequest';
import type { NextApiRequest, NextApiResponse } from 'next';

/** What the browser gets: nothing under a copyright notice, and no indexer's own ids. */
const forBrowser = async (results: UsenetResult[]) =>
	sealResults(await withoutBlockedReleases(results));

const sameRelease = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * The indexers' results plus the Easynews releases visitors sent to zurg for this
 * title (`stored`, see /api/easynews/send), minus any an indexer already lists under
 * the same name.
 */
function withEasynews(results: UsenetResult[], stored: UsenetResult[]): UsenetResult[] {
	if (stored.length === 0) return results;
	const listed = new Set(results.map((r) => sameRelease(r.title)));
	return [...results, ...stored.filter((r) => !listed.has(sameRelease(r.title)))];
}

// Usenet results for one movie or show season, merged across every configured
// indexer. The server-side hop exists to keep the indexer API keys out of the
// browser — see the note in services/nzb2rd.
//
// Results are cached in the DB for a week (see NZB_SEARCH_TTL_MS). Each indexer
// meters API calls against one shared account and this runs on every media page
// of a public site, so an HTTP cache hint is not enough on its own: an edge miss
// would still spend a call. The DB cache is shared by all four swarm instances
// and survives restarts and cache purges — which matters more with two indexers,
// since a season miss now costs 8 calls (2 indexers x 1 episode + 3 pack queries)
// rather than 4.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	// The Usenet tab's own search. Tools use Newznab, which needs a sponsorship.
	if (!validateOwnPageRequest(req, res)) return;

	const { imdbId, seasonNum, title } = req.query;
	if (!isValidImdbId(imdbId)) {
		return res.status(400).json({ error: 'imdbId is required (format: tt1234567)' });
	}

	let season: number | undefined;
	if (seasonNum !== undefined && seasonNum !== '') {
		const parsed = parseInt(Array.isArray(seasonNum) ? seasonNum[0] : seasonNum, 10);
		if (!Number.isInteger(parsed) || parsed < 0) {
			return res.status(400).json({ error: 'seasonNum must be a non-negative integer' });
		}
		season = parsed;
	}

	if ((await loadIndexers()).length === 0) {
		return res.status(503).json({ error: 'Usenet indexer is not configured' });
	}

	// A stale entry is still worth holding on to: if the indexer then fails, week-
	// old results beat an error page, and cost nothing.
	const cached = await db.getCachedNzbSearch(imdbId, season).catch((error) => {
		console.error('Usenet search cache read failed (continuing):', error);
		return null;
	});

	// Only used to find season packs by name; bounded so it cannot be abused as a
	// free-text passthrough to the indexer.
	const showTitle =
		typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : undefined;

	if (cached?.isFresh) {
		res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=1800');
		return res.status(200).json({
			results: await forBrowser(
				withEasynews(cached.results, await db.getEasynewsNzbs(imdbId, season))
			),
			cached: true,
		});
	}

	// Keyed on TVDB for shows, since that is what the indexer matches TV releases
	// against — see buildSearchUrl. Resolved here rather than taken from the
	// browser, and free in practice: the show page has already warmed the same
	// MDBList lookup through /api/info/show.
	const tvdbId = season === undefined ? undefined : await resolveTvdbId(imdbId);

	try {
		const results = await searchUsenet({
			imdbId,
			seasonNum: season,
			title: showTitle,
			tvdbId,
		});
		// An Easynews release joins the indexer postings of its name as their copy,
		// and they as its, even where the list below leaves it out for that name.
		const easynews = await db.getEasynewsNzbs(imdbId, season);
		await Promise.all([
			db.setCachedNzbSearch(imdbId, season, results),
			recordCopies([...results, ...easynews]),
		]);
		res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=1800');
		return res.status(200).json({
			results: await forBrowser(withEasynews(results, easynews)),
			cached: false,
		});
	} catch (error) {
		console.error('Usenet search failed:', error);
		if (cached) {
			// Serve what we have rather than breaking the section.
			return res.status(200).json({
				results: await forBrowser(
					withEasynews(cached.results, await db.getEasynewsNzbs(imdbId, season))
				),
				cached: true,
				stale: true,
			});
		}
		return res.status(502).json({ error: 'Usenet indexer unreachable' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
