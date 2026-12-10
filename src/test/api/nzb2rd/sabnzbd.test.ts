import handler from '@/pages/api/sabnzbd/[[...path]]';
import { repository } from '@/services/repository';
import { SAB_PREFIX } from '@/services/sabnzbdProxy';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { spyOnLapsedKeyHits } from '@/test/utils/lapsedKeyHits';
import type { NextApiRequest } from 'next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/nzb2rd', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/nzb2rd')>();
	return { ...actual, getNzb2rdUrl: () => 'http://nzb2rd.test:3200' };
});

vi.mock('@/services/repository');
const mockRepository = vi.mocked(repository);

const upstream = (body: unknown, status = 200) =>
	vi.fn().mockResolvedValue({
		status,
		headers: new Headers({ 'content-type': 'application/json' }),
		text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
	});

/** A request whose body is streamed, as it is with `bodyParser: false`. */
function postRequest(url: string, chunks: Buffer[]): NextApiRequest {
	const req = createMockRequest({
		method: 'POST',
		url,
		headers: { 'content-type': 'multipart/form-data; boundary=xyz' },
	});
	(req as unknown as AsyncIterable<Buffer>)[Symbol.asyncIterator] = async function* () {
		for (const chunk of chunks) yield chunk;
	};
	return req;
}

const get = async (url: string) => {
	const res = createMockResponse();
	await handler(createMockRequest({ method: 'GET', url }) as any, res as any);
	return res;
};

beforeEach(() => {
	vi.clearAllMocks();
	global.fetch = upstream({ version: '4.5.1' }) as any;
});

const lapsedHits = spyOnLapsedKeyHits();

describe('SABnzbd proxy', () => {
	it('forwards a poll to nzb2rd with the mount root and query intact', async () => {
		global.fetch = upstream({ queue: { slots: [] } }) as any;

		const res = await get(
			`${SAB_PREFIX}/mnt/zurg/__all__/api?mode=queue&apikey=RDKEY&limit=60`
		);

		expect(global.fetch).toHaveBeenCalledWith(
			'http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=queue&apikey=RDKEY&limit=60',
			expect.objectContaining({ method: 'GET' })
		);
		expect(res._getStatusCode()).toBe(200);
		expect(JSON.parse(res._getData() as string)).toEqual({ queue: { slots: [] } });
	});

	it('refuses a revoked reseller key on polls without forwarding it to nzb2rd', async () => {
		const key = `dmr_${'e'.repeat(64)}`;
		mockRepository.getResellerAccess = vi.fn().mockResolvedValue({
			shortId: 'rm0123456789abcd',
			isSponsor: false,
		});
		const res = await get(`${SAB_PREFIX}/api?mode=queue&apikey=RDKEY,${key}`);
		expect(res._getData()).toEqual({
			status: false,
			error: 'Your DMM membership is inactive. Contact your reseller.',
		});
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it('passes the upstream status through', async () => {
		global.fetch = upstream({ status: false, error: 'API Key Incorrect' }, 200) as any;
		const res = await get(`${SAB_PREFIX}/api?mode=queue`);
		expect(res._getStatusCode()).toBe(200);
		expect(JSON.parse(res._getData() as string)).toEqual({
			status: false,
			error: 'API Key Incorrect',
		});
	});

	it('streams an addfile body to nzb2rd byte-for-byte', async () => {
		global.fetch = upstream({ status: true, nzo_ids: ['job-1'] }) as any;
		const chunks = [Buffer.from('--xyz\r\nnzb '), Buffer.from('payload\r\n--xyz--')];

		const res = createMockResponse();
		await handler(
			postRequest(`${SAB_PREFIX}/api?mode=addfile&apikey=RDKEY&cat=movies`, chunks) as any,
			res as any
		);

		const [, init] = vi.mocked(global.fetch).mock.calls[0];
		expect(Buffer.from(init!.body as Uint8Array).toString()).toBe(
			'--xyz\r\nnzb payload\r\n--xyz--'
		);
		expect((init!.headers as Record<string, string>)['Content-Type']).toBe(
			'multipart/form-data; boundary=xyz'
		);
		expect(JSON.parse(res._getData() as string)).toEqual({
			status: true,
			nzo_ids: ['job-1'],
		});
	});

	describe('sponsor tier', () => {
		const SPONSOR_KEY = 'c'.repeat(64);
		const addfile = async (query: string) => {
			global.fetch = upstream({ status: true, nzo_ids: ['job-1'] }) as any;
			await handler(
				postRequest(`${SAB_PREFIX}/mnt/zurg/__all__/api?${query}`, [
					Buffer.from('nzb'),
				]) as any,
				createMockResponse() as any
			);
			return vi.mocked(global.fetch).mock.calls[0][0] as string;
		};

		beforeEach(() => {
			mockRepository.getSponsorByDmmApiKey = vi
				.fn()
				.mockImplementation(async (key: string) =>
					key === SPONSOR_KEY
						? { isSponsor: true, shortId: 'ZP1M' }
						: { isSponsor: false, shortId: 'LAPS' }
				);
		});

		it("flags an active sponsor's grab, as the web page does, without forwarding the key", async () => {
			expect(await addfile(`mode=addfile&apikey=RDKEY&ma_password=${SPONSOR_KEY}`)).toBe(
				'http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=addfile&apikey=RDKEY&priority=1&sponsor=ZP1M'
			);
		});

		it("leaves a lapsed sponsor's grab in the normal tier", async () => {
			expect(await addfile(`mode=addfile&apikey=RDKEY&ma_password=${'d'.repeat(64)}`)).toBe(
				'http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=addfile&apikey=RDKEY'
			);
			expect(lapsedHits).toHaveBeenCalledWith(
				expect.objectContaining({ shortId: 'LAPS' }),
				'sabnzbd'
			);
		});

		it("records nothing for an active sponsor's grab", async () => {
			await addfile(`mode=addfile&apikey=RDKEY&ma_password=${SPONSOR_KEY}`);
			expect(lapsedHits).not.toHaveBeenCalled();
		});

		it('drops a priority the caller sent itself', async () => {
			expect(await addfile('mode=addfile&apikey=RDKEY&priority=1')).toBe(
				'http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=addfile&apikey=RDKEY'
			);
			expect(mockRepository.getSponsorByDmmApiKey).not.toHaveBeenCalled();
		});

		it('drops a Sponsorship ID the caller sent itself, and names the real one', async () => {
			expect(await addfile('mode=addfile&apikey=RDKEY&sponsor=ZP1M')).toBe(
				'http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=addfile&apikey=RDKEY'
			);
			expect(
				await addfile(`mode=addfile&apikey=RDKEY&sponsor=FAKE&ma_password=${SPONSOR_KEY}`)
			).toBe(
				'http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=addfile&apikey=RDKEY&priority=1&sponsor=ZP1M'
			);
		});

		it('keeps the key off polls and looks nothing up for them', async () => {
			global.fetch = upstream({ queue: { slots: [] } }) as any;
			await get(`${SAB_PREFIX}/api?mode=queue&apikey=RDKEY&ma_password=${SPONSOR_KEY}`);
			expect(vi.mocked(global.fetch).mock.calls[0][0]).toBe(
				'http://nzb2rd.test:3200/api?mode=queue&apikey=RDKEY'
			);
			expect(mockRepository.getSponsorByDmmApiKey).not.toHaveBeenCalled();
		});

		// Radarr 7.0.3.10918 builds every call as `mode`, its own parameters, then
		// `apikey` and `output` (SabnzbdProxy.BuildRequest), and leaves Username
		// and Password out whenever API Key is set. These URLs are built the same
		// way, not captured from a live Radarr.
		const RD_KEY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP';
		const radarr = (mode: string, own: string, apiKey: string) =>
			`mode=${mode}${own}&apikey=${encodeURIComponent(apiKey)}&output=json`;

		it("gives Radarr's grab the sponsor tier when API Key carries both keys", async () => {
			expect(
				await addfile(
					radarr('addfile', '&cat=movies&priority=-100', `${RD_KEY},${SPONSOR_KEY}`)
				)
			).toBe(
				`http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=addfile&cat=movies&apikey=${RD_KEY}&output=json&priority=1&sponsor=ZP1M`
			);
			expect(mockRepository.getSponsorByDmmApiKey).toHaveBeenCalledWith(SPONSOR_KEY);
		});

		it("cuts the DMM key off Radarr's polls so its queue stays filed under the RD key", async () => {
			global.fetch = upstream({ queue: { slots: [] } }) as any;
			await get(
				`${SAB_PREFIX}/api?${radarr('queue', '&start=0&limit=0', `${RD_KEY} , ${SPONSOR_KEY}`)}`
			);
			expect(vi.mocked(global.fetch).mock.calls[0][0]).toBe(
				`http://nzb2rd.test:3200/api?mode=queue&start=0&limit=0&apikey=${RD_KEY}&output=json`
			);
			expect(mockRepository.getSponsorByDmmApiKey).not.toHaveBeenCalled();
		});

		it("leaves a lapsed sponsor's combined key in the normal tier, still without the DMM key", async () => {
			expect(
				await addfile(radarr('addfile', '&cat=movies', `${RD_KEY},${'d'.repeat(64)}`))
			).toBe(
				`http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=addfile&cat=movies&apikey=${RD_KEY}&output=json`
			);
		});

		it('forwards a key that only looks combined untouched', async () => {
			for (const key of [
				`tb:${'a'.repeat(8)}-1234`,
				`${RD_KEY},notakey`,
				`,${SPONSOR_KEY}`,
			]) {
				vi.mocked(global.fetch).mockClear();
				expect(await addfile(radarr('addfile', '', key))).toBe(
					`http://nzb2rd.test:3200/mnt/zurg/__all__/api?${radarr('addfile', '', key)}`
				);
			}
		});

		it('treats a failed lookup as a normal grab rather than failing it', async () => {
			mockRepository.getSponsorByDmmApiKey = vi.fn().mockRejectedValue(new Error('db down'));
			expect(await addfile(`mode=addfile&apikey=RDKEY&ma_password=${SPONSOR_KEY}`)).toBe(
				'http://nzb2rd.test:3200/mnt/zurg/__all__/api?mode=addfile&apikey=RDKEY'
			);
		});
	});

	it('refuses an NZB over the size cap instead of buffering it', async () => {
		const huge = [Buffer.alloc(33 * 1024 * 1024)];
		const res = createMockResponse();
		await handler(postRequest(`${SAB_PREFIX}/api?mode=addfile`, huge) as any, res as any);

		expect(res._getStatusCode()).toBe(413);
		expect(global.fetch).not.toHaveBeenCalled();
	});

	// nzb2rd's management API is unauthenticated — `GET /jobs` lists every user's
	// jobs and `DELETE /jobs/:id` removes any of them. Proxying anything but
	// `/api` would republish it to the internet.
	it.each([
		[`${SAB_PREFIX}/jobs`],
		[`${SAB_PREFIX}/jobs/abc-123`],
		[`${SAB_PREFIX}/health`],
		[`${SAB_PREFIX}/x/../../jobs/api`],
		[`${SAB_PREFIX}/webseed/job-1/dir/api`],
	])('never proxies %s', async (url) => {
		const res = await get(url);
		expect(res._getStatusCode()).toBe(404);
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it('rejects methods SABnzbd never uses', async () => {
		const res = createMockResponse();
		await handler(
			createMockRequest({ method: 'DELETE', url: `${SAB_PREFIX}/api?mode=queue` }) as any,
			res as any
		);
		expect(res._getStatusCode()).toBe(405);
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it('reports an unreachable nzb2rd in SABnzbd’s envelope, so *arr shows it', async () => {
		global.fetch = vi.fn().mockRejectedValue(new Error('connect ETIMEDOUT')) as any;
		const res = await get(`${SAB_PREFIX}/api?mode=version&apikey=RDKEY`);

		// 200 deliberately: *arr reads `error` from the body, and an HTML 502 page
		// surfaces to the user as an unreadable transport fault instead.
		expect(res._getStatusCode()).toBe(200);
		expect(res._getData()).toEqual({ status: false, error: 'nzb2rd is unreachable' });
	});

	it('never writes the Real-Debrid key to the log', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		await get(`${SAB_PREFIX}/api?mode=get_config&apikey=SECRETRDKEY`);

		const written = log.mock.calls.flat().join(' ');
		expect(written).not.toContain('SECRETRDKEY');
		expect(written).toContain('mode=get_config');
		log.mockRestore();
	});
});
