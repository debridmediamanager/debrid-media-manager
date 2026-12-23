import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareAllDebridBook } from './allDebridClient';
import type { BookRecord } from './catalog';
import { downloadLocalBook, ExtensionRequired } from './localDownload';
import { openRealDebridBook } from './realDebridBooks';

vi.mock('./realDebridBooks', () => ({ openRealDebridBook: vi.fn() }));
vi.mock('./allDebridClient', () => ({ prepareAllDebridBook: vi.fn() }));

// Two distinct provider paths for the same catalog row. RAR and TAR header
// bytes are tested separately against the provider captures.
const book: BookRecord = {
	title: 'Moods',
	author: 'Louisa May Alcott',
	ext: 'epub',
	id: 2,
	path: '1402000/6c130fb514849ce3751a170514501704',
	btih: 'a3eb791c40dbc6a5dce1a8a41a8da415ae0d064a',
	md5: '6c130fb514849ce3751a170514501704',
	size: 354219,
	member: null,
	memberOffset: null,
	rdHeaderOffset: 4651302298,
	providers: ['ad', 'rd'],
};
const release = vi.fn(async () => {});
const url = 'https://cdn.invalid/file';
const dataStart = 4651302367;
beforeEach(() => {
	vi.stubGlobal('Blob', NodeBlob);
	vi.mocked(prepareAllDebridBook).mockResolvedValue({ url, size: book.size, release });
	vi.mocked(openRealDebridBook).mockResolvedValue({
		span: { parts: [{ url, size: 11334755173 }], start: dataStart, length: book.size },
		release,
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});

function bridge(short = false) {
	return vi.spyOn(window, 'postMessage').mockImplementation((req, origin) => {
		expect(origin).toBe(location.origin);
		expect(JSON.stringify(req)).not.toContain('secret');
		const bytes =
			req.op === 'ping' ? undefined : new ArrayBuffer(req.end - req.start + (short ? 0 : 1));
		const reply = { type: 'dmm-books-response', id: req.id, ok: true, bytes };
		for (const other of [
			{ origin: 'https://other.invalid' },
			{ source: null },
			{ data: { ...reply, id: 'wrong' } },
			{},
		]) {
			window.dispatchEvent(
				new MessageEvent('message', {
					origin: location.origin,
					source: window,
					data: reply,
					...other,
				})
			);
		}
	});
}
describe('local book delivery', () => {
	it.each(['ad', 'rd'] as const)('checks the extension before adding to %s', async (provider) => {
		vi.useFakeTimers();
		const result = expect(downloadLocalBook(provider, 'secret', book)).rejects.toBeInstanceOf(
			ExtensionRequired
		);
		await vi.advanceTimersByTimeAsync(2100);
		await result;
		expect(prepareAllDebridBook).not.toHaveBeenCalled();
		expect(openRealDebridBook).not.toHaveBeenCalled();
	});
	it.each(['ad', 'rd'] as const)(
		'reads just the selected file on %s and releases it',
		async (provider) => {
			const send = bridge();
			const { blob } = await downloadLocalBook(provider, 'secret', book, '192.0.2.4');
			const start = provider === 'ad' ? 0 : dataStart;
			expect(send).toHaveBeenLastCalledWith(
				expect.objectContaining({ op: 'read', start, end: start + book.size - 1 }),
				location.origin
			);
			expect(blob.size).toBe(book.size);
			expect(release).toHaveBeenCalledOnce();
		}
	);
	it('does not save or retry a short range and still cleans up', async () => {
		const send = bridge(true);
		await expect(downloadLocalBook('rd', 'secret', book)).rejects.toThrow(/extension/);
		expect(send).toHaveBeenCalledTimes(2);
		expect(release).toHaveBeenCalledOnce();
	});
	it('splits a large file at the extension limit', async () => {
		const size = 1048577;
		vi.mocked(prepareAllDebridBook).mockResolvedValue({ url, size, release });
		const send = bridge();
		const { blob } = await downloadLocalBook('ad', 'secret', { ...book, size });
		expect(blob.size).toBe(size);
		expect(send).toHaveBeenCalledTimes(3);
		expect(send).toHaveBeenLastCalledWith(
			expect.objectContaining({ start: size - 1, end: size - 1 }),
			location.origin
		);
	});
});
