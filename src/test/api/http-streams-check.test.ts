import handler from '@/pages/api/http-streams/check';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { MAX_CHECKED } from '@/utils/httpStreams';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { checkFiles, openable } = vi.hoisted(() => ({ checkFiles: vi.fn(), openable: vi.fn() }));
vi.mock('@/services/httpStreams/resolver', () => ({ checkFiles, openable }));

const FILE = 'https://files.example/file/ab1';
const post = async (body: unknown, over = {}) => {
	const res = createMockResponse();
	await handler(
		createMockRequest({
			method: 'POST',
			body,
			headers: { 'sec-fetch-site': 'same-origin' },
			...over,
		} as any),
		res as any
	);
	return res;
};

describe('POST /api/http-streams/check', () => {
	beforeEach(() => {
		delete process.env.REDIS_URL;
		openable.mockReset().mockResolvedValue((url: string) => url.includes('files.example'));
		checkFiles.mockReset().mockResolvedValue({ dead: [FILE], waiting: 3 });
	});

	it('asks about the files the resolver opens, and no other address', async () => {
		const res = await post({ urls: [FILE, 'https://evil.example/'] });
		expect(res._getData()).toEqual({ dead: [FILE], waiting: 3 });
		expect(checkFiles).toHaveBeenCalledWith([FILE], true);

		openable.mockResolvedValue(null);
		await post({ urls: [FILE] });
		expect(checkFiles).toHaveBeenLastCalledWith([], true);
	});

	it('refuses anything but a short list from its own page', async () => {
		for (const urls of [
			undefined,
			'x',
			[1],
			['x'.repeat(2049)],
			Array(MAX_CHECKED + 1).fill(FILE),
		]) {
			expect((await post({ urls }))._getStatusCode()).toBe(400);
		}
		expect((await post({ urls: [] }, { method: 'GET' }))._getStatusCode()).toBe(405);
		const foreign = { headers: { 'sec-fetch-site': 'cross-site' } };
		expect((await post({ urls: [FILE] }, foreign))._getStatusCode()).toBe(403);
		expect(checkFiles).not.toHaveBeenCalled();
	});
});
