import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	runHealthCheckNow: vi.fn().mockResolvedValue({ working: 75, total: 75 }),
	startServerSpeedCheck: vi.fn(),
}));
vi.mock('./streamServersHealth', () => ({ runHealthCheckNow: mocks.runHealthCheckNow }));
vi.mock('./serverSpeedCheck', () => ({ startServerSpeedCheck: mocks.startServerSpeedCheck }));

import handler from '@/pages/api/observability/server-checks';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { runServerChecks } from './serverChecks';

describe('runServerChecks', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		mocks.runHealthCheckNow.mockClear();
		mocks.startServerSpeedCheck.mockClear();
	});

	// On 2027-01-02 they ran in a web replica, which froze and was killed.
	it('starts nothing in a web replica when the checks service is configured', async () => {
		vi.stubEnv('SERVER_CHECKS_URL', 'http://checks:3000');
		vi.stubEnv('CRON_SECRET', 's');
		const fetchMock = vi.fn(async () => Response.json({ working: 74, total: 75 }));
		vi.stubGlobal('fetch', fetchMock);
		expect(await runServerChecks()).toEqual({ working: 74, total: 75 });
		expect(fetchMock).toHaveBeenCalledWith(
			'http://checks:3000/api/observability/server-checks',
			expect.objectContaining({ method: 'POST', headers: { 'x-cron-secret': 's' } })
		);

		vi.spyOn(console, 'error').mockImplementation(() => {});
		fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
		expect(await runServerChecks()).toBeNull();
		expect(mocks.runHealthCheckNow).not.toHaveBeenCalled();
		expect(mocks.startServerSpeedCheck).not.toHaveBeenCalled();
	});

	it('runs them here on a server without one', async () => {
		vi.stubEnv('SERVER_CHECKS_URL', '');
		expect(await runServerChecks()).toEqual({ working: 75, total: 75 });
		expect(mocks.startServerSpeedCheck).toHaveBeenCalledTimes(1);
	});
});

describe('/api/observability/server-checks', () => {
	const call = async (method: 'GET' | 'POST', secret?: string) => {
		const res = createMockResponse();
		const headers = secret ? { 'x-cron-secret': secret } : {};
		await handler(createMockRequest({ method, headers }), res);
		return res;
	};
	afterEach(() => vi.unstubAllEnvs());

	it('runs only for the cron secret', async () => {
		vi.stubEnv('CRON_SECRET', 's');
		mocks.runHealthCheckNow.mockClear();
		expect((await call('GET', 's')).status).toHaveBeenCalledWith(405);
		expect((await call('POST')).status).toHaveBeenCalledWith(401);
		expect((await call('POST', 'x')).status).toHaveBeenCalledWith(401);
		vi.stubEnv('CRON_SECRET', '');
		expect((await call('POST', '')).status).toHaveBeenCalledWith(401);
		expect(mocks.runHealthCheckNow).not.toHaveBeenCalled();
		vi.stubEnv('CRON_SECRET', 's');
		vi.stubEnv('SERVER_CHECKS_URL', 'http://checks:3000');
		expect((await call('POST', 's')).status).toHaveBeenCalledWith(409);
		expect(mocks.runHealthCheckNow).not.toHaveBeenCalled();
		vi.stubEnv('SERVER_CHECKS_URL', '');
		expect((await call('POST', 's')).status).toHaveBeenCalledWith(200);
		expect(mocks.runHealthCheckNow).toHaveBeenCalledTimes(1);
	});
});
