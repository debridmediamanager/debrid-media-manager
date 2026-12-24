import download from '@/pages/api/nzb2rd/download';
import jobs from '@/pages/api/nzb2rd/jobs';
import job from '@/pages/api/nzb2rd/jobs/[id]';
import registered from '@/pages/api/nzb2rd/registered';
import search from '@/pages/api/nzb2rd/search';
import transfers from '@/pages/api/transfers';
import { _resetTokenSecretForTest, encryptReleaseId } from '@/services/newznab/opaqueId';
import {
	fetchNzb,
	ownNzb2rdJobIds,
	searchUsenet,
	submitNzb,
	type UsenetResult,
} from '@/services/nzb2rd';
import { repository } from '@/services/repository';
import { listTransfers } from '@/services/transferList';
import recorded from '@/test/fixtures/easynews/nzb2rd-search-cocaine-bear-2023-2026-11-08.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/nzb2rd', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/nzb2rd')>()),
	fetchNzb: vi.fn(),
	searchUsenet: vi.fn(),
	submitNzb: vi.fn(),
	ownNzb2rdJobIds: vi.fn(),
}));
vi.mock('@/services/transferList', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/transferList')>()),
	listTransfers: vi.fn(),
}));

const mockRepo = vi.mocked(repository);
const NATIVE = '15E6a3b4afa1ce7f0865d6e2e141b525a42ada1f';
const QUALIFIED = `ds:${NATIVE}`;
const NZB = `<nzb><file poster="p" date="1" subject="&quot;a.mkv&quot; yEnc (1/1)"><groups><group>alt.binaries.example</group></groups><segments><segment bytes="739000" number="1">part1@news</segment></segments></file></nzb>`;
const token = () => encryptReleaseId('ds', NATIVE);

const call = async (handler: any, request: Parameters<typeof createMockRequest>[0]) => {
	const res = createMockResponse();
	await handler(createMockRequest(request) as any, res as any);
	return res;
};
const jsonOf = (res: any) => vi.mocked(res.json).mock.calls[0][0] as any;

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubEnv('NEWZNAB_TOKEN_SECRET', 'a'.repeat(64));
	vi.stubEnv('NEWZNAB_URL', 'https://indexer1.example/api');
	vi.stubEnv('NEWZNAB_API_KEY', 'ds-key');
	_resetTokenSecretForTest();
	mockRepo.getCachedNzbSearch = vi.fn().mockResolvedValue(null);
	mockRepo.setCachedNzbSearch = vi.fn().mockResolvedValue(undefined);
	mockRepo.recordUsenetCopies = vi.fn().mockResolvedValue(undefined);
	mockRepo.getEasynewsNzbs = vi.fn().mockResolvedValue([]);
	mockRepo.getUsenetCopies = vi.fn().mockResolvedValue([]);
	mockRepo.getUsenetDead = vi.fn().mockResolvedValue([]);
	mockRepo.getNzb2rdTransfers = vi.fn().mockResolvedValue([]);
	mockRepo.getNzb2rdTransfer = vi.fn().mockResolvedValue(null);
	mockRepo.getNzb2rdWaiters = vi.fn().mockResolvedValue([]);
	mockRepo.recordNzb2rdTransferPending = vi.fn().mockResolvedValue(undefined);
	mockRepo.recordTransferMeta = vi.fn().mockResolvedValue(undefined);
	mockRepo.removeNzb2rdTransfer = vi.fn().mockResolvedValue(undefined);
	mockRepo.listNzb2rdWaiterLists = vi.fn().mockResolvedValue([]);
	mockRepo.getTransferMeta = vi.fn().mockResolvedValue(new Map());
	vi.mocked(fetchNzb).mockResolvedValue(NZB);
	vi.mocked(ownNzb2rdJobIds).mockResolvedValue(new Set());
	vi.mocked(submitNzb).mockResolvedValue({ status: 201, data: { id: 'job-1' } });
	global.fetch = vi.fn().mockResolvedValue({
		ok: true,
		status: 200,
		json: async () => ({ id: 'job-1', status: 'fetching' }),
	}) as any;
});

afterAll(() => {
	vi.unstubAllEnvs();
	_resetTokenSecretForTest();
});

describe('what a title page learns about where its Usenet releases come from', () => {
	const rows = (recorded as unknown as { results: UsenetResult[] }).results.map((row, i) => ({
		...row,
		indexer: 'Some Indexer',
		...(i === 0 ? { alternates: ['ah:other-native-id'] } : {}),
	}));
	const query = { imdbId: 'tt14209916' };

	const expectSealed = (res: any) => {
		const { results } = jsonOf(res);
		expect(results).toHaveLength(rows.length);
		const text = JSON.stringify(results);
		expect(text).not.toMatch(/Some Indexer|other-native-id|"indexer"|"alternates"/);
		for (const { id } of rows) expect(text).not.toContain(id.split(':')[1]);
		results.forEach((row: UsenetResult, i: number) => {
			expect(row.id).toMatch(/^[\w-]+$/);
			expect(row).toMatchObject({ title: rows[i].title, size: rows[i].size });
		});
		expect(new Set(results.map((r: UsenetResult) => r.id)).size).toBe(rows.length);
	};

	it('gets neither the indexer nor its ids from a fresh search, while DMM keeps both', async () => {
		vi.mocked(searchUsenet).mockResolvedValue(rows);
		expectSealed(await call(search, { method: 'GET', query }));
		expect(mockRepo.setCachedNzbSearch).toHaveBeenCalledWith('tt14209916', undefined, rows);
	});

	it.each([true, false])('nor from a cached one (fresh: %s)', async (isFresh) => {
		mockRepo.getCachedNzbSearch = vi
			.fn()
			.mockResolvedValue({ results: rows, updatedAt: new Date(), isFresh });
		vi.mocked(searchUsenet).mockRejectedValue(new Error('down'));
		expectSealed(await call(search, { method: 'GET', query }));
	});
});

describe('a release named by its token', () => {
	const send = { title: 'Some.Release', imdbId: 'tt1418646', rdKey: 'rd-key' };

	it('is fetched and recorded under the stored id, as one sent by an older page is', async () => {
		for (const id of [token(), QUALIFIED]) {
			vi.clearAllMocks();
			const res = await call(jobs, { method: 'POST', body: { ...send, id } });
			expect(res.status).toHaveBeenCalledWith(201);
			expect(mockRepo.getNzb2rdTransfer).toHaveBeenCalledWith(QUALIFIED);
			expect(fetchNzb).toHaveBeenCalledWith(QUALIFIED);
			expect(vi.mocked(mockRepo.recordNzb2rdTransferPending).mock.calls[0][0]).toBe(
				QUALIFIED
			);
			expect(mockRepo.recordTransferMeta).toHaveBeenCalledWith(
				expect.objectContaining({ releaseId: QUALIFIED })
			);
		}
	});

	it('names no indexer id in the job of a release without a title', async () => {
		await call(jobs, { method: 'POST', body: { ...send, title: undefined, id: token() } });
		expect(vi.mocked(submitNzb).mock.calls[0][0].nzbName).not.toMatch(/15e6a3b4/i);
	});

	it('is looked up under the stored id and answered under the one the page sent', async () => {
		const marker = { releaseId: QUALIFIED, jobId: 'j', imdbId: 'tt1', updatedAt: 1 };
		mockRepo.getNzb2rdTransfers = vi
			.fn()
			.mockResolvedValue([{ ...marker, status: 'completed', infoHash: 'c'.repeat(40) }]);
		for (const id of [token(), QUALIFIED]) {
			const res = await call(registered, { method: 'POST', body: { ids: [id] } });
			expect(mockRepo.getNzb2rdTransfers).toHaveBeenLastCalledWith([QUALIFIED]);
			expect(jsonOf(res).transfers).toEqual([expect.objectContaining({ releaseId: id })]);
		}
		const both = await call(registered, {
			method: 'POST',
			body: { ids: [QUALIFIED, token()] },
		});
		expect(jsonOf(both).transfers.map((t: any) => t.releaseId)).toEqual([QUALIFIED, token()]);
	});

	it('still finds who waits for it under the stored id', async () => {
		mockRepo.getNzb2rdTransfers = vi.fn().mockResolvedValue([
			{
				releaseId: QUALIFIED,
				jobId: 'job-1',
				imdbId: 'tt1',
				status: 'pending',
				updatedAt: 1,
			},
		]);
		mockRepo.getNzb2rdWaiters = vi.fn().mockResolvedValue([{ rdKey: 'rd-key' }]);
		const res = await call(registered, {
			method: 'POST',
			body: { ids: [token()] },
			headers: { 'x-rd-api-key': 'rd-key' },
		});
		expect(mockRepo.getNzb2rdWaiters).toHaveBeenCalledWith(QUALIFIED);
		expect(jsonOf(res).transfers[0]).toMatchObject({ releaseId: token(), yours: true });
	});

	it('clears the stored marker when its job is cancelled', async () => {
		await call(job, { method: 'DELETE', query: { id: 'job-1', releaseId: token() } });
		expect(mockRepo.removeNzb2rdTransfer).toHaveBeenCalledWith(QUALIFIED, 'job-1');
	});

	it('downloads the stored release', async () => {
		const res = await call(download, { method: 'GET', query: { id: token() } });
		expect(res.status).toHaveBeenCalledWith(200);
		expect(fetchNzb).toHaveBeenCalledWith(QUALIFIED);
	});

	it('is how the Transfers page names a release, bare ids from before prefixes included', async () => {
		const row = { source: 'nzb2rd', status: 'fetching', createdAt: 1, name: 'n' };
		vi.mocked(listTransfers).mockResolvedValue({
			transfers: [
				{ ...row, id: 'n1' },
				{ ...row, id: 'n2' },
			],
			raw: new Map(),
			degraded: [],
			next: null,
		} as any);
		mockRepo.getTransferMeta = vi.fn().mockResolvedValue(
			new Map([
				['nzb2rd:n1', { source: 'nzb2rd', jobId: 'n1', releaseId: QUALIFIED }],
				['nzb2rd:n2', { source: 'nzb2rd', jobId: 'n2', releaseId: NATIVE }],
			])
		);
		const res = await call(transfers, { method: 'GET', headers: { 'x-rd-api-key': 'k' } });
		expect(jsonOf(res).transfers.map((t: any) => t.releaseId)).toEqual([token(), token()]);
	});
});

it('keeps title pages working on an install with no token secret', async () => {
	vi.stubEnv('NEWZNAB_TOKEN_SECRET', '');
	_resetTokenSecretForTest();
	vi.mocked(searchUsenet).mockResolvedValue([
		{ id: QUALIFIED, title: 'T', size: 1, indexer: 'Some Indexer' },
	]);
	const res = await call(search, { method: 'GET', query: { imdbId: 'tt14209916' } });
	expect(jsonOf(res).results).toEqual([{ id: QUALIFIED, title: 'T', size: 1 }]);
});
