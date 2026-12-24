import tbLibrary from '@/test/fixtures/torbox/mylist-library-2026-12-24.json';
import { describe, expect, it } from 'vitest';
import { sameStoredValue } from './sameStoredValue';

const copy = <T>(value: T): T => structuredClone(value);

/** Every path to a leaf of `value`, so each field can be changed on its own. */
const paths = (value: unknown, at: (string | number)[] = []): (string | number)[][] =>
	value !== null && typeof value === 'object'
		? Object.entries(value).flatMap(([key, v]) => paths(v, [...at, key]))
		: [at];

describe('sameStoredValue', () => {
	it('sees a change to any single field of a real listing, and none in a copy', () => {
		expect(sameStoredValue(tbLibrary, copy(tbLibrary))).toBe(true);
		const all = paths(tbLibrary);
		expect(all.length).toBeGreaterThan(20);
		for (const path of all.slice(0, 400)) {
			const changed: any = copy(tbLibrary);
			const parent = path.slice(0, -1).reduce((o, key) => o[key], changed);
			parent[path[path.length - 1]] = 'changed';
			expect(sameStoredValue(tbLibrary, changed), path.join('.')).toBe(false);
			expect(sameStoredValue(changed, tbLibrary), path.join('.')).toBe(false);
		}
	});

	it('reads dates by their time', () => {
		expect(sameStoredValue({ d: new Date(5) }, { d: new Date(5) })).toBe(true);
		expect(sameStoredValue({ d: new Date(5) }, { d: new Date(6) })).toBe(false);
		expect(sameStoredValue({ d: new Date(NaN) }, { d: new Date(NaN) })).toBe(true);
		expect(sameStoredValue({ d: new Date(5) }, { d: {} })).toBe(false);
	});

	it('takes an undefined field for a missing one, but not for null', () => {
		expect(sameStoredValue({ a: 1, info: undefined }, { a: 1 })).toBe(true);
		expect(sameStoredValue({ a: 1 }, { a: 1, info: undefined })).toBe(true);
		expect(sameStoredValue({ a: null }, {})).toBe(false);
		expect(sameStoredValue({}, { a: 0 })).toBe(false);
	});

	it('tells lists of another length, order or kind apart', () => {
		expect(sameStoredValue([1, 2], [1, 2, 3])).toBe(false);
		expect(sameStoredValue([1, 2], [2, 1])).toBe(false);
		expect(sameStoredValue([], {})).toBe(false);
	});

	it('calls what it cannot compare changed', () => {
		expect(sameStoredValue(new Map([[1, 2]]), new Map([[1, 3]]))).toBe(false);
	});
});
