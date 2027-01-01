import { beforeEach, describe, expect, it, vi } from 'vitest';

const healthMocks = vi.hoisted(() => ({
	runHealthCheckNow: vi.fn(),
}));

const torrentioMocks = vi.hoisted(() => ({
	runTorrentioHealthCheckNow: vi.fn(),
}));

const repositoryMocks = vi.hoisted(() => ({
	repository: {
		runDailyRollup: vi.fn(),
		rollupTorBoxOperationalDaily: vi.fn(),
		rollupTorBoxCdnDaily: vi.fn(),
		expireStaleContentRequests: vi.fn(async (_before: Date) => 0),
		pruneUsenetCopies: vi.fn(async (_before: Date) => 0),
		pruneUsenetDead: vi.fn(async (_before: Date) => 0),
	},
}));

// The sweep lists the transfer services over the network, which no unit test
// may reach; `cron.filing.test.ts` drives the real one from recorded answers.
const filingMocks = vi.hoisted(() => ({
	fileCompletedTransfers: vi.fn(),
}));

const speedMocks = vi.hoisted(() => ({ startServerSpeedCheck: vi.fn() }));

vi.mock('@/lib/observability/serverSpeedCheck', () => speedMocks);
vi.mock('@/lib/observability/streamServersHealth', () => healthMocks);
vi.mock('@/lib/observability/torrentioHealth', () => torrentioMocks);
vi.mock('@/services/repository', () => repositoryMocks);
vi.mock('@/services/transferFilingSweep', () => filingMocks);

// Asks nzb2rd about each job; `nzb2rdMarkers.test.ts` drives the real one from
// recorded answers.
const markerMocks = vi.hoisted(() => ({ reconcileNzb2rdMarkers: vi.fn() }));
vi.mock('@/services/nzb2rdMarkers', () => markerMocks);

// The sweep reads the library tables; `sweep.test.ts` drives the real one from
// recorded pages.
const trashSweepMocks = vi.hoisted(() => ({ sweepWrittenBackTrash: vi.fn() }));
vi.mock('@/services/scrapedVerdicts/sweep', () => trashSweepMocks);

// Asks TorBox; `fakeReleases.test.ts` drives the real one from recorded listings.
const fakeSweepMocks = vi.hoisted(() => ({ sweepFakeReleases: vi.fn() }));
vi.mock('@/services/fakeReleases', () => fakeSweepMocks);

// Reads Trakt, MDBList, TMDB and Simkl; `wantedLists.test.ts` drives the real one from recorded pages.
const wantedListMocks = vi.hoisted(() => ({ syncDueWantedLists: vi.fn() }));
vi.mock('@/services/wantedLists', () => wantedListMocks);

// Calls Cloudflare; `rexDirectDnsSweep.test.ts` drives the real one.
const rexDirectSweepMocks = vi.hoisted(() => ({ sweepIdleRexDirectRecords: vi.fn() }));
vi.mock('@/services/rexDirectDnsSweep', () => rexDirectSweepMocks);

import handler from '@/pages/api/observability/cron';
import { createMockRequest, createMockResponse } from '@/test/utils/api';

const originalEnv = { ...process.env };

beforeEach(() => {
	vi.clearAllMocks();
	process.env = { ...originalEnv };
	filingMocks.fileCompletedTransfers.mockResolvedValue(undefined);
	trashSweepMocks.sweepWrittenBackTrash.mockResolvedValue(undefined);
	markerMocks.reconcileNzb2rdMarkers.mockResolvedValue(undefined);
	wantedListMocks.syncDueWantedLists.mockResolvedValue({ synced: 0, failed: 0 });
	rexDirectSweepMocks.sweepIdleRexDirectRecords.mockResolvedValue(undefined);
});

describe('API /api/observability/cron', () => {
	it('offers the speed check every tick, but never to a caller without the secret', async () => {
		process.env.CRON_SECRET = 's';
		await handler(
			createMockRequest({ method: 'POST', query: { secret: 'wrong' } }),
			createMockResponse()
		);
		expect(speedMocks.startServerSpeedCheck).not.toHaveBeenCalled();
		await handler(
			createMockRequest({ method: 'POST', query: { secret: 's' } }),
			createMockResponse()
		);
		expect(speedMocks.startServerSpeedCheck).toHaveBeenCalledTimes(1);
	});

	it('sweeps for fake releases, and a failed sweep fails nothing else', async () => {
		process.env.CRON_SECRET = 's';
		const run = async () => {
			const res = createMockResponse();
			await handler(createMockRequest({ method: 'POST', query: { secret: 's' } }), res);
			return res._getData() as any;
		};
		const swept = {
			status: 'done',
			pages: 1,
			checked: 2,
			blocked: 1,
			complete: true,
			lagMinutes: 0,
		};
		fakeSweepMocks.sweepFakeReleases.mockResolvedValueOnce(swept);
		expect((await run()).fakeReleases).toEqual(swept);
		fakeSweepMocks.sweepFakeReleases.mockRejectedValueOnce(new Error('TorBox answered 500'));
		expect(await run()).toMatchObject({ success: true });
	});

	it('rejects non-POST requests', async () => {
		const req = createMockRequest({ method: 'GET' });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(405);
		expect(res.setHeader).toHaveBeenCalledWith('Allow', 'POST');
		expect(res._getData()).toMatchObject({ success: false, error: 'Method not allowed' });
	});

	it('returns 401 when secret does not match', async () => {
		process.env.CRON_SECRET = 'correct-secret';
		const req = createMockRequest({
			method: 'POST',
			query: { secret: 'wrong-secret' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(401);
		expect(res._getData()).toMatchObject({ success: false, error: 'Unauthorized' });
	});

	it('refuses every request when no CRON_SECRET is configured', async () => {
		delete process.env.CRON_SECRET;
		const req = createMockRequest({ method: 'POST' });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(401);
		expect(healthMocks.runHealthCheckNow).not.toHaveBeenCalled();
	});

	it('accepts secret via query param', async () => {
		process.env.CRON_SECRET = 'my-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue({
			working: 3,
			total: 3,
			rate: 1,
			avgLatencyMs: 50,
		});
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		repositoryMocks.repository.runDailyRollup.mockResolvedValue({
			streamDailyRolled: true,
			rdDailyRolled: false,
			torrentioDailyRolled: false,
		});

		const req = createMockRequest({
			method: 'POST',
			query: { secret: 'my-secret' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res._getData()).toMatchObject({ success: true });
	});

	it('accepts secret via x-cron-secret header', async () => {
		process.env.CRON_SECRET = 'header-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		repositoryMocks.repository.runDailyRollup.mockResolvedValue({
			streamDailyRolled: false,
			rdDailyRolled: false,
			torrentioDailyRolled: false,
		});

		const req = createMockRequest({
			method: 'POST',
			headers: { 'x-cron-secret': 'header-secret' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('returns stream health metrics when available', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue({
			working: 8,
			total: 10,
			rate: 0.8,
			avgLatencyMs: 200,
		});
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		repositoryMocks.repository.runDailyRollup.mockResolvedValue({
			streamDailyRolled: true,
			rdDailyRolled: true,
			torrentioDailyRolled: true,
		});

		const req = createMockRequest({ method: 'POST', query: { secret: 'test-secret' } });
		const res = createMockResponse();

		await handler(req, res);

		const data = res._getData() as Record<string, unknown>;
		expect(data.streamHealth).toEqual({
			working: 8,
			total: 10,
			rate: 0.8,
			avgLatencyMs: 200,
		});
		expect(data.torrentioHealth).toEqual({ checked: true });
	});

	it('omits streamHealth when runHealthCheckNow returns null', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		repositoryMocks.repository.runDailyRollup.mockResolvedValue({
			streamDailyRolled: false,
			rdDailyRolled: false,
			torrentioDailyRolled: false,
		});

		const req = createMockRequest({ method: 'POST', query: { secret: 'test-secret' } });
		const res = createMockResponse();

		await handler(req, res);

		const data = res._getData() as Record<string, unknown>;
		expect(data.streamHealth).toBeUndefined();
	});

	it('includes daily rollup results', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		repositoryMocks.repository.runDailyRollup.mockResolvedValue({
			streamDailyRolled: true,
			rdDailyRolled: false,
			torrentioDailyRolled: true,
		});
		repositoryMocks.repository.rollupTorBoxOperationalDaily.mockResolvedValue(true);
		repositoryMocks.repository.rollupTorBoxCdnDaily.mockResolvedValue(true);

		const req = createMockRequest({ method: 'POST', query: { secret: 'test-secret' } });
		const res = createMockResponse();

		await handler(req, res);

		const data = res._getData() as Record<string, unknown>;
		expect(data.dailyRollup).toEqual({
			streamDailyRolled: true,
			rdDailyRolled: false,
			torrentioDailyRolled: true,
			torboxApiDailyRolled: true,
			torboxCdnDailyRolled: true,
		});
	});

	it('handles daily rollup failure gracefully', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		repositoryMocks.repository.runDailyRollup.mockRejectedValue(new Error('DB error'));

		const req = createMockRequest({ method: 'POST', query: { secret: 'test-secret' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		const data = res._getData() as Record<string, unknown>;
		expect(data.success).toBe(true);
		expect(data.dailyRollup).toBeUndefined();
	});

	it('returns 500 when health check throws', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockRejectedValue(new Error('Connection timeout'));
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);

		const req = createMockRequest({ method: 'POST', query: { secret: 'test-secret' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(500);
		expect(res._getData()).toMatchObject({
			success: false,
			error: 'Connection timeout',
		});
	});

	it('returns 500 with "Unknown error" for non-Error throws', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockRejectedValue('string error');
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);

		const req = createMockRequest({ method: 'POST', query: { secret: 'test-secret' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(500);
		expect(res._getData()).toMatchObject({
			success: false,
			error: 'Unknown error',
		});
	});

	it('files completed transfers on every tick and reports what it did', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		const sweep = { completed: 12, due: 2, filed: 2, refused: 0 };
		filingMocks.fileCompletedTransfers.mockResolvedValue(sweep);

		const res = createMockResponse();
		await handler(createMockRequest({ method: 'POST', query: { secret: 'test-secret' } }), res);

		expect(filingMocks.fileCompletedTransfers).toHaveBeenCalledTimes(1);
		expect(res._getData()).toMatchObject({ success: true, transferFilings: sweep });
	});

	it('keeps the tick when filing completed transfers throws', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		filingMocks.fileCompletedTransfers.mockRejectedValue(new Error('nzb2rd down'));

		const res = createMockResponse();
		await handler(createMockRequest({ method: 'POST', query: { secret: 'test-secret' } }), res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res._getData()).toMatchObject({ success: true, transferFilings: undefined });
	});

	it('gives back the DNS records of rex-direct names gone for a month on every tick', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		rexDirectSweepMocks.sweepIdleRexDirectRecords.mockResolvedValue({ removed: 3, failed: 0 });

		const res = createMockResponse();
		await handler(createMockRequest({ method: 'POST', query: { secret: 'test-secret' } }), res);

		expect(rexDirectSweepMocks.sweepIdleRexDirectRecords).toHaveBeenCalledTimes(1);
		expect(res._getData()).toMatchObject({
			success: true,
			rexDirectSwept: { removed: 3, failed: 0 },
		});
	});

	it('keeps the tick when sweeping rex-direct records throws', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		rexDirectSweepMocks.sweepIdleRexDirectRecords.mockRejectedValue(new Error('db down'));
		vi.spyOn(console, 'error').mockImplementation(() => undefined);

		const res = createMockResponse();
		await handler(createMockRequest({ method: 'POST', query: { secret: 'test-secret' } }), res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res._getData()).toMatchObject({ success: true, rexDirectSwept: undefined });
	});

	it('settles Usenet markers and waiter lists on every tick and reports what it did', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		const pass = { waiterLists: 3, expiredWaiters: 0, checked: 5, removed: 3, live: 1 };
		markerMocks.reconcileNzb2rdMarkers.mockResolvedValue(pass);

		const res = createMockResponse();
		await handler(createMockRequest({ method: 'POST', query: { secret: 'test-secret' } }), res);

		expect(markerMocks.reconcileNzb2rdMarkers).toHaveBeenCalledTimes(1);
		expect(res._getData()).toMatchObject({ success: true, usenetMarkers: pass });
	});

	it('keeps the tick when settling Usenet markers throws', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		markerMocks.reconcileNzb2rdMarkers.mockRejectedValue(new Error('Cache unreachable'));

		const res = createMockResponse();
		await handler(createMockRequest({ method: 'POST', query: { secret: 'test-secret' } }), res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res._getData()).toMatchObject({ success: true, usenetMarkers: undefined });
	});

	it('moves written-back trash off movie pages on every tick and reports what it did', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		const sweep = { status: 'done', pages: 9, judgedPages: 4, moved: 33, failed: 0 };
		trashSweepMocks.sweepWrittenBackTrash.mockResolvedValue(sweep);

		const res = createMockResponse();
		await handler(createMockRequest({ method: 'POST', query: { secret: 'test-secret' } }), res);

		expect(trashSweepMocks.sweepWrittenBackTrash).toHaveBeenCalledTimes(1);
		expect(res._getData()).toMatchObject({ success: true, writtenBackTrash: sweep });
	});

	it('keeps the tick when moving written-back trash throws', async () => {
		process.env.CRON_SECRET = 'test-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue(null);
		torrentioMocks.runTorrentioHealthCheckNow.mockResolvedValue(undefined);
		trashSweepMocks.sweepWrittenBackTrash.mockRejectedValue(new Error('Lock wait timeout'));

		const res = createMockResponse();
		await handler(createMockRequest({ method: 'POST', query: { secret: 'test-secret' } }), res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res._getData()).toMatchObject({ success: true, writtenBackTrash: undefined });
	});
});

describe('API /api/observability/cron — stale asks', () => {
	// 1,629 of 2,597 open rows were older than 60 days on 2026-11-04, half of them
	// from askers not seen in a month, and they sat in front of every fulfiller.
	it('expires asks nobody has sent in 60 days and reports how many', async () => {
		process.env.CRON_SECRET = 'my-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue({
			working: 1,
			total: 1,
			rate: 1,
			avgLatencyMs: 10,
		});
		repositoryMocks.repository.expireStaleContentRequests.mockResolvedValue(1629);
		const before = Date.now();
		const req = createMockRequest({ method: 'POST', query: { secret: 'my-secret' } });
		const res = createMockResponse();

		await handler(req, res);

		const cutoff = repositoryMocks.repository.expireStaleContentRequests.mock
			.calls[0]?.[0] as Date;
		const sixtyDays = 60 * 24 * 60 * 60 * 1000;
		expect(before - cutoff.getTime()).toBeGreaterThanOrEqual(sixtyDays - 1000);
		expect(before - cutoff.getTime()).toBeLessThan(sixtyDays + 60_000);
		expect(res._getData()).toMatchObject({ success: true, contentRequestsExpired: 1629 });
	});
});

describe('API /api/observability/cron — other postings of Usenet releases', () => {
	it('deletes the lists nobody has written in a week and reports how many', async () => {
		process.env.CRON_SECRET = 'my-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue({
			working: 1,
			total: 1,
			rate: 1,
			avgLatencyMs: 10,
		});
		repositoryMocks.repository.pruneUsenetCopies.mockResolvedValue(312);
		const before = Date.now();
		const res = createMockResponse();

		await handler(createMockRequest({ method: 'POST', query: { secret: 'my-secret' } }), res);

		const cutoff = repositoryMocks.repository.pruneUsenetCopies.mock.calls[0]?.[0] as Date;
		const week = 7 * 24 * 60 * 60 * 1000;
		expect(before - cutoff.getTime()).toBeGreaterThanOrEqual(week - 1000);
		expect(before - cutoff.getTime()).toBeLessThan(week + 60_000);
		expect(res._getData()).toMatchObject({ success: true, usenetCopiesPruned: 312 });
	});
});

describe('API /api/observability/cron — dead-posting reports', () => {
	it('deletes the reports nobody has repeated in 30 days and reports how many', async () => {
		process.env.CRON_SECRET = 'my-secret';
		healthMocks.runHealthCheckNow.mockResolvedValue({
			working: 1,
			total: 1,
			rate: 1,
			avgLatencyMs: 10,
		});
		repositoryMocks.repository.pruneUsenetDead.mockResolvedValue(41);
		const before = Date.now();
		const res = createMockResponse();

		await handler(createMockRequest({ method: 'POST', query: { secret: 'my-secret' } }), res);

		const cutoff = repositoryMocks.repository.pruneUsenetDead.mock.calls[0]?.[0] as Date;
		const month = 30 * 24 * 60 * 60 * 1000;
		expect(before - cutoff.getTime()).toBeGreaterThanOrEqual(month - 1000);
		expect(before - cutoff.getTime()).toBeLessThan(month + 60_000);
		expect(res._getData()).toMatchObject({ success: true, usenetDeadPruned: 41 });
	});
});
