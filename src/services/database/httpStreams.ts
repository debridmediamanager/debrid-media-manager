import {
	ownItems,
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
	/** Whether a copyright notice names this release. */
	isBlocked?: (name: string) => boolean;
	/** Whether one names this address or its site. */
	isAddressBlocked?: (url: string) => boolean;
};

/** Listings read for one title, and links answered for one page. */
export const ITEM_LIMIT = 5000;
export const LINK_LIMIT = 3000;

type ItemRow = Omit<ScrapedItem, 'id'> & { id: bigint };
type LinkRow = Omit<ScrapedLink, 'id' | 'itemId' | 'size'> & {
	id: bigint;
	itemId: bigint;
	size: bigint | null;
};

/** TMDB numbers films and shows apart, so its id counts only with the kind. */
const kindsOf = (isShow: boolean) => (isShow ? ['show', 'season', 'episode'] : ['movie']);

/** MySQL 1146: the tables belong to a separate scraper, which a self-hosted DMM does not have. */
const isMissingTable = (error: unknown) =>
	error instanceof Prisma.PrismaClientKnownRequestError &&
	error.code === 'P2010' &&
	String(error.meta?.code) === '1146';

/** Web links scraped from streaming and download sites. Read only: a scraper writes them. */
export class HttpStreamService extends DatabaseClient {
	public async find(query: HttpStreamQuery): Promise<HttpStream[]> {
		try {
			return await this.read(query);
		} catch (error) {
			if (isMissingTable(error)) return [];
			throw error;
		}
	}

	private async read({
		imdbId,
		season,
		tmdbId,
		isBlocked,
		isAddressBlocked,
	}: HttpStreamQuery): Promise<HttpStream[]> {
		const [listed, facts] = await Promise.all([
			this.items(imdbId, season !== undefined, tmdbId),
			titleFacts(this.prisma, imdbId),
		]);
		const items = ownItems(listed, facts);
		if (items.length === 0) return [];

		const ofSeason =
			season === undefined
				? Prisma.empty
				: Prisma.sql`AND COALESCE(l.season, i.season, ${season}) = ${season}`;
		// Links that name the season come first, so the limit never cuts them for ones that don't
		const links = await this.prisma.$queryRaw<LinkRow[]>(Prisma.sql`
			SELECT l.id, l.itemId, l.kind, l.url, l.label, l.quality, l.language, l.size,
				l.season, l.episode, l.episodeEnd
			FROM ScrapeLink l
			JOIN ScrapeItem i ON i.id = l.itemId
			WHERE l.itemId IN (${Prisma.join(items.map((item) => item.id))})
				AND l.goneAt IS NULL
				AND l.kind <> 'torrent'
				${ofSeason}
			ORDER BY COALESCE(l.season, i.season) IS NULL,
				FIELD(l.kind, 'stream', 'embed', 'file', 'folder', 'page'), l.id DESC
			LIMIT ${LINK_LIMIT}`);
		return toStreams(
			items,
			links.map((link) => ({
				...link,
				id: Number(link.id),
				itemId: Number(link.itemId),
				size: link.size === null ? null : Number(link.size),
			})),
			isBlocked,
			isAddressBlocked
		);
	}

	private async items(imdbId: string, isShow: boolean, tmdbId?: number): Promise<ScrapedItem[]> {
		const columns = Prisma.sql`i.id, i.siteId, s.url AS siteUrl,
			s.domains AS siteDomains, i.path, i.kind, i.title, i.year, i.season,
			i.episode, i.episodeEnd`;
		const [byImdb, byTmdb] = await Promise.all([
			this.prisma.$queryRaw<ItemRow[]>(Prisma.sql`
				SELECT ${columns} FROM ScrapeItem i JOIN ScrapeSite s ON s.id = i.siteId
				WHERE i.imdbId = ${imdbId} ORDER BY i.id DESC LIMIT ${ITEM_LIMIT}`),
			tmdbId === undefined
				? []
				: this.prisma.$queryRaw<ItemRow[]>(Prisma.sql`
				SELECT ${columns} FROM ScrapeItem i JOIN ScrapeSite s ON s.id = i.siteId
				WHERE i.tmdbId = ${tmdbId} AND i.kind IN (${Prisma.join(kindsOf(isShow))})
					AND i.imdbId IS NULL
				ORDER BY i.id DESC LIMIT ${ITEM_LIMIT}`),
		]);
		return [...byImdb, ...byTmdb].map((item) => ({ ...item, id: Number(item.id) }));
	}
}
