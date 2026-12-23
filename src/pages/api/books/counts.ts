import { bookCounts } from '@/services/books/counts';
import { NextApiRequest, NextApiResponse } from 'next';

/** GET: books listed and held per service, for the Books page before a search. Open to guests. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		res.setHeader('Allow', 'GET');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	const counts = await bookCounts();
	if (!counts) return res.status(503).json({ error: 'Counts are unavailable right now' });
	res.setHeader('Cache-Control', 'public, max-age=600');
	return res.status(200).json(counts);
}
