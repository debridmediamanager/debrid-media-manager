import { getMetadataCache } from '@/services/metadataCache';
import { repository as db } from '@/services/repository';
import { NextApiHandler } from 'next';

/** Recently updated titles, as `movie:tt…` / `tv:tt…`. Never lists adult titles. */
const handler: NextApiHandler = async (req, res) => {
	// The repository leaves out what IMDb calls adult; TMDB also knows softcore.
	const keys = Array.from(new Set(await db.getRecentlyUpdatedContent()));
	const idOf = (key: string) => key.split(':')[1];
	const allowed = await getMetadataCache().idsTmdbDoesNotCallAdult([...new Set(keys.map(idOf))]);

	res.status(200).json(keys.filter((key) => allowed.has(idOf(key))));
};

export default handler;
