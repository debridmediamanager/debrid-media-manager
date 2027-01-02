import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DownloadStep } from './serverSpeedCheck';
import { __testing } from './streamServersHealth';

// Mock the repository to prevent actual database calls
vi.mock('@/services/repository', () => ({
	repository: {
		upsertStreamHealthResults: vi.fn().mockResolvedValue(undefined),
		getStreamHealthMetrics: vi.fn().mockResolvedValue({
			total: 0,
			working: 0,
			rate: 0,
			lastChecked: null,
			avgLatencyMs: null,
			fastestServer: null,
			failedServers: [],
		}),
		deleteStreamHealthHosts: vi.fn().mockResolvedValue(0),
		deleteDeprecatedStreamHosts: vi.fn().mockResolvedValue(0),
		getAllStreamStatuses: vi.fn().mockResolvedValue([]),
		recordStreamHealthSnapshot: vi.fn().mockResolvedValue(undefined),
		recordServerReliability: vi.fn().mockResolvedValue(undefined),
		recordStreamCheckResult: vi.fn().mockResolvedValue(undefined),
	},
}));

type MockHeaders = Record<string, string>;

const FAKE_SERVERS_TXT = `generated|1771782250
20-4.download.real-debrid.com|185.126.33.1
20-6.download.real-debrid.com|2a10:13c0:da7a:1::1
akl1-4.download.real-debrid.com|79.127.173.209
akl1-6.download.real-debrid.com|2a02:6ea0:901::10
chi1-4.download.real-debrid.com|212.102.58.113
chi1-6.download.real-debrid.com|2a02:6ea0:c644::113
chi2-4.download.real-debrid.com|212.102.58.114
chi2-6.download.real-debrid.com|2a02:6ea0:c644::114
chi3-4.download.real-debrid.com|212.102.58.120
lax1-4.download.real-debrid.com|143.244.49.161
lax1-6.download.real-debrid.com|2a02:6ea0:c867::161
lax2-4.download.real-debrid.com|143.244.49.162
tyo1-4.download.real-debrid.com|143.244.40.65
tyo1-6.download.real-debrid.com|2a02:6ea0:d34b::65`;
const ALL = ['20', 'akl1', 'chi1', 'chi2', 'chi3', 'lax1', 'lax2', 'tyo1'];

function mockResponse(status: number, headers: MockHeaders = {}, body?: object | string) {
	const normalized: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		normalized[key.toLowerCase()] = value;
	}
	return {
		ok: status >= 200 && status < 300,
		status,
		headers: {
			get(name: string) {
				return normalized[name.toLowerCase()] ?? null;
			},
		},
		json: typeof body === 'object' ? () => Promise.resolve(body) : undefined,
		text: typeof body === 'string' ? () => Promise.resolve(body) : undefined,
	} as unknown as Response;
}

function mockUnrestrictResponse(location: string) {
	return mockResponse(
		200,
		{},
		{
			download: `https://${location}.download.real-debrid.com/d/TESTID/test.mkv`,
		}
	);
}

function mockServerListResponse() {
	return mockResponse(200, {}, FAKE_SERVERS_TXT);
}

function createFetchMock(options?: {
	unrestrictFails?: boolean;
	onCountry?: (ip: string) => boolean;
}) {
	return vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
		if (url.includes('supabase.co')) return mockServerListResponse();
		if (options?.unrestrictFails) return mockResponse(503, {});
		// As recorded: the address of some country servers gets a link for server 131.
		const ip = new URLSearchParams(init?.body as string).get('ip') ?? '';
		return mockUnrestrictResponse(
			options?.onCountry?.(ip) === false || !ip ? '131-4' : 'hkg1-4'
		);
	});
}

const answer = (mb: number) => ({ mb, status: 206, bytes: mb * 1e6, ttfb: 0.05, total: 0.2 });
const silence = (mb: number) => ({ mb, status: 0, bytes: 0, ttfb: 0, total: 4 });

describe('streamServersHealth', () => {
	let originalFetch: typeof fetch;
	const originalEnv = process.env.REALDEBRID_KEY;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
		process.env.REALDEBRID_KEY = 'test-token';
		globalThis.fetch = createFetchMock() as unknown as typeof fetch;
		__testing.reset();
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		process.env.REALDEBRID_KEY = originalEnv;
		vi.clearAllMocks();
		__testing.reset();
	});

	async function run(download: DownloadStep) {
		const { repository } = await import('@/services/repository');
		await __testing.runNow(download);
		const stored = vi.mocked(repository.upsertStreamHealthResults).mock.calls[0]?.[0] ?? [];
		return {
			repository,
			ok: stored.filter((r) => r.ok).map((r) => r.host.split('-4.')[0]),
			failed: stored.filter((r) => !r.ok),
		};
	}

	const hosts = (download: ReturnType<typeof vi.fn<DownloadStep>>) =>
		download.mock.calls.map(([url]) => new URL(url).hostname.split('-4.')[0]).sort();

	it('reads 1 MB from every server in the list, under its own name', async () => {
		const download = vi.fn<DownloadStep>(async (_url, _offset, mb) => answer(mb));
		const { ok, repository } = await run(download);
		expect(ok.sort()).toEqual(ALL);
		// The link came back on hkg1; asking that would count one server eight times.
		expect(hosts(download)).toEqual(ALL);
		expect(download.mock.calls.every(([, , mb]) => mb === 1)).toBe(true);
		const snapshot = vi.mocked(repository.recordStreamHealthSnapshot).mock.calls[0][0];
		expect(snapshot).toMatchObject({ totalServers: 8, workingServers: 8, failedServers: [] });
		expect(repository.recordServerReliability).toHaveBeenCalled();
		expect(repository.recordStreamCheckResult).toHaveBeenCalled();
	});

	it('tries another address when the first gets a link for numbered servers only', async () => {
		const onCountry = (ip: string) => ip !== '79.127.173.209';
		globalThis.fetch = createFetchMock({ onCountry }) as unknown as typeof fetch;
		const download = vi.fn<DownloadStep>(async (_url, _offset, mb) => answer(mb));
		expect((await run(download)).ok.sort()).toEqual(ALL);
	});

	it('tries another address when the first is refused every time', async () => {
		const real = createFetchMock();
		globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) =>
			String(init?.body).includes('79.127.173.209') ? mockResponse(403, {}) : real(url, init)
		) as unknown as typeof fetch;
		expect((await run(async (_url, _offset, mb) => answer(mb))).ok.sort()).toEqual(ALL);
	});

	it('says nothing about country servers when no link works there', async () => {
		globalThis.fetch = createFetchMock({ onCountry: () => false }) as unknown as typeof fetch;
		const { ok, failed } = await run(async (_url, _offset, mb) => answer(mb));
		expect([ok, failed]).toEqual([['20'], []]);
	});

	it('asks a failed server once more, and fails it only when both fail', async () => {
		const asked = new Map<string, number>();
		const { failed } = await run(async (url, _offset, mb) => {
			const host = new URL(url).hostname.split('-4.')[0];
			asked.set(host, (asked.get(host) ?? 0) + 1);
			if (host === 'akl1') return silence(mb);
			return host === '20' && asked.get(host) === 1 ? silence(mb) : answer(mb);
		});
		expect(failed.map((r) => [r.host.split('-4.')[0], r.error])).toEqual([
			['akl1', 'No answer'],
		]);
		expect(asked.get('20')).toBe(2);
		expect(asked.get('chi1')).toBe(1);
	});

	it('counts a server that answers slowly as answering', async () => {
		const { failed } = await run(async (_url, _offset, mb) => ({
			...{ mb, status: 206, bytes: 300_000, ttfb: 1, total: 6 },
		}));
		expect(failed).toEqual([]);
	});

	it('fails every server when Real-Debrid makes no links', async () => {
		globalThis.fetch = createFetchMock({ unrestrictFails: true }) as unknown as typeof fetch;
		const download = vi.fn<DownloadStep>();
		const { failed } = await run(download);
		expect(failed.map((r) => r.error)).toEqual(Array(8).fill('Unrestrict HTTP 503'));
		expect(download).not.toHaveBeenCalled();
	});

	it('does not call an outage on one failed link request', async () => {
		const real = createFetchMock();
		let refused = 0;
		globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
			return url.includes('/unrestrict/') && refused++ === 0
				? mockResponse(503, {})
				: real(url, init);
		}) as unknown as typeof fetch;
		const { failed } = await run(async (_url, _offset, mb) => answer(mb));
		expect(failed).toEqual([]);
	});

	it('does nothing without REALDEBRID_KEY', async () => {
		delete process.env.REALDEBRID_KEY;
		await run(vi.fn<DownloadStep>());
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});
});
