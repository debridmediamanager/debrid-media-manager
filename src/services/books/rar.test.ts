// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ArchiveError } from './archive';
import { BookNotFoundError } from './locate';
import { locateRarFile } from './rar';

// Real-Debrid, 2026-12-23. Only header bytes, no links or book content.
// Entry 962 of the torrent is first in the RAR. Moods (#427) is the
// 280th RAR member. A fresh add matched the first, middle and last headers.
const fixture = (name: string) =>
	new Uint8Array(readFileSync(join(__dirname, '__fixtures__', name)));
const prefix = fixture('rd-1402000.rar.first.bin');
const moods = fixture('rd-1402000.rar.moods.bin');
const part = { url: 'rar', size: 11334755173 };
const firstPath = '1402000/f4c04f9484d6b3d3377c3ed42a495d00';
const moodsPath = '1402000/6c130fb514849ce3751a170514501704';
const moodsHeader = 4651302298;

function reader(
	records: [number, Uint8Array][] = [
		[0, prefix],
		[moodsHeader, moods],
	]
) {
	return vi.fn(async (_url: string, start: number, end: number) => {
		for (const [at, data] of records) {
			if (start >= at && end < at + data.length)
				return data.subarray(start - at, end - at + 1);
		}
		throw new Error(`Unexpected range ${start}-${end}`);
	});
}

describe('Real-Debrid stored RARs', () => {
	it('returns the first stored member even when the API puts it near the end', async () => {
		const read = reader();
		expect(await locateRarFile(part, firstPath, 812207, read)).toEqual({
			parts: [part],
			start: 89,
			length: 812207,
		});
	});
	it('uses the recorded header offset beyond 4 GiB without walking earlier members', async () => {
		const read = reader();
		expect(await locateRarFile(part, moodsPath, 354219, read, moodsHeader)).toEqual({
			parts: [part],
			start: 4651302367,
			length: 354219,
		});
		expect(read.mock.calls.length).toBeLessThanOrEqual(2);
	});
	it('refuses stale hints and incorrect sizes', async () => {
		await expect(locateRarFile(part, firstPath, 354219, reader(), moodsHeader)).rejects.toThrow(
			BookNotFoundError
		);
		await expect(locateRarFile(part, moodsPath, 354220, reader(), moodsHeader)).rejects.toThrow(
			ArchiveError
		);
	});
	it('walks an unindexed two-file pack to the second ZIP without reading either book', async () => {
		const headers = fixture('rd-103000.rar.headers.bin');
		const read = reader([
			[0, prefix.subarray(0, 20)],
			[20, headers.subarray(0, 73)],
			[19251080, headers.subarray(73)],
		]);
		const pack = { ...part, size: 52350798 };
		expect(
			await locateRarFile(
				pack,
				'103000/70e947167d439ce0cce70571bdf719d6.zip',
				33099638,
				read,
				null
			)
		).toEqual({
			parts: [pack],
			start: 19251153,
			length: 33099638,
		});
	});
	it('finds a six-digit filename in the 56,453-member pack', async () => {
		const read = reader([
			[0, prefix.subarray(0, 20)],
			[19401246, fixture('rd-pilimi-zlib.rar.429637.bin')],
		]);
		const pack = { ...part, size: 94680103419 };
		expect(
			await locateRarFile(pack, 'pilimi-zlib-420000-2379999/429637', 4209522, read, 19401246)
		).toEqual({
			parts: [pack],
			start: 19401289,
			length: 4209522,
		});
	});
	it('bounds an unindexed lookup even when the file is in the archive', async () => {
		const headers = fixture('rd-1402000.rar.next11.bin');
		const records: [number, Uint8Array][] = [[0, prefix]];
		let at = 89 + 812207;
		for (let i = 0; i < headers.length; i += 69) {
			records.push([at, headers.subarray(i, i + 69)]);
			at += 69 + new DataView(headers.buffer).getUint32(i + 7, true);
		}
		const read = reader(records);
		await expect(locateRarFile(part, moodsPath, 354219, read)).rejects.toThrow(
			BookNotFoundError
		);
		expect(read.mock.calls.length).toBeLessThanOrEqual(13);
	});
	it('rejects truncated archives and invalid offsets before fetching the member', async () => {
		await expect(
			locateRarFile(
				{ ...part, size: 4651302367 + 354218 },
				moodsPath,
				354219,
				reader(),
				moodsHeader
			)
		).rejects.toThrow(ArchiveError);
		for (const off of [-1, 0, 1.5, NaN, Number.MAX_SAFE_INTEGER]) {
			await expect(locateRarFile(part, moodsPath, 354219, reader(), off)).rejects.toThrow(
				ArchiveError
			);
		}
	});
	it('refuses short, corrupt, split, encrypted, compressed and RAR5 headers', async () => {
		const short = async () => prefix.subarray(0, 6);
		await expect(locateRarFile(part, firstPath, 812207, short)).rejects.toThrow(ArchiveError);
		for (const field of [6, 20, 23, 45, 50, 80]) {
			const corrupted = prefix.slice();
			corrupted[field] ^= 1;
			await expect(
				locateRarFile(part, firstPath, 812207, reader([[0, corrupted]]))
			).rejects.toThrow(ArchiveError);
		}
	});
});
