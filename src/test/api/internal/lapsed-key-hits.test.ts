import handler from '@/pages/api/internal/lapsed-key-hits';
import {
	LAPSED_HITS_TTL_SECONDS,
	type LapsedKeyHit,
	type LapsedKeyHitStore,
	setLapsedKeyHitStoreForTests,
} from '@/services/lapsedKeyHits';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SECRET = 'lapsed-hits-s3cret';
// DMM's shared internal secret: gatekeeper must not be able to reach this
// endpoint with it, nor need it.
const METADATA_SECRET = 'metadata"s3cret';

const HIT: LapsedKeyHit = {
	sponsorshipId: 'ZP1M',
	githubUsername: 'octocat',
	firstSeen: '2026-12-01T08:00:00.000Z',
	lastSeen: '2026-12-05T10:00:00.000Z',
	hits: 14,
	surfaces: { torznab: '2026-12-05T10:00:00.000Z', zurg: '2026-12-03T12:00:00.000Z' },
	daily: { '2026-12-03': 4, '2026-12-05': 10 },
};

const list = vi.fn(async (_since: number): Promise<LapsedKeyHit[]> => [HIT]);

const call = async (
	query: Record<string, string> = {},
	authorization: string | null = `Bearer ${SECRET}`,
	method = 'GET'
) => {
	const res = createMockResponse();
	await handler(
		createMockRequest({ method, query, headers: authorization ? { authorization } : {} }),
		res
	);
	return res;
};

describe('/api/internal/lapsed-key-hits', () => {
	const original = process.env.LAPSED_KEY_HITS_SECRET;
	const originalMetadata = process.env.METADATA_API_SECRET;
	beforeEach(() => {
		list.mockClear();
		process.env.LAPSED_KEY_HITS_SECRET = SECRET;
		process.env.METADATA_API_SECRET = METADATA_SECRET;
		setLapsedKeyHitStoreForTests({ list } as unknown as LapsedKeyHitStore);
	});
	afterEach(() => {
		setLapsedKeyHitStoreForTests(null);
		if (original === undefined) delete process.env.LAPSED_KEY_HITS_SECRET;
		else process.env.LAPSED_KEY_HITS_SECRET = original;
		if (originalMetadata === undefined) delete process.env.METADATA_API_SECRET;
		else process.env.METADATA_API_SECRET = originalMetadata;
	});

	it('answers each lapsed sponsorship with its surfaces, last hit and daily hits', async () => {
		const res = await call({ since: '2026-12-01T00:00:00Z' });

		expect(res._getStatusCode()).toBe(200);
		expect(res._getHeaders()['Cache-Control']).toBe('private, no-store');
		const body = res._getData() as { since: string; generatedAt: string; sponsors: unknown };
		expect(body.sponsors).toEqual([HIT]);
		expect(typeof body.generatedAt).toBe('string');
	});

	it.each([
		['no header', null],
		['a wrong secret', 'Bearer nope'],
		['the metadata API secret', `Bearer ${METADATA_SECRET}`],
		['the secret without the Bearer scheme', SECRET],
	])('refuses %s', async (_label, authorization) => {
		const res = await call({}, authorization);
		expect(res._getStatusCode()).toBe(401);
		expect(list).not.toHaveBeenCalled();
	});

	it('refuses everyone when the secret is not configured', async () => {
		delete process.env.LAPSED_KEY_HITS_SECRET;
		expect((await call({}, `Bearer ${METADATA_SECRET}`))._getStatusCode()).toBe(401);
		expect((await call({}, 'Bearer '))._getStatusCode()).toBe(401);
	});

	it('takes `since` as epoch milliseconds or an ISO date', async () => {
		const at = Date.now() - 2 * 24 * 60 * 60 * 1000;
		await call({ since: String(at) });
		expect(list).toHaveBeenLastCalledWith(at);

		const iso = new Date(at).toISOString();
		await call({ since: iso });
		expect(list).toHaveBeenLastCalledWith(at);
	});

	it('defaults `since` to, and never reaches past, the 30 days Redis keeps', async () => {
		const before = Date.now();
		await call();
		const floor = list.mock.calls[0][0];
		expect(floor).toBeGreaterThanOrEqual(before - LAPSED_HITS_TTL_SECONDS * 1000);
		expect(floor).toBeLessThanOrEqual(Date.now() - LAPSED_HITS_TTL_SECONDS * 1000);

		await call({ since: '2020-01-01' });
		expect(list.mock.calls[1][0]).toBeGreaterThanOrEqual(floor);
	});

	it('rejects a `since` it cannot read', async () => {
		expect((await call({ since: 'last tuesday' }))._getStatusCode()).toBe(400);
	});

	// An empty list would read as "nobody is still calling"; an outage must not.
	it('answers 503 when Redis cannot be read', async () => {
		list.mockRejectedValueOnce(new Error('Connection is closed.'));
		vi.spyOn(console, 'error').mockImplementationOnce(() => {});
		expect((await call())._getStatusCode()).toBe(503);
	});

	it('takes GET only', async () => {
		expect((await call({}, `Bearer ${SECRET}`, 'POST'))._getStatusCode()).toBe(405);
	});
});
