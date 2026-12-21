/**
 * Premiumize releases that are cached but hold no video stay off the stream
 * list. Only `fetch` is faked: the real Premiumize client parses the recorded
 * `cache/check` and `transfer/directdl` answers for 13 cached releases.
 *
 * Before this, every one of them was offered, and the five card hashes from
 * the 2026-12-20 end-to-end test answered "no video" when played.
 */
import handler from '@/pages/api/stremio-pm/[userid]/stream/[mediaType]/[imdbid]';
import { repository } from '@/services/repository';
import recorded from '@/test/fixtures/premiumizePlay/stream-no-video-2026-12-21.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { _testing, PROBE_BUDGET_MS } from '@/utils/premiumizeNoVideo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/rateLimit/withRateLimit', () => ({
	withRateLimit: (h: unknown) => h,
}));
vi.mock('@/services/castTelemetry', () => ({ recordCastUse: vi.fn() }));

const mockRepository = vi.mocked(repository);

const directdl = recorded.directdl as Record<string, { release: string; body: unknown }>;
const NO_VIDEO = [
	'7740a2ab', // zip
	'af5a73c1', // split zip
	'add04ce4', // ISO
	'725938c9', // ISO
	'4283e6f6', // ISO
	'd3602513', // split zip
	'adc4c012', // RAR set with a sample
];
const PLAYS = [
	'ee21944b', // Blu-ray folder, .m2ts
	'70190c97', // Blu-ray folder, .m2ts
	'a795c82e', // Blu-ray folder, .m2ts
	'5d5f7849', // Blu-ray folder, .m2ts
	'683d01af', // feature in a "Movie and Sample" folder
	'08ada5a7', // Sintel
];

// The scraped pool: every recorded release, largest first so the limit does not cut any.
const trove = recorded.hashes.map((hash, i) => ({
	hash,
	title: `Release.${hash.slice(0, 8)}.2160p`,
	fileSize: 60_000 - i * 1_000,
}));

const json = (body: unknown) =>
	new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

/** Serves the recorded answers; `slow` delays a hash's directdl, `fail` errors it, `empty` lists nothing. */
const serve = (
	options: { slow?: Record<string, number>; fail?: string[]; empty?: string[] } = {}
) => {
	const directdlCalls: string[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string | URL, init?: RequestInit) => {
			const href = String(url);
			const sent = `${href} ${typeof init?.body === 'string' ? init.body : (init?.body?.toString() ?? '')}`;
			if (href.includes('cache/check')) {
				const asked = recorded.hashes.filter((hash) => sent.includes(hash));
				const pick = <T>(values: T[]) =>
					asked.map((hash) => values[recorded.hashes.indexOf(hash)]);
				return json({
					status: 'success',
					response: pick(recorded.cache_check.response),
					transcoded: pick(recorded.cache_check.transcoded),
					filename: pick(recorded.cache_check.filename),
					filesize: pick(recorded.cache_check.filesize),
				});
			}
			if (href.includes('transfer/directdl')) {
				const hash = recorded.hashes.find((h) => decodeURIComponent(sent).includes(h));
				if (!hash) throw new Error(`no recorded directdl for ${href}`);
				directdlCalls.push(hash);
				if (options.fail?.some((prefix) => hash.startsWith(prefix))) {
					throw new TypeError('fetch failed');
				}
				const delay = Object.entries(options.slow ?? {}).find(([p]) =>
					hash.startsWith(p)
				)?.[1];
				if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
				if (options.empty?.some((prefix) => hash.startsWith(prefix))) {
					return json({ status: 'success', content: [] });
				}
				return json(directdl[hash].body);
			}
			throw new Error(`unexpected fetch ${href}`);
		})
	);
	return directdlCalls;
};

const offered = (res: ReturnType<typeof createMockResponse>) =>
	(res._getData() as any).streams
		.filter((s: any) => s.url)
		.map((s: any) => s.url.split('/play/')[1].slice(0, 8))
		.sort();

const run = async () => {
	const res = createMockResponse();
	await handler(
		createMockRequest({
			query: { userid: 'pm-user', mediaType: 'movie', imdbid: 'tt12042730' },
		}),
		res
	);
	return res;
};

beforeEach(() => {
	_testing.reset();
	process.env.DMM_ORIGIN = 'https://dmm.test';
	mockRepository.getPremiumizeCastProfile = vi.fn().mockResolvedValue({
		apiKey: 'viewer-key',
		movieMaxSize: 0,
		episodeMaxSize: 0,
		otherStreamsLimit: 5,
	});
	mockRepository.getCastSponsorGrant = vi.fn().mockResolvedValue(null);
	mockRepository.getPremiumizeUserCastStreams = vi.fn().mockResolvedValue([]);
	mockRepository.getPremiumizeOtherStreams = vi.fn().mockResolvedValue([]);
	mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([]);
	mockRepository.getAllScrapedTrueResults = vi.fn().mockResolvedValue(trove);
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('Premiumize stream list and cached releases without a video', () => {
	it('leaves out disc images, zips and RAR sets and keeps Blu-ray folders', async () => {
		serve();
		// The standard limit of five offers the five largest playable releases.
		const res = await run();

		const urls = offered(res);
		for (const prefix of NO_VIDEO) expect(urls).not.toContain(prefix);
		expect(urls).toEqual(PLAYS.slice(0, 5).sort());
	});

	it('asks directdl only about releases Premiumize did not mark transcoded, once', async () => {
		const calls = serve();
		await run();
		await run();

		const untranscoded = recorded.hashes.filter(
			(_, i) => recorded.cache_check.transcoded[i] === false
		);
		expect([...calls].sort()).toEqual([...untranscoded].sort());
	});

	it('keeps a release whose directdl fails or answers late, and drops it once known', async () => {
		vi.useFakeTimers();
		serve({ slow: { add04ce4: PROBE_BUDGET_MS + 5_000 }, fail: ['725938c9'] });
		mockRepository.getAllScrapedTrueResults = vi
			.fn()
			.mockResolvedValue(
				trove.filter((row) =>
					['add04ce4', '725938c9', '08ada5a7'].includes(row.hash.slice(0, 8))
				)
			);

		const first = run();
		await vi.advanceTimersByTimeAsync(PROBE_BUDGET_MS + 100);
		const urls = offered(await first);
		expect(urls).toContain('add04ce4');
		expect(urls).toContain('725938c9');

		await vi.advanceTimersByTimeAsync(10_000);
		const second = run();
		await vi.advanceTimersByTimeAsync(PROBE_BUDGET_MS + 100);
		expect(offered(await second)).not.toContain('add04ce4');
	});

	it('never hides the member’s own cast', async () => {
		serve();
		const iso = recorded.hashes.find((h) => h.startsWith('add04ce4'))!;
		mockRepository.getPremiumizeUserCastStreams = vi.fn().mockResolvedValue([
			{
				url: 'x',
				filename: 'Project.Hail.Mary.iso',
				size: 90_000,
				hash: iso,
				path: 'x.iso',
			},
		]);

		expect(offered(await run())).toContain('add04ce4');
	});

	it('does not hold an empty directdl listing against a release', async () => {
		const iso = ['add04ce4', '08ada5a7'];
		mockRepository.getAllScrapedTrueResults = vi
			.fn()
			.mockResolvedValue(trove.filter((row) => iso.includes(row.hash.slice(0, 8))));
		serve({ empty: ['add04ce4'] });
		expect(offered(await run())).toContain('add04ce4');

		const calls = serve();
		expect(offered(await run())).not.toContain('add04ce4');
		expect(calls.some((hash) => hash.startsWith('add04ce4'))).toBe(true);
	});
});
