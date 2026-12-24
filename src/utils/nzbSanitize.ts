/**
 * Rebuilds an NZB from scratch, keeping only what a downloader actually needs.
 *
 * An indexer stamps the NZBs it serves. Measured 2026-09-01 against the two
 * indexers behind the Usenet panel:
 *
 *   Indexer 1  `<head><meta type="tag">0a624180.27889905291</meta></head>`
 *                — an opaque per-download token.
 *   Indexer 2       `<!-- newznab 2026-07-11 21:32:26 -->` before `</nzb>`, and a
 *                branded `poster` (`cmVsZWFzZXM@aW5kZXhlcjIuZXhhbXBsZQ.com`, which is
 *                base64 for releases@indexer2.example).
 *   both         a `<!DOCTYPE nzb PUBLIC …>` line and per-file `poster`/`date`.
 *
 * One copy cannot show what changes per download, so on 2026-09-10 six
 * indexers were each asked for one release twice from the same account and the
 * copies were diffed. Three changed nothing. Three stamp every download, some
 * of it inside fields a downloader keeps:
 *
 *   one        a fresh token (see `isIndexerToken`) as the `title`, and on 612
 *              of its 618 passworded files as the `password`, plus a random
 *              poster, a jittered date and a different single group on every
 *              file
 *   another    one subject per download prefixed `[N3wZ] \<6 random><number>\::`,
 *              the number identical across all 254 of its NZBs in the library:
 *              the account
 *   a third    a random prefix on every poster ahead of a constant marker
 *
 * Rather than blacklisting those — a list that goes stale the moment an indexer
 * adds a field — this emits a fresh document containing only the elements the
 * readers require, so anything an indexer adds in future is dropped by default.
 *
 * What SABnzbd and NZBGet actually need, and nothing else:
 *
 *   - well-formed XML; the root element name and xmlns are conventional, not
 *     enforced (though NZBGet does break on a prefixed root like `<nzb:file>`)
 *   - at least one `<file>` holding at least one valid `<segment>`; without one
 *     SAB reports an empty NZB and NZBGet "file has no content"
 *   - the `<segments>` wrapper, which SAB requires — its absence kills the whole
 *     NZB rather than just that file — and NZBGet ignores
 *   - `segment@number`, an integer above zero, required by both
 *   - `segment@bytes`, required by SAB and needed for size accounting in NZBGet
 *   - the Message-ID as element text with no angle brackets; both add their own
 *   - `<groups><group>`, which SAB never uses (it fetches by Message-ID and
 *     never sends GROUP) and NZBGet needs only with JoinGroup=yes. The source's
 *     groups are not kept, since one indexer writes a different one into every
 *     download; each file gets `FALLBACK_GROUP`, because a missing group is
 *     fatal to NZBGet there
 *   - `subject`, optional, but with the filename quoted or both readers fall
 *     back to deobfuscation, the yEnc header or a par2 rename
 *
 * The DOCTYPE, `poster` and `date` are all optional, so none of them are
 * emitted, and `<head>` appears only when a whitelisted meta survived.
 *
 * Three head metas can survive: `name`, `title` and `password`, the same
 * whitelist zurg's `internal/nzbclean` keeps, because each normally describes
 * the release rather than the download. `category` does not: its wording is the
 * server's own ("TV - DE > HD"), and names the server a copy came from. `title` is newznab's spelling of `name` and is written back out as
 * `name`, but only when there is no `name`: in all 1,140 library NZBs carrying
 * both, the title was an indexer's token. A value shaped like that token is dropped
 * from any of the three. Everything else in `<head>` goes, a future indexer's
 * inventions included, which is the point of a whitelist. zurg applies the same
 * rules; keep the two in step.
 */

/** Encoded segment size SAB rejects at or above. */
export const MAX_SEGMENT_BYTES = 8 * 1024 * 1024;

/**
 * The one group every file is written with, whatever the source listed. One
 * indexer writes a different single group into every download, and no reader needs the
 * real one: SAB, zurg and nzb2rd never send GROUP, and NZBGet sends it only
 * with JoinGroup=yes and still fetches by Message-ID.
 */
export const FALLBACK_GROUP = 'alt.binaries.misc';

const TOKEN_SHAPE_RE = /^\d{3,7}(?:[A-Za-z]\d+){8,}$/;

/**
 * One indexer's per-download token, as it writes it into `title` (with a video
 * extension) and often `password`: a run of digits, then at least eight single
 * letters each followed by digits, the first letter coming back as the sixth.
 * Across the 6,531-NZB library measured 2026-09-10 it matched all 1,140 of that
 * indexer's titles and 612 of its 618 passwords, and none of the 487 passwords,
 * 115 title-only names or 1,600-odd names and categories any other indexer wrote.
 */
export function isIndexerToken(value: string): boolean {
	const bare = value.trim().replace(/\.[A-Za-z0-9]{2,4}$/, '');
	if (!TOKEN_SHAPE_RE.test(bare)) return false;
	const letters = bare.replace(/[^A-Za-z]/g, '');
	return letters[0] === letters[5];
}

/**
 * One indexer's per-download stamp: `[N3wZ] \`, six random characters, the
 * account number, `\::`, ahead of the real subject. It sat on exactly one
 * subject in each of the 258 library NZBs that carried it.
 */
const SUBJECT_STAMP_RE = /^\[N3wZ\]\s*\\[A-Za-z0-9]{6}\d{3,8}\\::/;

/**
 * A file whose segments total less than this is a planted-payload candidate.
 *
 * No genuine Usenet file is this small — even a par2 index runs to tens of
 * kilobytes — but a one-segment "your user id is …" article is, and that is a
 * watermark wearing a filename. Flagged rather than dropped: the same threshold
 * zurg's cleaner uses, and the same call, since a release really can carry a
 * tiny nfo or sfv and deleting one would change the download.
 */
export const SMALL_FILE_THRESHOLD = 4096;

export interface NzbSanitizeReport {
	/** Files in the rebuilt document. */
	files: number;
	/** Segments in the rebuilt document. */
	segments: number;
	/**
	 * What was stripped, phrased for a person rather than a parser. Ordered with
	 * the account-identifying parts first, since that is what this is for.
	 */
	removed: string[];
	/** Segments left out because they carried no Message-ID. */
	droppedSegments: number;
	/** Files left out because no valid segment survived. */
	droppedFiles: number;
	/**
	 * Segments whose `bytes` SAB will not accept — missing, unreadable, zero or
	 * at least 8 MiB. Carried through unchanged rather than invented or dropped:
	 * a source NZB with these was already broken for SAB, and guessing a size
	 * would turn a visible failure into a corrupt download.
	 */
	suspectBytes: number;
	/**
	 * Subjects of the files whose segments total under `SMALL_FILE_THRESHOLD` —
	 * planted-payload candidates. Reported, never dropped, for the same reason
	 * `suspectBytes` is: this is an observation about a file still in the
	 * document, not part of the list of what came off it, so it stays out of
	 * `removed`. Empty on a healthy NZB.
	 */
	plantedSuspects: string[];
}

export interface SanitizedNzb extends NzbSanitizeReport {
	xml: string;
}

export class NzbSanitizeError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'NzbSanitizeError';
	}
}

export interface SanitizeOptions {
	/**
	 * Keep `<head><meta type="password">`. On by default: the password belongs to
	 * the archive and is identical for everyone who downloads it, so it identifies
	 * nobody, and dropping it silently breaks extraction of the releases that
	 * carry one (Indexer 7 posts all do).
	 */
	keepPassword?: boolean;
}

interface ParsedSegment {
	number: number;
	bytes: number | null;
	messageId: string;
}

interface ParsedFile {
	subject: string;
	/** Whether an indexer's account stamp was cut off the subject. */
	stamped: boolean;
	groups: string[];
	segments: ParsedSegment[];
}

const ATTR_RE = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
const GROUP_RE = /<group\b[^>]*>([\s\S]*?)<\/group>/gi;
// A self-closing meta holds nothing, and must not swallow the one after it.
const META_RE = /<meta\b([^>]*)(?<!\/)>([\s\S]*?)<\/meta>/gi;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const DOCTYPE_RE = /<!DOCTYPE\b/i;
const QUOTED_NAME_RE = /"([^"]+)"/;
// Tried only where a word starts, or a long unbroken subject costs its square.
const BARE_NAME_RE =
	/((?<!\S)\S+\.(?:par2|rar|r\d{2,3}|\d{3}|mkv|mp4|avi|m4v|mov|ts|nfo|sfv|zip|7z))(?=\s|$)/i;

const NAMED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
};

function decodeEntities(raw: string): string {
	return raw.replace(
		/&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));/g,
		(_full, dec?: string, hex?: string, named?: string) => {
			if (dec !== undefined) return String.fromCodePoint(Number(dec));
			if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
			return NAMED_ENTITIES[named as string];
		}
	);
}

export function escapeText(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function escapeAttr(value: string): string {
	return escapeText(value).replace(/"/g, '&quot;');
}

function parseAttrs(raw: string): Record<string, string> {
	const attrs: Record<string, string> = {};
	for (const match of raw.matchAll(ATTR_RE)) {
		attrs[match[1]] = decodeEntities(match[3] ?? match[4] ?? '');
	}
	return attrs;
}

/**
 * Index of the `>` that closes the tag opening at `start`, honouring quotes.
 *
 * `>` is legal unescaped inside an attribute value, and subjects do carry it
 * ("Part 1 -> 2"). Scanning for the first `>` would cut the tag in half there
 * and lose every attribute after it, which for a sanitizer means silently
 * emitting a mangled file rather than failing.
 */
export function findTagEnd(xml: string, start: number): number {
	let quote: string | null = null;
	for (let i = start; i < xml.length; i++) {
		const char = xml[i];
		if (quote) {
			if (char === quote) quote = null;
		} else if (char === '"' || char === "'") {
			quote = char;
		} else if (char === '>') {
			return i;
		}
	}
	return -1;
}

/** Every `<tag …>body</tag>` at any depth, with quote-aware attribute scanning. */
function* scanElements(
	xml: string,
	tag: string
): Generator<{ attrs: Record<string, string>; body: string }> {
	const open = new RegExp(`<${tag}\\b`, 'gi');
	const close = `</${tag}>`;
	// Lowered once. A real NZB holds thousands of segments, and lowering the
	// document inside the loop turned a 680 KB file into gigabytes of copying.
	const lower = xml.toLowerCase();
	let match: RegExpExecArray | null;
	while ((match = open.exec(xml)) !== null) {
		const tagEnd = findTagEnd(xml, match.index);
		if (tagEnd === -1) return;
		const raw = xml.slice(match.index + tag.length + 1, tagEnd);
		// Self-closing: no body, which for <file> and <segment> alike means
		// nothing usable — yielded anyway so the caller counts it as dropped.
		if (raw.endsWith('/')) {
			yield { attrs: parseAttrs(raw.slice(0, -1)), body: '' };
			open.lastIndex = tagEnd + 1;
			continue;
		}
		const bodyEnd = lower.indexOf(close, tagEnd);
		if (bodyEnd === -1) return;
		yield { attrs: parseAttrs(raw), body: xml.slice(tagEnd + 1, bodyEnd) };
		open.lastIndex = bodyEnd + close.length;
	}
}

/**
 * Both readers take the filename from the first quoted run in the subject, and
 * fall back to guesswork without one. If the source left a bare filename
 * unquoted it is quoted in place, which keeps the yEnc part counts around it
 * intact — those are what tell a reader how many articles to expect.
 */
export function quoteFilenameInSubject(subject: string): string {
	if (!subject || QUOTED_NAME_RE.test(subject)) return subject;
	const bare = BARE_NAME_RE.exec(subject);
	if (!bare) return subject;
	return `${subject.slice(0, bare.index)}"${bare[1]}"${subject.slice(bare.index + bare[1].length)}`;
}

/**
 * One space after the subject's last yEnc marker, past its file name. One server
 * writes two there where every other copy of the same posting has one, which tells
 * its copies apart. No other spacing changes: it can be part of an unquoted name.
 */
function evenSpacing(subject: string): string {
	const at = subject.toLowerCase().lastIndexOf('yenc');
	if (at < 0) return subject;
	const rest = subject.slice(at + 4);
	if (!/^\s/.test(rest) || rest.includes('"')) return subject;
	return `${subject.slice(0, at + 4)} ${rest.trimStart()}`.trimEnd();
}

/**
 * How many segments are handled between two chances to yield. A single-file
 * post of a large video holds tens of thousands of segments, so yielding per
 * file alone would still hold the loop for most of the document.
 */
const SEGMENTS_PER_STEP = 1000;

function* parseFiles(
	xml: string
): Generator<void, { files: ParsedFile[]; droppedSegments: number }> {
	const files: ParsedFile[] = [];
	let droppedSegments = 0;

	for (const file of scanElements(xml, 'file')) {
		const segments: ParsedSegment[] = [];
		let scanned = 0;
		for (const segment of scanElements(file.body, 'segment')) {
			if (++scanned % SEGMENTS_PER_STEP === 0) yield;
			// Anonymization removes data that could identify the downloader or link
			// a grab to their account. An indexer domain alone identifies only the
			// service. Downloaders need the full Message-ID, including its domain.
			const messageId = decodeEntities(segment.body)
				.trim()
				.replace(/^<+/, '')
				.replace(/>+$/, '');
			if (!messageId) {
				droppedSegments++;
				continue;
			}
			const parsedNumber = Number.parseInt(segment.attrs.number ?? '', 10);
			const parsedBytes = Number.parseInt(segment.attrs.bytes ?? '', 10);
			segments.push({
				// Required by both readers and must be above zero. A source that
				// omits it or writes junk gets the position it was found at, which
				// is what a reader would have assumed anyway.
				number:
					Number.isFinite(parsedNumber) && parsedNumber > 0
						? parsedNumber
						: segments.length + 1,
				bytes: Number.isFinite(parsedBytes) ? parsedBytes : null,
				messageId,
			});
		}
		segments.sort((a, b) => a.number - b.number);

		const subject = (file.attrs.subject ?? '').trim();
		const stamp = SUBJECT_STAMP_RE.exec(subject);
		files.push({
			subject: evenSpacing(
				quoteFilenameInSubject(stamp ? subject.slice(stamp[0].length) : subject)
			),
			stamped: stamp !== null,
			groups: [...file.body.matchAll(GROUP_RE)]
				.map((match) => decodeEntities(match[1]).trim())
				.filter(Boolean),
			segments,
		});
		yield;
	}

	return { files, droppedSegments };
}

// This report is shown to people who clean their own NZB. Both the value and the
// field name can be unique to a download, so only fixed labels go in it. For an
// NZB DMM fetched, even those say whose it was: see `removedHeader`.
const REPORTABLE_META_TYPES = new Set([
	'tag',
	'name',
	'title',
	'category',
	'password',
	'x-dmm-id',
	'x-dmm-alternates',
]);

/**
 * `X-Nzb-Removed` for an NZB from an indexer: whether anything came off, never
 * what. Which metas, comments or DOCTYPE an NZB had is one server's format.
 */
export function removedHeader(removed: string[]): string {
	return removed.length > 0 ? 'identifying metadata' : '-';
}

function describeStripped(
	xml: string,
	metas: Record<string, string>,
	kept: string[],
	files: ParsedFile[]
): string[] {
	const removed: string[] = [];

	let hasOtherMetadata = false;
	for (const type of Object.keys(metas)) {
		if (kept.includes(type)) continue;
		if (REPORTABLE_META_TYPES.has(type)) removed.push(`<meta type="${type}">`);
		else hasOtherMetadata = true;
	}
	if (hasOtherMetadata) removed.push('additional metadata');

	const stamped = files.filter((file) => file.stamped).length;
	if (stamped > 0) removed.push(`account stamp on ${stamped} subject${stamped > 1 ? 's' : ''}`);

	const comments = xml.match(COMMENT_RE);
	if (comments) removed.push(`${comments.length} XML comment${comments.length > 1 ? 's' : ''}`);
	if (DOCTYPE_RE.test(xml)) removed.push('DOCTYPE');

	const posters = new Set(
		[...xml.matchAll(/<file\b[^>]*?\bposter\s*=\s*"([^"]*)"/gi)].map((m) => m[1])
	);
	if (posters.size > 0) {
		removed.push(`poster on every file (${posters.size} distinct)`);
	}
	if (/<file\b[^>]*?\bdate\s*=\s*"/i.test(xml)) removed.push('post dates');

	const groups = new Set(files.flatMap((file) => file.groups));
	groups.delete(FALLBACK_GROUP);
	if (groups.size > 0) {
		removed.push(`newsgroups (${groups.size} distinct), written as one fixed group`);
	}

	return removed;
}

/**
 * Strips an NZB back to the parts a downloader needs and returns the rebuilt
 * document plus what came off it.
 *
 * Throws `NzbSanitizeError` rather than returning an unusable document: both
 * readers reject an NZB with no file or no segment, and handing someone a file
 * that fails inside SABnzbd is worse than telling them here.
 *
 * Server code calls `sanitizeNzbAsync` instead: this runs in one go, and a
 * 70 MB NZB takes over a second, which is a second no other request is served.
 */
/**
 * A sanitized NZB with DMM's metas in its `<head>` (one is made after `<nzb …>`
 * when there is none): `x-dmm-id`, the posting this NZB is, for a downloader that
 * finds its articles gone to report (/api/usenet/dead), and `x-dmm-alternates`,
 * the release's other postings for nzb2rd to fetch in turn. Added on the way out
 * and never stored: a pass through `sanitizeNzb` drops them again, like every
 * meta outside its whitelist.
 */
export function withAlternatesMeta(xml: string, alternates: string[], id?: string): string {
	const metas = [
		...(id ? [`<meta type="x-dmm-id">${escapeText(id)}</meta>`] : []),
		...(alternates.length > 0
			? [`<meta type="x-dmm-alternates">${escapeText(alternates.join(','))}</meta>`]
			: []),
	].join('\n\t\t');
	if (!metas) return xml;
	if (/<\/head>/i.test(xml)) return xml.replace(/<\/head>/i, `\t${metas}\n\t</head>`);
	return xml.replace(/<nzb\b[^>]*>/i, (open) => `${open}\n\t<head>\n\t\t${metas}\n\t</head>`);
}

/**
 * The name a sanitized NZB's own head gives its release, decoded, or none. Read
 * the way `sanitizeNzb` reads it, so a `title` counts as the name it becomes.
 * Only the head is searched, so a large NZB is not walked to its end.
 */
export function nzbHeadName(xml: string): string | undefined {
	const end = xml.search(/<\/head>/i);
	if (end < 0) return undefined;
	let title: string | undefined;
	for (const match of xml.slice(0, end).matchAll(META_RE)) {
		const type = parseAttrs(match[1]).type;
		const value = decodeEntities(match[2]).trim();
		if (!value || isIndexerToken(value)) continue;
		if (type === 'name') return value;
		if (type === 'title') title ??= value;
	}
	return title;
}

/**
 * What XML 1.0 text cannot carry (C0 controls, U+FFFE/U+FFFF, unpaired
 * surrogates), plus the tab and line breaks a one-line name has no use for.
 */
const NOT_NAME_TEXT_RE =
	/[\x00-\x1f\x7f\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * A sanitized NZB named `name` when its own head names nothing, for the copy
 * that goes out and never for what is stored: the name a downloader shows comes
 * from here, and an NZB that has its own keeps it. Put first in the head, where
 * `sanitizeNzb` writes it, so a later pass reads it back as it would its own.
 */
export function withNameMeta(xml: string, name: string): string {
	if (nzbHeadName(xml) !== undefined) return xml;
	const text = name.replace(NOT_NAME_TEXT_RE, '').trim();
	if (!text) return xml;
	const meta = `<meta type="name">${escapeText(text)}</meta>`;
	// Function replacers: a release title may well contain `$&`.
	if (/<head\b[^>]*>/i.test(xml)) {
		return xml.replace(/<head\b[^>]*>/i, (open) => `${open}\n\t\t${meta}`);
	}
	return xml.replace(/<nzb\b[^>]*>/i, (open) => `${open}\n\t<head>\n\t\t${meta}\n\t</head>`);
}

export function sanitizeNzb(xml: string, options: SanitizeOptions = {}): SanitizedNzb {
	const steps = sanitizeSteps(xml, options);
	let step = steps.next();
	while (!step.done) step = steps.next();
	return step.value;
}

/**
 * `sanitizeNzb` that hands the event loop back every `sliceMs`.
 *
 * On 2026-10-04 dmm_web replicas failed their health probe and were shut down
 * while cleaning large NZBs: the work is linear in the document, about 15 ms
 * per MB, all of it synchronous. Same result, in slices.
 */
export async function sanitizeNzbAsync(
	xml: string,
	options: SanitizeOptions = {},
	sliceMs = 15
): Promise<SanitizedNzb> {
	const steps = sanitizeSteps(xml, options);
	let sliceStart = performance.now();
	let step = steps.next();
	while (!step.done) {
		if (performance.now() - sliceStart >= sliceMs) {
			await new Promise((resolve) => setImmediate(resolve));
			sliceStart = performance.now();
		}
		step = steps.next();
	}
	return step.value;
}

function* sanitizeSteps(xml: string, options: SanitizeOptions): Generator<void, SanitizedNzb> {
	const { keepPassword = true } = options;

	const metas: Record<string, string> = {};
	// `name` and `title` are two spellings of one field, and `name` wins wherever
	// it sits: in every library NZB carrying both, the title was a token.
	let nameMeta: string | undefined;
	let titleMeta: string | undefined;
	for (const match of xml.matchAll(META_RE)) {
		const type = parseAttrs(match[1]).type;
		if (!type) continue;
		const value = decodeEntities(match[2]).trim();
		metas[type] = value;
		if (!value || isIndexerToken(value)) continue;
		if (type === 'name' && nameMeta === undefined) nameMeta = value;
		if (type === 'title' && titleMeta === undefined) titleMeta = value;
	}
	const name = nameMeta ?? titleMeta;
	const release = (value: string | undefined) =>
		value && !isIndexerToken(value) ? value : undefined;
	const password = keepPassword ? release(metas.password) : undefined;

	const { files: parsed, droppedSegments } = yield* parseFiles(xml);
	const usable = parsed.filter((file) => file.segments.length > 0);
	if (usable.length === 0) {
		throw new NzbSanitizeError(
			parsed.length === 0
				? 'That file has no <file> entries — it is not an NZB'
				: 'Every file in that NZB was empty, so there is nothing to download'
		);
	}

	let segments = 0;
	let suspectBytes = 0;
	const lines: string[] = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">',
	];

	// Fixed order, and a `title` has already become `name` by here: two NZBs whose
	// sources differed only in meta order or spelling come out identical, which is
	// what makes the cleaned file cacheable per release rather than per source.
	const head: string[] = [];
	if (name) head.push(`\t\t<meta type="name">${escapeText(name)}</meta>`);
	if (password) head.push(`\t\t<meta type="password">${escapeText(password)}</meta>`);
	if (head.length > 0) {
		lines.push('\t<head>', ...head, '\t</head>');
	}

	for (const file of usable) {
		lines.push(file.subject ? `\t<file subject="${escapeAttr(file.subject)}">` : '\t<file>');
		lines.push('\t\t<groups>', `\t\t\t<group>${FALLBACK_GROUP}</group>`, '\t\t</groups>');
		lines.push('\t\t<segments>');
		for (const segment of file.segments) {
			if (++segments % SEGMENTS_PER_STEP === 0) yield;
			const valid =
				segment.bytes !== null && segment.bytes > 0 && segment.bytes < MAX_SEGMENT_BYTES;
			if (!valid) suspectBytes++;
			const bytes = segment.bytes === null ? '' : ` bytes="${segment.bytes}"`;
			lines.push(
				`\t\t\t<segment${bytes} number="${segment.number}">${escapeText(segment.messageId)}</segment>`
			);
		}
		lines.push('\t\t</segments>');
		lines.push('\t</file>');
		yield;
	}

	lines.push('</nzb>');

	// A `title` counts as kept when it is the name that went out under the other
	// spelling. One that lost to a `name` is reported: it is usually the token.
	const kept: string[] = [];
	if (name) kept.push('name');
	if (name !== undefined && metas.title === name) kept.push('title');
	if (password) kept.push('password');
	const removed = describeStripped(xml, metas, kept, usable);

	// Only the files that made it into the document: a file dropped for having no
	// usable segment is already accounted for, and cannot be planted in a file
	// nobody will download.
	const plantedSuspects = usable
		.filter(
			(file) =>
				file.segments.reduce((total, segment) => total + (segment.bytes ?? 0), 0) <
				SMALL_FILE_THRESHOLD
		)
		.map((file) => file.subject);

	return {
		xml: `${lines.join('\n')}\n`,
		files: usable.length,
		segments,
		removed,
		droppedSegments,
		droppedFiles: parsed.length - usable.length,
		suspectBytes,
		plantedSuspects,
	};
}
