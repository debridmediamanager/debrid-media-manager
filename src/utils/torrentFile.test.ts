import bencode from 'bencode';
import { createHash } from 'crypto';
import { describe, expect, it, vi } from 'vitest';

import { getHashOfTorrent } from './torrentFile';

const toArrayBuffer = (buffer: Buffer) =>
	buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

describe('getHashOfTorrent', () => {
	it.each([
		{ name: 'Sample', 'piece length': 16384, pieces: Buffer.alloc(20) },
		{ name: 'Hybrid', 'piece length': 16384, pieces: Buffer.alloc(20), 'meta version': 2 },
	])('extracts the v1 hash from $name metadata', async (info) => {
		const torrentData = bencode.encode({ info });
		const fakeBlob = {
			arrayBuffer: vi.fn().mockResolvedValue(toArrayBuffer(Buffer.from(torrentData))),
		} as unknown as Blob;

		const expected = createHash('sha1').update(bencode.encode(info)).digest('hex');
		await expect(getHashOfTorrent(fakeBlob)).resolves.toBe(expected);
	});

	it.each([
		['noncanonical info key order', Buffer.from('d4:infod4:name1:x6:lengthi1eee')],
		['v2-only metadata', bencode.encode({ info: { 'meta version': 2, name: 'v2' } })],
	])('leaves %s to the provider', async (_label, data) => {
		const file = { arrayBuffer: async () => toArrayBuffer(Buffer.from(data)) } as Blob;
		await expect(getHashOfTorrent(file)).resolves.toBeUndefined();
	});

	it('returns undefined when the file is invalid', async () => {
		const fakeBlob = {
			arrayBuffer: vi.fn().mockResolvedValue(toArrayBuffer(Buffer.from([0, 1, 2]))),
		} as unknown as Blob;

		await expect(getHashOfTorrent(fakeBlob)).resolves.toBeUndefined();
	});
});
