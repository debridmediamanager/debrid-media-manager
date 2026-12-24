import { repository as db } from '@/services/repository';
import { TraktMediaItem, getMediaData } from '@/services/trakt';
import { NextApiRequest, NextApiResponse } from 'next';

type Category = {
	name: string;
	items: [string, string][];
};

// Movie endpoints organized by category
const movieEndpoints: Category[] = [
	{
		name: 'Box Office',
		items: [['Box Office', 'movies/boxoffice']],
	},
	{
		name: 'Popular & Trending',
		items: [
			['Popular', 'movies/popular'],
			['Trending', 'movies/trending'],
		],
	},
	{
		name: 'Most Played',
		items: [
			['Most Played Today', 'movies/played/daily'],
			['Most Played This Month', 'movies/played/monthly'],
			['Most Played All Time', 'movies/played/all'],
		],
	},
	{
		name: 'Most Watched',
		items: [
			['Most Watched Today', 'movies/watched/daily'],
			['Most Watched This Month', 'movies/watched/monthly'],
			['Most Watched All Time', 'movies/watched/all'],
		],
	},
	{
		name: 'Most Favorited',
		items: [
			['Most Favorited Today', 'movies/favorited/daily'],
			['Most Favorited This Month', 'movies/favorited/monthly'],
			['Most Favorited All Time', 'movies/favorited/all'],
		],
	},
	{
		name: 'Anticipated',
		items: [['Most Anticipated', 'movies/anticipated']],
	},
];

// Show endpoints organized by category
const showEndpoints: Category[] = [
	{
		name: 'Popular & Trending',
		items: [
			['Popular', 'shows/popular'],
			['Trending', 'shows/trending'],
		],
	},
	{
		name: 'Most Played',
		items: [
			['Most Played Today', 'shows/played/daily'],
			['Most Played This Month', 'shows/played/monthly'],
			['Most Played All Time', 'shows/played/all'],
		],
	},
	{
		name: 'Most Watched',
		items: [
			['Most Watched Today', 'shows/watched/daily'],
			['Most Watched This Month', 'shows/watched/monthly'],
			['Most Watched All Time', 'shows/watched/all'],
		],
	},
	{
		name: 'Most Favorited',
		items: [
			['Most Favorited Today', 'shows/favorited/daily'],
			['Most Favorited This Month', 'shows/favorited/monthly'],
			['Most Favorited All Time', 'shows/favorited/all'],
		],
	},
	{
		name: 'Anticipated',
		items: [['Most Anticipated', 'shows/anticipated']],
	},
];

type TraktBrowseResponseCache = {
	lastUpdated: number;
	results: TraktMediaItem[];
};

const responseCache: Record<string, TraktBrowseResponseCache> = {};
const traktClientID = process.env.TRAKT_CLIENT_ID;

/** One of Trakt's lists, from this process, the database or Trakt; null when none could be had. */
async function traktList(endpoint: string): Promise<TraktMediaItem[] | null> {
	const held = responseCache[endpoint];
	if (held?.results.length && held.lastUpdated > Date.now() - 1000 * 60 * 10) return held.results;
	try {
		// `full:` key namespace: extended=full payloads carry release
		// dates that the older cache entries lack. Bumping the key forces
		// a fresh fetch instead of waiting out the 48h cache TTL.
		let results = await db.getSearchResults<TraktMediaItem[]>(`trakt:full:${endpoint}`);
		if (!results?.length) {
			results = await getMediaData(traktClientID!, endpoint);
			await db.saveSearchResults(`trakt:full:${endpoint}`, results);
		}
		responseCache[endpoint] = { lastUpdated: Date.now(), results };
		return results;
	} catch (error: any) {
		console.error(`Error fetching ${endpoint}:`, error);
		return null;
	}
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	const { browse } = req.query;

	if (!browse || typeof browse !== 'string') {
		return res.status(400).json({ error: 'Browse parameter is required' });
	}

	let mediaType = browse.toLowerCase().startsWith('shows') ? 'show' : 'movie';
	const categories: { name: string; results: Record<string, TraktMediaItem[]> }[] = [];

	try {
		const endpoints = mediaType === 'movie' ? movieEndpoints : showEndpoints;

		// read together: one after another, eleven lists took 0.3 s from the cache alone
		const lists = new Map(
			await Promise.all(
				endpoints
					.flatMap((category) => category.items)
					.map(async ([, endpoint]) => [endpoint, await traktList(endpoint)] as const)
			)
		);
		for (const category of endpoints) {
			const results: Record<string, TraktMediaItem[]> = {};
			for (const [key, endpoint] of category.items) {
				const list = lists.get(endpoint);
				if (list) results[key] = list;
			}
			if (Object.keys(results).length > 0) categories.push({ name: category.name, results });
		}

		res.status(200).json({
			mediaType,
			categories,
		});
	} catch (error) {
		console.error('Error in trakt info handler:', error);
		res.status(500).json({ error: 'Failed to fetch trakt information' });
	}
}
