import { namesTitle, wrongYear, type TitleFacts } from '@/services/database/releaseTitleCheck';
import { yearsIn } from '@/services/scrapedVerdicts/rules';
import { decoded, isVideoUrl, type HttpStream, type HttpStreamKind } from '@/utils/httpStreams';
import { isMovieTitleType } from '@/utils/imdbTitleTypes';

/** One listing found on a site, as the scraper stored it. */
export type ScrapedItem = {
	id: number;
	siteId: number;
	/** Relative link addresses start from here. */
	siteUrl: string;
	/** Every domain the site has had. */
	siteDomains?: string[];
	/** The listing's own page: relative to the site, or absolute. */
	path?: string | null;
	/** What the site files it as: `movie`, `show`, `season`, `episode` or `other`. */
	kind: string;
	title: string;
	year: number | null;
	season: number | null;
	episode: number | null;
	episodeEnd: number | null;
};

/** One link of a listing. What the link says about its episode wins over the listing. */
export type ScrapedLink = {
	id: number;
	itemId: number;
	kind: string;
	url: string;
	label: string | null;
	quality: string | null;
	language: string | null;
	size: number | null;
	season: number | null;
	episode: number | null;
	episodeEnd: number | null;
	/** The page of links it was read from, when it was not on the listing itself. */
	foundOn?: string | null;
};

const KINDS: readonly HttpStreamKind[] = ['stream', 'embed', 'file', 'folder'];

/** Distinct titles one site may file under one id before each has to name the title. */
const TITLES_PER_SITE = 3;

const words = (text: string) =>
	text
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word.length >= 4 && !/^\d+$/.test(word) && !COMMON.has(word));

/** Words that sit in titles of anything, so sharing one says nothing. */
const COMMON = new Set([
	'season',
	'episode',
	'series',
	'movie',
	'film',
	'part',
	'with',
	'from',
	'that',
	'this',
	'show',
	'complete',
]);

/**
 * The listings that are this title's. A listing carries the id its page showed, and some
 * sites show one id on every page: one put Shawshank's on 1,014 other films. So a film's
 * listing dated two or more years off is dropped, and where a site files more than
 * `TITLES_PER_SITE` names under the id, each has to share a word with a name IMDb knows.
 * Below that a name IMDb has no alias for is kept, as local titles often are, unless the site
 * files a film as an episode or a show as a film: those have to name the title as well.
 */
export function ownItems(items: ScrapedItem[], facts: TitleFacts | null): ScrapedItem[] {
	const titles = new Map<number, Set<string>>();
	for (const item of items) {
		titles.set(item.siteId, (titles.get(item.siteId) ?? new Set()).add(item.title));
	}
	const known = new Set((facts?.titles ?? []).flatMap(words));
	return items.filter((item) => {
		if (facts) {
			const dated = yearsIn(item.title).length > 0 || !item.year;
			if (wrongYear(facts, [dated ? item.title : `${item.title} ${item.year}`])) return false;
		}
		// Without IMDb's names there is nothing to tell this title's listings by
		if (!facts) return titles.get(item.siteId)!.size <= TITLES_PER_SITE;
		const named = namesTitle(facts, [item.title]);
		const isFilm = isMovieTitleType(facts.titleType);
		const contradicts = isFilm
			? ['show', 'season', 'episode'].includes(item.kind)
			: item.kind === 'movie';
		if (contradicts) return named;
		if (named || words(item.title).some((w) => known.has(w))) return true;
		return titles.get(item.siteId)!.size <= TITLES_PER_SITE;
	});
}

/** Addresses that are a site's furniture: guides, categories, sign-ins, share buttons, ads. */
const FURNITURE = [
	/how[-_]?to[-_]?(?:download|watch|open)|download[-_]guide/i,
	/^\/(?:category|tag|genre|author|slider)\//i,
	/\/sharer?(?:\.php)?\/?$/i,
	/\/oauth|\/authorize\b/i,
	/\/afu?\.php\b/i,
	/\/4\/[0-9a-f]{32}\/?$/i,
	// A file host's sign-up offer, with the uploader's number
	/^\/free\d+\.html$/i,
	/\/(?:zip\.html|unavailable\.\w+|add_to_home\.\w+|empty\d*\.\w+)$/i,
	// A banner named by its size: 300x600-ad.mp4 (with a Latin or Cyrillic x)
	/(?<!\d)(?:300(?:x|х|%D1%85)(?:250|600)|33[67](?:x|х|%D1%85)280|728(?:x|х|%D1%85)90|970(?:x|х|%D1%85)(?:90|250)|160(?:x|х|%D1%85)600|320(?:x|х|%D1%85)(?:50|100)|468(?:x|х|%D1%85)60)(?!\d)[^/]*\.(?:mp4|webm|gif)$/i,
];

/** A shortener's target, when it carries it in base64: `?api=…&url=aHR0cHM6…`. */
function wrappedUrl(params: URLSearchParams): URL | null {
	const value = params.get('url');
	if (!value?.startsWith('aHR0c')) return null;
	try {
		return new URL(Buffer.from(value, 'base64').toString('utf8'));
	} catch {
		return null;
	}
}

/** A host for pictures: a video on it is an ad's. */
const IMAGE_HOST = /^(?:img|images?|static)\d*\./i;

/** `/?video_id=1399` is a video on a front page; `/?vr_set=1&vidon=2` is just the front page. */
const isFrontPage = (url: URL) =>
	url.pathname === '/' &&
	![...url.searchParams].some(
		([name, value]) =>
			value.length >= 4 || (value !== '' && /(?:^|_)(?:id|imdb|tmdb)$/i.test(name))
	);

/** The address a viewer may open, or null when it is no link to a video. */
export function openableUrl(raw: string, siteUrl: string): string | null {
	let url: URL;
	try {
		url = new URL(raw.trim(), siteUrl);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	if (url.username || url.password || !url.hostname.includes('.')) return null;
	// A file host may name its file by the bare query
	const bareQuery = /^\?[\w-]{8,}(?:[&/]|$)/.test(url.search);
	if (isFrontPage(url) && !bareQuery) return null;
	const target = wrappedUrl(url.searchParams);
	if (target && isFrontPage(target)) return null;
	if (IMAGE_HOST.test(url.hostname) || FURNITURE.some((ad) => ad.test(url.pathname))) return null;
	return url.href;
}

/** A label worth showing: not the address again, not empty decoration. */
function labelOf(label: string | null): string | undefined {
	const text = label?.replace(/\s+/g, ' ').trim();
	if (!text || /https?:\/\//i.test(text) || !/[\p{L}\p{N}]/u.test(text)) return undefined;
	return text.slice(0, 80);
}

/** The listing's title without the name of an icon a site draws as text. */
const titleOf = (title: string) =>
	title
		.replace(/chevron_(?:left|right)/g, '')
		.replace(/\s+/g, ' ')
		.trim();

/** What sites and file hosts put after a release's name: `.part01.rar`, `.mkv`, ` [1-LINK]`. */
const NAME_TAIL =
	/(?:(?:\.part\d+)?\.(?:mkv|mp4|avi|m4v|ts|wmv|rar|zip|7z)(?:\.html?)?|\.html?|\.php|\s*\[[^\]]*\])$/i;

/**
 * Every name a copyright notice could give a link: its listing's, its label, and each piece of
 * its address, since file hosts put the file's name anywhere (`/?token/Film.rar`,
 * `/Film.mkv/tag/site`).
 */
export function namesOf(
	item: Pick<ScrapedItem, 'title' | 'siteUrl'>,
	link: Pick<ScrapedLink, 'url' | 'label' | 'foundOn'>
): string[] {
	const inner = URL.canParse(link.url, item.siteUrl)
		? wrappedUrl(new URL(link.url, item.siteUrl).searchParams)
		: null;
	const pieces = `${link.url}/${inner?.href ?? ''}/${link.foundOn ?? ''}`
		.split(/[/?&=#]/)
		.map(decoded)
		.filter((piece) => piece.length >= 6);
	const names = new Set<string>();
	for (const written of [item.title, link.label ?? '', ...pieces]) {
		// "Film.mkv [1-LINK]" ends in two of them, so each step down is a name too
		let name = written.trim();
		while (name && !names.has(name)) {
			names.add(name);
			name = name.replace(NAME_TAIL, '');
		}
	}
	return [...names];
}

/** Every address a copyright notice could give a link: its own, its listing's page and site. */
function addressesOf(item: ScrapedItem, link: ScrapedLink): string[] {
	const sites = [item.siteUrl, ...(item.siteDomains ?? []).map((host) => `https://${host}`)];
	const found = sites.flatMap((site) =>
		// The site itself is its front page, though some start from a category
		['/', item.path, link.url, link.foundOn].flatMap((address) =>
			address && URL.canParse(address, site) ? [new URL(address, site)] : []
		)
	);
	const inner = found.map((url) => wrappedUrl(url.searchParams)).filter((url) => url !== null);
	return [...new Set([...found, ...inner].map((url) => url.href))];
}

/** A season's number after another: "Season 2 - 1080p", "Season 1 5.1" and "Season 2 4 GB" name one. */
const LAST = String.raw`\d{1,2}(?!\d|\.\d|\s*(?:[pk]|[kmg]b|bit)\b)`;
const SEASON_RANGE = new RegExp(
	String.raw`\b(?:S|seasons?\s*)\d{1,2}\s*(?:-|–|to|and|&|,|\+)\s*(?:S|seasons?\s*)?${LAST}`,
	'i'
);
/** "season 1 6 hindi", a range that lost its dash. */
const SEASONS_SPACED = new RegExp(String.raw`\bseasons?\s*\d{1,2}\s+${LAST}`, 'i');

/** The one season a listing's title names: "Squid Game 2025 S03 Complete", never "Season 1-3". */
export function seasonInTitle(title: string): number | null {
	if (SEASON_RANGE.test(title) || SEASONS_SPACED.test(title)) return null;
	const named = [...title.matchAll(/\b(?:S|seasons?\s*)(\d{1,2})(?=E\d|\b)/gi)];
	const seasons = new Set(named.map((match) => Number(match[1])));
	return seasons.size === 1 ? [...seasons][0] : null;
}

/** `Show.S01E09.mp4`, `Show.S01E01-E03.mkv`. */
const EPISODE_NAMED = /(?:^|[^a-z0-9])S(\d{1,2})[ ._-]?E(\d{1,3})(?!\d)(?:-?E(\d{1,3})(?!\d))?/i;

/** The episode a file's name gives, for a link its listing says nothing about. */
function episodeInAddress(url: string) {
	const { pathname, search } = new URL(url);
	const found = EPISODE_NAMED.exec(decoded(pathname + search));
	if (!found) return null;
	const [season, episode, last] = found.slice(1).map((n) => (n ? Number(n) : null));
	return { season, episode, episodeEnd: last && last > episode! ? last : null };
}

/**
 * Links with their listing's title and episode, each address once per episode. An address any
 * of whose names is blocked is left out under all of them. A blocked site or page takes only
 * its own links along: another site may list the same address.
 */
export function toStreams(
	items: ScrapedItem[],
	links: ScrapedLink[],
	isBlocked: (name: string) => boolean = () => false,
	isAddressBlocked?: (url: string) => boolean
): HttpStream[] {
	const byId = new Map(items.map((item) => [item.id, item]));
	const blocked = new Set<string | null>();
	for (const link of links) {
		const item = byId.get(link.itemId);
		if (item && namesOf(item, link).some(isBlocked)) {
			blocked.add(openableUrl(link.url, item.siteUrl));
		}
	}
	const seen = new Set<string>();
	const streams: HttpStream[] = [];
	for (const link of links) {
		const item = byId.get(link.itemId);
		const kind = KINDS.find((k) => k === link.kind);
		if (!item || !kind) continue;
		const url = openableUrl(link.url, item.siteUrl);
		if (!url || blocked.has(url)) continue;
		// A web player's page: nothing a video player can open
		if ((kind === 'stream' || kind === 'embed') && !isVideoUrl(url)) continue;
		if (isAddressBlocked && addressesOf(item, link).some(isAddressBlocked)) continue;
		// A listing for "Episode 1-9" is filed under the first, and its files name their own
		const inName =
			item.kind !== 'movie' && link.episode === null ? episodeInAddress(url) : null;
		const named = link.season === null || link.season === inName?.season ? inName : null;
		const season = named?.season ?? link.season ?? item.season;
		// A listing for S05E14 can also link season 2, which has no episode 14 for it
		const sameSeason = link.season === null || link.season === item.season;
		const { episode, episodeEnd } =
			named ??
			(link.episode !== null
				? link
				: sameSeason
					? item
					: { episode: null, episodeEnd: null });
		const key = `${url}|${season}|${episode}|${episodeEnd}`;
		if (seen.has(key)) continue;
		seen.add(key);
		streams.push({
			id: link.id,
			title: titleOf(item.title),
			kind,
			url,
			label: labelOf(link.label),
			quality: link.quality ?? undefined,
			language: link.language ?? undefined,
			size: link.size || undefined,
			season,
			episode,
			episodeEnd,
		});
	}
	return streams;
}

/** Unrelated titles an address has to be listed under before it is an ad's. */
const AD_TITLES = 5;

/** Words sites put before a title, in the languages they do it in. */
const LEAD_IN = new Set(
	'the and watch download full free online streaming season episode serie series film movie anime nonton ver assistir regarder les der die das los las'.split(
		' '
	)
);

/** A title's first word of its own: one show's 80 episodes share it, unrelated titles do not. */
const firstWordOf = (title: string) =>
	title
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.find((word) => word.length >= 3 && !/\d/.test(word) && !LEAD_IN.has(word));

/**
 * Whether an address is an ad, a guide or a share button, judged by the titles it is listed
 * under. On 36 titles checked on 2026-12-28 those sat under 11 or more, and a title's own
 * links under 3 at most, except a player listed beside other films of its series: an address
 * with the title's own id in it is always the title's.
 */
export function isListedEverywhere(
	url: string,
	titles: string[],
	ownIds: (string | number | undefined)[]
): boolean {
	const parts = decoded(url).split(/[^\w]+|_/);
	if (ownIds.some((id) => id !== undefined && parts.includes(String(id)))) return false;
	return new Set(titles.map(firstWordOf).filter(Boolean)).size >= AD_TITLES;
}
