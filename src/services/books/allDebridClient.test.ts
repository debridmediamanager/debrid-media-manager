import refusals from '@/test/fixtures/castAddonFailures/provider-failures-2026-10-04.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ad from './__fixtures__/ad-tar.json';
import { prepareAllDebridBook } from './allDebridClient';
import { accountRefusal } from './refusal';

// 2026-12-23: upload, status row, file tree and unlock from one live TAR.
// Account-specific fields omitted. IDs, links and hash replaced.
const book = { btih: ad.upload.hash, path: ad.status.filename };
const key = 'test-only';
const success = (data: unknown) => Response.json({ status: 'success', data });
let rows: unknown[];
let upload: Record<string, unknown>;
let added: Record<string, unknown>;
let files: unknown;
let unlock: unknown;
let failAt: string;
let calls: string[];
const run = () => prepareAllDebridBook(key, book);

beforeEach(() => {
	vi.spyOn(Date, 'now').mockReturnValue(1000 * ad.status.uploadDate);
	rows = [];
	added = { ...ad.status };
	upload = { ...ad.upload };
	files = ad.files;
	unlock = ad.unlock;
	failAt = '';
	calls = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, options: RequestInit) => {
			const endpoint = url.split('/v4.1/')[1];
			calls.push(endpoint);
			expect(url.startsWith('https://api.alldebrid.com/v4.1/')).toBe(true);
			expect(options).toMatchObject({
				method: 'POST',
				headers: { Authorization: 'Bearer ' + key },
				redirect: 'error',
				credentials: 'omit',
			});
			const form = options.body as URLSearchParams;
			if (endpoint === failAt) throw new Error('secret URL ' + ad.unlock.link);
			switch (endpoint) {
				case 'magnet/status':
					return success({ magnets: rows });
				case 'magnet/upload':
					expect(form.get('magnets[]')).toBe(ad.upload.magnet);
					rows = [added];
					return success({ magnets: [upload] });
				case 'magnet/files':
					expect(form.get('id[]')).toBe(String(ad.upload.id));
					return success(files);
				case 'link/unlock':
					expect(form.get('link')).toBe(ad.files.magnets[0].files[0].l);
					return success(unlock);
				case 'magnet/delete':
					expect(form.get('id')).toBe(String(ad.upload.id));
					rows = [];
					return success({ message: 'OK' });
				default:
					throw new Error('Unexpected request');
			}
		})
	);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});
describe('AllDebrid books', () => {
	it('removes a newly added collection after release, just once', async () => {
		const result = await run();
		expect(result).toMatchObject({ url: ad.unlock.link, size: ad.status.size });
		expect(calls).not.toContain('magnet/delete');
		await Promise.all([result.release(), result.release()]);
		expect(calls).toEqual([
			'magnet/status',
			'magnet/upload',
			'magnet/status',
			'magnet/files',
			'link/unlock',
			'magnet/status',
			'magnet/delete',
		]);
		expect(rows).toEqual([]);
	});
	it('keeps the code of a refused key, so the page can say it was the login', async () => {
		const { body } = refusals.responses['ad-magnet-status-bad-key'];
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json(body))
		);
		const error = await run().catch((e) => e);
		expect(accountRefusal(error, 'AllDebrid')).toBe(
			'AllDebrid refused your login. Log in again.'
		);
	});
	it('uses an existing collection and preserves it', async () => {
		rows = [ad.status];
		await (await run()).release();
		expect(calls).toEqual(['magnet/status', 'magnet/files', 'link/unlock']);
	});
	it('never restarts or deletes a pre-existing, unfinished collection', async () => {
		rows = [{ ...ad.status, statusCode: 1, status: 'Downloading' }];
		await expect(run()).rejects.toThrow('not ready');
		expect(calls).toEqual(['magnet/status']);
	});
	it('rejects incomplete library snapshots before mutating anything', async () => {
		rows = [{ id: ad.upload.id }];
		await expect(run()).rejects.toThrow();
		expect(calls).toEqual(['magnet/status']);
	});
	it('cleans up an uncached upload without asking for links', async () => {
		upload.ready = false;
		added.statusCode = 1;
		await expect(run()).rejects.toThrow('cached');
		expect(calls).not.toContain('magnet/files');
		expect(rows).toEqual([]);
	});
	it.each([undefined, ad.status.uploadDate - 1, ad.status.uploadDate + 10])(
		'keeps an uncertain upload with date %s',
		async (stamp) => {
			added.uploadDate = stamp;
			await (await run()).release();
			expect(calls).not.toContain('magnet/delete');
		}
	);
	it('keeps a replacement even when AllDebrid reuses the same ID', async () => {
		const result = await run();
		rows = [{ ...added, uploadDate: ad.status.uploadDate + 1 }];
		await result.release();
		expect(calls).not.toContain('magnet/delete');
	});
	it('rejects a conflicting upload ID and never deletes it', async () => {
		rows = [{ ...ad.status, hash: '1'.repeat(40) }];
		await expect(run()).rejects.toThrow();
		expect(calls).not.toContain('magnet/delete');
	});
	it('uses a collection lock without credentials for both preparation and cleanup', async () => {
		const request = vi.fn(async (_name: string, work: () => Promise<unknown>) => work());
		vi.stubGlobal('navigator', { locks: { request } });
		await (await run()).release();
		expect(request.mock.calls.map(([name]) => name)).toEqual(
			Array(2).fill('dmm:books:ad:' + book.btih)
		);
	});
	it('never deletes when the same ID appears for two library entries', async () => {
		const result = await run();
		rows = [added, { ...ad.status, hash: '2'.repeat(40) }];
		await result.release();
		expect(calls).not.toContain('magnet/delete');
	});
	it('serializes competing lookups for the same collection', async () => {
		const [one, two] = await Promise.all([run(), run()]);
		await Promise.all([one.release(), two.release()]);
		expect(calls.filter((c) => c === 'magnet/upload')).toHaveLength(1);
		expect(calls.filter((c) => c === 'magnet/delete')).toHaveLength(1);
	});
	it.each(['magnet/files', 'link/unlock'])(
		'cleans up after %s errors without exposing provider URLs',
		async (ep) => {
			failAt = ep;
			await expect(run()).rejects.toThrow(
				/^AllDebrid could not prepare this book. Try again later\.$/
			);
			expect(rows).toEqual([]);
		}
	);
	it('retries a failed library check after adding without repeating the add', async () => {
		const original = vi.mocked(fetch).getMockImplementation()!;
		vi.mocked(fetch)
			.mockImplementationOnce(original)
			.mockImplementationOnce(original)
			.mockRejectedValueOnce(new Error('timeout'));
		const item = await run();
		await item.release();
		expect(rows).toEqual([]);
		expect(calls.filter((v) => v === 'magnet/upload')).toHaveLength(1);
	});
	it('never retries ambiguous deletes', async () => {
		const warn = vi.fn();
		const result = await prepareAllDebridBook(key, book, warn);
		failAt = 'magnet/delete';
		await result.release();
		await result.release();
		expect(calls.filter((c) => c === 'magnet/delete')).toHaveLength(1);
		expect(warn).toHaveBeenCalledOnce();
	});
	it('rejects duplicate paths before unlocking', async () => {
		const [file] = ad.files.magnets[0].files;
		files = { magnets: [{ id: ad.upload.id, files: [file, { n: 'nested', e: [file] }] }] };
		await expect(run()).rejects.toThrow('unique file');
		expect(calls).not.toContain('link/unlock');
		expect(rows).toEqual([]);
	});
	it.each([{ link: 'http://example.invalid/plain' }, { link: 'https://' }, { filesize: 1 }])(
		'rejects invalid unlock results',
		async (changes) => {
			unlock = { ...ad.unlock, ...changes };
			await expect(run()).rejects.toThrow();
			expect(rows).toEqual([]);
		}
	);
});
