// The `res:` search token, and the filter buttons that set it. A pattern alone cannot
// tell a resolution from a name: "4k" and "uhd" also stand in 1080p releases made from a
// UHD disc (`1080p.UHD.BluRay`, `DS4K 1080p`), in group names (`[H4KIG]`) and in scans.

/** The ones a button is offered for; `res:` also takes 1440p, 576p and 480p. */
export const RESOLUTIONS = ['2160p', '1080p', '720p'] as const;

// With its p or i, or as the height of a frame size: `1080p`, `1080i`, `1280x720`.
const NAMED =
	/(?:^|\D)(2160|1440|1080|720|576|480)[pi]|\d{3,4}\s?x[\s-]?(2160|1440|1080|720|576|480)(?!\d)/gi;
// Alone: `BluRay.1080.x264`, `HD720`. Not the episode in `S01E1080` or `One Piece - 1080`, the
// size in `720MB`, the bitrate in `720kbps` or the width in `720x400`; `1080x265` is 1080 and x265.
const BARE =
	/(?:^|[^a-z\d\s]|[^-\s]\s|[^a-z](?:hd|m))(2160|1080|720)(?!\d|\s?(?:[kmg]b|[mg]ib)|\s?x(?!26[45])\s?\d)/gi;
const FOUR_K = /(?:^|[^a-z\d])4k(?![a-z\d])/i;
const UHD = /(?:^|[^a-z\d])uhd(?![a-z\d])/i;
// `4K Remaster` names the scan, whatever the file is.
const UHD_SCAN =
	/(?:^|[^a-z\d])4k[-_. ]?(?:digital(?:ly)?[-_. ]?)?(?:remaster|restor|scan)[a-z]*/gi;

const heights = (title: string, pattern: RegExp) =>
	[...title.matchAll(pattern)].map((m) => `${m[1] ?? m[2]}p`);

/** The resolutions a release name states: none when it says nothing, several for a mixed pack. */
export function resolutionsOf(title: string): string[] {
	const named = heights(title, NAMED);
	if (named.length) return [...new Set(named)];
	// Before a bare number, which may still be an episode; UHD may name the disc it came from.
	if (FOUR_K.test(title.replace(UHD_SCAN, ' '))) return ['2160p'];
	const bare = heights(title, BARE);
	if (bare.length) return [...new Set(bare)];
	return UHD.test(title.replace(UHD_SCAN, ' ')) ? ['2160p'] : [];
}

/** `1080`, `1080p` and `1080i` are one resolution, and 4k and uhd are 2160p. */
const normalized = (value: string) =>
	/^(?:4k|uhd)$/i.test(value) ? '2160p' : `${value.replace(/[pi]$/i, '')}p`;

// Each button counts every row again on every keystroke, and a season can have thousands.
const known = new WeakMap<object, { title: string; held: string[] }>();

/** `value` is what follows `res:`. */
export function matchesResolution(row: { title: string }, value: string): boolean {
	let entry = known.get(row);
	if (entry?.title !== row.title) {
		entry = { title: row.title, held: resolutionsOf(row.title) };
		known.set(row, entry);
	}
	return entry.held.includes(normalized(value));
}

// A typed `1080p`, such as a default filter, is the same choice, so a button replaces or clears
// it too. `4k` and `uhd` are not: they also find 1080p releases of a UHD disc.
const RESOLUTION_TERM = /^(?:res:\S*|(?:2160|1440|1080|720|576|480)[pi])$/i;

export function hasResolutionToken(query: string, resolution: string): boolean {
	return query
		.split(/\s+/)
		.some(
			(term) =>
				RESOLUTION_TERM.test(term) && normalized(term.replace(/^res:/i, '')) === resolution
		);
}

/** Set the one resolution to filter to, or clear it when it is already set. */
export function toggleResolutionToken(query: string, resolution: string): string {
	const rest = query.split(/\s+/).filter((term) => term && !RESOLUTION_TERM.test(term));
	if (!hasResolutionToken(query, resolution)) rest.push(`res:${resolution}`);
	return rest.join(' ');
}
