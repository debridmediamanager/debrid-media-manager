import availability from '@/pages/api/availability';
import availabilityAd from '@/pages/api/availability/ad';
import availabilityDl from '@/pages/api/availability/dl';
import availabilityDlRemove from '@/pages/api/availability/dl/remove';
import availabilityRemove from '@/pages/api/availability/remove';
import challenge from '@/pages/api/challenge';
import download from '@/pages/api/nzb2rd/download';
import search from '@/pages/api/nzb2rd/search';
import upload from '@/pages/api/nzb2rd/upload';
import mediainfo from '@/pages/api/torrents/mediainfo';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { verifyIdentity } from '@/utils/browserStateIdentity';
import { mintProblemToken, validateProblemToken } from '@/utils/problemToken';
import type { NextApiHandler } from 'next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
// The suite's setup waves every limit through; this route's own is under test.
vi.unmock('@/services/rateLimit/withRateLimit');
vi.mock('@/services/nzb2rd', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/nzb2rd')>()),
	fetchNzb: vi.fn().mockRejectedValue(new Error('stop after the gate')),
	searchUsenet: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/utils/browserStateIdentity', () => ({ verifyIdentity: vi.fn() }));

// The app behind the proxy: https, and neither Sec-Fetch-Site nor Origin.
const APP = { 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.20' };
let address = 20;
const identity = { service: 'tb', apiKey: 'KEY' };

const call = async (handler: NextApiHandler, method: string, headers: object, rest: object) => {
	const res = createMockResponse();
	await handler(createMockRequest({ method, headers: headers as any, ...rest }), res as any);
	return res;
};
// A new address each time: the per-address limit is not what these tests are about.
const app = () => ({ ...APP, 'x-real-ip': `198.51.100.${++address}` });
const mint = (headers: object = {}, body: object = { identity }) =>
	call(challenge, 'POST', { ...app(), ...headers }, { body });

const ROUTES: [string, NextApiHandler, string, object][] = [
	['nzb2rd/search', search, 'GET', { query: { imdbId: 'tt0111161' } }],
	['nzb2rd/download', download, 'GET', { query: { id: 'ds:abc123' } }],
	['nzb2rd/upload', upload, 'POST', { body: {} }],
	['torrents/mediainfo', mediainfo, 'GET', { query: { hash: 'x' } }],
	['availability', availability, 'POST', { body: {} }],
	['availability/remove', availabilityRemove, 'POST', { body: {} }],
	['availability/ad', availabilityAd, 'POST', { body: {} }],
	['availability/dl', availabilityDl, 'POST', { body: {} }],
	['availability/dl/remove', availabilityDlRemove, 'POST', { body: {} }],
];
/** The availability routes want the token in the body as well: with a good one there, only the gate can answer 403. */
const withToken = (rest: object, token: string, hash: string) =>
	'body' in rest ? { body: { dmmProblemKey: token, solution: hash } } : rest;

describe('POST /api/challenge for the DMM Mobile app', () => {
	const originalEnv = process.env;
	beforeEach(() => {
		process.env = {
			...originalEnv,
			DMM_PROBLEM_SECRET: 'test-secret',
			TURNSTILE_SITE_KEY: '0xSITE',
			TURNSTILE_SECRET_KEY: '0xSECRET',
		};
		delete process.env.REDIS_URL;
		vi.mocked(verifyIdentity).mockReset().mockResolvedValue('user-1');
	});
	afterEach(() => {
		process.env = originalEnv;
	});

	it('mints a token the search routes take, for a login the provider accepts', async () => {
		const res = await mint();
		expect(res.status).toHaveBeenCalledWith(200);
		const { token, hash } = res._getData() as { token: string; hash: string };
		expect(validateProblemToken(token, hash)).toBe(true);
		expect(verifyIdentity).toHaveBeenCalledWith(identity);
	});

	it('refuses a login the provider refuses, and a request without one', async () => {
		vi.mocked(verifyIdentity).mockResolvedValue(null);
		expect((await mint()).status).toHaveBeenCalledWith(401);
		expect((await mint({}, {})).status).toHaveBeenCalledWith(401);
	});

	it('refuses another site, which could post a visitor its own login', async () => {
		const res = await mint({ origin: 'https://example.com', 'sec-fetch-site': 'cross-site' });
		expect(res.status).toHaveBeenCalledWith(403);
		expect(verifyIdentity).not.toHaveBeenCalled();
	});

	it('counts the mints on the account, whatever address they come from', async () => {
		vi.mocked(verifyIdentity).mockResolvedValue('user-busy');
		for (let i = 0; i < 12; i++) expect((await mint()).status).toHaveBeenCalledWith(200);
		expect((await mint()).status).toHaveBeenCalledWith(429);
		vi.mocked(verifyIdentity).mockResolvedValue('user-quiet');
		expect((await mint()).status).toHaveBeenCalledWith(200);
	});

	it.each(ROUTES)('opens %s to the app with its token', async (_name, handler, method, rest) => {
		const { token, hash } = (await mint())._getData() as { token: string; hash: string };
		const held = { 'x-dmm-app-token': token, 'x-dmm-app-hash': hash };
		expect(
			(await call(handler, method, { ...app(), ...held }, withToken(rest, token, hash)))
				.status
		).not.toHaveBeenCalledWith(403);
	});

	it.each(ROUTES)('keeps %s shut to anything else', async (_name, handler, method, rest) => {
		const { token, hash } = (await mint())._getData() as { token: string; hash: string };
		const [pageToken, pageHash] = mintProblemToken('test-secret');
		const old = mintProblemToken('test-secret', Date.now() - 2 * 3600_000, 'app');
		const refused: object[] = [
			{},
			// a token minted for a page after its Turnstile check, replayed by a script
			{ 'x-dmm-app-token': pageToken, 'x-dmm-app-hash': pageHash },
			{ 'x-dmm-app-token': token, 'x-dmm-app-hash': 'forged' },
			{ 'x-dmm-app-token': `app${pageToken}`, 'x-dmm-app-hash': pageHash },
			{ 'x-dmm-app-token': old[0], 'x-dmm-app-hash': old[1] },
			{ 'x-dmm-app-token': token, 'x-dmm-app-hash': hash, 'sec-fetch-site': 'cross-site' },
		];
		for (const headers of refused) {
			const res = await call(
				handler,
				method,
				{ ...app(), ...headers },
				withToken(rest, token, hash)
			);
			expect(res.status).toHaveBeenCalledWith(403);
		}
	});
});
