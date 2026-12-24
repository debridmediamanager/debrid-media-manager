import { placeReleases, type PlacedRelease, type PlaceRequest } from '@/services/placement';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { placeWithin } from './placeWithin';

vi.mock('@/services/placement', () => ({
	PLACEMENT_RULES: 'test',
	placeReleases: vi.fn(),
	skipped: (release: PlaceRequest) => ({ kind: null, files: release.files, skipped: true }),
}));

const release = (name: string): PlaceRequest => ({ name, hash: null, imdbId: null, files: [] });
const answerOf = (name: string) =>
	({ kind: 'tv', imdbId: name, tmdbId: 1, files: [] }) as unknown as PlacedRelease;
const work: string[] = [];
let slow: Record<string, number> = {};
const ask = (names: string[], answerIn: number) =>
	placeWithin(names.map(release), async () => [], {} as never, {
		deadline: Infinity,
		answerBy: Date.now() + answerIn,
	});

describe('placeWithin', () => {
	beforeEach(() => {
		work.length = 0;
		slow = {};
		vi.mocked(placeReleases).mockImplementation(async (list, _i, _s, _d, onPlaced) => {
			const releases = await Promise.all(
				list.map(async ({ name }, at) => {
					work.push(name);
					await new Promise((resolve) => setTimeout(resolve, slow[name] ?? 0));
					onPlaced?.(at, answerOf(name));
					return answerOf(name);
				})
			);
			return { releases, complete: true };
		});
	});

	// eight zurgs sent a batch that outran their 60 s every ten minutes, and each time it was
	// placed from the start and dropped (2026-12-24)
	it('answers by its limit and gives the next call what finished after it', async () => {
		slow = { 'late-b': 150 };
		const first = await ask(['late-a', 'late-b'], 50);
		expect(first.complete).toBe(false);
		expect(first.releases[0]).toEqual(answerOf('late-a'));
		expect(first.releases[1].skipped).toBe(true);
		await first.settled;

		work.length = 0;
		const second = await ask(['late-a', 'late-b'], 1000);
		expect(second.releases).toEqual([answerOf('late-a'), answerOf('late-b')]);
		expect(second.complete).toBe(true);
		expect(work).toEqual(['late-a']);
	});

	it('keeps everything placed for a caller that hung up, before its limit or after', async () => {
		slow = { 'gone-b': 150 };
		const first = await ask(['gone-a', 'gone-b'], 50);
		await first.sent(() => false);
		await first.settled;
		work.length = 0;
		const second = await ask(['gone-a', 'gone-b'], 1000);
		expect(second.releases).toEqual([answerOf('gone-a'), answerOf('gone-b')]);
		expect(work).toEqual([]);
	});

	it('places again what a caller already has, so a changed source is read', async () => {
		await (await ask(['fresh'], 1000)).sent(() => false);
		await (await ask(['fresh'], 1000)).sent(() => true);
		expect(work).toEqual(['fresh']);
		await (await ask(['fresh'], 1000)).sent(() => true);
		await ask(['fresh'], 1000);
		expect(work).toEqual(['fresh', 'fresh', 'fresh']);
	});
});
