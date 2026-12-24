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
const ask = (names: string[], answerIn: number, gone = () => false) =>
	placeWithin(names.map(release), async () => [], {} as never, {
		deadline: Infinity,
		answerBy: Date.now() + answerIn,
		gone,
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

	it('keeps the answer of a caller that hung up', async () => {
		await ask(['gone'], 1000, () => true);
		work.length = 0;
		expect((await ask(['gone'], 1000)).releases).toEqual([answerOf('gone')]);
		expect(work).toEqual([]);
	});

	it('places a release its caller got again, so a changed source is read', async () => {
		await ask(['fresh'], 1000);
		await ask(['fresh'], 1000);
		expect(work).toEqual(['fresh', 'fresh']);
	});
});
