import { describe, expect, it } from 'vitest';
import LISTINGS from './__fixtures__/listings-2026-12-28.json';
import {
	isListedEverywhere,
	openableUrl,
	ownItems,
	seasonInTitle,
	toStreams,
	type ScrapedItem,
	type ScrapedLink,
} from './rules';

const real = (imdbId: keyof typeof LISTINGS.titles) => {
	const { items, ...facts } = LISTINGS.titles[imdbId];
	return {
		facts,
		items: items.map((item) => ({ ...item, siteUrl: 'https://site.example' })) as ScrapedItem[],
	};
};
const titlesOf = (items: ScrapedItem[]) => items.map((item) => item.title);

describe('ownItems on real listings', () => {
	it('drops the other titles a site files under Shawshank, and keeps its local name', () => {
		const { items, facts } = real('tt0111161');
		const kept = titlesOf(ownItems(items, facts));

		expect(titlesOf(items).filter((t) => t.startsWith('Shetland'))).toHaveLength(6);
		expect(kept.filter((t) => t.startsWith('Shetland'))).toEqual([]);
		expect(kept).toContain('Cadena perpetua');
		expect(kept).toHaveLength(items.length - 6);
	});

	it("drops a film's listings dated years off", () => {
		const { items, facts } = real('tt0468569');
		const kept = titlesOf(ownItems(items, facts));

		expect(titlesOf(items).some((t) => t.includes('(2026)'))).toBe(true);
		expect(kept.some((t) => t.includes('(2026)'))).toBe(false);
		expect(kept).toContain('The Dark Knight 2008 1080p BluRay x265-RARBG');
	});

	it.each(['tt0903747', 'tt13706018'] as const)('keeps every listing of the show %s', (id) => {
		const { items, facts } = real(id);
		expect(ownItems(items, facts)).toEqual(items);
	});

	it('drops an episode filed under a film even from a site with few listings', () => {
		const { items, facts } = real('tt0111161');
		const episode = { ...items[0], kind: 'episode', title: 'Shetland: 8x1', year: null };
		expect(ownItems([episode], facts)).toEqual([]);
		// A film a site calls a show is kept by its name
		const named = { ...items[0], kind: 'show', title: 'The Shawshank Redemption' };
		expect(ownItems([named], facts)).toEqual([named]);
	});

	it("drops a film filed under a show, and keeps the show's own season called a film", () => {
		const { items, facts } = real('tt0903747');
		const film = { ...items[0], kind: 'movie', year: 2017, title: 'The 13th Friday' };
		const season = { ...film, id: 0, title: 'breaking bad season 5 complete' };
		// One word in common is not the name
		const other = { ...film, id: 1, title: 'Breaking Dawn' };
		expect(ownItems([film, season, other], facts)).toEqual([season]);
	});

	it('keeps a few names of a title IMDb does not know, and none of a crowd', () => {
		const named = (names: string[]) =>
			names.map((title, id) => ({ ...real('tt0111161').items[0], id, siteId: 1, title }));
		expect(ownItems(named(['One', 'Two']), null)).toHaveLength(2);
		expect(ownItems(named(['One', 'Two', 'Three', 'Four']), null)).toEqual([]);
	});
});

describe('openableUrl', () => {
	const at = (url: string) => openableUrl(url, 'https://site.example/films/');

	it.each([
		['/watch/film.mp4', 'https://site.example/watch/film.mp4'],
		['//player.example/e/1', 'https://player.example/e/1'],
		['https://host.example/?0s99uz4zv1jjej40', 'https://host.example/?0s99uz4zv1jjej40'],
		[
			'https://host.example/?0s99uz4zv1jjej40/Film.1977.rar',
			'https://host.example/?0s99uz4zv1jjej40/Film.1977.rar',
		],
		['https://host.example/Film.1920x1080.mp4', 'https://host.example/Film.1920x1080.mp4'],
		[
			'https://player.example/?video_id=278&tmdb=1',
			'https://player.example/?video_id=278&tmdb=1',
		],
		[
			'https://host.example/file/ab12/Show.S23E01.mkv/tag/site',
			'https://host.example/file/ab12/Show.S23E01.mkv/tag/site',
		],
	])('opens %s', (raw, url) => expect(at(raw)).toBe(url));

	it.each([
		'javascript:alert(1)',
		'data:text/html,x',
		'magnet:?xt=urn:btih:abc',
		'https://user:pass@host.example/x',
		'https://localhost/x',
		'https://vid10.0',
		'/',
		'/?vr_set=1&vidon=2',
		'https://social.example/share.php?url=',
		'https://social.example/oauth/authorize?client_id=',
		'https://site.example/how-to-download-movies',
		'https://site.example/wp-content/uploads/How-to-Download-Guide.mp4',
		'https://site.example/category/720p-movies/',
		'https://ads.example/4/b3f2334dd3dc52a4724b1c23e3fa42a2',
		'https://ads.example/afu.php?zoneid=3420859',
		'https://host.example/free86184.html',
		'https://img.site.example/promo.mp4',
		'/300%D1%85600-ad.mp4',
		'/v1/banner337%D1%85280.mp4',
		'/static/videos/unavailable.mp4',
		`https://short.example/full?api=1&url=${Buffer.from('https://front.example/').toString('base64')}`,
	])('refuses %s', (raw) => expect(at(raw)).toBeNull());
});

describe('toStreams', () => {
	const item: ScrapedItem = {
		id: 1,
		siteId: 1,
		siteUrl: 'https://site.example',
		kind: 'episode',
		title: 'A Showchevron_right',
		year: null,
		season: 2,
		episode: 1,
		episodeEnd: 3,
	};
	const link: ScrapedLink = {
		id: 10,
		itemId: 1,
		kind: 'file',
		url: 'https://player.example/e/1',
		label: null,
		quality: '1080p',
		language: null,
		size: 0,
		season: null,
		episode: null,
		episodeEnd: null,
	};

	it('takes the episode from the link, else from the listing', () => {
		const [own, listed] = toStreams(
			[item],
			[
				{ ...link, episode: 5 },
				{ ...link, id: 11 },
			]
		);
		expect(own).toMatchObject({ title: 'A Show', season: 2, episode: 5, episodeEnd: null });
		expect(listed).toMatchObject({ season: 2, episode: 1, episodeEnd: 3 });
		expect(listed.size).toBeUndefined();
	});

	it('leaves out web players, which no video player can open, and pages of links', () => {
		const at = (id: number, kind: string, url: string) => ({ ...link, id, kind, url });
		const streams = toStreams(
			[item],
			[
				at(1, 'embed', 'https://player.example/e/1'),
				at(2, 'embed', 'https://media.example/download/x/Film.mp4'),
				at(3, 'stream', 'http://media.example/Film.mp4'),
				at(4, 'file', 'https://host.example/f/4'),
				at(5, 'page', 'https://links.example/5'),
			]
		);
		expect(streams.map((s) => s.id)).toEqual([2, 4]);
	});

	it("keeps the listing's episode off a link to another season", () => {
		const [other] = toStreams([item], [{ ...link, season: 1 }]);
		expect(other).toMatchObject({ season: 1, episode: null, episodeEnd: null });
	});

	it('leaves out a blocked release wherever its name stands', () => {
		const name = 'A.Film.2020.1080p.WEB-GRP';
		const blocked = (text: string) => text === name;
		const at = (id: number, url: string, label: string | null = null) => ({
			...link,
			id,
			url: `https://host.example${url}`,
			label,
		});
		const streams = toStreams(
			[item],
			[
				at(1, `/?0s99uz4zv1jj/${name}.rar`),
				at(2, `/file/ab12/${name}.mkv/tag/site`),
				at(3, `/f/${encodeURIComponent(name)}.html`),
				// One address under two labels: the second is the blocked one
				at(4, '/f/4', 'Download'),
				at(5, '/f/4', name),
				at(6, '/f/6', 'Download'),
				at(7, `/f/${name}.part01.rar.html`),
				at(8, '/f/8', `${name}.mkv [1-LINK]`),
				at(9, '/f/%FF'),
				at(12, `/go?next=/watch?x=1&url=${btoa(`https://host.example/f/${name}.mkv`)}`),
				at(11, `/full?url=${btoa(`https://host.example/f/${name}.mkv`)}`),
			],
			blocked
		);
		expect(streams.map((s) => s.id)).toEqual([6, 9]);
		expect(toStreams([{ ...item, title: name }], [at(10, '/f/10')], blocked)).toEqual([]);
	});

	it('leaves out a blocked address, and only the own links of a blocked page or site', () => {
		const other = {
			...item,
			id: 2,
			siteId: 2,
			siteUrl: 'https://two.example/category/shows/',
			siteDomains: ['old.example'],
			path: '/a-show/',
		};
		const links = [
			link,
			{ ...link, id: 11, url: 'https://player.example/e/2' },
			{ ...link, id: 20, itemId: 2 },
			{ ...link, id: 21, itemId: 2, url: '/go/3' },
		];
		const left = (blocked: string) =>
			toStreams([item, other], links, undefined, (url) => url === blocked).map((s) => s.id);
		expect(left('https://none.example/')).toEqual([10, 11, 21]);
		// One category is not the site
		expect(left('https://two.example/category/shows/')).toEqual([10, 11, 21]);
		expect(left('https://player.example/e/1')).toEqual([11, 21]);
		// The site's page, its address today and one it had before
		for (const named of [
			'https://two.example/a-show/',
			'https://two.example/',
			'https://old.example/',
			'https://old.example/a-show/',
		]) {
			expect(left(named)).toEqual([10, 11]);
		}
		// The same address stays where another site lists it
		expect(left('https://site.example/')).toEqual([20, 21]);
	});

	it('keeps an address for one episode and for a run that starts with it', () => {
		const streams = toStreams(
			[item],
			[
				{ ...link, episode: 1 },
				{ ...link, id: 11, episode: 1, episodeEnd: 3 },
			]
		);
		expect(streams.map((s) => s.episodeEnd)).toEqual([null, 3]);
	});

	it('lists an address once per episode, and leaves out torrents and labels that are addresses', () => {
		const streams = toStreams(
			[item],
			[
				{ ...link, label: 'https://player.example/e/1' },
				{ ...link, id: 11 },
				{ ...link, id: 12, kind: 'torrent', url: 'https://site.example/a.torrent' },
			]
		);
		expect(streams.map((s) => s.id)).toEqual([10]);
		expect(streams[0].label).toBeUndefined();
	});
});

// Titles as listed on 2026-12-28 under one address each
describe('isListedEverywhere', () => {
	const ad = ['Banaras (2026) Hindi', 'Backstage Boys', 'Criminal Justice', 'Dark', 'Çığlık 7'];
	const url = 'https://ads.example/4/b3f2334d';

	it('knows an ad by the unrelated titles that list it', () => {
		expect(isListedEverywhere(url, ad, ['tt5753856', 70523])).toBe(true);
		expect(isListedEverywhere(url, ad.slice(1), [])).toBe(false);
	});

	it("keeps one show's episodes and one film under many names", () => {
		const episodes = Array.from({ length: 40 }, (_, i) => `Running Man Episode ${700 + i}`);
		expect(isListedEverywhere(url, episodes, [])).toBe(false);
		const film = [
			'Joker',
			'Watch Joker',
			'4K Joker',
			'Nonton Joker',
			'The Joker (2019)',
			'Ver Joker',
		];
		expect(isListedEverywhere(url, film, [])).toBe(false);
	});

	it("keeps a player with the title's own id, though its series lists it too", () => {
		const own = 'https://player.example/movie/1003596';
		expect(isListedEverywhere(own, ad, ['tt21357150', 1003596])).toBe(false);
		expect(isListedEverywhere(own, ad, ['tt9114286', 505642])).toBe(true);
		expect(isListedEverywhere(own, ad, ['tt0000001', 100])).toBe(true);
	});
});

describe('the episode in a file name', () => {
	const listing = {
		id: 1,
		siteId: 1,
		siteUrl: 'https://site.example/',
		siteDomains: [],
		path: '/squid-game-season-1-episode-1-9-download/',
		kind: 'episode',
		title: 'Squid Game Season 1 Episode 1-9 Download',
		year: null,
		season: 1,
		episode: 1,
		episodeEnd: null,
	};
	const file = (url: string, over = {}) => ({
		id: 1,
		itemId: 1,
		kind: 'file',
		url,
		label: 'Download Episode',
		quality: null,
		language: null,
		size: null,
		season: null,
		episode: null,
		episodeEnd: null,
		...over,
	});
	const read = (url: string, over = {}, item = {}) => {
		const [{ season, episode, episodeEnd }] = toStreams(
			[{ ...listing, ...item }],
			[file(url, over)]
		);
		return [season, episode, episodeEnd];
	};
	const HOST = 'https://downloadwella.com/hnr1sf5gre9d/';

	it.each([
		['Squid.Game.S01E09.(NKIRI.COM).mp4', [1, 9, null]],
		['Squid.Game.S02E03-1080p.mkv', [2, 3, null]],
		['Squid.Game.S01E01-10bit.mkv', [1, 1, null]],
		['Squid.Game.S01E01-E03.mkv', [1, 1, 3]],
		['Squid%20Game%20S01%20E04.mkv', [1, 4, null]],
	])('reads %s', (name, expected) => {
		expect(read(HOST + name)).toEqual(expected);
	});

	it('reads a name that stands after the question mark', () => {
		expect(read('https://host.example/?0s99uz4zv1jjej40/Show.S01E09.rar')).toEqual([
			1,
			9,
			null,
		]);
	});

	it('reads the episode of a link that only has its season', () => {
		expect(read(`${HOST}Squid.Game.S01E09.mp4`, { season: 1 })).toEqual([1, 9, null]);
		expect(read(`${HOST}Squid.Game.S01E09.mp4`, { season: 2 })).toEqual([2, null, null]);
	});

	it('keeps what the listing says where the name says nothing or the link has its own', () => {
		expect(read(`${HOST}Squid.Game.2021.mp4`)).toEqual([1, 1, null]);
		expect(read(`${HOST}Squid.Game.S01E09.mp4`, { season: 1, episode: 4 })).toEqual([
			1,
			4,
			null,
		]);
		const film = { kind: 'movie', season: null, episode: null };
		expect(read(`${HOST}Film.S01E09.mp4`, {}, film)).toEqual([null, null, null]);
	});
});

describe('seasonInTitle', () => {
	it.each([
		['Squid Game 2025 S03 Complete Dual Audio Hindi ORG 1080p 720p 480p WEB-DL', 3],
		['Squid Game (2025) Hindi Season 3 Complete', 3],
		['Squid Game S03E05720p NF WEB-DL DD 5 1 Atmos H 264-playWEB [1-LINK]', 3],
		['Squid Game Season 1-3 Multi Audio Hindi-English-Korean 480p', null],
		['Breaking Bad (Season 1 – 5) Dual Audio', null],
		['Show S01 S02 Pack', null],
		['Survivors 2008 Seasons 1 and 2 Complete HDTV x264 [i_c]', null],
		['Adventure Time - Season 2 - 1080p WEB-DL', 2],
		['A Show Season 3, 2019', 3],
		['A Show Season 1-3. Dual Audio', null],
		['peaky blinders season 1 6 hindi org 480p 720p 1080p bluray', null],
		['Severance Season 1 Complete WEB-DL 480p & 720p', 1],
		['A Show Season 1 480p', 1],
		['A Show Season 1 10bit 5.1', 1],
		['A Show Season 2 4 GB', 2],
		['Squid Game', null],
	])('%s', (title, expected) => {
		expect(seasonInTitle(title)).toBe(expected);
	});
});
