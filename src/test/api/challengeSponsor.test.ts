import handler from '@/pages/api/challenge';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { validateProblemToken } from '@/utils/problemToken';
import { isSponsorRequest } from '@/utils/requireSponsor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/requireSponsor', () => ({
	isSponsorRequest: vi.fn(),
	SPONSOR_HEADER: 'x-dmm-sponsor',
}));

const PAGE = {
	'x-forwarded-proto': 'https',
	'sec-fetch-site': 'same-origin',
	'x-real-ip': '198.51.100.9',
};

const call = async (headers: Record<string, string>) => {
	const res = createMockResponse();
	await handler(createMockRequest({ method: 'GET', headers: headers as any }), res as any);
	return res;
};

// A sponsor is a known, revocable identity, so their tab skips the Turnstile check.
describe('GET /api/challenge for a sponsor', () => {
	const originalEnv = process.env;
	let fetchMock: ReturnType<typeof vi.fn>;
	beforeEach(() => {
		process.env = {
			...originalEnv,
			DMM_PROBLEM_SECRET: 'test-secret',
			TURNSTILE_SITE_KEY: '0xSITE',
			TURNSTILE_SECRET_KEY: '0xSECRET',
		};
		delete process.env.REDIS_URL;
		fetchMock = vi.fn(async () => Response.json({ success: true }));
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => {
		process.env = originalEnv;
		vi.unstubAllGlobals();
		vi.mocked(isSponsorRequest).mockReset();
	});

	it('mints without Turnstile for an active sponsorship', async () => {
		vi.mocked(isSponsorRequest).mockResolvedValue(true);
		const res = await call({ ...PAGE, 'x-dmm-sponsor': 'sponsor-token' });
		expect(res.status).toHaveBeenCalledWith(200);
		const { token, hash } = res._getData() as { token: string; hash: string };
		expect(validateProblemToken(token, hash)).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('still asks for Turnstile when the sponsorship is not active', async () => {
		vi.mocked(isSponsorRequest).mockResolvedValue(false);
		const res = await call({ ...PAGE, 'x-dmm-sponsor': 'lapsed-token' });
		expect(res.status).toHaveBeenCalledWith(401);
		expect(res._getData()).toMatchObject({ turnstile: '0xSITE' });
	});

	it('does not look up a sponsorship when no token is sent', async () => {
		const res = await call(PAGE);
		expect(res.status).toHaveBeenCalledWith(401);
		expect(isSponsorRequest).not.toHaveBeenCalled();
	});

	it('still refuses a script that carries a sponsor token', async () => {
		vi.mocked(isSponsorRequest).mockResolvedValue(true);
		const res = await call({ 'x-forwarded-proto': 'https', 'x-dmm-sponsor': 'sponsor-token' });
		expect(res.status).toHaveBeenCalledWith(403);
	});
});
