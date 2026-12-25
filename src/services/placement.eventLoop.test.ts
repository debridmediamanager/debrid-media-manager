import tmnt from '@/test/fixtures/placement/tmnt-1987-pack-on-2003-series.json';
import { describe, expect, it, vi } from 'vitest';
import { placeReleases, type PlaceRequest, type PlacementSources } from './placement';

const r: any = tmnt.answers;
const known: Record<string, (...args: any[]) => Promise<unknown>> = {
	find: async (id: string) => r.find[id] ?? null,
	show: async (id: number) => r.show[id] ?? null,
	season: async (id: number, n: number) => r.season[`${id}/${n}`] ?? null,
	seasonEpisodes: async () => new Map(),
	identifier: async () => new Map(),
};
/** What the fixture recorded; every other source answers nothing. */
const sources = new Proxy(known, {
	get: (target, key: string) => target[key] ?? (async () => null),
}) as unknown as PlacementSources;

/**
 * Milliseconds of CPU this thread has used. On a wall clock the test failed on a busy
 * machine, 2026-12-25: a gap of 245 ms was mostly other processes having their turn.
 */
const cpuNow = () => {
	const { user, system } = process.threadCpuUsage?.() ?? process.cpuUsage();
	return (user + system) / 1000;
};

describe('placement and the event loop', () => {
	// On 2026-11-11 a placement held a dmm_web replica for 12.4 s without a break: its awaits were
	// on cached answers, which run as microtasks, so no request or health probe got in.
	it('lets other work run while it places a batch of packs', async () => {
		const batch = Array.from({ length: 5 }, () => tmnt.request as PlaceRequest);
		let last = cpuNow();
		let longest = 0;
		const ticker = setInterval(() => {
			const now = cpuNow();
			longest = Math.max(longest, now - last);
			last = now;
		}, 1);
		const started = cpuNow();
		const { releases } = await placeReleases(
			batch,
			async (list) => list.map(() => null),
			sources,
			Infinity
		);
		const took = cpuNow() - started;
		clearInterval(ticker);
		longest = Math.max(longest, cpuNow() - last);

		expect(releases).toHaveLength(5);
		expect(took).toBeGreaterThan(200); // enough work that holding the loop throughout would show
		expect(longest).toBeLessThan(100);
	}, 60_000);

	// On 2026-12-24 matching titles was 58% of all dmm_web CPU: for every file, and every run of words
	// in its title, each episode's name was normalised again. Counted in rewrites, not milliseconds.
	it("reads an episode's name once, not again for every file of a pack", async () => {
		const rewrite = vi.spyOn(String.prototype, 'replace');
		await placeReleases(
			[tmnt.request as PlaceRequest],
			async (list) => list.map(() => null),
			sources,
			Infinity
		);
		const perFile = rewrite.mock.calls.length / tmnt.request.files.length;
		rewrite.mockRestore();
		// 7,814 before, 1,251 after
		expect(perFile).toBeLessThan(2500);
	}, 60_000);
});
