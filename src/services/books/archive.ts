/**
 * The archive formats a book can sit inside, parsed from bytes read by range.
 *
 * Nothing here decompresses: every container this catalog points into stores its
 * members as-is. Anna's Archive's Z-Library and IA tars, Sci-Hub's zips, and the
 * zips TorBox and Premiumize repackage many-file torrents into (2026-12-19:
 * `r_752000` became one 14 GB zip on TorBox and a two-part split zip on
 * Premiumize, all 1,000 members stored). A book is therefore always one byte span
 * of the container, and a compressed member is refused rather than served.
 */

export class ArchiveError extends Error {}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) + u16(b, o + 2) * 0x10000) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 0x1_0000_0000;
const utf8 = (b: Uint8Array) => new TextDecoder('utf-8').decode(b);
const sig = (b: Uint8Array, o: number, s: number) => u32(b, o) === s;

/** A tar member's own name and size, from its 512-byte header (ustar prefix honoured). */
export function parseTarHeader(header: Uint8Array): { name: string; size: number } {
	if (header.length < 512) throw new ArchiveError('Short tar header');
	const field = (start: number, len: number) => {
		const raw = header.subarray(start, start + len);
		const end = raw.indexOf(0);
		return utf8(end === -1 ? raw : raw.subarray(0, end));
	};
	let name = field(0, 100);
	if (field(257, 5) === 'ustar') {
		const prefix = field(345, 155);
		if (prefix) name = `${prefix}/${name}`;
	}
	const sizeField = header.subarray(124, 136);
	let size: number;
	if (sizeField[0] & 0x80) {
		// GNU base-256 for members of 8 GiB and more
		size = sizeField[0] & 0x7f;
		for (let i = 1; i < sizeField.length; i++) size = size * 256 + sizeField[i];
	} else {
		size = parseInt(field(124, 12).trim() || '0', 8);
	}
	if (!name || !Number.isFinite(size)) throw new ArchiveError('Not a tar header');
	return { name, size };
}

/** Where a stored member's data starts, from its local file header read at `headerOffset`. */
export function zipLocalDataOffset(headerOffset: number, header: Uint8Array): number {
	if (header.length < 30 || !sig(header, 0, 0x04034b50))
		throw new ArchiveError('No zip local file header at this offset');
	if (u16(header, 8) !== 0) throw new ArchiveError('Zip member is compressed');
	return headerOffset + 30 + u16(header, 26) + u16(header, 28);
}

/** How many bytes `zipLocalDataOffset` needs: the fixed header and its name and extra field. */
export const ZIP_LOCAL_HEADER_READ = 30 + 0xffff + 0xffff;

export type ZipDirectory = {
	/** The disk (volume) holding the central directory, 0-based. */
	disk: number;
	offset: number;
	size: number;
	entries: number;
};

/**
 * The central directory's place, from the archive's last bytes (`tail`, up to the
 * final 64 KiB + 22). For zip64 the locator names where the zip64 end record is,
 * which `parseZip64End` reads.
 */
export function parseZipEnd(
	tail: Uint8Array
):
	| { kind: 'zip'; directory: ZipDirectory }
	| { kind: 'zip64'; endDisk: number; endOffset: number } {
	let e = -1;
	for (let i = tail.length - 22; i >= 0; i--) {
		if (sig(tail, i, 0x06054b50)) {
			e = i;
			break;
		}
	}
	if (e < 0) throw new ArchiveError('No zip end of central directory');
	const locator = e - 20;
	if (locator >= 0 && sig(tail, locator, 0x07064b50)) {
		return {
			kind: 'zip64',
			endDisk: u32(tail, locator + 4),
			endOffset: u64(tail, locator + 8),
		};
	}
	return {
		kind: 'zip',
		directory: {
			disk: u16(tail, e + 6),
			entries: u16(tail, e + 10),
			size: u32(tail, e + 12),
			offset: u32(tail, e + 16),
		},
	};
}

/** The central directory's place from a zip64 end of central directory record (56 bytes). */
export function parseZip64End(record: Uint8Array): ZipDirectory {
	if (record.length < 56 || !sig(record, 0, 0x06064b50))
		throw new ArchiveError('No zip64 end of central directory');
	return {
		disk: u32(record, 20),
		entries: u64(record, 32),
		size: u64(record, 40),
		offset: u64(record, 48),
	};
}

export type ZipEntry = {
	name: string;
	method: number;
	compressedSize: number;
	size: number;
	/** The disk (volume) the member's local header is on, 0-based. */
	disk: number;
	headerOffset: number;
};

/** Every entry of a central directory, zip64 extra fields applied. */
export function parseCentralDirectory(cd: Uint8Array): ZipEntry[] {
	const entries: ZipEntry[] = [];
	let p = 0;
	while (p + 46 <= cd.length && sig(cd, p, 0x02014b50)) {
		const nameLen = u16(cd, p + 28);
		const extraLen = u16(cd, p + 30);
		const commentLen = u16(cd, p + 32);
		let compressedSize = u32(cd, p + 20);
		let size = u32(cd, p + 24);
		let disk = u16(cd, p + 34);
		let headerOffset = u32(cd, p + 42);
		const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
		for (let q = 0; q + 4 <= extra.length;) {
			const id = u16(extra, q);
			const len = u16(extra, q + 2);
			if (id === 0x0001) {
				// Only the fields whose 32-bit slot is saturated are present, in this order.
				let i = q + 4;
				if (size === 0xffffffff) ((size = u64(extra, i)), (i += 8));
				if (compressedSize === 0xffffffff) ((compressedSize = u64(extra, i)), (i += 8));
				if (headerOffset === 0xffffffff) ((headerOffset = u64(extra, i)), (i += 8));
				if (disk === 0xffff) disk = u32(extra, i);
			}
			q += 4 + len;
		}
		entries.push({
			name: utf8(cd.subarray(p + 46, p + 46 + nameLen)),
			method: u16(cd, p + 10),
			compressedSize,
			size,
			disk,
			headerOffset,
		});
		p += 46 + nameLen + extraLen + commentLen;
	}
	return entries;
}
