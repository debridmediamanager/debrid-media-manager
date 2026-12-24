import { transformExternalStream } from '@/hooks/useExternalSources';
import type { SearchResult } from '@/services/mediasearch';
import answers from '@/test/fixtures/searchSources/dune-part-two-2026-12-24.json';
import { isRdBlockedFilename } from '@/utils/libraryFilters';
import { mergeSearchResults } from '@/utils/mergeSearchResults';
import { sortByBiggest } from '@/utils/results';
import { describe, expect, it } from 'vitest';

// What each source answered for Dune: Part Two (tt15239678) on 2026-12-24.
const streams = (source: 'torrentio' | 'peerflix') =>
	(answers[source] as unknown[]).map((s) => transformExternalStream(s, source)!).filter(Boolean);
const SOURCES: Record<string, SearchResult[]> = {
	DMM: answers.dmm as unknown as SearchResult[],
	torrentio: streams('torrentio'),
	peerflix: streams('peerflix'),
};
const ORDERS = [
	['DMM', 'torrentio', 'peerflix'],
	['DMM', 'peerflix', 'torrentio'],
	['torrentio', 'DMM', 'peerflix'],
	['torrentio', 'peerflix', 'DMM'],
	['peerflix', 'DMM', 'torrentio'],
	['peerflix', 'torrentio', 'DMM'],
];
const listed = (order: string[]) =>
	order.reduce<SearchResult[]>((rows, source) => {
		const merged = mergeSearchResults(rows, SOURCES[source], source);
		return [...merged.rows, ...merged.added];
	}, []);

const release = (over: Partial<SearchResult>) =>
	({ hash: 'a'.repeat(40), title: 'Release', fileSize: 100, files: [], ...over }) as SearchResult;

describe('mergeSearchResults', () => {
	it('lists the same rows whichever source answers first', () => {
		const first = sortByBiggest(listed(ORDERS[0]));
		for (const order of ORDERS.slice(1)) expect(sortByBiggest(listed(order))).toEqual(first);
	});

	it('hides the same RD-blocked releases whichever source answers first', () => {
		const shown = ORDERS.map(
			(order) => listed(order).filter((r) => !isRdBlockedFilename(r.title)).length
		);
		expect(new Set(shown).size).toBe(1);
	});

	it('gives a release named twice in one answer one row', () => {
		for (const order of ORDERS) {
			const hashes = listed(order).map((r) => r.hash);
			expect(new Set(hashes).size).toBe(hashes.length);
		}
	});

	it('keeps the place of a row and what the checks learned when a better source names it', () => {
		const other = release({ hash: 'b'.repeat(40) });
		const { added } = mergeSearchResults([], [other, release({ title: 'peer' })], 'peerflix');
		const files = [{ fileId: 1, filename: 'film.mkv', filesize: 5 }];
		// The checks write to the row itself
		Object.assign(added[1], { rdAvailable: true, rdFiles: files, files, biggestFileSize: 7 });

		const answer = [release({ title: 'DMM title', fileSize: 120, biggestFileSize: 120 })];
		const { rows, added: fresh } = mergeSearchResults(added, answer, 'DMM');
		expect(fresh).toEqual([]);
		expect(rows[0]).toBe(added[0]);
		expect(rows[1]).toMatchObject({
			title: 'DMM title',
			fileSize: 120,
			rdAvailable: true,
			rdFiles: files,
			files,
			biggestFileSize: 7,
		});
	});

	// A listing that confirms the addon's own count still has to outlive DMM's row,
	// which has none.
	it('keeps a listing that agrees with what the first source said', () => {
		const { added } = mergeSearchResults([], [release({ videoCount: 1 })], 'peerflix');
		const files = [{ fileId: 1, filename: 'film.mkv', filesize: 5 }];
		Object.assign(added[0], { files, videoCount: 1, rdAvailable: true });
		const { rows } = mergeSearchResults(added, [release({})], 'DMM');
		expect(rows[0]).toMatchObject({ files, videoCount: 1 });
	});

	it('takes the size from the best-placed source that has one', () => {
		const sizes: Record<string, number> = { DMM: 0, torrentio: 700, peerflix: 500 };
		for (const order of ORDERS) {
			const rows = order.reduce<SearchResult[]>((so, source) => {
				const answer = [release({ title: source, fileSize: sizes[source] })];
				const merged = mergeSearchResults(so, answer, source);
				return [...merged.rows, ...merged.added];
			}, []);
			expect(rows).toMatchObject([{ title: 'DMM', fileSize: 700 }]);
		}
	});

	it('keeps a size a check filled in while no source has one', () => {
		const { added } = mergeSearchResults([], [release({ fileSize: 0 })], 'peerflix');
		added[0].fileSize = 900;
		const { rows } = mergeSearchResults(added, [release({ fileSize: 0 })], 'DMM');
		expect(rows[0].fileSize).toBe(900);
	});

	it('leaves the rows alone when a lesser source lists them too', () => {
		const { added } = mergeSearchResults([], [release({ title: 'DMM title' })], 'DMM');
		expect(mergeSearchResults(added, [release({ title: 'peer' })], 'peerflix').rows).toBe(
			added
		);
	});
});
