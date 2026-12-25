// The `res:` search token, and the filter buttons that set it. A pattern alone cannot
// tell a resolution from a name: "4k" and "uhd" also stand in 1080p releases made from a
// UHD disc (`1080p.UHD.BluRay`, `DS4K 1080p`), in group names (`[H4KIG]`) and in scans.

/** The ones a button is offered for; `res:` also takes 1440p, 576p and 480p. */
export const RESOLUTIONS = ['2160p', '1080p', '720p'] as const;

// `20241080p` is a year and a resolution run together.
const NAMED = /(?:^|\D|(?:19|20)\d\d)(2160|1440|1080|720|576|480)[pi]/gi;
// A cropped `1920x800` and a 4:3 `1440x1080` are both 1080p. `2000x264` is no frame size.
const FRAME = /(?:^|\D)(\d{3,4})\s?x[\s-]?(?!26[456](?!\d))(\d{3,4})(?!\d)/gi;
const LEAST: [width: number, height: number, resolution: string][] = [
	[3200, 2000, '2160p'],
	[2400, 1400, '1440p'],
	[1800, 1000, '1080p'],
	[1200, 700, '720p'],
];
// Alone: `BluRay.1080.x264`, `HD720`. Not the size in `720MB`, the bitrate in `720kbps` or the
// width in `720x400`; `1080x265` is 1080 and x265.
const BARE =
	/(?:^|[^a-z\d\s]|[^-\s]\s|[^a-z](?:hd|bd|m))(2160|1080|720)(?!\d|[\s._]?(?:[kmg]b|[mg]ib)|\s?x(?!26[45])\s?\d)/gi;
// An anime episode can be 720 or 1080 (`One.Piece.1080.WEB-DL`), so one of those counts only once
// the title is over: after a year, a season or a quality, in brackets, or glued to `HD`.
const TITLE_OVER =
	/(?:^|\D)(?:19|20)\d\d(?!\d)|(?:^|[^a-z])[st]\d{1,2}(?!\d)|season|hdtv|hdrip|web|blu-?ray|bd-?rip|br-?rip|remux|hevc|avc|[xh][. ]?26[45]|(?:[[({]|[^a-z](?:hd|bd|m))$/i;
const FOUR_K = /(?:^|[^a-z\d])4k(?:hdr|uhd)?(?![a-z\d])/i;
const UHD = /(?:^|[^a-z\d])uhd(?![a-z\d])/i;
// `4K Remaster` names the scan, whatever the file is.
const UHD_SCAN =
	/(?:^|[^a-z\d])4k[-_. ]?(?:digital(?:ly)?[-_. ]?)?(?:remaster|restor|scan)[a-z]*/gi;

const heights = (title: string, pattern: RegExp) =>
	[...title.matchAll(pattern)].map((m) => `${m[1]}p`);

function framesOf(title: string): string[] {
	return [...title.matchAll(FRAME)].flatMap(([, width, height]) => {
		const large = LEAST.find(([w, h]) => Number(width) >= w || Number(height) >= h);
		return large?.[2] ?? (/^(?:576|480)$/.test(height) ? `${height}p` : []);
	});
}

function bareHeights(title: string): string[] {
	return [...title.matchAll(BARE)].flatMap((m) => {
		const before = title.slice(0, m.index + m[0].length - m[1].length);
		return m[1] === '2160' || TITLE_OVER.test(before) ? `${m[1]}p` : [];
	});
}

/** The resolutions a release name states: none when it says nothing, several for a mixed pack. */
export function resolutionsOf(title: string): string[] {
	const named = [...heights(title, NAMED), ...framesOf(title)];
	if (named.length) return [...new Set(named)];
	// Before a bare number, which may still be an episode; UHD may name the disc it came from.
	if (FOUR_K.test(title.replace(UHD_SCAN, ' '))) return ['2160p'];
	const bare = bareHeights(title);
	if (bare.length) return [...new Set(bare)];
	return UHD.test(title.replace(UHD_SCAN, ' ')) ? ['2160p'] : [];
}

/** The indexer feeds' subcategory for a release name, by its best resolution; null when it states none. */
export function resolutionTier(title: string): 'uhd' | 'hd' | 'sd' | null {
	const held = resolutionsOf(title);
	if (held.includes('2160p')) return 'uhd';
	if (held.some((r) => ['1440p', '1080p', '720p'].includes(r))) return 'hd';
	return held.length ? 'sd' : null;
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
