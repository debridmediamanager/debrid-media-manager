import { matchesResolution } from '@/utils/resolutionTokens';

// The filter terms read from a release's name or size, shared by the torrent and Usenet
// tabs: `res:1080p`, `size:5-15` (GB), `quality:remux`, `codec:x265` and `hdr:dv`.

type NamedKind = 'quality' | 'codec' | 'hdr';
export type ReleaseTermKind = 'size' | NamedKind;

export interface ReleaseOption {
	/** What follows `size:`, `quality:`, `codec:` or `hdr:`. */
	value: string;
	label: string;
}

export const RELEASE_OPTIONS: Record<ReleaseTermKind, ReleaseOption[]> = {
	size: [
		{ value: '<2', label: 'Under 2 GB' },
		{ value: '2-5', label: '2–5 GB' },
		{ value: '5-15', label: '5–15 GB' },
		{ value: '15-40', label: '15–40 GB' },
		{ value: '>40', label: '40 GB and over' },
	],
	quality: [
		{ value: 'remux', label: 'Remux' },
		{ value: 'bluray', label: 'BluRay' },
		{ value: 'web-dl', label: 'WEB-DL' },
		{ value: 'webrip', label: 'WEBRip' },
		{ value: 'hdtv', label: 'HDTV' },
		{ value: 'dvd', label: 'DVD' },
		{ value: 'cam', label: 'CAM / TS' },
	],
	codec: [
		{ value: 'x265', label: 'x265 / HEVC' },
		{ value: 'x264', label: 'x264 / AVC' },
		{ value: 'av1', label: 'AV1' },
		{ value: 'xvid', label: 'XviD / DivX' },
	],
	hdr: [
		{ value: 'dv', label: 'Dolby Vision' },
		{ value: 'hdr', label: 'HDR10 / HDR' },
	],
};

/** Other ways to write a value: `codec:hevc` is `codec:x265`. */
const ALIASES: Record<string, string> = {
	'blu-ray': 'bluray',
	webdl: 'web-dl',
	web: 'web-dl',
	'web-rip': 'webrip',
	ts: 'cam',
	hevc: 'x265',
	h265: 'x265',
	'h.265': 'x265',
	avc: 'x264',
	h264: 'x264',
	'h.264': 'x264',
	divx: 'xvid',
	dovi: 'dv',
	hdr10: 'hdr',
};

const REMUX = /remux/i;
const BLURAY =
	/blu-?ray|(?:^|[^a-z])(?:bd|br|uhd)-?rip|(?:^|[^a-z\d])(?:bdmv|bdmux|bd(?:25|50|66|100|(?:720|1080|2160)p?)?)(?![a-z\d])/i;
const WEBRIP = /web[-_. ]?(?:dl)?[-_. ]?rip/i;
const WEB_DL = /web[-_. ]?(?:dl|mux)/i;
// `WEB` alone, once the title is over: `Madame.Web.2024.1080p.BluRay` is no WEB release.
const WEB = /(?:^|[^a-z\d])web(?![a-z\d])/i;
const TITLE_END =
	/(?:^|\D)(?:19|20)\d\d(?!\d)|(?:^|[^a-z\d])s\d{1,2}(?!\d)|\d{3,4}[pi](?![a-z\d])/i;
const afterTitle = (title: string) => {
	const end = TITLE_END.exec(title);
	return end ? title.slice(end.index + end[0].length) : '';
};
// Not the site in `[www.BTHDTV.com]`.
const HDTV = /(?:^|[^a-z])(?:hd|pd|ds|sat|uhd)-?tv(?:rip)?(?![a-z])/i;
const DVD = /(?:^|[^a-z])dvd/i;
const CAM =
	/(?:^|[^a-z\d])(?:hd-?|hq-?)?(?:cam-?rip|cam|telesync|telecine|pdvd(?:rip)?|(?:dvd[-. ]?)?scr(?:eener)?)(?![a-z\d])|(?:^|[^a-z\d])hd-?t[sc](?![a-z\d])/i;
// `TS` is also the extension of a recording: only after the year or before the codec.
const TS =
	/(?:19|20)\d\d(?!\d).*[^a-z\d](?:ts|tc|ts-?rip)(?![a-z\d])(?!$)|[^a-z\d]t[sc][-_. ]+(?:xvid|divx|[xh][. ]?26[45])/i;
// The 2018 film.
const CAM_TITLE = /^\W*cam\W+\(?(?:19|20)\d\d/i;

function qualitiesOf(title: string): string[] {
	if (REMUX.test(title)) return ['remux'];
	const held: string[] = [];
	if (BLURAY.test(title)) held.push('bluray');
	if (WEBRIP.test(title)) held.push('webrip');
	else if (WEB_DL.test(title) || WEB.test(afterTitle(title))) held.push('web-dl');
	if (HDTV.test(title)) held.push('hdtv');
	if (held.length) return DVD.test(title) ? [...held, 'dvd'] : held;
	if ((CAM.test(title) && !CAM_TITLE.test(title)) || TS.test(title)) return ['cam'];
	return DVD.test(title) ? ['dvd'] : [];
}

const X265 = /[xh][-. ]?265|hevc/i;
const X264 = /[xh][-. ]?264/i;
const AVC = /(?:^|[^a-z\d])avc1?(?![a-z\d])/i;
const AV1 = /(?:^|[^a-z\d])av1(?![a-z\d])/i;
const XVID = /xvid|divx/i;

function codecsOf(title: string): string[] {
	const held: string[] = [];
	if (X265.test(title)) held.push('x265');
	// `HEVC AVC` in one name is a mislabelled HEVC, not both.
	if (X264.test(title) || (!held.length && AVC.test(title))) held.push('x264');
	if (AV1.test(title)) held.push('av1');
	if (XVID.test(title)) held.push('xvid');
	return held;
}

const DV = /(?:^|[^a-z])(?:dv(?:p\d|hdr\d*)?|dovi(?:hdr\d*)?|dolby[-_. ]?vision)(?![a-z])/i;
// Not `HDRip` or the `HDREZKA` dub.
const HDR = /hdr(?!ip|e)/i;

const rangesOf = (title: string) => [
	...(DV.test(title) ? ['dv'] : []),
	...(HDR.test(title) ? ['hdr'] : []),
];

const READ: Record<NamedKind, (title: string) => string[]> = {
	quality: qualitiesOf,
	codec: codecsOf,
	hdr: rangesOf,
};

// Every select counts every row again on every keystroke, and a season can have thousands.
const known = new WeakMap<object, { title: string; held: Partial<Record<NamedKind, string[]>> }>();

function heldBy(row: { title: string }, kind: NamedKind): string[] {
	let entry = known.get(row);
	if (entry?.title !== row.title) known.set(row, (entry = { title: row.title, held: {} }));
	return (entry.held[kind] ??= READ[kind](row.title));
}

const GB = 1024 ** 3;

/** `<2`, `>40`, `5-15` or `10` (up to), in GB unless it says MB; null while half typed. */
function sizeRange(value: string): [number, number] | null {
	const [, sign, from, fromUnit, to, toUnit] =
		/^([<>]?)(\d+(?:\.\d+)?)(gb|mb)?(?:-(\d+(?:\.\d+)?)(gb|mb)?)?$/i.exec(value) ?? [];
	if (!from || (sign && to)) return null;
	const bytes = (size: string, unit = toUnit) =>
		Number(size) * (unit?.toLowerCase() === 'mb' ? 1024 ** 2 : GB);
	if (to) return [bytes(from, fromUnit), bytes(to)];
	return sign === '>' ? [bytes(from, fromUnit), Infinity] : [0, bytes(from, fromUnit)];
}

const SIZE_RANGES = RELEASE_OPTIONS.size.map(({ value }) => {
	const [from, to] = sizeRange(value)!;
	return { value, from, to };
});

const TERM = /^(res|size|quality|codec|hdr):(.*)$/i;

/**
 * Whether a row passes one of these terms, with `-` already taken off it; null when `term` is
 * none of them. An unknown size is in no range, and an unreadable range finds nothing.
 */
export function matchesReleaseTerm<T extends { title: string }>(
	term: string,
	row: T,
	bytesOf: (row: T) => number,
	exclude = false
): boolean | null {
	const [, name, raw] = TERM.exec(term) ?? [];
	if (!name) return null;
	const kind = name.toLowerCase();
	if (kind === 'res') return matchesResolution(row, raw) !== exclude;
	if (kind === 'size') {
		const range = sizeRange(raw);
		if (!range) return false;
		const bytes = bytesOf(row);
		return (bytes > 0 && bytes >= range[0] && bytes < range[1]) !== exclude;
	}
	const value = raw.toLowerCase();
	return heldBy(row, kind as NamedKind).includes(ALIASES[value] ?? value) !== exclude;
}

const isTermOf = (kind: ReleaseTermKind) => (term: string) =>
	term.toLowerCase().startsWith(`${kind}:`);

/** The value a query asks for, as the option that says the same or as typed; '' for none. */
export function chosenRelease(query: string, kind: ReleaseTermKind): string {
	const values = query
		.split(/\s+/)
		.filter(isTermOf(kind))
		.map((term) => term.slice(kind.length + 1).toLowerCase());
	if (values.length !== 1) return values.join(' ');
	// A term still being typed (`size:`) already filters, so it can be cleared too.
	return ALIASES[values[0]] ?? (values[0] || '?');
}

/** Ask for one value of this kind, or for none with ''. Exclusions of others are kept. */
export function withRelease(query: string, kind: ReleaseTermKind, value: string): string {
	const rest = query
		.split(/\s+/)
		.filter(
			(term) => term && !isTermOf(kind)(term) && !(value && term === `-${kind}:${value}`)
		);
	return (value ? [...rest, `${kind}:${value}`] : rest).join(' ');
}

/** What each option would leave of `rows`; the ones that find nothing are left out. */
export function countedReleaseOptions<T extends { title: string }>(
	kind: ReleaseTermKind,
	rows: T[],
	bytesOf: (row: T) => number
): (ReleaseOption & { count: number })[] {
	// One pass over the rows for all options: a season can have thousands.
	const counts = new Map<string, number>();
	const add = (value: string) => counts.set(value, (counts.get(value) ?? 0) + 1);
	for (const row of rows) {
		if (kind !== 'size') heldBy(row, kind).forEach(add);
		else {
			const bytes = bytesOf(row);
			const range = SIZE_RANGES.find(
				({ from, to }) => bytes > 0 && bytes >= from && bytes < to
			);
			if (range) add(range.value);
		}
	}
	return RELEASE_OPTIONS[kind].flatMap((option) => {
		const count = counts.get(option.value);
		return count ? [{ ...option, count }] : [];
	});
}
