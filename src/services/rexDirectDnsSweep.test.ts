import { repository } from '@/services/repository';
import { withRexDirectLock } from '@/services/rexDirectLock';
import { removeRexDirectRecords } from '@/utils/rexDirectDns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BATCH, IDLE_MS, sweepIdleRexDirectRecords } from './rexDirectDnsSweep';

vi.mock('@/services/repository');
vi.mock('@/services/rexDirectLock');
vi.mock('@/utils/rexDirectDns', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/rexDirectDns')>()),
	removeRexDirectRecords: vi.fn(),
}));

const db = vi.mocked(repository);
const NOW = Date.parse('2026-12-14T19:00:00Z');
const BASE = 'rex-direct.debridmediamanager.com';
// Two of the names the 2026-12-14 manual prune removed, as their rows read (last call).
const GONE = [
	{
		machineIdentifier: 'a'.repeat(40),
		hash: 'h-gone-1',
		updatedAt: new Date('2026-10-20T08:56:40Z'),
	},
	{
		machineIdentifier: 'b'.repeat(40),
		hash: 'h-gone-2',
		updatedAt: new Date('2026-11-02T11:00:00Z'),
	},
];
// What Cloudflare answered every write once the zone was full (dmm_web log, 2026-12-14).
const QUOTA_ERROR = new Error(
	'rex-direct: Cloudflare /zones/zone1/dns_records failed: [{"code":81045,"message":"Record quota exceeded."}]'
);

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubEnv('REXDIRECT_CF_TOKEN', 'tok');
	vi.stubEnv('REXDIRECT_CF_ZONE', 'zone1');
	vi.stubEnv('REXDIRECT_BASE', BASE);
	db.rexDirectIdleWithRecords.mockResolvedValue(GONE);
	db.rexDirectForgetRecords.mockResolvedValue(undefined);
	db.rexDirectMarkRecordsRemoving.mockResolvedValue(undefined);
	db.rexDirectOwner.mockImplementation(async (id) => {
		const row = GONE.find((r) => r.machineIdentifier === id)!;
		return { ...row, plexAccountId: '1', lastIp: '203.0.113.7', lastLanIp: null };
	});
	vi.mocked(withRexDirectLock).mockImplementation(async (_id, _wait, work) => ({
		status: 'done',
		value: await work(),
	}));
	vi.mocked(removeRexDirectRecords).mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('sweepIdleRexDirectRecords', () => {
	it('asks only for names silent for a week that still hold records, a batch at a time', async () => {
		await sweepIdleRexDirectRecords(NOW);
		expect(db.rexDirectIdleWithRecords).toHaveBeenCalledWith(new Date(NOW - IDLE_MS), BATCH);
		expect(IDLE_MS).toBe(7 * 24 * 3600_000);
	});

	it('removes the public A, the LAN A and the AAAA of each, then forgets the IPs keeping the last call', async () => {
		const result = await sweepIdleRexDirectRecords(NOW);
		expect(result).toEqual({ removed: 2, failed: 0 });
		expect(vi.mocked(removeRexDirectRecords).mock.calls).toEqual([
			[`h-gone-1.${BASE}`, 'A'],
			[`lan.h-gone-1.${BASE}`, 'A'],
			[`h-gone-1.${BASE}`, 'AAAA'],
			[`h-gone-2.${BASE}`, 'A'],
			[`lan.h-gone-2.${BASE}`, 'A'],
			[`h-gone-2.${BASE}`, 'AAAA'],
		]);
		expect(db.rexDirectForgetRecords).toHaveBeenCalledWith(
			GONE[0].machineIdentifier,
			GONE[0].updatedAt
		);
		expect(db.rexDirectForgetRecords).toHaveBeenCalledWith(
			GONE[1].machineIdentifier,
			GONE[1].updatedAt
		);
	});

	it('keeps the stored IPs of a name whose records could not be removed, and goes on', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		vi.mocked(removeRexDirectRecords).mockRejectedValueOnce(QUOTA_ERROR);
		const result = await sweepIdleRexDirectRecords(NOW);
		expect(result).toEqual({ removed: 1, failed: 1 });
		expect(db.rexDirectForgetRecords).toHaveBeenCalledTimes(1);
		expect(db.rexDirectForgetRecords).toHaveBeenCalledWith(
			GONE[1].machineIdentifier,
			GONE[1].updatedAt
		);
	});

	it.each(['busy', 'unavailable'] as const)(
		'leaves a name alone when its lock is %s',
		async (status) => {
			vi.mocked(withRexDirectLock).mockResolvedValue({ status });
			expect(await sweepIdleRexDirectRecords(NOW)).toEqual({ removed: 0, failed: 0 });
			expect(removeRexDirectRecords).not.toHaveBeenCalled();
			expect(db.rexDirectForgetRecords).not.toHaveBeenCalled();
		}
	);

	it('leaves a name alone whose server called after the list was read', async () => {
		db.rexDirectOwner.mockResolvedValueOnce({
			...GONE[0],
			plexAccountId: '1',
			lastIp: '203.0.113.7',
			lastLanIp: null,
			updatedAt: new Date(NOW),
		});
		expect(await sweepIdleRexDirectRecords(NOW)).toEqual({ removed: 1, failed: 0 });
		expect(removeRexDirectRecords).not.toHaveBeenCalledWith(`h-gone-1.${BASE}`, 'A');
	});

	it('does not sweep again a name another replica swept since the list was read', async () => {
		db.rexDirectOwner.mockResolvedValueOnce({
			...GONE[0],
			plexAccountId: '1',
			lastIp: null,
			lastLanIp: null,
		});
		expect(await sweepIdleRexDirectRecords(NOW)).toEqual({ removed: 1, failed: 0 });
		expect(removeRexDirectRecords).not.toHaveBeenCalledWith(`h-gone-1.${BASE}`, 'A');
	});

	it('does nothing where rex-direct is not configured', async () => {
		vi.stubEnv('REXDIRECT_CF_TOKEN', '');
		expect(await sweepIdleRexDirectRecords(NOW)).toBeUndefined();
		expect(db.rexDirectIdleWithRecords).not.toHaveBeenCalled();
		expect(removeRexDirectRecords).not.toHaveBeenCalled();
	});
});
