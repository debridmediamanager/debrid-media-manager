import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreScroll, saveScroll } from './scrollRestore';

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

	it('does not scroll the page the reader has moved on to', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		restoreScroll('/movie/tt1');
		restoreScroll('/settings');
		vi.advanceTimersByTime(1000);
		expect(window.scrollTo).not.toHaveBeenCalled();
	});

	// Cards never drawn stand in at a guessed height: here the ones above the reader
	// come out 900px shorter once laid out.
	it('saves the offset the page has with every card laid out', () => {
		document.documentElement.removeAttribute('data-scroll-restored');
		document.body.innerHTML = '<div class="result-grid"><div></div></div>';
		const card = document.querySelector('.result-grid > div')!;
		vi.spyOn(card, 'getBoundingClientRect').mockImplementation(
			() => new DOMRect(0, drawsEveryCard() ? -920 : -20, 300, 1200)
		);
		vi.stubGlobal('scrollY', 5000);

		saveScroll('/movie/tt1');
		expect(sessionStorage.getItem('scrollPos_/movie/tt1')).toBe('4100');
		vi.unstubAllGlobals();
		document.body.innerHTML = '';
	});
});
