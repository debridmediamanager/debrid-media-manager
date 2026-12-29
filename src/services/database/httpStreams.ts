import {
	isListedEverywhere,
	ownItems,
	seasonInTitle,
	toStreams,
	type ScrapedItem,
	type ScrapedLink,
} from '@/services/httpStreams/rules';
import type { HttpStream } from '@/utils/httpStreams';
import { Prisma } from '@prisma/client';
import { DatabaseClient } from './client';
import { titleFacts } from './misfiledReleases';

export type HttpStreamQuery = {
	imdbId: string;
	/** Set for a season page, which also gets the links that name no season. */
	season?: number;
	/** Finds the listings that carry no IMDb id. */
	tmdbId?: number;
	/** The file hosts' pages instead of the streams. */
	lockers?: boolean;
	/** Hosts, as patterns, whose saved pages are streams the resolver finds. */
	playerHosts?: readonly string[];
	/** Whether a copyright notice names this release. */
	isBlocked?: (name: string) => boolean;
	/** Whether one names this address or its site. */
	isAddressBlocked?: (url: string) => boolean;
};

/** Listings read for one title, and links answered for one page. */
export const ITEM_LIMIT = 5000;
export const LINK_LIMIT = 3000;
/** Web players are left out before the limit counts them; `isVideoUrl` has the last word. */
const VIDEO_ADDRESS = '[.](mp4|mkv|m4v|webm|m3u8)([?#]|$)';
/** Repeated addresses looked at for one page. Films had 18 at most. */
const REPEATED_LIMIT = 300;

type ItemRow = Omit<ScrapedItem, 'id'> & { id: bigint };
type LinkRow = Omit<ScrapedLink, 'id' | 'itemId' | 'size'> & {
	id: bigint;
	itemId: bigint;
	size: bigint | null;
	onTab: bigint | number;
};

/** TMDB numbers films and shows apart, so its id counts only with the kind. */
const kindsOf = (isShow: boolean) => (isShow ? ['show', 'season', 'episode'] : ['movie']);

/** MySQL 1146: the tables belong to a separate scraper, which a self-hosted DMM does not have. */
const isMissingTable = (error: unknown) =>
	error instanceof Prisma.PrismaClientKnownRequestError &&
	error.code === 'P2010' &&
	String(error.meta?.code) === '1146';

/**
 * Web links scraped from streaming and download sites. Read only: a scraper writes them, and
 * sets `deadAt` on a link while its file or its site is gone.
 */
export class HttpStreamService extends DatabaseClient {
	public async find(query: HttpStreamQuery): Promise<HttpStream[]> {
		try {
			return await this.read(query);
		} catch (error) {
			if (isMissingTable(error)) return [];
			throw error;
		}
	}

	/** The name IMDb gives a title, or null when it has no record of it. */
	public async titleOf(imdbId: string): Promise<string | null> {
		return (await titleFacts(this.prisma, imdbId))?.titles[0] ?? null;
	}

	private async read({
		imdbId,
		season,
		tmdbId,
		lockers = false,
		playerHosts = [],
		isBlocked,
		isAddressBlocked,
	}: HttpStreamQuery): Promise<HttpStream[]> {
		const [listed, facts] = await Promise.all([
			this.items(imdbId, season !== undefined, tmdbId),
			titleFacts(this.prisma, imdbId),
		]);
		const items = ownItems(listed, facts).map((item) =>
			// Some sites file a show as a film, with its season only in the title
			season === undefined || item.season !== null
				? item
				: { ...item, kind: 'season', season: seasonInTitle(item.title) }
		);
		if (items.length === 0) return [];

		const ofSeason =
			season === undefined
				? Prisma.empty
				: Prisma.sql`AND (COALESCE(l.season, i.season, ${season}) = ${season}
					OR (l.season IS NULL AND l.episode IS NULL AND l.url REGEXP ${`[^a-z]S0?${season}[ ._-]?E[0-9]`}))`;
		const onPlayer =
			playerHosts.length > 0
				? Prisma.sql`COALESCE(l.host, '') REGEXP ${playerHosts.join('|')}`
				: Prisma.sql`FALSE`;
		const ofTab = lockers
			? Prisma.sql`l.kind IN ('file', 'folder') AND NOT (${onPlayer})`
			: Prisma.sql`(l.kind IN ('stream', 'embed') AND l.url REGEXP ${VIDEO_ADDRESS})
				OR (l.kind = 'file' AND ${onPlayer})`;
		// The other tab's links are read too: a notice may name an address only there, and a stream
		// is not a file as well. They come last, so the limit cuts them first.
		// A file on another season's listing can name this one: S02E03 under season 1
		// Links that name the season come first, so the limit never cuts them for ones that don't
		const links = await this.prisma.$queryRaw<LinkRow[]>(Prisma.sql`
			SELECT l.id, l.itemId, l.kind, l.url, l.label, l.quality, l.language, l.size,
				l.season, l.episode, l.episodeEnd,
				l.extra->>'$.from' AS foundOn,
				COALESCE((${ofTab}), FALSE) AS onTab
			FROM ScrapeLink l
			JOIN ScrapeItem i ON i.id = l.itemId
			WHERE l.itemId IN (${Prisma.join(items.map((item) => item.id))})
				AND l.goneAt IS NULL
				AND l.deadAt IS NULL
				AND (l.kind IN ('file', 'folder', 'page')
					OR (l.kind IN ('stream', 'embed') AND l.url REGEXP ${VIDEO_ADDRESS}))
				${ofSeason}
			ORDER BY onTab DESC, COALESCE(l.season, i.season) IS NULL,
				FIELD(l.kind, 'stream', 'embed', 'file', 'folder'), l.id DESC
			LIMIT ${LINK_LIMIT}`);
		const onTab = new Set(links.filter((l) => Number(l.onTab)).map((l) => Number(l.id)));
		const asStream = new Set(
			links.filter((l) => l.kind === 'stream' || l.kind === 'embed').map((l) => l.url)
		);
		const streams = toStreams(
			items,
			links.map((link) => ({
				...link,
				id: Number(link.id),
				itemId: Number(link.itemId),
				size: link.size === null ? null : Number(link.size),
			})),
			isBlocked,
			isAddressBlocked
		).filter(
			(stream) =>
				onTab.has(stream.id) &&
				!(lockers && asStream.has(stream.url)) &&
				// A file can name another season than the listing it is on
				(season === undefined || (stream.season ?? season) === season)
		);
		const listedUnder = await this.otherTitles(
			streams.map((stream) => stream.id),
			imdbId,
			season !== undefined,
			tmdbId
		);
		return streams.filter(
			({ id, url }) => !isListedEverywhere(url, listedUnder.get(id) ?? [], [imdbId, tmdbId])
		);
	}

	/**
	 * The other titles that list the same address, for each link at least five listings have. Read
	 * from both ends of the list, since one show's episodes often sit together in it. Best
	 * effort: without it a few ads stay in.
	 */
	private async otherTitles(
		ids: number[],
		imdbId: string,
		isShow: boolean,
		tmdbId?: number
	): Promise<Map<number, string[]>> {
		const titles = new Map<number, string[]>();
		if (ids.length === 0) return titles;
		try {
			// A relative address is another page on every site, so only its own site counts
			const rows = await this.prisma.$queryRaw<{ id: bigint; title: string }[]>(Prisma.sql`
				SELECT c.id, i.title
				FROM (
					SELECT l.id, l.linkHash, IF(l.url LIKE '/%', own.siteId, NULL) AS siteId
					FROM ScrapeLink l JOIN ScrapeItem own ON own.id = l.itemId
					WHERE l.id IN (${Prisma.join(ids)}) AND (
						SELECT r.itemId FROM ScrapeLink r WHERE r.linkHash = l.linkHash
						LIMIT 1 OFFSET 4
					) IS NOT NULL
					LIMIT ${REPEATED_LIMIT}
				) c
				JOIN LATERAL (
					(SELECT r.itemId FROM ScrapeLink r WHERE r.linkHash = c.linkHash
						AND r.goneAt IS NULL ORDER BY r.itemId LIMIT 20)
					UNION
					(SELECT r.itemId FROM ScrapeLink r WHERE r.linkHash = c.linkHash
						AND r.goneAt IS NULL ORDER BY r.itemId DESC LIMIT 20)
				) listed
				JOIN ScrapeItem i ON i.id = listed.itemId
					AND (c.siteId IS NULL OR i.siteId = c.siteId)
					AND NOT (COALESCE(i.correctedId, i.imdbId) <=> ${imdbId})
					AND NOT (i.imdbId IS NULL AND i.tmdbId <=> ${tmdbId ?? 0}
						AND i.kind IN (${Prisma.join(kindsOf(isShow))}))`);
			for (const { id, title } of rows) {
				const known = titles.get(Number(id));
				if (known) known.push(title);
				else titles.set(Number(id), [title]);
			}
		} catch (error) {
			console.warn('Repeated HTTP stream links not checked:', error);
		}
		return titles;
	}

	private async items(imdbId: string, isShow: boolean, tmdbId?: number): Promise<ScrapedItem[]> {
		const columns = Prisma.sql`i.id, i.siteId, s.url AS siteUrl,
			s.domains AS siteDomains, i.path, i.kind, i.title, i.year, i.season,
			i.episode, i.episodeEnd`;
		const [byImdb, byCorrection, byTmdb] = await Promise.all([
			this.prisma.$queryRaw<ItemRow[]>(Prisma.sql`
				SELECT ${columns} FROM ScrapeItem i JOIN ScrapeSite s ON s.id = i.siteId
				WHERE i.imdbId = ${imdbId} AND i.correctedId IS NULL
				ORDER BY i.id DESC LIMIT ${ITEM_LIMIT}`),
			// Listings whose site shows another title's id: the scraper found that they are this one
			this.prisma.$queryRaw<ItemRow[]>(Prisma.sql`
				SELECT ${columns} FROM ScrapeItem i JOIN ScrapeSite s ON s.id = i.siteId
				WHERE i.correctedId = ${imdbId} ORDER BY i.id DESC LIMIT ${ITEM_LIMIT}`),
			tmdbId === undefined
				? []
				: this.prisma.$queryRaw<ItemRow[]>(Prisma.sql`
				SELECT ${columns} FROM ScrapeItem i JOIN ScrapeSite s ON s.id = i.siteId
				WHERE i.tmdbId = ${tmdbId} AND i.kind IN (${Prisma.join(kindsOf(isShow))})
					AND i.imdbId IS NULL
				ORDER BY i.id DESC LIMIT ${ITEM_LIMIT}`),
		]);
		return [...byImdb, ...byCorrection, ...byTmdb].map((item) => ({
			...item,
			id: Number(item.id),
		}));
	}
}
