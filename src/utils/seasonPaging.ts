/**
 * The order a season page's DMM results are paged in.
 *
 * The season read used to page the whole season by size: 50 rows, largest
 * first. A season with hundreds of releases filled its first page with season
 * packs and the largest files of a few episodes. On Tracker season 4 (December
 * 2026, 643 trusted rows) S04E09's CAKES, AMZN Kitsune and DSNP NTb releases
 * sat on pages 1 to 3. The episode chip filtered only what was loaded, so a
 * user who picked episode 9 never saw them without pressing "Show More
 * Results" several times.
 *
 * With the page's episode context, the read pages the season in one of two
 * ways, and a page still holds 50 rows:
 *
 * - An episode chip (or packs, or other) is picked: only the releases the chip
 *   shows, largest first. Its first page is that episode's 50 largest.
 * - No chip: one pass through every episode and the packs per round, the
 *   largest of each first, so every episode's biggest releases reach the
 *   first page. Releases the name places in no part of this season
 *   (`other`) come after all of them.
 *
 * Releases are read by `parseTvEpisode`, the reader the page's chips use, so a
 * chip and the server agree on what episode a release is.
 */

import {
	createTvEpisodeReader,
	matchesTvEpisodeFilter,
	type TvEpisodeContext,
	type TvEpisodeFilter,
} from '@/utils/tvEpisodes';

/** Rows per page of one table's season read, as the SQL paging had it. */
export const SEASON_PAGE_SIZE = 50;

export interface SeasonPaging {
	ctx: TvEpisodeContext;
	/** The page's episode chip, or null for the whole season. */
	filter: TvEpisodeFilter | null;
}

type Row = { hash?: string | null; title?: string | null; fileSize?: number | string | null };

const sizeOf = (row: Row) => {
	const size = Number(row.fileSize);
	return Number.isFinite(size) ? size : 0;
};

/** Largest first, then by hash, so a page never depends on the order rows arrived in. */
const bySize = (a: Row, b: Row) =>
	sizeOf(b) - sizeOf(a) || String(a.hash ?? '').localeCompare(String(b.hash ?? ''));

/** Every row of one season read, in the order its pages are served. */
export function arrangeSeasonRows<T extends Row>(rows: readonly T[], paging: SeasonPaging): T[] {
	const read = createTvEpisodeReader(paging.ctx);
	const sorted = [...rows].sort(bySize);
	const { filter } = paging;
	if (filter !== null) {
		return sorted.filter((row) => matchesTvEpisodeFilter(read(row.title ?? ''), filter));
	}

	// A release of several episodes (S04E01-E03) takes its turn with its first one.
	const groups = new Map<string, T[]>();
	const other: T[] = [];
	for (const row of sorted) {
		const match = read(row.title ?? '');
		if (match.kind === 'other') {
			other.push(row);
			continue;
		}
		const group = match.kind === 'pack' ? 'packs' : `episode ${match.episodes[0]}`;
		const members = groups.get(group);
		if (members) members.push(row);
		else groups.set(group, [row]);
	}

	const arranged: T[] = [];
	const members = [...groups.values()];
	for (let rank = 0; ; rank++) {
		const round = members.filter((group) => rank < group.length).map((group) => group[rank]);
		if (round.length === 0) break;
		arranged.push(...round.sort(bySize));
	}
	arranged.push(...other);
	return arranged;
}

/** One page of a season read. */
export function seasonPage<T extends Row>(
	rows: readonly T[] | null | undefined,
	paging: SeasonPaging,
	page: number
): T[] {
	const start = Math.max(0, page) * SEASON_PAGE_SIZE;
	return arrangeSeasonRows(rows ?? [], paging).slice(start, start + SEASON_PAGE_SIZE);
}

/**
 * The episode context the season page sends with its DMM read, or null when it
 * sent none (any other caller), which keeps the plain size-ordered paging.
 *
 * `counts` is `season:episodes` pairs (`1:13,2:20`), `seasonCount` the show's
 * numbered seasons, `anime` 1 for a show with AniDB entries, `episode` the chip.
 */
export function parseSeasonPaging(
	season: number,
	query: Record<string, string | string[] | undefined>
): SeasonPaging | null {
	const first = (value: string | string[] | undefined) =>
		Array.isArray(value) ? value[0] : value;
	const counts = first(query.counts);
	if (typeof counts !== 'string') return null;

	const episodeCounts: Record<number, number> = {};
	for (const pair of counts.split(',').slice(0, 200)) {
		const match = /^(\d{1,4}):(\d{1,5})$/.exec(pair.trim());
		if (match) episodeCounts[Number(match[1])] = Number(match[2]);
	}
	const seasonCount = Number.parseInt(first(query.seasonCount) ?? '', 10);
	const raw = first(query.episode);
	let filter: TvEpisodeFilter | null = null;
	if (raw === 'packs' || raw === 'other') filter = raw;
	else if (typeof raw === 'string' && /^\d{1,4}$/.test(raw) && Number(raw) >= 1)
		filter = Number(raw);

	return {
		ctx: {
			season,
			episodeCounts,
			seasonCount: Number.isInteger(seasonCount) && seasonCount > 0 ? seasonCount : 0,
			anime: first(query.anime) === '1',
		},
		filter,
	};
}

/** The query parameters `parseSeasonPaging` reads, from the page's show info. */
export function seasonPagingParams(
	episodeCounts: Record<number | string, number> | undefined,
	seasonCount: number | undefined,
	anime: boolean,
	filter: TvEpisodeFilter | null
): string {
	const counts = Object.entries(episodeCounts ?? {})
		.filter(([season, count]) => /^\d+$/.test(season) && Number.isInteger(count) && count >= 0)
		.map(([season, count]) => `${season}:${count}`)
		.join(',');
	const params = new URLSearchParams({ counts, seasonCount: String(seasonCount ?? 0) });
	if (anime) params.set('anime', '1');
	if (filter !== null) params.set('episode', String(filter));
	return params.toString();
}
