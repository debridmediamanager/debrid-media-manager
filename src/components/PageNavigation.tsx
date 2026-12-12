import { ArrowLeft, Home } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import { SearchBar } from './SearchBar';

// Next changes the entry key on push, reuses it on replace, and restores
// the destination key before beforeHistoryChange on a browser traversal.
// Mark only our own pushes. history.length can include unrelated sites.
function useInAppBack() {
	const { events } = useRouter();
	const [canGoBack, setCanGoBack] = useState(false);
	useEffect(() => {
		let from: string | undefined;
		let inherited = false;
		const before = () => {
			from = history.state?.key;
			inherited = history.state?.dmmBack === true;
		};
		const complete = () => {
			const entry = history.state;
			const pushed = Boolean(from && entry?.key && from !== entry.key);
			const back = pushed || inherited || entry?.dmmBack === true;
			if (back && !entry?.dmmBack && entry?.key) {
				history.replaceState({ ...entry, dmmBack: true }, '');
			}
			setCanGoBack(back);
			from = undefined;
			inherited = false;
		};
		setCanGoBack(history.state?.dmmBack === true);
		events.on('beforeHistoryChange', before);
		events.on('routeChangeComplete', complete);
		return () => {
			events.off('beforeHistoryChange', before);
			events.off('routeChangeComplete', complete);
		};
	}, [events]);
	return canGoBack;
}

export default function PageNavigation() {
	const router = useRouter();
	const canGoBack = useInAppBack();
	const nav = useRef<HTMLElement>(null);
	const path = router.pathname;
	const hidden =
		path === '/' ||
		path === '/start' ||
		path === '/_offline' ||
		path.startsWith('/auth/') ||
		path.startsWith('/x/') ||
		/\/(login|callback)$/.test(path);

	useEffect(() => {
		if (hidden) return;
		const shortcut = (event: KeyboardEvent) => {
			if (
				event.key !== '/' ||
				event.defaultPrevented ||
				event.isComposing ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				(event.target instanceof HTMLElement &&
					(event.target.isContentEditable ||
						event.target.closest('input, textarea, select, [role="textbox"]'))) ||
				document.querySelector('dialog[open], [aria-modal="true"]')
			)
				return;
			const input =
				path === '/search'
					? document.querySelector<HTMLInputElement>('#query')
					: nav.current?.querySelector('input');
			if (!input) return;
			event.preventDefault();
			input.focus();
		};
		document.addEventListener('keydown', shortcut);
		return () => document.removeEventListener('keydown', shortcut);
	}, [hidden, path]);

	if (hidden) return null;
	const button =
		'haptic-sm inline-flex h-11 shrink-0 items-center justify-center gap-1 rounded-lg border border-gray-600 bg-gray-800 px-3 text-sm text-gray-100 hover:bg-gray-700 focus-visible:outline-cyan-400';
	return (
		<nav ref={nav} aria-label="DMM" className="relative z-30 bg-gray-900 px-2">
			<div className="mx-auto flex min-h-14 max-w-3xl items-center gap-2">
				{canGoBack && (
					<button
						type="button"
						className={button}
						aria-label="Back"
						title="Back"
						onClick={() => router.back()}
					>
						<ArrowLeft size={18} />
						<span className="hidden sm:inline">Back</span>
					</button>
				)}
				<Link href="/" className={button} aria-label="Go Home" title="Go Home">
					<Home size={18} />
					<span className="hidden sm:inline">Home</span>
				</Link>
				{path !== '/search' && <SearchBar key={router.asPath} className="min-w-0 flex-1" />}
			</div>
		</nav>
	);
}
