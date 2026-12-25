import type { SearchResult } from '@/services/mediasearch';
import { isCyrillicLed } from '@/utils/cyrillicLed';
import { isAvailable } from '@/utils/results';

/** What the viewer prefers, in the filter box's own terms: `res:1080p quality:bluray size:7-15`. */
export const BEST_MATCH_SETTING = 'settings:bestMatch';

/** More terms than this add nothing a viewer could follow, and would outgrow the score. */
const MAX_TERMS = 20;

/**
 * How well each row fits: the one meeting more of the terms scores higher, and between rows
 * meeting as many, the one meeting an earlier term. `keep` is the page's own filter.
 */
export function bestMatchScores<T>(
	preference: string,
	rows: T[],
	keep: (term: string, rows: T[]) => T[]
): Map<T, number> {
	const terms = preference.trim().split(/\s+/).filter(Boolean).slice(0, MAX_TERMS);
	const scores = new Map<T, number>();
	terms.forEach((term, i) => {
		const worth = 2 ** terms.length + 2 ** (terms.length - 1 - i);
		let kept: T[] = [];
		try {
			kept = keep(term, rows);
		} catch {
			// Saved in Settings, so a term too long to run as a pattern would fail every page.
		}
		for (const row of kept) scores.set(row, (scores.get(row) ?? 0) + worth);
	});
	return scores;
}

/** Rows by score within each group, rows of the same score left in the order they came. */
export function byBestMatch<T>(
	rows: T[],
	scores: Map<T, number>,
	groupOf: (row: T) => number = () => 0
): T[] {
	return rows
		.map((row) => ({ row, group: groupOf(row), score: scores.get(row) ?? 0 }))
		.sort((a, b) => a.group - b.group || b.score - a.score)
		.map(({ row }) => row);
}

/** The groups results are listed in whatever is preferred: cached first, Russian-led names last. */
export const torrentGroup = (row: SearchResult) =>
	(isAvailable(row) ? 0 : 2) + (isCyrillicLed(row.title) ? 1 : 0);
