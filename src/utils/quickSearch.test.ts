import { describe, expect, it } from 'vitest';
import { quickSearch, quickSearchLibrary } from './quickSearch';
import { normalizeLanguage } from './subtitleLanguages';

describe('quickSearchLibrary', () => {
	const data: any[] = [
		{ id: 'rd:123', filename: 'Some Movie.mkv', hash: 'h1', serviceStatus: 'downloaded' },
		{ id: 'ad:456', filename: 'Show S01E01', hash: 'h2', serviceStatus: 'downloading' },
		{ id: 'tb:789', filename: 'Another.Thing', hash: 'h3', serviceStatus: 'queued' },
	];

	it('filters by filename regex or id/hash/status terms', () => {
		expect(quickSearchLibrary('Movie', data).length).toBe(1);
		expect(quickSearchLibrary('rd:', data).length).toBe(1);
		expect(quickSearchLibrary('123', data).length).toBe(1);
		expect(quickSearchLibrary('h2', data).length).toBe(1);
		expect(quickSearchLibrary('queued', data).length).toBe(1);
	});

	it('returns empty for invalid regex that matches nothing', () => {
		expect(quickSearchLibrary('(', data).length).toBe(0);
	});
});

describe('quickSearch', () => {
	const data: any[] = [
		{ title: 'Some Movie', hash: 'h1', videoCount: 2 },
		{ title: 'Show S01', hash: 'h2', videoCount: 10 },
		{ title: 'Another', hash: 'h3', videoCount: 0 },
	];

	it('supports videos:N, videos:<N, videos:>N filters', () => {
		expect(quickSearch('videos:2', data).length).toBe(1);
		expect(quickSearch('videos:<3', data).length).toBe(2);
		expect(quickSearch('videos:>3', data).length).toBe(1);
	});

	it('handles exclusion tokens and regex errors', () => {
		expect(quickSearch('Movie -Another', data).length).toBe(1);
		expect(quickSearch('(', data).length).toBe(0);
	});

	describe('availability filters', () => {
		const availability: any[] = [
			{ title: 'Cached in RD', hash: 'a1', rdAvailable: true },
			{ title: 'Cached in AD', hash: 'a2', adAvailable: true },
			{ title: 'Cached in TB', hash: 'a3', tbAvailable: true },
			{ title: 'Cached in RD and TB', hash: 'a4', rdAvailable: true, tbAvailable: true },
			{ title: 'Not cached anywhere', hash: 'a5' },
			{ title: 'Cached in PM', hash: 'a6', pmAvailable: true },
			{ title: 'Cached in OC', hash: 'a7', ocAvailable: true },
		];

		it('filters by a single service', () => {
			expect(quickSearch('is:rd', availability).map((r) => r.hash)).toEqual(['a1', 'a4']);
			expect(quickSearch('is:ad', availability).map((r) => r.hash)).toEqual(['a2']);
			expect(quickSearch('is:tb', availability).map((r) => r.hash)).toEqual(['a3', 'a4']);
			expect(quickSearch('is:pm', availability).map((r) => r.hash)).toEqual(['a6']);
			expect(quickSearch('is:oc', availability).map((r) => r.hash)).toEqual(['a7']);
		});

		it('filters by cached in any service and by uncached', () => {
			// Offcloud has to be in the aggregate too: Premiumize was left out of it
			// at first (97a28e0f) and an is:cached filter then hid rows that were
			// perfectly playable.
			expect(quickSearch('is:cached', availability).map((r) => r.hash)).toEqual([
				'a1',
				'a2',
				'a3',
				'a4',
				'a6',
				'a7',
			]);
			expect(quickSearch('is:uncached', availability).map((r) => r.hash)).toEqual(['a5']);
		});

		it('combines with other terms and supports exclusion', () => {
			expect(quickSearch('is:rd tb', availability).map((r) => r.hash)).toEqual(['a4']);
			expect(quickSearch('-is:rd', availability).map((r) => r.hash)).toEqual([
				'a2',
				'a3',
				'a5',
				'a6',
				'a7',
			]);
		});

		it('matches nothing for an unknown service', () => {
			expect(quickSearch('is:xx', availability).length).toBe(0);
		});

		it('counts a Debrid-Link row as cached, under is:dl and is:cached alike', () => {
			// Debrid-Link's probe is the bare-hash add, so `dlAvailable` is a real
			// answer now and filters like every other service's flag. A hash the
			// sweep could not reach is left unset rather than set false, so it
			// still falls on the uncached side without ever being claimed as one.
			const withDl = [...availability, { title: 'In DL', hash: 'a8', dlAvailable: true }];

			expect(quickSearch('is:dl', withDl).map((r) => r.hash)).toEqual(['a8']);
			expect(quickSearch('is:cached', withDl).map((r) => r.hash)).toContain('a8');
			expect(quickSearch('is:uncached', withDl).map((r) => r.hash)).toEqual(['a5']);
		});
	});
});

describe('quickSearch subs:', () => {
	const data: any[] = [
		{ title: 'Greek and English', hash: 'AAA', videoCount: 1 },
		{ title: 'English only', hash: 'bbb', videoCount: 1 },
		{ title: 'Probed, no tagged subs', hash: 'ccc', videoCount: 1 },
		{ title: 'Never probed', hash: 'ddd', videoCount: 1 },
	];
	const video = (...codes: string[]) => ({
		total: 1,
		unit: 'video' as const,
		unknown: 0,
		counts: Object.fromEntries(codes.map((code) => [code, 1])),
	});
	const subtitles = new Map([
		['aaa', video('eng', 'gre')],
		['bbb', video('eng')],
		['ccc', video()],
	]);
	const titles = (query: string) => quickSearch(query, data, subtitles).map((r) => r.title);

	it('matches el, ell and gre alike, whatever the case of the hash', () => {
		expect(titles('subs:el')).toEqual(['Greek and English']);
		expect(titles('subs:ell')).toEqual(['Greek and English']);
		expect(titles('subs:GRE')).toEqual(['Greek and English']);
	});

	it('never counts an unknown release as having or lacking a language', () => {
		expect(titles('subs:en')).toEqual(['Greek and English', 'English only']);
		expect(titles('-subs:el')).toEqual(['English only', 'Probed, no tagged subs']);
	});

	it('matches nothing for a code that is not a language, or without languages', () => {
		expect(titles('subs:zz')).toEqual([]);
		expect(quickSearch('subs:el', data)).toEqual([]);
	});

	it('ANDs with the other terms', () => {
		expect(titles('subs:en only')).toEqual(['English only']);
	});

	it('treats a track tagged ht and one tagged hat as the same language', () => {
		const haitian = [
			{ title: 'Tagged ht', hash: 'h1', videoCount: 1 },
			{ title: 'Tagged hat', hash: 'h2', videoCount: 1 },
			{ title: 'French', hash: 'h3', videoCount: 1 },
		] as any[];
		const known = new Map([
			['h1', video(normalizeLanguage('ht')!)],
			['h2', video(normalizeLanguage('hat')!)],
			['h3', video('fre')],
		]);
		for (const q of ['subs:ht', 'subs:hat']) {
			expect(quickSearch(q, haitian, known).map((r) => r.title)).toEqual([
				'Tagged ht',
				'Tagged hat',
			]);
		}
		expect(quickSearch('-subs:hat', haitian, known).map((r) => r.title)).toEqual(['French']);
	});
});
