import recorded from '@/test/fixtures/scraped/tracker-s4-pages-2026-12-14.json';
import {
	SEASON_PAGE_SIZE,
	arrangeSeasonRows,
	parseSeasonPaging,
	seasonPage,
	seasonPagingParams,
	type SeasonPaging,
} from '@/utils/seasonPaging';
import { parseTvEpisode, type TvEpisodeContext } from '@/utils/tvEpisodes';
import { describe, expect, it } from 'vitest';

type Row = { hash: string; title: string; fileSize: number };

// Tracker season 4 as production stored it on 2026-12-14: 643 trusted rows.
const rows = recorded.pages.find((p) => p.table === 'ScrapedTrue')!.value as Row[];
const ctx: TvEpisodeContext = {
	season: 4,
	episodeCounts: { 1: 13, 2: 20, 3: 22, 4: 22 },
	seasonCount: 4,
	anime: false,
};
const kindOf = (title: string) => {
	const match = parseTvEpisode(title, ctx);
	return match.kind === 'episodes' ? `episode ${match.episodes[0]}` : match.kind;
};

describe('arrangeSeasonRows', () => {
	it('serves every row exactly once in either order', () => {
		for (const filter of [null, 9, 'packs', 'other'] as const) {
			const arranged = arrangeSeasonRows(rows, { ctx, filter });
			expect(new Set(arranged.map((r) => r.hash)).size).toBe(arranged.length);
		}
		expect(arrangeSeasonRows(rows, { ctx, filter: null })).toHaveLength(rows.length);
	});

	it('gives each episode and the packs one row per round, largest first, and other last', () => {
		const arranged = arrangeSeasonRows(rows, { ctx, filter: null });
		const groups = new Set(arranged.map((r) => kindOf(r.title)).filter((k) => k !== 'other'));
		// The first round is one row of each group.
		const firstRound = arranged.slice(0, groups.size).map((r) => kindOf(r.title));
		expect(new Set(firstRound)).toEqual(groups);
		const firstOther = arranged.findIndex((r) => kindOf(r.title) === 'other');
		expect(arranged.slice(firstOther).every((r) => kindOf(r.title) === 'other')).toBe(true);
		// Within a group the rows keep size order.
		const nine = arranged.filter((r) => kindOf(r.title) === 'episode 9').map((r) => r.fileSize);
		expect(nine).toEqual([...nine].sort((a, b) => b - a));
	});

	it('breaks size ties by hash, so pages never repeat or skip a row', () => {
		const tied = [
			{ hash: 'b', title: 'Show S04E01 720p', fileSize: 700 },
			{ hash: 'a', title: 'Show S04E01 720p', fileSize: 700 },
		];
		const paging: SeasonPaging = { ctx, filter: 1 };
		expect(arrangeSeasonRows(tied, paging).map((r) => r.hash)).toEqual(['a', 'b']);
		expect(arrangeSeasonRows([...tied].reverse(), paging).map((r) => r.hash)).toEqual([
			'a',
			'b',
		]);
	});

	it('reads a row without a title as placing nothing here', () => {
		const untitled = [{ hash: 'x', title: null, fileSize: 1 }];
		expect(arrangeSeasonRows(untitled, { ctx, filter: null })).toEqual(untitled);
		expect(arrangeSeasonRows(untitled, { ctx, filter: 9 })).toEqual([]);
	});
});

describe('seasonPage', () => {
	it('slices fifty rows a page and tolerates an empty read', () => {
		expect(seasonPage(rows, { ctx, filter: null }, 0)).toHaveLength(SEASON_PAGE_SIZE);
		expect(seasonPage(undefined, { ctx, filter: 9 }, 0)).toEqual([]);
		expect(seasonPage(rows, { ctx, filter: 9 }, 99)).toEqual([]);
	});
});

describe('season paging parameters', () => {
	it('round-trips what the page sends', () => {
		const query = Object.fromEntries(
			new URLSearchParams(
				seasonPagingParams({ '1': 13, '2': 20, '3': 22, '4': 22 }, 4, false, 9)
			)
		);
		expect(parseSeasonPaging(4, query)).toEqual({ ctx, filter: 9 });

		const anime = Object.fromEntries(
			new URLSearchParams(seasonPagingParams({ 0: 2, 1: 12 }, 1, true, 'packs'))
		);
		expect(parseSeasonPaging(1, anime)).toEqual({
			ctx: { season: 1, episodeCounts: { 0: 2, 1: 12 }, seasonCount: 1, anime: true },
			filter: 'packs',
		});
	});

	it('keeps the plain paging for a caller that sends no context', () => {
		expect(parseSeasonPaging(4, { page: '1', episode: '9' })).toBeNull();
	});

	it('ignores malformed counts and chips', () => {
		expect(
			parseSeasonPaging(2, { counts: '1:13,x:4,2:,3:9', seasonCount: '-1', episode: '0' })
		).toEqual({
			ctx: { season: 2, episodeCounts: { 1: 13, 3: 9 }, seasonCount: 0, anime: false },
			filter: null,
		});
	});
});
