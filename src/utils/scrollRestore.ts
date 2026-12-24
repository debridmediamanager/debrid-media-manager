const ATTEMPTS_MS = [100, 300, 600, 1000];

/**
 * Scrolls back to where the reader left `path`, if they were on it before. Release cards
 * off screen stand in at a guessed height until drawn (`.result-grid` in globals.css), so
 * a page restored this way has every card laid out: the same offset is then the same
 * release. A page opened anew goes back to drawing near the screen only.
 */
export function restoreScroll(path: string): void {
	const target = parseInt(sessionStorage.getItem(`scrollPos_${path}`) ?? '');
	document.documentElement.toggleAttribute('data-scroll-restored', target > 0);
	if (Number.isNaN(target)) return;

	// Several tries, for content that arrives late.
	for (const delay of ATTEMPTS_MS) {
		setTimeout(() => {
			if (Math.abs(window.scrollY - target) > 50) window.scrollTo(0, target);
		}, delay);
	}
}
