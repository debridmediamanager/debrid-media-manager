import type { SearchResult } from '@/services/mediasearch';
import oppenheimer from '@/test/fixtures/usenetMerge/oppenheimer-tt15398776.json';
import { describe, expect, it } from 'vitest';
import { bestMatchScores, byBestMatch, torrentGroup } from './bestMatch';
import { quickSearch } from './quickSearch';
import { filterReleases } from './usenetMerge';

const releases = oppenheimer.indexer as { title: string; size: number }[];
const ranked = (preference: string) => {
	const bySize = [...releases].sort((a, b) => b.size - a.size);
	return byBestMatch(bySize, bestMatchScores(preference, bySize, filterReleases));
};

// GitHub #202: "a user might prefer releases named `1080p`, `bluray`, and a file size of
// between 7GB and 15GB", on the 129 postings live for Oppenheimer on 2026-12-16.
describe('best match on the example of #202', () => {
	const fits = (r: { title: string; size: number }) =>
		/1080p/i.test(r.title) && /blu-?ray|bdrip/i.test(r.title) && r.size / 1024 ** 3 >= 7;

	it.each(['res:1080p quality:bluray size:7-15', '1080p bluray size:7-15'])(
		'puts what meets all three of "%s" first and drops nothing',
		(preference) => {
			const list = ranked(preference);
			const all = filterReleases(preference, releases);
			expect(all.length).toBeGreaterThan(1);
			expect(new Set(list.slice(0, all.length))).toEqual(new Set(all));
			expect(list.slice(0, all.length).every(fits)).toBe(true);
			expect(list).toHaveLength(releases.length);
			expect(new Set(list)).toEqual(new Set(releases));
		}
	);

	it('keeps equal fits biggest first', () => {
		const top = ranked('res:1080p quality:bluray size:7-15').slice(0, 3);
		expect(top.map((r) => r.size)).toEqual(top.map((r) => r.size).sort((a, b) => b - a));
	});
});

describe('bestMatchScores', () => {
	const keep = (term: string, rows: string[]) => rows.filter((r) => r.includes(term));
	const order = (preference: string, rows: string[]) =>
		byBestMatch(rows, bestMatchScores(preference, rows, keep));

	it('ranks more terms met above an earlier term met', () => {
		expect(order('a b c', ['-', 'c', 'b', 'a', 'bc', 'ab', 'abc'])).toEqual([
			'abc',
			'ab',
			'bc',
			'a',
			'b',
			'c',
			'-',
		]);
	});

	it('leaves the order alone with nothing preferred or nothing met', () => {
		expect(order('  ', ['b', 'a'])).toEqual(['b', 'a']);
		expect(order('z', ['b', 'a'])).toEqual(['b', 'a']);
	});
});

describe('best match on torrents', () => {
	const row = (title: string, over: Partial<SearchResult> = {}) =>
		({ title, hash: title, fileSize: 10240, ...over }) as SearchResult;

	const keepTorrents = (term: string, all: SearchResult[]) => quickSearch(term, all);

	it('keeps cached results first and releases named in Russian last in each group', () => {
		const rows = [
			row('Film 2020 2160p', { rdAvailable: true }),
			row('Film 2020 1080p', { rdAvailable: true }),
			row('Фильм 2020 1080p', { rdAvailable: true }),
			row('Film 2020 720p'),
			row('Film 2020 1080p uncached'),
		];
		const scores = bestMatchScores('res:1080p', rows, keepTorrents);
		expect(byBestMatch(rows, scores, torrentGroup).map((r) => r.title)).toEqual([
			'Film 2020 1080p',
			'Film 2020 2160p',
			'Фильм 2020 1080p',
			'Film 2020 1080p uncached',
			'Film 2020 720p',
		]);
	});

	// The filter box takes these; a preference typed the same way must not break the page.
	it.each(['videos:>1', '-cam', '(1080p', '*', 'size:', 'a'.repeat(40_000)])(
		'takes "%s"',
		(preference) => {
			const rows = [row('Film 2020 1080p'), row('Film 2020 CAM')];
			const scores = bestMatchScores(preference, rows, keepTorrents);
			expect(byBestMatch(rows, scores, torrentGroup)).toHaveLength(2);
		}
	);
});
