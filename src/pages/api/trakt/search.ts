import { sharedAnswer } from '@/services/sharedAnswers';
import axios from 'axios';
import { createHash } from 'crypto';
import { NextApiRequest, NextApiResponse } from 'next';

/** Trakt took half a second a search; its catalogue moves by the day. */
const SEARCH_KEPT_SECONDS = 60 * 60;
const TRAKT_API_URL = 'https://api.trakt.tv';
const TRAKT_CLIENT_ID = '8a7455d06804b07fa25e27454706c6f2107b6fe5ed2ad805eff3b456a17e79f0';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		return res.status(405).json({ error: 'Method not allowed' });
	}

	const { query, types } = req.query;

	if (!query || typeof query !== 'string') {
		return res.status(400).json({ error: 'Missing query parameter' });
	}

	const typeParam = typeof types === 'string' ? types : 'movie,show';

	try {
		const url = `${TRAKT_API_URL}/search/${typeParam}?query=${encodeURIComponent(query)}`;
		const results = await sharedAnswer(
			`trakt:search:v1:${createHash('sha1').update(url).digest('hex')}`,
			SEARCH_KEPT_SECONDS,
			async () =>
				(
					await axios.get(url, {
						signal: AbortSignal.timeout(10_000),
						headers: {
							'Content-Type': 'application/json',
							'trakt-api-version': '2',
							'trakt-api-key': TRAKT_CLIENT_ID,
						},
					})
				).data
		);

		res.status(200).json(results);
	} catch (error: any) {
		console.error('Error proxying Trakt search:', error.message);
		res.status(error.response?.status || 500).json({ error: 'Failed to fetch search results' });
	}
}
