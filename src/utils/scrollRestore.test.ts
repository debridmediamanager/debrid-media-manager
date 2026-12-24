import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreScroll, saveScroll } from './scrollRestore';

const drawsEveryCard = () => document.documentElement.hasAttribute('data-scroll-restored');

let resize = () => {};
let pageHeight = 0;

describe('restoreScroll', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		sessionStorage.clear();
		vi.stubGlobal(
			'ResizeObserver',
			class {
				constructor(callback: () => void) {
					resize = callback;
				}
				observe() {}
				disconnect() {
					resize = () => {};
				}
			}
		);
		pageHeight = 10_000;
		vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(
			() => pageHeight
		);
		vi.stubGlobal('innerHeight', 800);
		vi.stubGlobal('scrollY', 0);
		window.scrollTo = vi.fn((_x: number, y: number) => {
			vi.stubGlobal('scrollY', Math.min(y, pageHeight - 800));
		}) as unknown as typeof window.scrollTo;
	});
	afterEach(() => {
		restoreScroll('/nowhere');
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	const growTo = (height: number) => {
		pageHeight = height;
		resize();
	};

	it('waits for a search slower than a second', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		pageHeight = 900;
		restoreScroll('/movie/tt1');
		expect(window.scrollY).toBe(100);

		vi.advanceTimersByTime(8000);
		growTo(10_000);
		expect(window.scrollY).toBe(4200);
	});

	it('keeps the saved place when the reader leaves before the page is back', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		pageHeight = 900;
		restoreScroll('/movie/tt1');
		// Clicking the link that leaves
		window.dispatchEvent(new Event('pointerdown'));
		saveScroll('/movie/tt1');
		expect(sessionStorage.getItem('scrollPos_/movie/tt1')).toBe('4200');
	});

	it.each(['wheel', 'keydown'])(
		'saves the place a reader reached by %s on the short page',
		(type) => {
			sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
			pageHeight = 900;
			restoreScroll('/movie/tt1');
			window.dispatchEvent(new Event(type));
			window.scrollTo(0, 60);
			window.dispatchEvent(new Event('scroll'));
			saveScroll('/movie/tt1');
			expect(sessionStorage.getItem('scrollPos_/movie/tt1')).toBe('60');
		}
	);

	it.each(['wheel', 'touchmove', 'keydown', 'pointerdown'])('lets go on %s', (type) => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		restoreScroll('/movie/tt1');
		window.dispatchEvent(new Event(type));
		window.scrollTo(0, 900);
		growTo(12_000);
		expect(window.scrollY).toBe(900);
		expect(document.documentElement.hasAttribute('data-scroll-restoring')).toBe(false);
	});

	it('holds on when a scroll of the short page is only reported once it has grown', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		pageHeight = 900;
		restoreScroll('/movie/tt1');
		pageHeight = 10_000;
		window.dispatchEvent(new Event('scroll'));
		resize();
		expect(window.scrollY).toBe(4200);
	});

	it('lets go of a page still too short when its scrollbar is dragged', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		pageHeight = 2000;
		restoreScroll('/movie/tt1');
		window.scrollTo(0, 1170);
		window.dispatchEvent(new Event('scroll'));
		growTo(10_000);
		expect(window.scrollY).toBe(1170);
	});

	it('lets go when the scrollbar is dragged, not when the page shrinks', () => {
		sessionStorage.setItem('scrollPos_/movie/tt1', '4200');
		restoreScroll('/movie/tt1');
		pageHeight = 900;
		vi.stubGlobal('scrollY', 100);
		window.dispatchEvent(new Event('scroll'));
		growTo(10_000);
		expect(window.scrollY).toBe(4200);

		window.scrollTo(0, 2000);
		window.dispatchEvent(new Event('scroll'));
		growTo(12_000);
		expect(window.scrollY).toBe(2000);
	});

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
		vi.mocked(window.scrollTo).mockClear();
		growTo(12_000);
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
		document.body.innerHTML = '';
	});
});
