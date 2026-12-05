import { describe, expect, it, vi } from 'vitest';
import castNov14 from '../test/fixtures/searchCoverage/cast-2026-11-14.json';
import { summarizeCoverage, type StreamedTitle } from './searchCoverage';

// Search and the check's buckets share this list. Drop `tvSpecial` from it, as
// the hand-kept list of 2025-12-31 left out every TV film, and search stops
// offering them while `bucketOf` files them as left out on purpose.
vi.mock('../utils/imdbTitleTypes', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../utils/imdbTitleTypes')>();
	const movieTypes = actual.MOVIE_TITLE_TYPES.filter((t) => t !== 'tvSpecial');
	return {
		...actual,
		MOVIE_TITLE_TYPES: movieTypes,
		NON_THEATRICAL_MOVIE_TYPES: actual.NON_THEATRICAL_MOVIE_TYPES.filter(
			(t) => t !== 'tvSpecial'
		),
		isMovieTitleType: (type: string | null | undefined) =>
			(movieTypes as readonly string[]).includes(type ?? ''),
	};
});

describe('summarizeCoverage with a type gone from the shared list', () => {
	it('still alerts, since the check keeps its own list of types', () => {
		const lost: StreamedTitle[] = castNov14.titles.map((t) => ({
			...t,
			searchable: t.titleType === 'tvSpecial' ? false : t.searchable,
			users: t.users.length,
			userIds: t.users.map(String),
		}));
		const report = summarizeCoverage(lost, undefined, 2026);

		// The plain share no longer sees the specials at all.
		expect(report.share).toBeGreaterThanOrEqual(0.99);
		expect(report.shareOutsideDesign).toBeLessThan(0.999);
		expect(report.alerts.some((a) => /outside misses by design, under 99.9%$/.test(a))).toBe(
			true
		);
	});
});
