import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreScroll } from './scrollRestore';

const drawsEveryCard = () => document.documentElement.hasAttribute('data-scroll-restored');

describe('restoreScroll', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		sessionStorage.clear();
		window.scrollTo = vi.fn();
	});
	afterEach(() => vi.useRealTimers());

	it('goes back to the saved offset with every card laid out', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		restoreScroll('/movie/tt1');

		expect(drawsEveryCard()).toBe(true);
		vi.advanceTimersByTime(1000);
		expect(window.scrollTo).toHaveBeenCalledWith(0, 4200);
	});

	it('lets a page opened anew draw only what is near the screen', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		restoreScroll('/movie/tt1');
		vi.advanceTimersByTime(1000);
		vi.mocked(window.scrollTo).mockClear();

		restoreScroll('/movie/tt2');
		vi.advanceTimersByTime(1000);
		expect(drawsEveryCard()).toBe(false);
		expect(window.scrollTo).not.toHaveBeenCalled();
	});

	it('has nothing to lay out for a page left at its top', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '0');
		restoreScroll('/movie/tt1');
		expect(drawsEveryCard()).toBe(false);
	});
});
