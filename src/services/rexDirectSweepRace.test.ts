import handler from '@/pages/api/rex-direct/register';
import { repository } from '@/services/repository';
import { sweepIdleRexDirectRecords } from '@/services/rexDirectDnsSweep';
import { FakeIoredis, fakeRedis } from '@/test/utils/fakeIoredis';
import { plexServerOwner } from '@/utils/plexServerOwner';
import { NextApiRequest, NextApiResponse } from 'next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A server that calls while the idle sweep is deleting its records, over one row, one
 * Cloudflare zone and one Redis kept in memory. The calls are mocks but the order they
 * land in is the point: a name must resolve once its server has been answered 200/202.
 */
vi.mock('ioredis', async () => ({
	default: (await import('@/test/utils/fakeIoredis')).FakeIoredis,
}));
vi.mock('@/services/repository');
vi.mock('@/utils/plexServerOwner');

const MACHINE = 'a'.repeat(40);
const IP = '203.0.113.7';
const LAN = '192.168.1.20';
const NAME = 'h1.rex-direct.debridmediamanager.com';
const LAST_CALL = new Date('2026-10-01T00:00:00Z');
const db = vi.mocked(repository);

let row: { lastIp: string | null; lastLanIp: string | null; updatedAt: Date };
let zone: Map<string, string>;
/** Runs before a DELETE reaches the zone. */
let beforeDelete: (name: string) => Promise<void>;

async function register() {
	const res: any = { headers: {} };
	res.status = (code: number) => ((res.code = code), res);
	res.json = (body: unknown) => ((res.body = body), res);
	res.setHeader = (name: string, value: string) => (res.headers[name] = value);
	const req = {
		method: 'POST',
		headers: { 'cf-connecting-ip': IP, 'x-plex-token': 'tok' },
		body: { machineIdentifier: MACHINE, lanIp: LAN },
	};
	await handler(req as unknown as NextApiRequest, res as NextApiResponse);
	return res;
}

beforeEach(() => {
	vi.clearAllMocks();
	fakeRedis.reset();
	vi.stubEnv('REDIS_URL', 'redis://test');
	vi.stubEnv('REXDIRECT_CF_TOKEN', 'tok');
	vi.stubEnv('REXDIRECT_CF_ZONE', 'zone1');
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.mocked(plexServerOwner).mockResolvedValue({ accountId: '1' });

	row = { lastIp: IP, lastLanIp: LAN, updatedAt: LAST_CALL };
	zone = new Map([
		[NAME, IP],
		[`lan.${NAME}`, LAN],
	]);
	beforeDelete = async () => undefined;

	const set = (data: Partial<typeof row>) =>
		void Object.assign(row, { updatedAt: new Date(), ...data });
	db.rexDirectIdleWithRecords.mockImplementation(async (before) =>
		row.updatedAt < before && (row.lastIp !== null || row.lastLanIp !== null)
			? [{ machineIdentifier: MACHINE, hash: 'h1', updatedAt: row.updatedAt }]
			: []
	);
	db.rexDirectOwner.mockImplementation(async () => ({
		hash: 'h1',
		plexAccountId: '1',
		lastIp: row.lastIp,
		lastLanIp: row.lastLanIp,
		updatedAt: row.updatedAt,
	}));
	db.rexDirectExists.mockResolvedValue(true);
	db.rexDirectGetOrAssignHash.mockImplementation(async () => {
		set({});
		return { hash: 'h1', created: false };
	});
	db.rexDirectLastIp.mockImplementation(async () => row.lastIp);
	db.rexDirectLastLanIp.mockImplementation(async () => row.lastLanIp);
	db.rexDirectRecordIp.mockImplementation(async (_id, lastIp) => set({ lastIp }));
	db.rexDirectRecordLanIp.mockImplementation(async (_id, lastLanIp) => set({ lastLanIp }));
	// Optional so these tests also run, and fail for their own reasons, on a sweep from
	// before it marked a name.
	db.rexDirectMarkRecordsRemoving?.mockImplementation(async (_id, updatedAt) =>
		set({ lastIp: '', lastLanIp: '', updatedAt })
	);
	db.rexDirectForgetRecords.mockImplementation(async (_id, updatedAt) =>
		set({ lastIp: null, lastLanIp: null, updatedAt })
	);
	db.rexDirectServerCert.mockResolvedValue(null);
	db.rexDirectStartIssuing.mockResolvedValue(false);

	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init: RequestInit) => {
			const ok = (result: unknown) => Response.json({ success: true, result });
			if (init.method === 'GET') {
				const query = new URL(url).searchParams;
				const name = query.get('name')!;
				const content = query.get('type') === 'A' ? zone.get(name) : undefined;
				return ok(content ? [{ id: name, content }] : []);
			}
			if (init.method === 'DELETE') {
				const name = url.split('/').pop()!;
				await beforeDelete(name);
				zone.delete(name);
				return ok({});
			}
			const { name, content } = JSON.parse(String(init.body));
			zone.set(name, content);
			return ok({ id: name });
		})
	);
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const expectResolving = () => {
	expect(Object.fromEntries(zone)).toEqual({ [NAME]: IP, [`lan.${NAME}`]: LAN });
	expect(row).toMatchObject({ lastIp: IP, lastLanIp: LAN });
};

/** The 3 minutes a failed sweep leaves its lock held. */
const lockExpires = () => fakeRedis.values.clear();

describe('a server calling during the idle sweep of its name', () => {
	it.each([NAME, `lan.${NAME}`])('resolves afterwards when it calls as %s goes', async (at) => {
		let call: ReturnType<typeof register> | undefined;
		beforeDelete = async (name) => {
			if (name !== at || call) return;
			call = register();
			// Long enough for an unhindered call to finish first.
			await new Promise((resolve) => setTimeout(resolve, 50));
		};
		await sweepIdleRexDirectRecords();
		expect((await call!).code).toBe(202);
		expectResolving();
		expect(row.updatedAt.getTime()).toBeGreaterThan(LAST_CALL.getTime());
	});

	it('is left alone when it called after the sweep listed it', async () => {
		db.rexDirectIdleWithRecords.mockImplementationOnce(async () => {
			const listed = [{ machineIdentifier: MACHINE, hash: 'h1', updatedAt: LAST_CALL }];
			await register();
			return listed;
		});
		expect(await sweepIdleRexDirectRecords()).toEqual({ removed: 0, failed: 0 });
		expectResolving();
	});

	it('resolves when it calls after a sweep that removed only some of its records', async () => {
		beforeDelete = async (name) => {
			if (name.startsWith('lan.')) throw new Error('Cloudflare is down');
		};
		expect(await sweepIdleRexDirectRecords()).toEqual({ removed: 0, failed: 1 });
		lockExpires();
		expect((await register()).code).toBe(202);
		expectResolving();
	});

	it('has a half-finished sweep finished on the next tick when it stays away', async () => {
		beforeDelete = async (name) => {
			if (name.startsWith('lan.')) throw new Error('Cloudflare is down');
		};
		await sweepIdleRexDirectRecords();
		beforeDelete = async () => undefined;
		lockExpires();
		expect(await sweepIdleRexDirectRecords()).toEqual({ removed: 1, failed: 0 });
		expect(zone.size).toBe(0);
		expect(row).toEqual({ lastIp: null, lastLanIp: null, updatedAt: LAST_CALL });
	});

	it('is kept off while a delete that timed out may still land', async () => {
		beforeDelete = async () => {
			throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
		};
		await sweepIdleRexDirectRecords();
		expect((await register()).code).toBe(503);
		zone.delete(NAME); // the late DELETE
		beforeDelete = async () => undefined;
		lockExpires();
		expect((await register()).code).toBe(202);
		expectResolving();
	});

	it('is not registered over a sweep by a replica that lost Redis', async () => {
		let answer: Awaited<ReturnType<typeof register>> | undefined;
		beforeDelete = async () => {
			if (answer) return;
			vi.spyOn(FakeIoredis.prototype, 'set').mockRejectedValueOnce(new Error('timed out'));
			answer = await register();
		};
		await sweepIdleRexDirectRecords();
		expect(answer.code).toBe(503);
		expect(row).toEqual({ lastIp: null, lastLanIp: null, updatedAt: LAST_CALL });
	});

	it('is told to ask again when its name stays held', async () => {
		fakeRedis.values.set(`rex-direct:lock:${MACHINE}`, {
			value: 'someone',
			expiresAt: Date.now() + 60_000,
		});
		const res = await register();
		expect(res.code).toBe(503);
		expect(res.headers['Retry-After']).toBe('60');
		expect(fakeRedis.values.get(`rex-direct:lock:${MACHINE}`)?.value).toBe('someone');
	});

	it('keeps its records, and still registers, without Redis', async () => {
		vi.spyOn(FakeIoredis.prototype, 'set').mockRejectedValue(new Error('timed out'));
		expect(await sweepIdleRexDirectRecords()).toEqual({ removed: 0, failed: 0 });
		expect((await register()).code).toBe(202);
		expectResolving();
	});
});
