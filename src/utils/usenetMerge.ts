import type { EasynewsResult } from '@/services/easynews';
import type { UsenetResult } from '@/services/nzb2rd';
import { matchesResolution } from '@/utils/resolutionTokens';

// The Usenet tab lists the shared indexers' postings and the visitor's own Easynews
// search in one table. Most of a title's Easynews files are the very posts an indexer
// lists (64 of 158 Oppenheimer rows on 2026-12-16, 71 by name alone), so those become one row offering
// both sets of buttons rather than two rows with the same name.

/** One row of the Usenet table: an indexer posting, an Easynews file, or both. */
export interface UsenetRelease {
	key: string;
	title: string;
	size: number;
	isPack?: boolean;
	indexer?: UsenetResult;
	easynews?: EasynewsResult;
}

/**
 * A release name with case, punctuation and a trailing file extension dropped: Easynews
 * lists `oppenheimer.2023.1080p.bluray.h264-pristine` where the indexer has
 * `Oppenheimer.2023.1080p.BluRay.H264-PRiSTiNE`, and some indexer posts are named after
 * their `.mkv`.
 */
export const releaseName = (title: string) =>
	title
		.trim()
		.toLowerCase()
		.replace(/\.(mkv|mp4|m4v|avi|ts|rar|par2|nzb)$/, '')
		.replace(/[^a-z0-9]+/g, '');

/**
 * How big an Easynews file may be against a same-named indexer posting and still be
 * that posting. Easynews sizes the video file; the indexer sizes the whole post, par2
 * and packing included. On Oppenheimer (2026-12-16) the 67 same-named pairs that are one post ran 0.807-0.959,
 * while same-named different uploads ran 0.31, 0.61 and 9.8.
 */
export const SAME_POST_RATIO = { min: 0.75, max: 1.05 } as const;

const easynewsHash = (path: string) => path.slice(0, path.indexOf('.'));

function sizeFits(easynews: number, indexer: number): boolean {
	// An indexer that reported no size cannot rule a pair out.
	if (!easynews || !indexer) return true;
	const ratio = easynews / indexer;
	return ratio >= SAME_POST_RATIO.min && ratio <= SAME_POST_RATIO.max;
}

const both = (indexer: UsenetResult, easynews: EasynewsResult): UsenetRelease => ({
	key: `${indexer.id}|${easynews.path}`,
	title: indexer.title,
	// The posting's size, as every indexer-only row shows, so the column sorts one way.
	size: indexer.size || easynews.size,
	isPack: indexer.isPack,
	indexer,
	easynews,
});

/**
 * Pairs each Easynews file with at most one indexer posting: first the posting DMM
 * stored from that very file (`en:<hash>`), then a same-named posting of a fitting size,
 * the closest first. Anything left unpaired keeps a row of its own.
 */
export function mergeReleases(
	indexer: UsenetResult[],
	easynews: EasynewsResult[]
): UsenetRelease[] {
	const pairedIndexer = new Map<string, EasynewsResult>();
	const pairedEasynews = new Set<string>();

	const byId = new Map(indexer.map((r) => [r.id, r]));
	for (const file of easynews) {
		const stored = byId.get(`en:${easynewsHash(file.path)}`);
		if (stored && !pairedIndexer.has(stored.id)) {
			pairedIndexer.set(stored.id, file);
			pairedEasynews.add(file.path);
		}
	}

	const postingsByName = new Map<string, UsenetResult[]>();
	for (const posting of indexer) {
		if (pairedIndexer.has(posting.id)) continue;
		const name = releaseName(posting.title);
		postingsByName.set(name, [...(postingsByName.get(name) ?? []), posting]);
	}
	const candidates: { posting: UsenetResult; file: EasynewsResult; distance: number }[] = [];
	for (const file of easynews) {
		if (pairedEasynews.has(file.path)) continue;
		for (const posting of postingsByName.get(releaseName(file.title)) ?? []) {
			if (!sizeFits(file.size, posting.size)) continue;
			const distance =
				file.size && posting.size ? Math.abs(Math.log(file.size / posting.size)) : 1;
			candidates.push({ posting, file, distance });
		}
	}
	candidates.sort((a, b) => a.distance - b.distance);
	for (const { posting, file } of candidates) {
		if (pairedIndexer.has(posting.id) || pairedEasynews.has(file.path)) continue;
		pairedIndexer.set(posting.id, file);
		pairedEasynews.add(file.path);
	}

	const rows: UsenetRelease[] = indexer.map((posting) => {
		const file = pairedIndexer.get(posting.id);
		return file
			? both(posting, file)
			: {
					key: posting.id,
					title: posting.title,
					size: posting.size,
					isPack: posting.isPack,
					indexer: posting,
				};
	});
	for (const file of easynews) {
		if (pairedEasynews.has(file.path)) continue;
		rows.push({ key: file.path, title: file.title, size: file.size, easynews: file });
	}
	return rows;
}

/**
 * The torrent tab's filter box, for release names: every space-separated term must match
 * (as a case-insensitive regex, or literally when it is not one), and a `-term` must not.
 */
export function filterReleases<T extends { title: string }>(query: string, rows: T[]): T[] {
	const terms = query
		.trim()
		.split(/\s+/)
		.filter((t) => t && t !== '-');
	if (terms.length === 0) return rows;
	const tests = terms.map((term) => {
		const exclude = term.startsWith('-');
		const q = exclude ? term.slice(1) : term;
		let matches: (title: string) => boolean;
		if (/^res:/i.test(q)) {
			return (row: T) => matchesResolution(row, q.slice(4)) !== exclude;
		}
		try {
			const re = new RegExp(q, 'i');
			matches = (title) => re.test(title);
		} catch {
			matches = (title) => title.toLowerCase().includes(q.toLowerCase());
		}
		return (row: T) => matches(row.title) !== exclude;
	});
	return rows.filter((row) => tests.every((test) => test(row)));
}
