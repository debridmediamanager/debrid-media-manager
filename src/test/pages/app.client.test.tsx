import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type RouteHandler = (url: string) => void;

const mockRouter = {
	pathname: '/',
	asPath: '/',
	events: {
		on: vi.fn<(event: string, handler: RouteHandler) => void>(),
		off: vi.fn<(event: string, handler: RouteHandler) => void>(),
	},
	push: vi.fn(),
	back: vi.fn(),
	replace: vi.fn(),
	reload: vi.fn(),
};

let routeChangeHandlers: Record<string, RouteHandler[]> = {
	routeChangeStart: [],
	routeChangeComplete: [],
};

const resetRouterState = () => {
	routeChangeHandlers = { routeChangeStart: [], routeChangeComplete: [] };
	mockRouter.events = {
		on: vi.fn((event: string, handler: RouteHandler) => {
			(routeChangeHandlers[event] ||= []).push(handler);
		}),
		off: vi.fn((event: string, handler: RouteHandler) => {
			const handlers = routeChangeHandlers[event];
			if (!handlers) return;
			const idx = handlers.indexOf(handler);
			if (idx >= 0) handlers.splice(idx, 1);
		}),
	};
	mockRouter.push = vi.fn();
	mockRouter.replace = vi.fn();
	mockRouter.reload = vi.fn();
	mockRouter.pathname = '/';
	mockRouter.asPath = '/';
};

vi.mock('next/router', () => ({
	__esModule: true,
	useRouter: () => mockRouter,
}));

vi.mock('@/components/FloatingLibraryIndicator', () => ({
	__esModule: true,
	default: () => <div data-testid="floating-indicator" />,
}));

vi.mock('@/components/modals/ModalContext', () => ({
	__esModule: true,
	ModalProvider: ({ children }: { children: React.ReactNode }) => (
		<div data-testid="modal-provider">{children}</div>
	),
}));

vi.mock('@/contexts/LibraryCacheContext', () => ({
	__esModule: true,
	LibraryCacheProvider: ({ children }: { children: React.ReactNode }) => (
		<div data-testid="library-provider">{children}</div>
	),
}));

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import App from '@/pages/_app';

const renderApp = (Component: any) =>
	render(<App Component={Component} pageProps={{}} router={mockRouter as any} />);

describe('App', () => {
	beforeEach(() => {
		resetRouterState();
		sessionStorage.clear();
		vi.useRealTimers();
	});

	it.each([
		'/movie/[imdbid]',
		'/show/[imdbid]/[seasonNum]',
		'/calendar',
		'/hashlist',
		'/hashlists',
		'/trakt/mylists',
		'/library',
		'/stremio-torbox',
	])('offers one search box and a home fallback on %s', (path) => {
		mockRouter.pathname = path;
		mockRouter.asPath = '/entry';
		renderApp(() => null);
		expect(screen.getByRole('link', { name: 'Go Home' })).toHaveAttribute('href', '/');
		expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
		const input = screen.getByRole('textbox', { name: 'Search movies and shows' });
		fireEvent.keyDown(document, { key: '/' });
		expect(input).toHaveFocus();
		fireEvent.change(input, { target: { value: 'Salt & Pepper' } });
		fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		expect(mockRouter.push).toHaveBeenCalledWith('/search?query=Salt%20%26%20Pepper');
	});

	it.each(['/', '/start', '/auth/simkl', '/trakt/callback', '/torbox/login', '/sponsor/login'])(
		'keeps the shared header off %s',
		(path) => {
			mockRouter.pathname = path;
			renderApp(() => null);
			expect(screen.queryByRole('navigation', { name: 'DMM' })).toBeNull();
		}
	);

	it('offers Back after an in-app push and never steals slash from another input', () => {
		mockRouter.pathname = '/calendar';
		const original = window.history.state;
		window.history.replaceState({ key: 'calendar' }, '');
		try {
			renderApp(() => <input aria-label="Filter" />);
			const filter = screen.getByLabelText('Filter');
			filter.focus();
			fireEvent.keyDown(filter, { key: '/' });
			expect(filter).toHaveFocus();
			const navigate = (key: string) => {
				act(() => {
					for (const fn of routeChangeHandlers.beforeHistoryChange ?? [])
						fn('/movie/tt123');
					window.history.replaceState({ key }, '');
					for (const fn of routeChangeHandlers.routeChangeComplete) fn('/movie/tt123');
				});
			};
			navigate('calendar');
			expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
			navigate('movie');
			fireEvent.click(screen.getByRole('button', { name: 'Back' }));
			expect(mockRouter.back).toHaveBeenCalledOnce();
		} finally {
			window.history.replaceState(original, '');
		}
	});

	it('wraps non-auth routes with the library provider and indicator', () => {
		const Page = () => <div>Dashboard</div>;
		renderApp(Page);

		expect(screen.getByTestId('library-provider')).toBeInTheDocument();
		expect(screen.getByTestId('floating-indicator')).toBeInTheDocument();
		expect(mockRouter.events.on).toHaveBeenCalledWith('routeChangeStart', expect.any(Function));
		expect(mockRouter.events.on).toHaveBeenCalledWith(
			'routeChangeComplete',
			expect.any(Function)
		);
	});

	// Fizzy #587: without this flag the inline boot guard would offer a reload on a healthy load.
	it('marks the app hydrated after mount and clears the boot guard', () => {
		sessionStorage.setItem('dmm:chunkReload', '1');
		const fallback = document.createElement('div');
		fallback.id = 'dmm-boot-fallback';
		document.body.appendChild(fallback);

		renderApp(() => <div>Home</div>);

		expect((window as any).__dmmHydrated).toBe(true);
		expect(sessionStorage.getItem('dmm:chunkReload')).toBeNull();
		expect(document.getElementById('dmm-boot-fallback')).toBeNull();
	});

	it('disables the library provider for auth routes and flagged components', () => {
		const Page = () => <div>Auth</div>;
		(Page as any).disableLibraryProvider = true;
		mockRouter.pathname = '/start';
		renderApp(Page);

		expect(screen.queryByTestId('library-provider')).toBeNull();
		expect(screen.queryByTestId('floating-indicator')).toBeNull();
	});

	it('stores scroll position on route changes and restores saved positions', async () => {
		vi.useFakeTimers();
		const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
		Object.defineProperty(window, 'scrollY', { value: 42, writable: true });
		const Page = () => <div>Library</div>;
		sessionStorage.setItem('scrollPos_/library', '150');
		mockRouter.pathname = '/library';
		mockRouter.asPath = '/library';

		renderApp(Page);

		expect(routeChangeHandlers.routeChangeStart).toHaveLength(1);
		routeChangeHandlers.routeChangeStart[0]('/browse');
		expect(sessionStorage.getItem('scrollPos_/library')).toBe('42');

		vi.advanceTimersByTime(1000);
		expect(scrollToSpy).toHaveBeenCalled();

		scrollToSpy.mockRestore();
		vi.useRealTimers();
	});
});
