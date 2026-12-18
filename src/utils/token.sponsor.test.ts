import { SPONSOR_TOKEN_KEY } from '@/hooks/useSponsor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateTokenAndHash, resetTokenCache } from './token';
import { solveTurnstile } from './turnstileClient';

vi.mock('./turnstileClient', () => ({ solveTurnstile: vi.fn(async () => 'cf-answer') }));

const PAIR = { token: 'abc-1800000000', hash: 'sig' };

describe('generateTokenAndHash for a sponsor', () => {
	beforeEach(() => {
		resetTokenCache();
		localStorage.setItem(SPONSOR_TOKEN_KEY, JSON.stringify('sponsor-token'));
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		resetTokenCache();
		localStorage.removeItem(SPONSOR_TOKEN_KEY);
		vi.mocked(solveTurnstile).mockClear();
	});

	it('sends the sponsor token and skips Turnstile when the server mints', async () => {
		const fetchMock = vi.fn().mockResolvedValue(Response.json(PAIR));
		vi.stubGlobal('fetch', fetchMock);
		expect(await generateTokenAndHash()).toEqual([PAIR.token, PAIR.hash]);
		expect(fetchMock.mock.calls[0]).toEqual([
			'/api/challenge',
			{ headers: { 'x-dmm-sponsor': 'sponsor-token' } },
		]);
		expect(solveTurnstile).not.toHaveBeenCalled();
	});

	it('falls back to Turnstile when the sponsorship is refused', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ turnstile: '0xSITE' }, { status: 401 }))
			.mockResolvedValueOnce(Response.json(PAIR));
		vi.stubGlobal('fetch', fetchMock);
		expect(await generateTokenAndHash()).toEqual([PAIR.token, PAIR.hash]);
		expect(solveTurnstile).toHaveBeenCalledWith('0xSITE');
		expect(fetchMock.mock.calls[1][1]).toEqual({
			headers: { 'x-dmm-sponsor': 'sponsor-token', 'x-turnstile-token': 'cf-answer' },
		});
	});
});
