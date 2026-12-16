import type { Prisma } from '@prisma/client';
import { DatabaseClient } from './client';

/** One `UsenetSpot` row as stored (see prisma/schema.prisma). */
export interface UsenetSpotRow {
	messageId: string;
	postedAt: Date;
	title: string;
	size: bigint;
	kind: string;
	category: string;
	imdbId: string | null;
	season: number | null;
	episode: number | null;
	episodeEnd: number | null;
	nzbSegments: string[];
	spotterKey: string;
	identifiedBy: string | null;
	identifiedAt: Date | null;
}

/** At most this many rows answer one search: one Newznab page. */
export const SPOT_SEARCH_LIMIT = 100;

const LISTED = {
	messageId: true,
	postedAt: true,
	title: true,
	size: true,
	kind: true,
	category: true,
	imdbId: true,
	season: true,
	episode: true,
	episodeEnd: true,
} as const;

export type ListedSpot = Pick<UsenetSpotRow, keyof typeof LISTED>;

export class UsenetSpotService extends DatabaseClient {
	/** Stores new spots; a spot already stored is left as it is (a spot never changes). */
	public async addSpots(rows: UsenetSpotRow[]): Promise<number> {
		if (rows.length === 0) return 0;
		const { count } = await this.prisma.usenetSpot.createMany({
			data: rows.map((row) => ({
				...row,
				nzbSegments: row.nzbSegments as Prisma.InputJsonValue,
			})),
			skipDuplicates: true,
		});
		return count;
	}

	/** Withdrawn spots (a moderator's or the spotter's own `DISPOSE`). */
	public async removeSpots(messageIds: string[]): Promise<number> {
		if (messageIds.length === 0) return 0;
		const { count } = await this.prisma.usenetSpot.deleteMany({
			where: { messageId: { in: messageIds } },
		});
		return count;
	}

	/** Every spot of spotters Spotnet's blacklist names. */
	public async removeSpotters(spotterKeys: string[]): Promise<number> {
		if (spotterKeys.length === 0) return 0;
		const { count } = await this.prisma.usenetSpot.deleteMany({
			where: { spotterKey: { in: spotterKeys } },
		});
		return count;
	}

	public async films(imdbId: string): Promise<ListedSpot[]> {
		return this.prisma.usenetSpot.findMany({
			where: { imdbId, kind: 'movie' },
			select: LISTED,
			orderBy: { postedAt: 'desc' },
			take: SPOT_SEARCH_LIMIT,
		});
	}

	/**
	 * A show's spots, optionally one season's or one episode's. An episode search also finds
	 * a run of episodes that covers it (`S2 Afl 6-7` answers for episode 7).
	 */
	public async episodes(
		imdbId: string,
		season?: number,
		episode?: number
	): Promise<ListedSpot[]> {
		const where: Prisma.UsenetSpotWhereInput = { imdbId, kind: 'show' };
		if (season !== undefined) where.season = season;
		if (season !== undefined && episode !== undefined) {
			where.OR = [{ episode }, { episode: { lte: episode }, episodeEnd: { gte: episode } }];
		}
		return this.prisma.usenetSpot.findMany({
			where,
			select: LISTED,
			orderBy: { postedAt: 'desc' },
			take: SPOT_SEARCH_LIMIT,
		});
	}

	/** The newest spots, for an RSS sync, optionally only some kinds. */
	public async newest(kinds: string[] | null): Promise<ListedSpot[]> {
		return this.prisma.usenetSpot.findMany({
			where: kinds ? { kind: { in: kinds } } : {},
			select: LISTED,
			orderBy: { postedAt: 'desc' },
			take: SPOT_SEARCH_LIMIT,
		});
	}
}
