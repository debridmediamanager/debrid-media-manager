/**
 * When DMM first saw a release. No source records an upload date, so this is the closest
 * there is: when the release was first judged for its title (`ScrapedVerdict.createdAt`).
 */

/**
 * As many releases first seen in one instant is a page judged in bulk, which says when DMM
 * read the page and nothing about the releases. On 2026-12-28 the largest batch of a film
 * in cinemas (tt21357150, 161 releases) was 16; under this limit 7% of the releases of
 * titles from before 2025 kept a date, most of theirs being batches of hundreds.
 */
export const BULK_BATCH = 20;

/** The dates that say something about a release, by lowercase hash. */
export function releaseDates(seen: { hash: string; firstSeen: Date }[]): Map<string, Date> {
	const batches = new Map<number, number>();
	for (const { firstSeen } of seen) {
		const at = firstSeen.getTime();
		batches.set(at, (batches.get(at) ?? 0) + 1);
	}
	return new Map(
		seen
			.filter(({ firstSeen }) => batches.get(firstSeen.getTime())! < BULK_BATCH)
			.map(({ hash, firstSeen }) => [hash.toLowerCase(), firstSeen])
	);
}

/** Newest first; rows of no known date follow, and ties stay, in the order they came. */
export const byNewest = <T extends { firstSeen?: string }>(rows: T[]): T[] =>
	rows
		.map((row) => ({ row, at: row.firstSeen ? Date.parse(row.firstSeen) : 0 }))
		.sort((a, b) => b.at - a.at)
		.map(({ row }) => row);
