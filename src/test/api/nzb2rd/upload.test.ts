import handler from '@/pages/api/nzb2rd/upload';
import { submitNzb } from '@/services/nzb2rd';
import { repository } from '@/services/repository';
import { isNzbBlocked } from '@/services/takedown/blocklist';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/takedown/blocklist', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/takedown/blocklist')>()),
	isNzbBlocked: vi.fn(),
}));
vi.mock('@/services/nzb2rd', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/nzb2rd')>()),
	submitNzb: vi.fn(),
}));

const mockSubmit = vi.mocked(submitNzb);
const mockBlocked = vi.mocked(isNzbBlocked);
const mockRepo = vi.mocked(repository);

const NZB = '<?xml version="1.0"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"></nzb>';
const PAGE = { 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' };
const OAUTH = { clientId: 'c', clientSecret: 's', refreshToken: 'r' };

const run = async (over: Record<string, unknown> = {}, headers: object = PAGE) => {
	const req = createMockRequest({
		method: 'POST',
		headers: headers as any,
		body: { nzbText: NZB, name: 'My.Show.S01E02.1080p.nzb', rdKey: 'rd-key', ...over },
	});
	const res = createMockResponse();
	await handler(req as any, res as any);
	return res;
};

beforeEach(() => {
	vi.clearAllMocks();
	mockBlocked.mockResolvedValue(false);
	mockRepo.recordTransferMeta = vi.fn().mockResolvedValue(undefined);
	mockSubmit.mockResolvedValue({ status: 201, data: { id: 'job-1', status: 'pending' } });
});

describe('POST /api/nzb2rd/upload', () => {
	it('hands the uploaded NZB to nzb2rd under its filename, with the OAuth triple', async () => {
		const res = await run({ oauth: OAUTH });
		expect(res.status).toHaveBeenCalledWith(201);
		expect(mockSubmit).toHaveBeenCalledWith({
			nzbText: NZB,
			nzbName: 'My.Show.S01E02.1080p.nzb',
			imdbId: undefined,
			rdKey: 'rd-key',
			oauth: OAUTH,
			sponsor: null,
		});
		// no title, so nothing to link the row to
		expect(mockRepo.recordTransferMeta).not.toHaveBeenCalled();
	});

	it('passes a title on, and records it so the row links to its page', async () => {
		const res = await run({ imdbId: 'tt1418646', returnPath: '/movie/tt1418646' });
		expect(res.status).toHaveBeenCalledWith(201);
		expect(mockSubmit.mock.calls[0][0].imdbId).toBe('tt1418646');
		expect(mockRepo.recordTransferMeta).toHaveBeenCalledWith({
			source: 'nzb2rd',
			jobId: 'job-1',
			imdbId: 'tt1418646',
			returnPath: '/movie/tt1418646',
		});
	});

	it('drops a return path that is not a title page', async () => {
		await run({ imdbId: 'tt1418646', returnPath: 'https://evil.example/' });
		expect(mockRepo.recordTransferMeta.mock.calls[0][0].returnPath).toBeUndefined();
	});

	it('drops a partial OAuth triple', async () => {
		await run({ oauth: { clientId: 'c' } });
		expect(mockSubmit.mock.calls[0][0].oauth).toBeNull();
	});

	it('refuses a script', async () => {
		const res = await run({}, { 'x-forwarded-proto': 'https' });
		expect(res.status).toHaveBeenCalledWith(403);
		expect(mockSubmit).not.toHaveBeenCalled();
	});

	it.each([
		['an empty file', { nzbText: '  ' }, 400],
		['a file that is not an NZB', { nzbText: '<html></html>' }, 400],
		['a missing name', { name: '' }, 400],
		['a missing RD key', { rdKey: '' }, 400],
		['a malformed IMDb id', { imdbId: 'nope' }, 400],
	])('refuses %s', async (_what, over, status) => {
		const res = await run(over);
		expect(res.status).toHaveBeenCalledWith(status);
		expect(mockSubmit).not.toHaveBeenCalled();
	});

	it('refuses a release under a copyright notice, by content or filename', async () => {
		mockBlocked.mockResolvedValue(true);
		const res = await run();
		expect(res.status).toHaveBeenCalledWith(451);
		expect(mockBlocked).toHaveBeenCalledWith(NZB, 'My.Show.S01E02.1080p');
		expect(mockSubmit).not.toHaveBeenCalled();
	});

	it('answers 502 when nzb2rd is unreachable', async () => {
		mockSubmit.mockRejectedValue(new Error('down'));
		const res = await run();
		expect(res.status).toHaveBeenCalledWith(502);
	});
});
