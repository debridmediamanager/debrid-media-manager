import type { SearchResult } from '@/services/mediasearch';
import recorded from '@/test/fixtures/torrentSnapshot/subtitle-coverage-2026-12-12.json';
import ghosts from '@/test/fixtures/torrentSnapshot/zurg-direct-0.11.0-partial-pack.json';
import { describe, expect, it } from 'vitest';
import { quickSearch } from './quickSearch';
import { subtitleCoverage, subtitleStats } from './subtitleCoverage';
import { subtitleFilesOfRelease } from './subtitleLanguages';
import { createTvEpisodeReader } from './tvEpisodes';

// DMM snapshots, 2026-12-12. Kept only video/subtitle stream types, subtitle
// tags, duration, basename and bytes. Seven S1 episodes from a 62-video pack,
// two episodes of different seasons from a 30-video pack, and a single film.
const read = createTvEpisodeReader({
	season: 1,
	episodeCounts: { 1: 7 },
	seasonCount: 5,
	anime: false,
});
function setup(files: typeof recorded.mixed, episode?: number, movie = false) {
	const result = {
		hash: 'a',
		title: movie ? 'The Matrix' : 'Breaking Bad S01-S05',
		files: files.map((f, fileId) => ({ fileId, filename: f.path, filesize: f.bytes })),
		videoCount: files.length,
	} as SearchResult;
	const probes = new Map([
		['a', subtitleFilesOfRelease({ files: Object.fromEntries(files.map((f, i) => [i, f])) })],
	]);
	const map = subtitleCoverage(
		[result],
		probes,
		movie ? undefined : { read, filter: episode ?? null, seasonSize: 7 }
	);
	return { result, map, probes };
}
function search(files: typeof recorded.mixed, query: string, episode?: number, movie = false) {
	const { result, map } = setup(files, episode, movie);
	return quickSearch(query, [result], map).length;
}

describe('embedded subtitle coverage', () => {
	it('does not present episode five as Spanish coverage of the pack', () => {
		expect(search(recorded.mixed, 'subs:es')).toBe(0);
		expect(search(recorded.mixed, 'subs:ru')).toBe(1);
	});
	it('checks only the chosen episode', () => {
		expect(search(recorded.mixed, 'subs:es', 5)).toBe(1);
		expect(search(recorded.mixed, 'subs:es', 1)).toBe(0);
		expect(search(recorded.mixed, '-subs:es', 1)).toBe(1);
	});
	it('does not borrow a track from another season', () => {
		expect(search(recorded.otherSeason, 'subs:es', 1)).toBe(0);
	});
	it('does not infer absence from an untagged subtitle', () => {
		expect(search(recorded.untagged, '-subs:es', undefined, true)).toBe(0);
		expect(search(recorded.untagged, 'subs:en', undefined, true)).toBe(1);
	});
	it('does not infer absence or full coverage from a partial scan', () => {
		const partial = recorded.mixed.slice(0, 2);
		expect(search(partial, '-subs:es')).toBe(0);
		expect(search(partial, 'subs:ru')).toBe(0);
	});
});

it('shows mixed coverage separately and only includes partial matches on request', () => {
	const { result, map } = setup(recorded.mixed);
	expect(map.get('a')).toMatchObject({ total: 7, counts: { spa: 1, rus: 7 }, unknown: 0 });
	expect(subtitleStats('subs:es', [result], map)).toEqual({ partial: 1, unknown: 0 });
	expect(quickSearch('subs:es', [result], map, true)).toEqual([result]);
	expect(quickSearch('-subs:es', [result], map, true)).toEqual([]);
	expect(quickSearch('subs:es subs:fr -subs:ru', [result], map, true)).toEqual([]);
});
it('counts episodes once and resolves unnamed files only by unique size', () => {
	const { result, probes } = setup(recorded.mixed);
	const scope = { read, filter: 5, seasonSize: 7 };
	const files = probes.get('a')!;
	const file = { ...files[4], name: '' };
	const check = () => subtitleCoverage([result], new Map([['a', [file]]]), scope);
	expect(check().get('a')?.counts.spa).toBe(1);
	result.files.push({ ...result.files[0], filesize: file.bytes });
	expect(check().size).toBe(0);
});
it('counts untagged tracks as uncertain only for languages they could change', () => {
	const { result, map } = setup(recorded.untagged, undefined, true);
	expect(subtitleStats('-subs:es', [result], map)).toEqual({ unknown: 1, partial: 0 });
	expect(subtitleStats('subs:en', [result], map)).toEqual({ unknown: 0, partial: 0 });
});

it('keeps a partially probed season unknown when its length is unavailable', () => {
	const { result, probes } = setup(recorded.mixed.slice(0, 1));
	const coverage = subtitleCoverage([result], probes, { read, filter: null, seasonSize: 0 });
	expect(coverage.size).toBe(0);
});

it('counts gaps in a real zurg pass even without season metadata for a numbered range', () => {
	const files = subtitleFilesOfRelease({ files: ghosts.SelectedFiles });
	const result = { hash: 'g', title: 'Ghosts.US.S04E01-E04', videoCount: 4 } as SearchResult;
	const scope = {
		read: createTvEpisodeReader({ season: 4, episodeCounts: {}, seasonCount: 5, anime: false }),
		filter: null,
		seasonSize: 0,
	};
	const coverage = subtitleCoverage([result], new Map([['g', files]]), scope);
	expect(coverage.get('g')).toMatchObject({ total: 4, unknown: 2 });
	expect(quickSearch('subs:en', [result], coverage)).toEqual([]);
	expect(quickSearch('-subs:en', [result], coverage)).toEqual([]);
});
