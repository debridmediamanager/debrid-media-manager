import type { SearchResult } from '@/services/mediasearch';
import { DMM_SOURCE } from '@/utils/searchSources';

// Whose name and size a release takes when several sources list it: DMM's own
// record, then the addons. Fixed, because answers race: when the first to arrive
// won, Dune: Part Two listed 295 or 305 releases depending on it (2026-12-24),
// since the RD-blocked setting and the filter read the title.
const SOURCE_ORDER = [
	DMM_SOURCE,
	'torrentio',
	'torrentio-tor',
	'mediafusion',
	'mediafusion-tor',
	'peerflix',
	'peerflix-tor',
];
const rankOf = (source: string) => {
	const rank = SOURCE_ORDER.indexOf(source);
	return rank === -1 ? SOURCE_ORDER.length : rank;
};

// What a provider's file listing settles together (applyProviderFiles).
const LISTED = ['files', 'videoCount', 'medianFileSize', 'biggestFileSize', 'noVideos'] as const;

/** A release as its first source describes it, on a copy the checks may write to. */
const newRow = (result: SearchResult, source: string): SearchResult => ({
	...result,
	origin: { source, sizeSource: source, row: result },
});

/**
 * `row` once `source` has described it too: named by the better-placed source, sized
 * by the best-placed one that gives a size, with what the checks have found kept.
 */
function describedAlso(row: SearchResult, result: SearchResult, source: string): SearchResult {
	const { origin } = row;
	if (!origin) return row;
	const said = origin.row;
	const names = rankOf(source) < rankOf(origin.source);
	const sizes =
		result.fileSize > 0 && (!(said.fileSize > 0) || rankOf(source) < rankOf(origin.sizeSource));
	if (!names && !sizes) return row;

	const described = {
		...(names ? result : said),
		fileSize: sizes ? result.fileSize : said.fileSize,
	};
	const isListed = row.files !== said.files;
	const found = Object.entries(row).filter(
		([key, value]) =>
			value !== said[key as keyof SearchResult] ||
			(isListed && (LISTED as readonly string[]).includes(key))
	);
	return {
		...described,
		...Object.fromEntries(found),
		title: described.title,
		// The checks fill in a size only where no source gave one
		fileSize: described.fileSize || row.fileSize,
		origin: {
			source: names ? source : origin.source,
			sizeSource: sizes ? source : origin.sizeSource,
			row: described,
		},
	};
}

/**
 * Adds one source's answer to the rows on screen. A release is one row however
 * often it is listed, described by the best-placed source that lists it, so the
 * rows are the same whatever order the answers arrive in. Rows already there keep
 * their place (#370); `added` holds the new ones, in the answer's order.
 */
export function mergeSearchResults(
	rows: SearchResult[],
	answer: SearchResult[],
	source: string
): { rows: SearchResult[]; added: SearchResult[] } {
	const at = new Map(rows.map((row, index) => [row.hash, index]));
	const seen = new Set<string>();
	const added: SearchResult[] = [];
	let merged = rows;
	for (const result of answer) {
		if (!result.hash || seen.has(result.hash)) continue;
		seen.add(result.hash);
		const index = at.get(result.hash);
		if (index === undefined) {
			added.push(newRow(result, source));
			continue;
		}
		const row = describedAlso(rows[index], result, source);
		if (row === rows[index]) continue;
		if (merged === rows) merged = [...rows];
		merged[index] = row;
	}
	return { rows: merged, added };
}
