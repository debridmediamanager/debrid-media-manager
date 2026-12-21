import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	CACHE_CHECK_CHUNK_SIZE,
	PremiumizeError,
	checkPremiumizeCache,
	deletePremiumizeTransfer,
	directDownloadPremiumize,
	getPremiumizeAccountInfo,
	infoHashFromTorrentFile,
	isEnergyCdnLink,
	isPremiumizePremium,
	listAllPremiumizeItems,
	listPremiumizeTransfers,
	resolvePremiumizeTransferHash,
	resolvePremiumizeTransferHashes,
	uploadPremiumizeTorrentFile,
} from './premiumize';

const CDN = 'https://1-cdn2-ovh-fra.energycdn.com/cdn3sto/pool/uid/100000002/1/tok/sig';

const jsonResponse = (body: unknown, status = 200) =>
	({
		status,
		headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : null) },
		json: async () => body,
	}) as unknown as Response;

const fetchMock = vi.fn();

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

/** In jsdom the client takes the same-origin proxy path, never the vendor host. */
const lastCall = () => fetchMock.mock.calls[fetchMock.mock.calls.length - 1];

describe('premiumize transport', () => {
	it('reports a torrent upload business error even when the provider answers HTTP 200', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				status: 'error',
				code: 'authentication_failed',
				message: 'Not logged in.',
			})
		);

		await expect(
			uploadPremiumizeTorrentFile('badkey', new File(['bad'], 'sample.torrent'))
		).rejects.toMatchObject({
			name: 'PremiumizeError',
			code: 'authentication_failed',
			message: 'Not logged in.',
		});
	});

	it('keeps an uncoded upload error distinct from HTTP success', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ status: 'error', message: 'Upload rejected.' }));

		await expect(
			uploadPremiumizeTorrentFile('key', new File(['bad'], 'sample.torrent'))
		).rejects.toMatchObject({
			name: 'PremiumizeError',
			code: 'unknown_error',
			message: 'Upload rejected.',
		});
	});

	it('reports a malformed null upload response as a provider error', async () => {
		fetchMock.mockResolvedValue(jsonResponse(null));

		await expect(
			uploadPremiumizeTorrentFile('key', new File(['bad'], 'sample.torrent'))
		).rejects.toMatchObject({ name: 'PremiumizeError', code: 'unknown_error' });
	});

	it('posts through the same-origin proxy with the key in a header, never the URL', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ status: 'success', customer_id: '100000002' }));

		await getPremiumizeAccountInfo('secretkey');

		const [url, init] = lastCall();
		expect(url).toBe('/api/premiumize/account/info');
		expect(url).not.toContain('secretkey');
		expect(init.method).toBe('POST');
		expect(init.headers.Authorization).toBe('Bearer secretkey');
	});

	it('rejects a missing key without touching the network', async () => {
		await expect(getPremiumizeAccountInfo('')).rejects.toMatchObject({
			code: 'authentication_failed',
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('turns an error envelope into a PremiumizeError carrying the code', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				status: 'error',
				code: 'authentication_failed',
				message: 'Not logged in.',
			})
		);

		await expect(getPremiumizeAccountInfo('bad')).rejects.toBeInstanceOf(PremiumizeError);
		await expect(getPremiumizeAccountInfo('bad')).rejects.toMatchObject({
			code: 'authentication_failed',
			message: 'Not logged in.',
		});
	});

	it('reports a non-JSON body as an error rather than throwing on the parse', async () => {
		fetchMock.mockResolvedValue({
			status: 404,
			headers: { get: () => 'text/html; charset=UTF-8' },
			json: async () => {
				throw new SyntaxError('Unexpected token <');
			},
		} as unknown as Response);

		await expect(getPremiumizeAccountInfo('key')).rejects.toMatchObject({
			code: 'non_json_response',
		});
	});
});

describe('isPremiumizePremium', () => {
	it('reads premium_until as unix seconds', () => {
		expect(isPremiumizePremium({ premium_until: Math.floor(Date.now() / 1000) + 3600 })).toBe(
			true
		);
		expect(isPremiumizePremium({ premium_until: Math.floor(Date.now() / 1000) - 1 })).toBe(
			false
		);
		expect(isPremiumizePremium({ premium_until: null })).toBe(false);
	});
});

describe('isEnergyCdnLink', () => {
	it('recognises only energycdn hosts', () => {
		expect(isEnergyCdnLink(`${CDN}/file.mp4`)).toBe(true);
		expect(isEnergyCdnLink('https://littlemouse-sto.energycdn.com/dl/a/b/c/d/file.mp4')).toBe(
			true
		);
		expect(isEnergyCdnLink('https://proof.ovh.net/files/1Mb.dat')).toBe(false);
		expect(isEnergyCdnLink('https://evil-energycdn.com.example.net/x')).toBe(false);
		expect(isEnergyCdnLink('not a url')).toBe(false);
	});
});

describe('checkPremiumizeCache', () => {
	it('zips the parallel arrays and normalises filesize', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				status: 'success',
				response: [true, false],
				transcoded: [true, null],
				filename: ['Big Buck Bunny', null],
				// string on a hit, integer 0 on a miss - the one field that flips type
				filesize: ['276445467', 0],
			})
		);

		const results = await checkPremiumizeCache('key', ['aaa', 'bbb']);

		expect(results).toEqual([
			{
				hash: 'aaa',
				cached: true,
				filename: 'Big Buck Bunny',
				filesize: 276445467,
				transcoded: true,
			},
			{ hash: 'bbb', cached: false, filename: null, filesize: null, transcoded: null },
		]);
	});

	it('drops empty and whitespace-only items before sending them', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				status: 'success',
				response: [true, true],
				filename: ['A', 'B'],
				filesize: ['1', '2'],
			})
		);

		const results = await checkPremiumizeCache('key', ['aaa', '', '   ', 'bbb']);

		const sent = JSON.parse(lastCall()[1].body);
		expect(sent['items[]']).toEqual(['aaa', 'bbb']);
		expect(results.map((r) => r.hash)).toEqual(['aaa', 'bbb']);
	});

	it('refuses a misaligned response instead of shifting every answer left', async () => {
		// What Premiumize does when an empty item slips through: two answers for
		// three items, so a positional zip blames the wrong torrent.
		fetchMock.mockResolvedValue(
			jsonResponse({
				status: 'success',
				response: [true, true],
				filename: ['A', 'B'],
				filesize: ['1', '2'],
			})
		);

		await expect(checkPremiumizeCache('key', ['aaa', 'bbb', 'ccc'])).rejects.toMatchObject({
			code: 'misaligned_response',
		});
	});

	it('chunks large batches to stay clear of the ~30s request budget', async () => {
		fetchMock.mockImplementation(async (_url: string, init: any) => {
			const items = JSON.parse(init.body)['items[]'] as string[];
			return jsonResponse({
				status: 'success',
				response: items.map(() => false),
				filename: items.map(() => null),
				filesize: items.map(() => 0),
			});
		});

		const hashes = Array.from({ length: CACHE_CHECK_CHUNK_SIZE + 5 }, (_, i) => `h${i}`);
		const results = await checkPremiumizeCache('key', hashes);

		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(results).toHaveLength(CACHE_CHECK_CHUNK_SIZE + 5);
	});

	it('makes no request for an empty list', async () => {
		expect(await checkPremiumizeCache('key', [])).toEqual([]);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('directDownloadPremiumize', () => {
	it('returns every resolved file, not the arbitrary top-level one', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				status: 'success',
				content: [
					{
						path: 'BBB/poster.jpg',
						size: 310380,
						link: `${CDN}/poster.jpg`,
						stream_link: null,
					},
					{
						path: 'BBB/BBB.mp4',
						size: 276134947,
						link: `${CDN}/BBB.mp4`,
						stream_link: `${CDN}/BBB.mp4`,
					},
				],
				// mirrors content[0] - the poster, not the video
				location: `${CDN}/poster.jpg`,
				filename: 'BBB/poster.jpg',
				filesize: 310380,
			})
		);

		const files = await directDownloadPremiumize('key', 'dd8255ec');

		expect(files).toHaveLength(2);
		expect(files[1].path).toBe('BBB/BBB.mp4');
		expect(JSON.parse(lastCall()[1].body).src).toBe('magnet:?xt=urn:btih:dd8255ec');
	});

	it('treats an echoed-back input URL as a failure, not a success', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				status: 'success',
				content: [
					{
						path: '1Mb.dat',
						size: null,
						link: 'https://proof.ovh.net/files/1Mb.dat',
						stream_link: null,
					},
				],
			})
		);

		await expect(
			directDownloadPremiumize('key', 'https://proof.ovh.net/files/1Mb.dat')
		).rejects.toMatchObject({ code: 'service_unsupported' });
	});

	it('passes an http source through untouched', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ status: 'success', content: [] }));

		await directDownloadPremiumize('key', 'https://example.com/a.rar');

		expect(JSON.parse(lastCall()[1].body).src).toBe('https://example.com/a.rar');
	});
});

describe('transfers', () => {
	it('lists transfers, tolerating a missing array', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ status: 'success' }));
		expect(await listPremiumizeTransfers('key')).toEqual([]);
	});

	it('deletes by transfer id', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ status: 'success' }));
		await deletePremiumizeTransfer('key', 'abc');
		expect(lastCall()[0]).toBe('/api/premiumize/transfer/delete');
		expect(JSON.parse(lastCall()[1].body)).toEqual({ id: 'abc' });
	});

	it('resolves transfer hashes through the proxy virtual endpoint', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ status: 'success', hashes: { abc: 'ff00' } }));

		const hashes = await resolvePremiumizeTransferHashes('key', ['abc']);

		expect(lastCall()[0]).toBe('/api/premiumize/transfer/hashes');
		expect(hashes).toEqual({ abc: 'ff00' });
	});

	it.each([100, 101, 201])(
		'resolves all %i transfer ids in sequential proxy batches of at most 100',
		async (count) => {
			const ids = Array.from({ length: count }, (_, index) => `transfer-${index}`);
			const hash = 'dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c';
			let active = 0;
			let peak = 0;
			fetchMock.mockImplementation(async (_url, init) => {
				active++;
				peak = Math.max(peak, active);
				await Promise.resolve();
				active--;
				const batch = JSON.parse(init.body).ids as string[];
				if (batch.length > 100) {
					return jsonResponse(
						{
							status: 'error',
							code: 'invalid_request',
							message: 'Maximum 100 transfer ids allowed.',
						},
						400
					);
				}
				return jsonResponse({
					status: 'success',
					hashes: Object.fromEntries(batch.map((id) => [id, hash])),
				});
			});

			expect(await resolvePremiumizeTransferHashes('key', ids)).toEqual(
				Object.fromEntries(ids.map((id) => [id, hash]))
			);
			expect(fetchMock).toHaveBeenCalledTimes(Math.ceil(count / 100));
			expect(
				fetchMock.mock.calls.flatMap(([url, init]) => {
					expect(url).toBe('/api/premiumize/transfer/hashes');
					return JSON.parse(init.body).ids;
				})
			).toEqual(ids);
			expect(peak).toBe(1);
		}
	);

	it('skips the hash lookup entirely for an empty id list', async () => {
		expect(await resolvePremiumizeTransferHashes('key', [])).toEqual({});
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('item/listall', () => {
	it('returns the flat file list', async () => {
		fetchMock.mockResolvedValue(
			jsonResponse({
				status: 'success',
				files: [{ id: 'f1', name: 'a.mkv', created_at: 1, size: 2, path: 'Show/a.mkv' }],
			})
		);
		expect(await listAllPremiumizeItems('key')).toHaveLength(1);
	});

	it('tolerates a missing files array', async () => {
		fetchMock.mockResolvedValue(jsonResponse({ status: 'success' }));
		expect(await listAllPremiumizeItems('key')).toEqual([]);
	});
});

describe('recovering a transfer info hash', () => {
	// The vendor answers `job/src` two different ways, and only one is a redirect.
	const bencodeTorrent = async () => {
		const bencode = (await import('bencode')).default;
		const crypto = await import('crypto');
		const info = { name: Buffer.from('Release.mkv'), 'piece length': 262144 };
		return {
			body: bencode.encode({ announce: Buffer.from('udp://t/announce'), info }),
			hash: crypto.createHash('sha1').update(bencode.encode(info)).digest('hex'),
		};
	};

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('reads the hash out of a magnet redirect', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: false,
				headers: {
					get: () => 'magnet:?xt=urn:btih:FE149AB2D6D2B059F5BE02ACD5050BE2594284B7&dn=x',
				},
			})
		);
		await expect(resolvePremiumizeTransferHash('key', 'id')).resolves.toBe(
			'fe149ab2d6d2b059f5be02acd5050be2594284b7'
		);
	});

	// A transfer created from a .torrent file answers 200 with the torrent bytes,
	// mislabelled `application/json`. Reading only the redirect reported those
	// transfers as having no info hash — 2 of 3 on the probe account.
	it('computes the hash from a torrent body when there is no redirect', async () => {
		const { body, hash } = await bencodeTorrent();
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				headers: { get: () => null },
				arrayBuffer: async () =>
					body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
			})
		);
		await expect(resolvePremiumizeTransferHash('key', 'id')).resolves.toBe(hash);
	});

	it('returns null on a non-ok response with no redirect', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: false, headers: { get: () => null } })
		);
		await expect(resolvePremiumizeTransferHash('key', 'id')).resolves.toBeNull();
	});

	it('returns null for bytes that are not a torrent', async () => {
		await expect(
			infoHashFromTorrentFile(new TextEncoder().encode('not bencode'))
		).resolves.toBeNull();
	});

	it('returns null for a bencoded value with no info dict', async () => {
		const bencode = (await import('bencode')).default;
		const body = bencode.encode({ announce: Buffer.from('udp://t') });
		await expect(infoHashFromTorrentFile(body)).resolves.toBeNull();
	});
});
