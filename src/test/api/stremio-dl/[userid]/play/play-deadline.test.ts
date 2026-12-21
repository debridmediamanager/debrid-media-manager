/**
 * A Debrid-Link play answers within the cast play deadline however slow
 * Debrid-Link is. A refused call, the OAuth renewal and the retried call each
 * may take up to 30 s, and Nginx Proxy Manager cuts a request at 60 s, so
 * before the deadline a slow chain of the three answered nobody (63 s here).
 *
 * The bodies are recorded Debrid-Link answers; only the delays are made up.
 */
import playHash from '@/pages/api/stremio-dl/[userid]/play/[hash]';
import playItem from '@/pages/api/stremio-dl/[userid]/play/item/[id]';
import { repository } from '@/services/repository';
import recorded from '@/test/fixtures/castAddonFailures/provider-failures-2026-10-04.json';
import verity from '@/test/fixtures/debridlink/seedbox-add-verity-2026-11-04.json';
import listing from '@/test/fixtures/debridlink/seedbox-list-2026-09-06.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');

const mockRepository = vi.mocked(repository);

type Recording = { status: number; body: unknown };

const BAD_KEY = recorded.responses['dl-seedbox-list-bad-key'] as Recording;
const cachedAdd = verity.adds.find((add) => add.status === 200 && add.body.value?.status === 100)!;
const unfinishedAdd = verity.adds.find(
	(add) => add.status === 200 && add.body.value?.status !== 100
)!;
const SHOW = 's86ee5b544e2d8c1a1ac6414';
const showRow = listing.pages.flatMap((page) => page.value).find((t) => t.id === SHOW)!;

/** A renewed token; the shape DMM reads, not a recording. */
const RENEWED: Recording = {
	status: 200,
	body: { access_token: 'renewed-key', refresh_token: 'renewed-refresh', expires_in: 86400 },
};

/**
 * Answers each matching call in turn, each after its own delay: the first
 * call to a route gets its first answer, the next call its second.
 */
const serveSlowly = (
	routes: Array<[method: string, match: RegExp, answers: [number, Recording][]]>
) => {
	const used = new Map<number, number>();
	vi.stubGlobal(
		'fetch',
		vi.fn((url: string | URL, init?: RequestInit) => {
			const method = init?.method ?? 'GET';
			const index = routes.findIndex(([m, match]) => m === method && match.test(String(url)));
			if (index < 0) return Promise.reject(new Error(`No answer for ${method} ${url}`));
			const n = used.get(index) ?? 0;
			used.set(index, n + 1);
			const answers = routes[index][2];
			const [delay, recording] = answers[Math.min(n, answers.length - 1)];
			return new Promise<Response>((resolve) =>
				setTimeout(
					() =>
						resolve(
							new Response(JSON.stringify(recording.body), {
								status: recording.status,
								headers: { 'content-type': 'application/json' },
							})
						),
					delay
				)
			);
		})
	);
};

const answered = (res: ReturnType<typeof createMockResponse>) =>
	vi.mocked(res.status).mock.calls.length + vi.mocked(res.redirect).mock.calls.length > 0;

beforeEach(() => {
	vi.useFakeTimers();
	mockRepository.getDebridLinkCastProfile = vi
		.fn()
		.mockResolvedValue({ apiKey: 'viewer-key', refreshToken: 'live-refresh' });
	mockRepository.saveDebridLinkCastProfile = vi.fn().mockResolvedValue(undefined);
	mockRepository.getDebridLinkStoredDownloadUrl = vi.fn().mockResolvedValue(null);
	mockRepository.checkAvailabilityDl = vi.fn().mockResolvedValue([]);
	mockRepository.touchAvailabilityDl = vi.fn().mockResolvedValue(undefined);
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('/api/stremio-dl/[userid]/play/[hash] against a slow Debrid-Link', () => {
	const slowChain = () =>
		serveSlowly([
			[
				'POST',
				/\/api\/v2\/seedbox\/add/,
				[
					[24_000, BAD_KEY],
					[24_000, cachedAdd as Recording],
				],
			],
			['POST', /oauth\/token/, [[15_000, RENEWED]]],
		]);

	it('answers 503 within 25 s when a refused add, renewal and retry run long', async () => {
		slowChain();
		const res = createMockResponse();
		const pending = playHash(
			createMockRequest({ query: { userid: 'u', hash: cachedAdd.hash } }),
			res
		);

		await vi.advanceTimersByTimeAsync(25_100);

		expect(answered(res)).toBe(true);
		expect(res.status).toHaveBeenCalledWith(503);
		await vi.advanceTimersByTimeAsync(60_000);
		await pending;
	});

	it('serves the stored link when the play runs out of time', async () => {
		slowChain();
		mockRepository.getDebridLinkStoredDownloadUrl = vi
			.fn()
			.mockResolvedValue('https://stored.example/file.mkv');
		const res = createMockResponse();
		const pending = playHash(
			createMockRequest({ query: { userid: 'u', hash: cachedAdd.hash } }),
			res
		);

		await vi.advanceTimersByTimeAsync(25_100);

		expect(res.redirect).toHaveBeenCalledWith('https://stored.example/file.mkv');
		await vi.advanceTimersByTimeAsync(60_000);
		await pending;
	});

	it('still plays a release Debrid-Link answers in time', async () => {
		serveSlowly([['POST', /\/api\/v2\/seedbox\/add/, [[2_000, cachedAdd as Recording]]]]);
		const res = createMockResponse();
		const pending = playHash(
			createMockRequest({ query: { userid: 'u', hash: cachedAdd.hash } }),
			res
		);

		await vi.advanceTimersByTimeAsync(2_100);
		await pending;

		expect(res.redirect).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\//));
		expect(res.status).not.toHaveBeenCalled();
	});
});

describe('/api/stremio-dl/[userid]/play/[hash] after its deadline', () => {
	// A late answer that the release is unfinished still clears DMM's record,
	// or each later viewer spends one of their daily uncached adds on it.
	it('still forgets a recorded release Debrid-Link answers late as unfinished', async () => {
		serveSlowly([
			[
				'POST',
				/\/api\/v2\/seedbox\/add/,
				[
					[24_000, BAD_KEY],
					[24_000, unfinishedAdd as Recording],
				],
			],
			['POST', /oauth\/token/, [[15_000, RENEWED]]],
		]);
		const res = createMockResponse();
		const pending = playHash(
			createMockRequest({ query: { userid: 'u', hash: unfinishedAdd.hash } }),
			res
		);

		await vi.advanceTimersByTimeAsync(25_100);
		expect(res.status).toHaveBeenCalledWith(503);
		await vi.advanceTimersByTimeAsync(60_000);
		await pending;

		expect(mockRepository.checkAvailabilityDl).toHaveBeenCalledWith([unfinishedAdd.hash]);
	});

	it('does not wait past 30 s on a stored-link lookup that hangs', async () => {
		serveSlowly([['POST', /\/api\/v2\/seedbox\/add/, [[40_000, cachedAdd as Recording]]]]);
		mockRepository.getDebridLinkStoredDownloadUrl = vi.fn(() => new Promise<never>(() => {}));
		const res = createMockResponse();
		const pending = playHash(
			createMockRequest({ query: { userid: 'u', hash: cachedAdd.hash } }),
			res
		);

		await vi.advanceTimersByTimeAsync(30_100);
		expect(res.status).toHaveBeenCalledWith(503);
		await vi.advanceTimersByTimeAsync(20_000);
		await pending;
	});
});

describe('/api/stremio-dl/[userid]/play/item/[id] against a slow Debrid-Link', () => {
	it('answers 503 within 25 s when a refused read, renewal and retry run long', async () => {
		serveSlowly([
			[
				'GET',
				/\/api\/v2\/seedbox\/list/,
				[
					[24_000, BAD_KEY],
					[
						24_000,
						{
							status: 200,
							body: {
								success: true,
								value: [showRow],
								pagination: { page: 0, pages: 1, next: -1, previous: -1 },
							},
						},
					],
				],
			],
			['POST', /oauth\/token/, [[15_000, RENEWED]]],
		]);
		const res = createMockResponse();
		const pending = playItem(createMockRequest({ query: { userid: 'u', id: SHOW } }), res);

		await vi.advanceTimersByTimeAsync(25_100);

		expect(answered(res)).toBe(true);
		expect(res.status).toHaveBeenCalledWith(503);
		await vi.advanceTimersByTimeAsync(60_000);
		await pending;
	});
});
