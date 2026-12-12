import type { SearchResult } from '@/services/mediasearch';
import { matrixSnapshotRow } from '@/test/utils/snapshotFixtures';
import { quickSearch } from '@/utils/quickSearch';
import { subtitleFilesOfRelease } from '@/utils/subtitleLanguages';
import { storedProbes } from '@/utils/torrentSnapshot';
import { describe, expect, it } from 'vitest';
import { subtitleCoverage } from './subtitleCoverage';

// zurg's recorded post of The Matrix (1999) 2160p Tigole, read the way
// /api/library/mediainfo answers it: 21 tagged subtitle tracks on the film and
// a second, subtitle-less video file (the written introduction).
const release = { files: storedProbes(matrixSnapshotRow.payload) };
const hash = matrixSnapshotRow.hash.toLowerCase();
const unscanned = 'f'.repeat(40);

const result = (h: string) => ({ hash: h, title: `release ${h.slice(0, 4)}` }) as SearchResult;

describe('subtitle languages of a recorded zurg probe', () => {
	const files = subtitleFilesOfRelease(release);

	it('reads every tagged subtitle track of the film as its bibliographic code', () => {
		expect(files[0].languages).toEqual([
			'ara',
			'chi',
			'cze',
			'dan',
			'eng',
			'fin',
			'ger',
			'gre',
			'hrv',
			'hun',
			'ita',
			'kor',
			'nob',
			'pol',
			'por',
			'rum',
			'rus',
			'spa',
			'swe',
			'tha',
			'tur',
		]);
	});

	it('matches subs: in any code form and leaves an unscanned release out either way', () => {
		const results = [result(hash), result(unscanned)];
		const map = subtitleCoverage(results, new Map([[hash, files]]));
		expect(map.get(hash)?.total).toBe(1);
		const hashes = (q: string) => quickSearch(q, results, map).map((r) => r.hash);

		expect(hashes('subs:es')).toEqual([hash]);
		expect(hashes('subs:ell')).toEqual([hash]);
		expect(hashes('subs:deu')).toEqual([hash]);
		// French is not on this release: a verified absence, not an unknown.
		expect(hashes('subs:fr')).toEqual([]);
		expect(hashes('-subs:fr')).toEqual([hash]);
		// The unscanned release matches neither a language nor its exclusion.
		expect(hashes('-subs:es')).toEqual([]);
	});
});
