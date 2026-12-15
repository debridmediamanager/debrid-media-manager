import handler from '@/pages/api/mcp';
import * as allDebrid from '@/services/allDebrid';
import * as rateLimit from '@/services/rateLimit/withRateLimit';
import * as realDebrid from '@/services/realDebrid';
import { repository } from '@/services/repository';
import * as siteSettings from '@/services/siteSettings';
import * as torbox from '@/services/torbox';
import * as torznabSearch from '@/services/torznab/search';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import * as addMagnet from '@/utils/addMagnet';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/realDebrid', () => ({
	addHashAsMagnet: vi.fn(),
	deleteTorrent: vi.fn(),
	getTorrentInfo: vi.fn(),
	getUserTorrentsList: vi.fn(),
	selectFiles: vi.fn(),
	unrestrictLink: vi.fn(),
}));
vi.mock('@/services/torbox', () => ({
	createTorrent: vi.fn(),
	deleteTorrent: vi.fn(),
	getTorrentList: vi.fn(),
	requestDownloadLink: vi.fn(),
}));
vi.mock('@/services/allDebrid', () => ({
	deleteMagnet: vi.fn(),
	getMagnetLinks: vi.fn(),
	getMagnetStatus: vi.fn(),
	getMagnetStatusAd: vi.fn(),
	unlockLink: vi.fn(),
	uploadMagnet: vi.fn(),
}));
vi.mock('@/services/rateLimit/withRateLimit', () => ({
	withIpRateLimit: (handler: unknown) => handler,
	checkRateLimitFor: vi.fn(),
	RATE_LIMIT_CONFIGS: {
		mcp: {},
		torznabSearch: { name: 'torznabSearch', rateLimit: 20, windowSeconds: 60 },
	},
}));
vi.mock('@/utils/delay', () => ({ delay: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/services/siteSettings', () => ({ getSiteSetting: vi.fn() }));
vi.mock('@/utils/addMagnet', () => ({ handleSelectFilesInRd: vi.fn() }));
vi.mock('@/services/torznab/search', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/torznab/search')>()),
	runSearch: vi.fn(),
}));

const db = vi.mocked(repository);
const rd = vi.mocked(realDebrid);
const tb = vi.mocked(torbox);
const ad = vi.mocked(allDebrid);

const sponsorKey = 'c'.repeat(64);
const rdKey = 'RDSECRETKEY123';
const hash = 'a'.repeat(40);
const ACTIVE = {
	isSponsor: true,
	sources: ['github' as const],
	shortId: 'ZP1M',
	githubUsername: 'someone',
	keyVersion: 1,
};

function rpc(
	message: unknown,
	headers: Record<string, string> = {},
	query: Record<string, string> = {}
) {
	return createMockRequest({
		method: 'POST',
		headers: {
			'x-api-key': sponsorKey,
			'x-real-ip': '203.0.113.9',
			'content-type': 'application/json',
			...headers,
		},
		body: message,
		query,
	});
}

async function send(
	message: unknown,
	headers?: Record<string, string>,
	query?: Record<string, string>
) {
	const res = createMockResponse();
	await handler(rpc(message, headers, query), res);
	return res;
}

async function callTool(name: string, args: unknown, headers?: Record<string, string>) {
	const res = await send(
		{ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } },
		headers
	);
	expect(res._getStatusCode()).toBe(200);
	return (res._getData() as { result: any }).result;
}

describe('/api/mcp', () => {
	beforeEach(() => {
		db.getSponsorByDmmApiKey = vi.fn().mockResolvedValue(ACTIVE);
		db.checkAvailabilityByHashes = vi.fn().mockResolvedValue([{ hash, files: [] }]);
		vi.mocked(rateLimit.checkRateLimitFor).mockResolvedValue(true);
		vi.mocked(siteSettings.getSiteSetting).mockResolvedValue('');
		rd.deleteTorrent.mockResolvedValue(undefined);
		rd.selectFiles.mockResolvedValue(undefined);
	});
	afterEach(() => vi.clearAllMocks());

	describe('transport and auth', () => {
		it('refuses a request without a DMM API key', async () => {
			const res = await send({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'x-api-key': '' });
			expect(res._getStatusCode()).toBe(401);
		});

		it("refuses a lapsed sponsor's key", async () => {
			db.getSponsorByDmmApiKey = vi
				.fn()
				.mockResolvedValue({ ...ACTIVE, isSponsor: false, sources: [] });
			const res = await send({ jsonrpc: '2.0', id: 1, method: 'ping' });
			expect(res._getStatusCode()).toBe(401);
		});

		it('takes the DMM API key as a bearer token too', async () => {
			const res = await send(
				{ jsonrpc: '2.0', id: 1, method: 'ping' },
				{ 'x-api-key': '', authorization: `Bearer ${sponsorKey}` }
			);
			expect(res._getStatusCode()).toBe(200);
			expect(db.getSponsorByDmmApiKey).toHaveBeenCalledWith(sponsorKey);
		});

		it('refuses a key in the URL without looking it up', async () => {
			const res = await send(
				{ jsonrpc: '2.0', id: 1, method: 'ping' },
				{},
				{ apikey: sponsorKey }
			);
			expect(res._getStatusCode()).toBe(400);
			expect(db.getSponsorByDmmApiKey).not.toHaveBeenCalled();
		});

		it('answers GET with 405, as a server without an event stream must', async () => {
			const res = createMockResponse();
			await handler(
				createMockRequest({ method: 'GET', headers: { 'x-api-key': sponsorKey } }),
				res
			);
			expect(res._getStatusCode()).toBe(405);
		});

		it('negotiates the protocol version', async () => {
			const known = await send({
				jsonrpc: '2.0',
				id: 1,
				method: 'initialize',
				params: {
					protocolVersion: '2025-06-18',
					capabilities: {},
					clientInfo: { name: 't', version: '1' },
				},
			});
			expect((known._getData() as any).result).toMatchObject({
				protocolVersion: '2025-06-18',
				capabilities: { tools: {} },
				serverInfo: { name: 'debrid-media-manager' },
			});
			const unknown = await send({
				jsonrpc: '2.0',
				id: 2,
				method: 'initialize',
				params: { protocolVersion: '1999-01-01' },
			});
			expect((unknown._getData() as any).result.protocolVersion).toBe('2025-11-25');
		});

		it('accepts a notification with 202 and no body', async () => {
			const res = await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
			expect(res._getStatusCode()).toBe(202);
			expect(res._getData()).toBeUndefined();
		});

		it('answers an unknown method with a JSON-RPC error', async () => {
			const res = await send({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
			expect((res._getData() as any).error.code).toBe(-32601);
		});

		it('refuses a batch', async () => {
			const res = await send([{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
			expect(res._getStatusCode()).toBe(400);
		});

		it('lists the tools, marking delete as destructive', async () => {
			const res = await send({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
			const tools = (res._getData() as any).result.tools as any[];
			expect(tools.map((t) => t.name)).toEqual([
				'search_releases',
				'check_availability',
				'list_library',
				'get_torrent',
				'add_torrent',
				'select_files',
				'delete_torrent',
				'get_download_link',
			]);
			for (const tool of tools) expect(tool.inputSchema.type).toBe('object');
			expect(tools.find((t) => t.name === 'delete_torrent').annotations.destructiveHint).toBe(
				true
			);
			expect(tools.find((t) => t.name === 'list_library').annotations.readOnlyHint).toBe(
				true
			);
		});
	});

	describe('library tools', () => {
		it('says which header is missing instead of calling the provider', async () => {
			const result = await callTool('list_library', { provider: 'rd' });
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toContain('x-rd-key');
			expect(rd.getUserTorrentsList).not.toHaveBeenCalled();
		});

		it('lists one capped page of the RD library straight from RD', async () => {
			rd.getUserTorrentsList.mockResolvedValue({
				data: [
					{
						id: 'ABC',
						filename: 'Movie.2020.mkv',
						hash,
						bytes: 5,
						status: 'downloaded',
						progress: 100,
						added: '2026-12-01T00:00:00Z',
					} as any,
				],
				totalCount: 321,
			});
			const result = await callTool(
				'list_library',
				{ provider: 'rd', page: 2, limit: 10 },
				{ 'x-rd-key': rdKey }
			);
			expect(rd.getUserTorrentsList).toHaveBeenCalledWith(rdKey, 10, 2, true);
			expect(result.structuredContent).toEqual({
				total: 321,
				page: 2,
				torrents: [
					{
						id: 'ABC',
						name: 'Movie.2020.mkv',
						hash,
						bytes: 5,
						status: 'downloaded',
						progress: 100,
						added: '2026-12-01T00:00:00Z',
					},
				],
			});
			expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
		});

		it('refuses a page larger than 100', async () => {
			const result = await callTool(
				'list_library',
				{ provider: 'rd', limit: 5000 },
				{ 'x-rd-key': rdKey }
			);
			expect(result.isError).toBe(true);
			expect(rd.getUserTorrentsList).not.toHaveBeenCalled();
		});

		it('pages the AllDebrid list, newest first', async () => {
			ad.getMagnetStatus.mockResolvedValue({
				status: 'success',
				data: {
					magnets: [
						{
							id: 1,
							filename: 'old',
							size: 1,
							status: 'Ready',
							statusCode: 4,
							uploadDate: 100,
							links: [],
						},
						{
							id: 2,
							filename: 'new',
							size: 2,
							status: 'Ready',
							statusCode: 4,
							uploadDate: 200,
							links: [],
						},
					],
				},
			} as any);
			const result = await callTool(
				'list_library',
				{ provider: 'ad', limit: 1 },
				{ 'x-ad-key': 'adkey' }
			);
			expect(result.structuredContent.total).toBe(2);
			expect(result.structuredContent.torrents.map((t: any) => t.name)).toEqual(['new']);
		});

		it('adds to RD by hash, with the names on record, and selects the default files', async () => {
			db.getCachedRdNames = vi
				.fn()
				.mockResolvedValue(
					new Map([[hash, { originalFilename: 'Orig', filename: 'File.mkv' }]])
				);
			rd.addHashAsMagnet.mockResolvedValue('NEWID');
			rd.getTorrentInfo.mockResolvedValue({
				filename: 'Orig',
				status: 'downloaded',
				progress: 100,
			} as any);
			const result = await callTool(
				'add_torrent',
				{ provider: 'rd', hash: hash.toUpperCase() },
				{ 'x-rd-key': rdKey }
			);
			expect(rd.addHashAsMagnet).toHaveBeenCalledWith(rdKey, hash.toUpperCase(), true, {
				names: ['Orig', 'File.mkv'],
			});
			expect(addMagnet.handleSelectFilesInRd).toHaveBeenCalledWith(rdKey, 'rd:NEWID', true);
			expect(result.structuredContent).toEqual({
				id: 'NEWID',
				name: 'Orig',
				status: 'downloaded',
				progress: 100,
			});
		});

		// Measured on RD 2026-12-15: selectFiles on a torrent that already has a selection
		// answers 204 and changes nothing, so the first version reported a change that
		// never happened. DMM's own "change selection" re-adds the hash instead.
		it('re-adds a torrent that already has a selection, then removes the old copy', async () => {
			const files = [
				{ id: 1, path: '/a.srt', bytes: 1, selected: 0 },
				{ id: 2, path: '/a.mp4', bytes: 2, selected: 1 },
			];
			rd.getTorrentInfo.mockImplementation(async (_key, id) =>
				id === 'OLD'
					? ({ id, hash, filename: 'A', status: 'downloaded', files } as any)
					: ({
							id,
							hash,
							filename: 'A',
							status: 'downloaded',
							files: files.map((f) => ({ ...f, selected: 1 })),
						} as any)
			);
			rd.addHashAsMagnet.mockResolvedValue('NEW');
			const result = await callTool(
				'select_files',
				{ id: 'OLD', fileIds: [1, 2] },
				{ 'x-rd-key': rdKey }
			);
			expect(rd.addHashAsMagnet).toHaveBeenCalledWith(rdKey, hash, true, expect.anything());
			expect(rd.selectFiles).toHaveBeenCalledWith(rdKey, 'NEW', ['1', '2'], true);
			expect(rd.deleteTorrent).toHaveBeenCalledWith(rdKey, 'OLD', true);
			expect(result.structuredContent).toEqual({
				id: 'NEW',
				replaced: 'OLD',
				status: 'downloaded',
				selected: [1, 2],
			});
		});

		it('keeps the old copy when RD does not take the selection', async () => {
			rd.getTorrentInfo.mockResolvedValue({
				id: 'X',
				hash,
				status: 'downloaded',
				files: [
					{ id: 1, path: '/a.srt', bytes: 1, selected: 0 },
					{ id: 2, path: '/a.mp4', bytes: 2, selected: 1 },
				],
			} as any);
			rd.addHashAsMagnet.mockResolvedValue('NEW');
			const result = await callTool(
				'select_files',
				{ id: 'OLD', fileIds: [1, 2] },
				{ 'x-rd-key': rdKey }
			);
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toContain('did not take the selection');
			expect(rd.deleteTorrent).toHaveBeenCalledWith(rdKey, 'NEW', true);
			expect(rd.deleteTorrent).not.toHaveBeenCalledWith(rdKey, 'OLD', true);
		});

		it('selects in place while RD waits for a selection', async () => {
			rd.getTorrentInfo
				.mockResolvedValueOnce({
					id: 'W',
					hash,
					status: 'waiting_files_selection',
					files: [{ id: 1, path: '/a.mp4', bytes: 2, selected: 0 }],
				} as any)
				.mockResolvedValueOnce({
					id: 'W',
					hash,
					status: 'downloaded',
					files: [{ id: 1, path: '/a.mp4', bytes: 2, selected: 1 }],
				} as any);
			const result = await callTool(
				'select_files',
				{ id: 'W', fileIds: [1] },
				{ 'x-rd-key': rdKey }
			);
			expect(rd.selectFiles).toHaveBeenCalledWith(rdKey, 'W', ['1'], true);
			expect(rd.addHashAsMagnet).not.toHaveBeenCalled();
			expect(rd.deleteTorrent).not.toHaveBeenCalled();
			expect(result.structuredContent).toEqual({
				id: 'W',
				status: 'downloaded',
				selected: [1],
			});
		});

		// AllDebrid answers /magnet/status?id= with `magnets` as one object, not a list.
		it('reads one AllDebrid magnet by id', async () => {
			vi.mocked(ad.getMagnetStatusAd).mockResolvedValue({
				id: 5,
				filename: 'Sintel',
				size: 9,
				hash,
				status: 'Ready',
				statusCode: 4,
				links: [],
			});
			vi.mocked(ad.getMagnetLinks).mockResolvedValue([
				{
					link: 'https://alldebrid.com/f/x',
					filename: 'Sintel/sintel.mkv',
					size: 9,
					files: [],
				},
			] as any);
			const result = await callTool(
				'get_torrent',
				{ provider: 'ad', id: '5' },
				{ 'x-ad-key': 'adkey' }
			);
			expect(ad.getMagnetStatusAd).toHaveBeenCalledWith('adkey', 5);
			expect(result.structuredContent).toEqual({
				id: '5',
				name: 'Sintel',
				hash,
				bytes: 9,
				status: 'Ready',
				files: [{ path: 'Sintel/sintel.mkv', bytes: 9, link: 'https://alldebrid.com/f/x' }],
			});
		});

		// DMM's site keeps the cached copy rather than trade it for a download (`handleReinsertTorrentinRd`).
		it('keeps a finished torrent when the new selection would download again', async () => {
			rd.getTorrentInfo.mockImplementation(async (_key, id) =>
				id === 'OLD'
					? ({
							id,
							hash,
							filename: 'Pack',
							status: 'downloaded',
							progress: 100,
							files: [
								{ id: 1, path: '/e1.mkv', bytes: 1, selected: 1 },
								{ id: 2, path: '/e2.mkv', bytes: 1, selected: 1 },
							],
						} as any)
					: ({
							id,
							hash,
							filename: 'Pack',
							status: 'downloading',
							progress: 0,
							files: [
								{ id: 1, path: '/e1.mkv', bytes: 1, selected: 1 },
								{ id: 2, path: '/e2.mkv', bytes: 1, selected: 0 },
							],
						} as any)
			);
			rd.addHashAsMagnet.mockResolvedValue('NEW');
			const result = await callTool(
				'select_files',
				{ id: 'OLD', fileIds: [1] },
				{ 'x-rd-key': rdKey }
			);
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toContain('left as it was');
			expect(rd.deleteTorrent).toHaveBeenCalledWith(rdKey, 'NEW', true);
			expect(rd.deleteTorrent).not.toHaveBeenCalledWith(rdKey, 'OLD', true);
		});

		it('refuses something that is neither a hash nor a magnet', async () => {
			const result = await callTool(
				'add_torrent',
				{ provider: 'tb', hash: 'https://evil.example/x.torrent' },
				{ 'x-tb-key': 'tbkey' }
			);
			expect(result.isError).toBe(true);
			expect(tb.createTorrent).not.toHaveBeenCalled();
		});

		it('deletes one TorBox torrent by id', async () => {
			tb.deleteTorrent.mockResolvedValue({
				success: true,
				error: null,
				detail: '',
				data: null,
			});
			const result = await callTool(
				'delete_torrent',
				{ provider: 'tb', id: '42' },
				{ 'x-tb-key': 'tbkey' }
			);
			expect(tb.deleteTorrent).toHaveBeenCalledWith('tbkey', 42);
			expect(result.structuredContent).toEqual({ deleted: '42' });
		});

		it('turns a refused key into a readable error without echoing it', async () => {
			rd.deleteTorrent.mockRejectedValue(
				Object.assign(new Error(`401 for ${rdKey}`), { response: { status: 401 } })
			);
			const result = await callTool(
				'delete_torrent',
				{ provider: 'rd', id: 'ABC' },
				{ 'x-rd-key': rdKey }
			);
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toContain('refused the key');
			expect(result.content[0].text).not.toContain(rdKey);
		});

		it("unrestricts only RD links, for the caller's address", async () => {
			const refused = await callTool(
				'get_download_link',
				{ provider: 'rd', link: 'http://127.0.0.1/admin' },
				{ 'x-rd-key': rdKey }
			);
			expect(refused.isError).toBe(true);
			expect(rd.unrestrictLink).not.toHaveBeenCalled();

			rd.unrestrictLink.mockResolvedValue({
				download: 'https://dl.example/file.mkv',
				filename: 'file.mkv',
				filesize: 9,
				streamable: 1,
			} as any);
			const result = await callTool(
				'get_download_link',
				{ provider: 'rd', link: 'https://real-debrid.com/d/ABCDEFGHIJKLM' },
				{ 'x-rd-key': rdKey, 'x-real-ip': '198.51.100.7' }
			);
			expect(rd.unrestrictLink).toHaveBeenCalledWith(
				rdKey,
				'https://real-debrid.com/d/ABCDEFGHIJKLM',
				'198.51.100.7',
				true
			);
			expect(result.structuredContent).toMatchObject({ url: 'https://dl.example/file.mkv' });
		});
	});

	describe('DMM data tools', () => {
		it('searches through the Torznab search under the sponsorship', async () => {
			vi.mocked(torznabSearch.runSearch).mockResolvedValue({
				items: [
					{
						title: 'The.Matrix.1999.2160p',
						infoHash: hash,
						magnetUrl: '',
						pubDate: '',
						size: 10,
						categories: [2000],
						seeders: 100,
						peers: 100,
					},
				],
				offset: 0,
				total: 1,
				unresolved: 0,
			});
			const result = await callTool('search_releases', {
				imdbId: 'tt0133093',
				kind: 'movie',
				cachedOn: 'rd',
				limit: 5,
			});
			expect(torznabSearch.runSearch).toHaveBeenCalledWith(
				'movie',
				{ imdbid: 'tt0133093', limit: '5', offset: '0' },
				{ cache: 'rd', cachedOnly: false },
				{ shortId: 'ZP1M' }
			);
			expect(rateLimit.checkRateLimitFor).toHaveBeenCalledWith(
				'sponsor:ZP1M',
				expect.objectContaining({ name: 'torznabSearch' }),
				expect.anything()
			);
			expect(result.structuredContent).toEqual({
				total: 1,
				offset: 0,
				results: [{ title: 'The.Matrix.1999.2160p', hash, bytes: 10, cached: true }],
			});
		});

		it("stops at the sponsorship's Torznab search budget", async () => {
			vi.mocked(rateLimit.checkRateLimitFor).mockResolvedValue(false);
			const result = await callTool('search_releases', { query: 'The Matrix' });
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toContain('limit');
			expect(torznabSearch.runSearch).not.toHaveBeenCalled();
		});

		// Torznab's `torznabSponsorLimits` lowers one sponsorship's budget; MCP is the same search.
		it("spends a sponsor's lowered Torznab budget", async () => {
			vi.mocked(siteSettings.getSiteSetting).mockResolvedValue('OTHER=2, ZP1M=3');
			vi.mocked(torznabSearch.runSearch).mockResolvedValue({
				items: [],
				offset: 0,
				total: 0,
				unresolved: 0,
			});
			await callTool('search_releases', { query: 'The Matrix' });
			expect(rateLimit.checkRateLimitFor).toHaveBeenCalledWith(
				'sponsor:ZP1M',
				expect.objectContaining({ name: 'torznabSearch', rateLimit: 3 }),
				expect.anything()
			);
		});

		it('needs something to search for', async () => {
			const result = await callTool('search_releases', { kind: 'movie' });
			expect(result.isError).toBe(true);
			expect(torznabSearch.runSearch).not.toHaveBeenCalled();
		});

		it("checks availability in DMM's records", async () => {
			const result = await callTool('check_availability', {
				service: 'rd',
				hashes: [hash.toUpperCase()],
			});
			expect(db.checkAvailabilityByHashes).toHaveBeenCalledWith([hash]);
			expect(result.structuredContent).toEqual({ available: [{ hash, files: [] }] });
		});
	});
});
