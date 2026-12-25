import type { SearchResult } from '@/services/mediasearch';
import { act, renderHook } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useBestMatchSort, useBestMatchTracks } from './useBestMatch';

const row = (title: string, fileSize: number) => ({ title, hash: title, fileSize }) as SearchResult;
const bySize = (rows: SearchResult[]) => rows.sort((a, b) => b.fileSize - a.fileSize);

/** `german`: the rows known to be in German, as the page's lookup answers for its episode. */
const mount = (preference: string, german: string[] = []) => {
	localStorage.setItem('settings:bestMatch', preference);
	let renders = 0;
	const view = renderHook(
		({ german }: { german: string[] }) => {
			renders++;
			const [rows, setRows] = useState([row('big', 3), row('mid', 2), row('small', 1)]);
			const best = useBestMatchSort(bySize, setRows);
			// The page's own filter, new with every list of results as its language maps are.
			const keep = useCallback(
				(term: string, all: SearchResult[]) =>
					all.filter((r) =>
						term === 'audio:de' && rows
							? german.includes(r.hash)
							: r.title.includes(term)
					),
				[german, rows]
			);
			useBestMatchTracks(best, setRows, keep);
			return { titles: rows.map((r) => r.title), best, setRows };
		},
		{ initialProps: { german } }
	);
	return { ...view, renders: () => renders };
};

afterEach(() => localStorage.clear());

describe('best match as the sort of a page', () => {
	it('sorts when the audio languages asked for land, and again for another episode', () => {
		const { result, rerender, renders } = mount('audio:de');
		expect(result.current.best.needsTracks).toBe(true);
		expect(result.current.titles).toEqual(['big', 'mid', 'small']);
		rerender({ german: ['small'] });
		expect(result.current.titles).toEqual(['small', 'big', 'mid']);
		rerender({ german: ['mid'] });
		expect(result.current.titles).toEqual(['mid', 'big', 'small']);
		expect(renders()).toBeLessThan(12);
	});

	it('holds the rows still until every search of the title has its checks in (#370)', () => {
		const { result, rerender } = mount('audio:de');
		const first = result.current.best.hold(1);
		const more = result.current.best.hold(1);
		const finish = (release: () => void) =>
			act(() => {
				release();
				result.current.setRows((prev) => [...prev]);
			});
		rerender({ german: ['small'] });
		finish(more);
		expect(result.current.titles).toEqual(['big', 'mid', 'small']);
		finish(first);
		expect(result.current.titles).toEqual(['small', 'big', 'mid']);
	});

	it('is not held by a search of the last title that never finished', () => {
		const { result, rerender } = mount('audio:de');
		const stale = result.current.best.hold(1);
		const release = result.current.best.hold(2);
		stale();
		rerender({ german: ['small'] });
		expect(result.current.titles).toEqual(['big', 'mid', 'small']);
		release();
		rerender({ german: ['mid'] });
		expect(result.current.titles).toEqual(['mid', 'big', 'small']);
	});

	it('leaves the rows alone when switched off or when no language is preferred', () => {
		const off = mount('audio:de');
		act(() => off.result.current.best.toggle!.onToggle());
		off.rerender({ german: ['small'] });
		expect(off.result.current.titles).toEqual(['big', 'mid', 'small']);

		const other = mount('small');
		other.rerender({ german: ['mid'] });
		expect(other.result.current.titles).toEqual(['big', 'mid', 'small']);
	});

	it('switches between best match and biggest first', () => {
		const { result } = mount('small');
		act(() => result.current.best.toggle!.onToggle());
		expect(result.current.best.toggle!.on).toBe(false);
		expect(result.current.titles).toEqual(['big', 'mid', 'small']);
		act(() => result.current.best.toggle!.onToggle());
		expect(result.current.titles).toEqual(['small', 'big', 'mid']);
	});

	it('offers no switch and sorts by size with nothing preferred', () => {
		const { result } = mount('  ');
		expect(result.current.best.toggle).toBeUndefined();
		expect(result.current.best.sort([row('a', 1), row('b', 2)])[0].title).toBe('b');
	});
});
