import { ArchiveError } from './archive';
import { BookNotFoundError, Part, RangeReader, samePath, Span } from './locate';

// RD's single-volume RAR4 marker and main header. These packs have no index.
// Check exactly the format captured by the offline catalog indexer.
const PREFIX = [
	0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0xcf, 0x90, 0x73, 0, 0, 13, 0, 0, 0, 0, 0, 0, 0,
];
const END_SIZE = 7;
const MAX_PREFIX_MEMBERS = 12;

// RAR4 stores the low 16 bits of the header's CRC32. Keep this browser-safe.
function headerCRC(header: Uint8Array): number {
	let crc = -1;
	for (const byte of header.subarray(2)) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	return ~crc & 0xffff;
}

/**
 * RD returns the selected files in a different order than /torrents/info. With
 * a catalog offset we need just the prologue and one file header. Without an
 * index only scan small packs or the first few entries. A complete walk can
 * take hours on the largest pack and belongs in the offline indexer.
 */
export async function locateRarFile(
	part: Part,
	path: string,
	size: number,
	read: RangeReader,
	headerOffset?: number | null
): Promise<Span> {
	const leaf = path.replace(/\\/g, '/').split('/').pop();
	if (!leaf || !/^[\x20-\x7e]{1,255}$/.test(leaf))
		throw new ArchiveError('Invalid RAR member name');
	const limit = part.size - END_SIZE;
	const indexed = headerOffset != null;
	let offset = headerOffset ?? PREFIX.length;
	if (
		!Number.isSafeInteger(part.size) ||
		!Number.isSafeInteger(size) ||
		size <= 0 ||
		!Number.isSafeInteger(offset) ||
		offset < PREFIX.length ||
		size > limit - offset - 32
	)
		throw new ArchiveError('Member outside its RAR');
	const bytes = async (at: number, length: number) => {
		if (length <= 0 || at > part.size - length) throw new ArchiveError('Short RAR header');
		const data = await read(part.url, at, at + length - 1);
		if (data.length !== length) throw new ArchiveError('Short RAR header');
		return data;
	};
	const prefix = await bytes(0, PREFIX.length);
	if (!PREFIX.every((b, i) => prefix[i] === b)) throw new ArchiveError('Unsupported RAR archive');
	for (let i = 0; i < (indexed ? 1 : MAX_PREFIX_MEMBERS) && offset < limit; i++) {
		// RD's headers contain the 32 fixed bytes, an ASCII filename and
		// 2–5 bytes of extended timestamp. Numeric names can vary in length.
		const length = Math.min(37 + leaf.length, limit - offset);
		if (length < 32) throw new ArchiveError('Short RAR header');
		let header = await bytes(offset, length);
		const fields = new DataView(header.buffer, header.byteOffset, header.byteLength);
		const headerSize = fields.getUint16(5, true);
		const nameLength = fields.getUint16(26, true);
		const packed = fields.getUint32(7, true);
		// Only RD's complete, stored, unencrypted, non-directory RAR4 entries.
		if (
			header[2] !== 0x74 ||
			fields.getUint16(3, true) !== 0x9020 ||
			header[25] !== 0x30 ||
			packed !== fields.getUint32(11, true) ||
			!nameLength ||
			nameLength > 255 ||
			headerSize < 32 + nameLength ||
			headerSize > 37 + nameLength ||
			headerSize + packed > limit - offset
		)
			throw new ArchiveError('Unsupported or invalid RAR file header');
		if (headerSize > header.length) {
			const rest = await bytes(offset + length, headerSize - length);
			header = new Uint8Array([...header, ...rest]);
		}
		if (headerCRC(header.subarray(0, headerSize)) !== fields.getUint16(0, true))
			throw new ArchiveError('Corrupt RAR file header');
		const name = new TextDecoder().decode(header.subarray(32, 32 + nameLength));
		const start = offset + headerSize;
		if (samePath(name, path)) {
			if (packed !== size)
				throw new ArchiveError('The RAR member is not the size the catalog says');
			return { parts: [part], start, length: packed };
		}
		offset = start + packed;
	}
	throw new BookNotFoundError('The RAR index does not match this book');
}
