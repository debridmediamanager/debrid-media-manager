import { BlocklistUnavailableError, searchAudioBooks } from '@/services/books/audiobooks';
import { MAX_SEARCH_PAGE, searchBooks } from '@/services/books/catalog';
import { parseDoi } from '@/services/books/doi';
import { RATE_LIMIT_CONFIGS } from '@/services/rateLimit/configs';
import { checkRateLimitFor } from '@/services/rateLimit/withRateLimit';
import { requireSponsor } from '@/utils/requireSponsor';
import { NextApiRequest, NextApiResponse } from 'next';

/**
 * GET ?q=&page=[&kind=audio] — the books catalog, for sponsors. See services/books/catalog;
 * `kind=audio` searches the audiobooks instead (services/books/audiobooks).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		res.setHeader('Allow', 'GET');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	const sponsor = await requireSponsor(req, res);
	if (!sponsor) return;
	if (
		!(await checkRateLimitFor(
			`sponsor:${sponsor.shortId}`,
			RATE_LIMIT_CONFIGS.booksSearch,
			res
		))
	) {
		return res.status(429).json({ error: 'Too many searches, wait a minute' });
	}
	const raw = typeof req.query.q === 'string' ? req.query.q.trim() : '';
	const q = raw.length > 200 && parseDoi(raw) ? raw : raw.slice(0, 200);
	const page = Math.min(
		Math.max(parseInt(String(req.query.page ?? '0'), 10) || 0, 0),
		MAX_SEARCH_PAGE
	);
	let found;
	try {
		found =
			req.query.kind === 'audio'
				? await searchAudioBooks(q, page)
				: await searchBooks(q, page);
	} catch (error) {
		if (error instanceof BlocklistUnavailableError) {
			return res.status(503).json({ error: 'Search is unavailable right now, try again' });
		}
		throw error;
	}
	if (!found) {
		return res.status(400).json({ error: 'Search for a word of three letters or more' });
	}
	return res.status(200).json(found);
}
