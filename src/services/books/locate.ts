import {
	ArchiveError,
	parseCentralDirectory,
	parseTarHeader,
	parseZip64End,
	parseZipEnd,
	ZipDirectory,
	zipLocalDataOffset,
} from './archive';

/**
 * Where a book's bytes are on a debrid service, and how to read them.
 *
 * A book is a span of a debrid file: the whole file when the service lists the
 * book as a file of its own, otherwise a slice of a tar or zip that holds it.
 * When the service repackaged the torrent into a zip (one file, or split into
 * `.z01`… parts with the `.zip` last), the parts are read as one byte space so a
 * member can cross from one part into the next, as 267 of `r_752000`'s 1,000 do
 * on Premiumize.
 */

export type Part = { url: string; size: number };

/** A span of the parts read end to end: `start` counts from the first byte of `parts[0]`. */
export type Span = { parts: Part[]; start: number; length: number };

/** Reads bytes [start, end] (inclusive) of one URL. */
export type RangeReader = (url: string, start: number, end: number) => Promise<Uint8Array>;

/** A file the debrid service lists for the torrent; `link` resolves its download URL on demand. */
export type ListedFile = { path: string; size: number; link: () => Promise<string> };

export class BookNotFoundError extends Error {}

const normalize = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

/**
 * Whether a service's path names the catalog's path. Services differ on the
 * torrent's root folder (TorBox and Premiumize keep it, AllDebrid may nest it), so
 * one path ending in the other at a folder boundary counts.
 */
export function samePath(a: string, b: string): boolean {
	const x = normalize(a);
	const y = normalize(b);
	return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

/** Bytes [start, start + length) of the parts read end to end, across part boundaries. */
export async function readAcross(
	parts: Part[],
	start: number,
	length: number,
	read: RangeReader
): Promise<Uint8Array> {
	const out = new Uint8Array(length);
	let filled = 0;
	for (const r of rangesAcross(parts, start, length)) {
		const chunk = await read(r.url, r.start, r.end);
		out.set(chunk.subarray(0, r.end - r.start + 1), filled);
		filled += r.end - r.start + 1;
	}
	return out;
}

/** The per-URL ranges [start, end] that cover a span of the parts read end to end. */
export function rangesAcross(
	parts: Part[],
	start: number,
	length: number
): { url: string; start: number; end: number }[] {
	const ranges: { url: string; start: number; end: number }[] = [];
	let base = 0;
	let from = start;
	let left = length;
	for (const part of parts) {
		if (left <= 0) break;
		if (from < base + part.size) {
			const s = Math.max(from - base, 0);
			const take = Math.min(part.size - s, left);
			ranges.push({ url: part.url, start: s, end: s + take - 1 });
			left -= take;
			from += take;
		}
		base += part.size;
	}
	if (left > 0) throw new ArchiveError('Span runs past the end of the file');
	return ranges;
}

/** Splits zip parts named `x.z01`, `x.z02`, … `x.zip` into volume order; a lone `.zip` is one volume. */
export function zipVolumes(files: ListedFile[]): ListedFile[][] {
	const groups = new Map<string, ListedFile[]>();
	for (const f of files) {
		const m = normalize(f.path).match(/^(.*)\.(zip|z\d{2,})$/i);
		if (!m) continue;
		const key = m[1].toLowerCase();
		groups.set(key, [...(groups.get(key) ?? []), f]);
	}
	const order = (f: ListedFile) => {
		const ext = f.path.slice(f.path.lastIndexOf('.') + 1).toLowerCase();
		return ext === 'zip' ? Number.MAX_SAFE_INTEGER : parseInt(ext.slice(1), 10);
	};
	return [...groups.values()]
		.filter((g) => g.some((f) => /\.zip$/i.test(f.path)))
		.map((g) => [...g].sort((a, b) => order(a) - order(b)));
}

const offsetOfDisk = (parts: Part[], disk: number) =>
	parts.slice(0, disk).reduce((sum, p) => sum + p.size, 0);

/** The central directory of a (possibly split) zip whose volumes are `parts`. */
export async function readZipDirectory(parts: Part[], read: RangeReader) {
	const last = parts[parts.length - 1];
	const tailLength = Math.min(last.size, 65557);
	const tail = await read(last.url, last.size - tailLength, last.size - 1);
	const end = parseZipEnd(tail);
	let directory: ZipDirectory;
	if (end.kind === 'zip64') {
		const at = offsetOfDisk(parts, end.endDisk) + end.endOffset;
		directory = parseZip64End(await readAcross(parts, at, 56, read));
	} else {
		directory = end.directory;
	}
	const at = offsetOfDisk(parts, directory.disk) + directory.offset;
	return parseCentralDirectory(await readAcross(parts, at, directory.size, read));
}

/** The data span of a stored zip member whose local header is at absolute `headerAt`. */
async function storedZipMember(
	parts: Part[],
	headerAt: number,
	length: number,
	read: RangeReader
): Promise<Span> {
	const fixed = await readAcross(parts, headerAt, 30, read);
	const variable = (fixed[26] | (fixed[27] << 8)) + (fixed[28] | (fixed[29] << 8));
	const header = new Uint8Array(30 + variable);
	header.set(fixed);
	return { parts, start: zipLocalDataOffset(headerAt, header), length };
}

/**
 * The span of the file at `path` in the torrent: the listed file itself, or the
 * member of the service's own packaging zip that holds it.
 */
export async function locateFile(
	files: ListedFile[],
	path: string,
	read: RangeReader
): Promise<Span> {
	const matches = files.filter((f) => samePath(f.path, path));
	if (matches.length > 1) throw new BookNotFoundError('The file path is ambiguous');
	const [direct] = matches;
	if (direct)
		return {
			parts: [{ url: await direct.link(), size: direct.size }],
			start: 0,
			length: direct.size,
		};

	for (const volumes of zipVolumes(files)) {
		const parts = await Promise.all(
			volumes.map(async (v) => ({ url: await v.link(), size: v.size }))
		);
		const entries = (await readZipDirectory(parts, read)).filter((e) => samePath(e.name, path));
		if (entries.length > 1) throw new BookNotFoundError('The zip entry is ambiguous');
		const [entry] = entries;
		if (!entry) continue;
		if (entry.method !== 0)
			throw new ArchiveError('The service compressed this file in its zip');
		return storedZipMember(
			parts,
			offsetOfDisk(parts, entry.disk) + entry.headerOffset,
			entry.size,
			read
		);
	}
	throw new BookNotFoundError(`The service does not list ${path}`);
}

/** A tar member's span inside `container`, and its own name from the header in front of it. */
export async function tarMember(
	container: Span,
	dataOffset: number,
	size: number,
	read: RangeReader
): Promise<{ span: Span; name: string }> {
	if (dataOffset < 512 || dataOffset + size > container.length)
		throw new ArchiveError('Member outside its tar');
	const at = container.start + dataOffset;
	const header = parseTarHeader(await readAcross(container.parts, at - 512, 512, read));
	if (header.size !== size)
		throw new ArchiveError('The tar member is not the size the catalog says');
	return { span: { parts: container.parts, start: at, length: size }, name: header.name };
}

/** A stored zip member's span inside `container`, from its local header at `headerOffset`. */
export async function zipMember(
	container: Span,
	headerOffset: number,
	size: number,
	read: RangeReader
) {
	// Check the inner ZIP, even if a provider placed it in a larger outer ZIP.
	if (headerOffset < 0 || headerOffset + 30 + size > container.length)
		throw new ArchiveError('Member outside its zip');
	const span = await storedZipMember(container.parts, container.start + headerOffset, size, read);
	if (span.start + size > container.start + container.length)
		throw new ArchiveError('Member outside its zip');
	return span;
}
