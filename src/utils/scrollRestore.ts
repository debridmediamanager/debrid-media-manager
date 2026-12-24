const CARDS = '.result-grid > *';
// How long a page may take to grow back to where the reader was. A title page
// waits for its metadata, the library and every search source, and sorts its
// releases once more when the last availability check is in.
const GIVE_UP_MS = 30_000;
const NEAR_PX = 50;
const READER_INPUT = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;

let stopWatching = () => {};
/** The page still too short to hold the reader's place, unless they have scrolled since. */
let unreached: string | null = null;

const root = () => document.documentElement;
const layOutEveryCard = (on: boolean) => root().toggleAttribute('data-scroll-restored', on);

/**
 * Remembers where the reader is on `path`. Release cards off screen stand in at a guessed
 * height until drawn (`.result-grid` in globals.css), so the offset is taken as it would be
 * with every card laid out, which is how restoreScroll brings the page back.
 */
export function saveScroll(path: string): void {
	// Left before the page had grown back: the place saved earlier still holds.
	if (unreached === path) return;
	const inView = Array.from(document.querySelectorAll(CARDS)).find(
		(card) => card.getBoundingClientRect().bottom > 0
	);
	let offset = window.scrollY;
	if (inView && offset > 0) {
		const before = inView.getBoundingClientRect().top + window.scrollY;
		layOutEveryCard(true);
		offset += inView.getBoundingClientRect().top + window.scrollY - before;
	}
	sessionStorage.setItem(`scrollPos_${path}`, Math.round(offset).toString());
}

/**
 * Scrolls back to where the reader left `path`, if they were on it before, with every card
 * laid out so the same offset is the same release. Holds that place while the page fills,
 * until the reader scrolls, leaves, or the time is up. A page opened anew goes back to
 * drawing near the screen only.
 */
export function restoreScroll(path: string): void {
	stopWatching();
	unreached = null;
	const target = parseInt(sessionStorage.getItem(`scrollPos_${path}`) ?? '');
	layOutEveryCard(target > 0);
	if (!(target > 0)) {
		if (target === 0) window.scrollTo(0, 0);
		return;
	}

	const listeners = new AbortController();
	const listening = { passive: true, signal: listeners.signal };
	const isNear = (offset: number, by = NEAR_PX) => Math.abs(window.scrollY - offset) <= by;
	// Where goBack last left the page, and how tall it was then.
	let leftAt = 0;
	let height = 0;
	let holding = true;
	unreached = path;

	const goBack = () => {
		if (!isNear(target)) window.scrollTo(0, target);
		if (isNear(target)) unreached = null;
		leftAt = window.scrollY;
		height = root().scrollHeight;
	};
	const resized = new ResizeObserver(goBack);
	const letGo = () => {
		holding = false;
		resized.disconnect();
		clearTimeout(timer);
		root().removeAttribute('data-scroll-restoring');
		// Until the reader's place is back, a scroll still says they have a new one
		if (unreached !== path) listeners.abort();
	};
	const timer = setTimeout(letGo, GIVE_UP_MS);
	stopWatching = () => {
		letGo();
		listeners.abort();
	};

	READER_INPUT.forEach((type) => window.addEventListener(type, letGo, listening));
	window.addEventListener(
		'scroll',
		() => {
			// A page that shrank or grew moves by itself; at the same height it is the
			// reader, whose scrollbar sends no input event.
			if (holding && (isNear(leftAt, 2) || root().scrollHeight !== height)) return;
			unreached = null;
			letGo();
		},
		listening
	);
	// Keeps the browser from following a card as the list around it is sorted.
	root().setAttribute('data-scroll-restoring', '');
	goBack();
	resized.observe(document.body);
}
