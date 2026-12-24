const ATTEMPTS_MS = [100, 300, 600, 1000];
const CARDS = '.result-grid > *';

let pending: ReturnType<typeof setTimeout>[] = [];

const layOutEveryCard = (on: boolean) =>
	document.documentElement.toggleAttribute('data-scroll-restored', on);

/**
 * Remembers where the reader is on `path`. Release cards off screen stand in at a guessed
 * height until drawn (`.result-grid` in globals.css), so the offset is taken as it would be
 * with every card laid out, which is how restoreScroll brings the page back.
 */
export function saveScroll(path: string): void {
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
 * laid out so the same offset is the same release. A page opened anew goes back to drawing
 * near the screen only.
 */
export function restoreScroll(path: string): void {
	pending.forEach(clearTimeout);
	const target = parseInt(sessionStorage.getItem(`scrollPos_${path}`) ?? '');
	layOutEveryCard(target > 0);
	if (Number.isNaN(target)) return;

	// Several tries, for content that arrives late.
	pending = ATTEMPTS_MS.map((delay) =>
		setTimeout(() => {
			if (Math.abs(window.scrollY - target) > 50) window.scrollTo(0, target);
		}, delay)
	);
}
