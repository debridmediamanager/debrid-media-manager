import recorded from '@/test/fixtures/scraped/first-seen-batches-2026-12-28.json';
import { describe, expect, it } from 'vitest';
import { BULK_BATCH, byNewest, releaseDates } from './firstSeen';

const seenOf = (batches: Record<string, number>) =>
	Object.entries(batches).flatMap(([at, count]) =>
		Array.from({ length: count }, (_, i) => ({ hash: `${at}#${i}`, firstSeen: new Date(at) }))
	);

describe('releaseDates', () => {
	it('dates every release of a film in cinemas', () => {
		const seen = seenOf(recorded.tt21357150);
		expect(seen.length).toBeGreaterThan(150);
		expect(releaseDates(seen).size).toBe(seen.length);
	});

	it('gives no date to releases judged in bulk', () => {
		const seen = seenOf(recorded.tt1991245);
		const dates = releaseDates(seen);
		expect(seen.length).toBeGreaterThan(600);
		expect(dates.size).toBeLessThan(seen.length / 4);
		const [bulk] = Object.entries(recorded.tt1991245).sort(([, a], [, b]) => b - a)[0];
		expect([...dates.values()].some((at) => at.getTime() === Date.parse(bulk))).toBe(false);
	});

	it('draws the line at BULK_BATCH releases in one instant', () => {
		const at = '2026-12-01T00:00:00.000Z';
		expect(releaseDates(seenOf({ [at]: BULK_BATCH - 1 })).size).toBe(BULK_BATCH - 1);
		expect(releaseDates(seenOf({ [at]: BULK_BATCH })).size).toBe(0);
	});

	it('keys by lowercase hash', () => {
		const firstSeen = new Date();
		expect(releaseDates([{ hash: 'ABC', firstSeen }]).get('abc')).toBe(firstSeen);
	});
});

describe('byNewest', () => {
	it('puts the newest first and undated rows last, ties in the order they came', () => {
		const rows = [
			{ id: 'undated 1' },
			{ id: 'old', firstSeen: '2026-12-01T00:00:00.000Z' },
			{ id: 'new 1', firstSeen: '2026-12-27T00:00:00.000Z' },
			{ id: 'undated 2' },
			{ id: 'new 2', firstSeen: '2026-12-27T00:00:00.000Z' },
		];
		expect(byNewest(rows).map((r) => r.id)).toEqual([
			'new 1',
			'new 2',
			'old',
			'undated 1',
			'undated 2',
		]);
		expect(rows[0].id).toBe('undated 1');
	});
});
