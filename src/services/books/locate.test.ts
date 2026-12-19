// @vitest-environment node
/**
 * Every byte here was read from the real files on 2026-12-19: the Z-Library tar
 * and Sci-Hub zip on Premiumize, and `r_752000` (1,000 LibGen books), which
 * TorBox serves as one 14 GB zip and Premiumize as a two-part split zip. The
 * member checked below, `766c6dd2…`, was read at the offsets these parsers find
 * and its md5 matched its name on both services.
 */
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import {
	ArchiveError,
	parseCentralDirectory,
	parseTarHeader,
	parseZip64End,
	parseZipEnd,
	zipLocalDataOffset,
} from './archive';
import {
	BookNotFoundError,
	ListedFile,
	locateFile,
	RangeReader,
	rangesAcross,
	samePath,
	tarMember,
	zipMember,
	zipVolumes,
} from './locate';

const fixture = (name: string) =>
	new Uint8Array(readFileSync(path.join(__dirname, '__fixtures__', name)));
const json = (name: string) =>
	JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8'));
const sizes = json('r_752000-sizes.json') as {
	tbZipSize: number;
	pmZ01Size: number;
	pmZipSize: number;
};

const MEMBER = '752000/766c6dd26a43c7b4e54fd60cb9fe709c';

/** Serves reads of fake URLs from fixtures placed at the offsets they were read from. */
function fakeReader(placed: Record<string, { at: number; bytes: Uint8Array }[]>) {
	const calls: string[] = [];
	const read: RangeReader = async (url, start, end) => {
		calls.push(`${url}:${start}-${end}`);
		for (const p of placed[url] ?? []) {
			if (start >= p.at && end < p.at + p.bytes.length) {
				return p.bytes.subarray(start - p.at, end - p.at + 1);
			}
		}
		throw new Error(`unexpected read ${url} ${start}-${end}`);
	};
	return { read, calls };
}

describe('tar headers', () => {
	it('reads the name and size of a Z-Library book in its pilimi tar', () => {
		expect(
			parseTarHeader(fixture('pilimi-zlib2-17060000-17149999.tar.header-17060011.bin'))
		).toEqual({
			name: 'pilimi-zlib2-17060000-17149999/17060011',
			size: 3353287,
		});
	});

	it('refuses bytes that are not a header', () => {
		expect(() => parseTarHeader(new Uint8Array(512))).toThrow(ArchiveError);
	});
});

describe('zip local headers', () => {
	it("finds where a Sci-Hub paper's data starts", () => {
		// The paper's md5 was read at 58 and matched AA's byte offset for it.
		expect(
			zipLocalDataOffset(0, fixture('libgen.scimag87305000-87305999.zip.localheader-0.bin'))
		).toBe(58);
	});

	it('refuses a compressed member', () => {
		const header = fixture('libgen.scimag87305000-87305999.zip.localheader-0.bin').slice();
		header[8] = 8; // deflate
		expect(() => zipLocalDataOffset(0, header)).toThrow('compressed');
	});
});

describe("Premiumize's split zip of r_752000", () => {
	it('finds the central directory through the zip64 records', () => {
		const end = parseZipEnd(fixture('pm-r_752000.zip.tail.bin'));
		expect(end).toEqual({ kind: 'zip64', endDisk: 1, endOffset: 3510851717 });
		expect(parseZip64End(fixture('pm-r_752000.zip.zip64end.bin'))).toEqual({
			disk: 1,
			entries: 1001,
			size: 113697,
			offset: 3510738020,
		});
	});

	it('lists every member stored, across both volumes', () => {
		const entries = parseCentralDirectory(fixture('pm-r_752000.zip.centraldir.bin'));
		expect(entries).toHaveLength(1001);
		expect(entries.every((e) => e.method === 0)).toBe(true);
		expect(entries.filter((e) => e.disk === 0)).toHaveLength(734);
		expect(entries.filter((e) => e.disk === 1)).toHaveLength(267);
		expect(entries.find((e) => e.name === MEMBER)).toEqual({
			name: MEMBER,
			method: 0,
			compressedSize: 750785,
			size: 750785,
			disk: 0,
			headerOffset: 22019785,
		});
	});

	const pmFiles: ListedFile[] = [
		{ path: '752000/752000.zip', size: sizes.pmZipSize, link: async () => 'pm:zip' },
		{ path: '752000/752000.z01', size: sizes.pmZ01Size, link: async () => 'pm:z01' },
	];

	it('orders the volumes .z01 then .zip', () => {
		expect(zipVolumes(pmFiles)[0].map((f) => f.path)).toEqual([
			'752000/752000.z01',
			'752000/752000.zip',
		]);
	});

	it('locates a book through the directory and its local header', async () => {
		const { read } = fakeReader({
			'pm:zip': [
				{ at: sizes.pmZipSize - 65557, bytes: fixture('pm-r_752000.zip.tail.bin') },
				{ at: 3510851717, bytes: fixture('pm-r_752000.zip.zip64end.bin') },
				{ at: 3510738020, bytes: fixture('pm-r_752000.zip.centraldir.bin') },
			],
			'pm:z01': [
				{ at: 22019785, bytes: fixture('pm-r_752000.zip.localheader-766c6dd2.bin') },
			],
		});
		const span = await locateFile(pmFiles, MEMBER, read);
		const header = fixture('pm-r_752000.zip.localheader-766c6dd2.bin');
		expect(span.start).toBe(22019785 + header.length);
		expect(span.length).toBe(750785);
		expect(span.parts.map((p) => p.url)).toEqual(['pm:z01', 'pm:zip']);
	});

	it('splits a member that crosses from .z01 into .zip', () => {
		// 797d0050… has its header at 10733780941 on .z01 and runs 11,021,201 bytes.
		const parts = [
			{ url: 'pm:z01', size: sizes.pmZ01Size },
			{ url: 'pm:zip', size: sizes.pmZipSize },
		];
		const start = 10733780941 + 30 + 39;
		const ranges = rangesAcross(parts, start, 11021201);
		expect(ranges).toEqual([
			{ url: 'pm:z01', start, end: sizes.pmZ01Size - 1 },
			{ url: 'pm:zip', start: 0, end: start + 11021201 - sizes.pmZ01Size - 1 },
		]);
	});
});

describe("TorBox's single zip of r_752000", () => {
	it('locates the same book at its own offset', async () => {
		const tail = fixture('tb-r_752000.zip.tail.bin');
		const end = parseZipEnd(tail);
		expect(end.kind).toBe('zip64');
		const z64 = parseZip64End(fixture('tb-r_752000.zip.zip64end.bin'));
		const entries = parseCentralDirectory(fixture('tb-r_752000.zip.centraldir.bin'));
		expect(entries.find((e) => e.name === MEMBER)?.headerOffset).toBe(12921328629);

		const tbFiles: ListedFile[] = json(
			'tb-mylist-0110649ba72712e0cfe6355963c28a9c5b1b8a1d.json'
		).data.files.map((f: { name: string; size: number }) => ({
			path: f.name,
			size: sizes.tbZipSize,
			link: async () => 'tb:zip',
		}));
		const { read } = fakeReader({
			'tb:zip': [
				{ at: sizes.tbZipSize - 65557, bytes: tail },
				{
					at: end.kind === 'zip64' ? end.endOffset : 0,
					bytes: fixture('tb-r_752000.zip.zip64end.bin'),
				},
				{ at: z64.offset, bytes: fixture('tb-r_752000.zip.centraldir.bin') },
				{ at: 12921328629, bytes: fixture('tb-r_752000.zip.localheader-766c6dd2.bin') },
			],
		});
		const span = await locateFile(tbFiles, MEMBER, read);
		expect(span).toEqual({
			parts: [{ url: 'tb:zip', size: sizes.tbZipSize }],
			start: 12921328629 + fixture('tb-r_752000.zip.localheader-766c6dd2.bin').length,
			length: 750785,
		});
	});
});

describe('files listed as themselves', () => {
	it('matches by path whether or not the service keeps the root folder', async () => {
		expect(samePath('752000/abc', '752000/abc')).toBe(true);
		expect(samePath('abc', '752000/abc')).toBe(true);
		expect(samePath('752000/xabc', '752000/abc')).toBe(false);
		const files: ListedFile[] = [
			{
				path: 'pilimi-zlib2-17060000-17149999.tar',
				size: 232425799680,
				link: async () => 'pm:tar',
			},
		];
		const span = await locateFile(
			files,
			'pilimi-zlib2-17060000-17149999.tar',
			fakeReader({}).read
		);
		expect(span).toEqual({
			parts: [{ url: 'pm:tar', size: 232425799680 }],
			start: 0,
			length: 232425799680,
		});
	});

	it('says so when the service has neither the file nor a zip holding it', async () => {
		await expect(locateFile([], 'x/y', fakeReader({}).read)).rejects.toThrow(BookNotFoundError);
	});
});

it('refuses ambiguous root-stripped paths', async () => {
	const file = (path: string) => ({ path, size: 750785, link: async () => path });
	await expect(
		locateFile([file(MEMBER), file('other/' + MEMBER)], MEMBER, fakeReader({}).read)
	).rejects.toThrow('ambiguous');
});

// Real SciMag row from the 19 Dec catalog. The ZIP64 sentinel lies beyond the
// inner ZIP even when the provider wraps it in a larger outer archive.
it('reads the recorded local header at the corrected ZIP64 offset', async () => {
	const { read } = fakeReader({
		zip: [{ at: 2150226950, bytes: fixture('scimag87387000.zip64.local.bin') }],
	});
	const outer = { parts: [{ url: 'zip', size: 3367207615 }], start: 0, length: 3367207615 };
	expect(await zipMember(outer, 2150226950, 1111828, read)).toMatchObject({
		start: 2150227007,
		length: 1111828,
	});
});

it('rejects an invalid offset before reading outside the nested ZIP', async () => {
	const read = vi.fn(fakeReader({}).read);
	await expect(
		zipMember(
			{ parts: [{ url: 'zip', size: sizes.tbZipSize }], start: 128, length: 3367207615 },
			4294967295,
			1111828,
			read
		)
	).rejects.toThrow(ArchiveError);
	expect(read).not.toHaveBeenCalled();
});
describe('members of a located container', () => {
	it("takes a Z-Library book's name from its tar header and checks its size", async () => {
		const container = {
			parts: [{ url: 'pm:tar', size: 232425799680 }],
			start: 0,
			length: 232425799680,
		};
		const { read } = fakeReader({
			'pm:tar': [
				{
					at: 512,
					bytes: fixture('pilimi-zlib2-17060000-17149999.tar.header-17060011.bin'),
				},
			],
		});
		const member = await tarMember(container, 1024, 3353287, read);
		expect(member).toEqual({
			name: 'pilimi-zlib2-17060000-17149999/17060011',
			span: { parts: container.parts, start: 1024, length: 3353287 },
		});
		await expect(tarMember(container, 1024, 3353288, read)).rejects.toThrow('not the size');
	});

	it('finds a Sci-Hub paper inside its zip', async () => {
		const container = {
			parts: [{ url: 'pm:sm', size: 719324023 }],
			start: 0,
			length: 719324023,
		};
		const { read } = fakeReader({
			'pm:sm': [
				{ at: 0, bytes: fixture('libgen.scimag87305000-87305999.zip.localheader-0.bin') },
			],
		});
		expect(await zipMember(container, 0, 235630, read)).toEqual({
			parts: container.parts,
			start: 58,
			length: 235630,
		});
	});
});
