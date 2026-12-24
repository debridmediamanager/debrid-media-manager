import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GUEST_MODE_KEY } from './guestMode';
import { RD_REFRESH_WAIT_MS, withAuth } from './withAuth';

const mockPush = vi.fn();
const mockRouter = {
	pathname: '/test',
	asPath: '/test?param=value',
	isReady: true,
	push: mockPush,
};

const mockUseRealDebridAccessToken = vi.fn();
const mockUseAllDebridApiKey = vi.fn();

vi.mock('next/router', () => ({
	useRouter: () => mockRouter,
}));

vi.mock('@/hooks/auth', () => ({
	useRealDebridAccessToken: () => mockUseRealDebridAccessToken(),
	useAllDebridApiKey: () => mockUseAllDebridApiKey(),
}));

vi.mock('@/components/Logo', () => ({
	Logo: () => <div data-testid="logo">Logo</div>,
}));

describe('withAuth', () => {
	beforeEach(() => {
		localStorage.clear();
		vi.clearAllMocks();
		mockRouter.pathname = '/test';
		mockRouter.asPath = '/test?param=value';
		mockRouter.isReady = true;
	});

	it('renders wrapped component when authenticated with RD', async () => {
		mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
	});

	it('renders wrapped component when authenticated with AD', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue('ad-key');

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
	});

	it('renders wrapped component when authenticated with TB', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('tb:apiKey', 'tb-key');

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
	});

	// Offcloud's only credential is this key. Left out of the guard, an
	// Offcloud-only user is bounced to /start on every page, forever.
	it('renders wrapped component when authenticated with OC', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('oc:apiKey', 'oc-key');

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
		expect(mockPush).not.toHaveBeenCalledWith('/start');
	});

	// Debrid-Link has two credentials and either one is a complete login, so
	// both have to count here or a signed-in user is bounced forever.
	it('renders wrapped component when authenticated with a DL OAuth token', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('dl:accessToken', 'dl-test-token');

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
		expect(mockPush).not.toHaveBeenCalledWith('/start');
	});

	it('renders wrapped component when authenticated with a pasted DL token', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('dl:apiKey', 'dl-test-token');

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
		expect(mockPush).not.toHaveBeenCalledWith('/start');
	});

	it('renders wrapped component when authenticated with put.io', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('pt:accessToken', 'pt-test-token');

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
		expect(mockPush).not.toHaveBeenCalledWith('/start');
	});

	// gatekeeper's handoff lands on /settings with nothing stored yet; the page has
	// to render so the sponsor panel can take the key, or the fragment is lost.
	it('keeps the page for a key handed over in the fragment, with nothing stored', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.pathname = '/settings';
		window.history.replaceState(null, '', `/settings#apikey=${'a'.repeat(64)}`);

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);
		render(<WrappedComponent />);

		expect(await screen.findByTestId('test-component')).toBeInTheDocument();
		expect(mockPush).not.toHaveBeenCalled();
		window.history.replaceState(null, '', '/');
	});

	it('redirects to start route when not authenticated', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.pathname = '/some-page';

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(mockPush).toHaveBeenCalledWith('/start');
		});
	});

	// Search engines are never signed in. Redirecting / to /start left the one page meant for search
	// results pointing at a noindex page (Google: "chose different canonical", 2026-10-26).
	it('shows the logged-out view in place, with no redirect, when it has one', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.pathname = '/';
		mockRouter.asPath = '/';

		const Home = () => <div data-testid="home">Library</div>;
		const Start = () => <div data-testid="start">Login with Real Debrid</div>;
		const WrappedComponent = withAuth(Home, { loggedOutView: Start });

		render(<WrappedComponent />);

		await waitFor(() => expect(screen.getByTestId('start')).toBeInTheDocument());
		expect(screen.queryByTestId('home')).not.toBeInTheDocument();
		expect(mockPush).not.toHaveBeenCalled();
		expect(localStorage.getItem('dmm_return_url')).toBeNull();
	});

	it('shows the page itself, not the logged-out view, once signed in', async () => {
		mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.pathname = '/';

		const Home = () => <div data-testid="home">Library</div>;
		const Start = () => <div data-testid="start">Login</div>;
		const WrappedComponent = withAuth(Home, { loggedOutView: Start });

		render(<WrappedComponent />);

		await waitFor(() => expect(screen.getByTestId('home')).toBeInTheDocument());
		expect(screen.queryByTestId('start')).not.toBeInTheDocument();
	});

	it('stores return URL before redirecting to start', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.asPath = '/library?genre=action';
		mockRouter.pathname = '/library';

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(localStorage.getItem('dmm_return_url')).toBe('/library?genre=action');
		});
	});

	// A title page's asPath is its route's pattern until the router is ready, and the
	// sign-in then led to "/show/[imdbid]/[seasonNum]", which Next refuses to open.
	it('stores the address of a title page, not the pattern of its route', async () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.isReady = false;
		mockRouter.pathname = '/show/[imdbid]/[seasonNum]';
		mockRouter.asPath = '/show/[imdbid]/[seasonNum]';
		window.history.replaceState(null, '', '/show/tt0903747/1?tab=torrents');
		const WrappedComponent = withAuth(() => null);

		try {
			render(<WrappedComponent />);
			await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/start'));
			expect(localStorage.getItem('dmm_return_url')).toBe('/show/tt0903747/1?tab=torrents');
		} finally {
			window.history.replaceState(null, '', '/');
		}
	});

	it('keeps the return URL while the login is still being read', () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, true, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('dmm_return_url', '/show/tt0903747/1');
		const WrappedComponent = withAuth(() => null);

		render(<WrappedComponent />);
		expect(mockPush).not.toHaveBeenCalled();
		expect(localStorage.getItem('dmm_return_url')).toBe('/show/tt0903747/1');
	});

	it('drops a pattern stored before, rather than opening it', () => {
		mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('dmm_return_url', '/show/[imdbid]/[seasonNum]');
		const WrappedComponent = withAuth(() => null);

		render(<WrappedComponent />);
		expect(mockPush).not.toHaveBeenCalled();
		expect(localStorage.getItem('dmm_return_url')).toBeNull();
	});

	it('returns to a search with brackets in it', () => {
		mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('dmm_return_url', '/search?query=[SubsPlease]');
		const WrappedComponent = withAuth(() => null);

		render(<WrappedComponent />);
		expect(mockPush).toHaveBeenCalledWith('/search?query=[SubsPlease]');
	});

	it('asks for a login again once the renewal was refused and cleared it', async () => {
		for (const key of ['rd:refreshToken', 'rd:clientId', 'rd:clientSecret'])
			localStorage.setItem(key, 'x');
		mockUseRealDebridAccessToken.mockReturnValue([null, true, true]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		const WrappedComponent = withAuth(() => null);
		const { rerender } = render(<WrappedComponent />);
		expect(mockPush).not.toHaveBeenCalled();

		localStorage.clear();
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		rerender(<WrappedComponent />);
		await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/start'));
		expect(localStorage.getItem('dmm_return_url')).toBe('/test?param=value');
	});

	it('still knows the title when the renewal is refused after going there', async () => {
		for (const key of ['rd:refreshToken', 'rd:clientId', 'rd:clientSecret'])
			localStorage.setItem(key, 'x');
		localStorage.setItem('dmm_return_url', '/show/tt0903747/1');
		mockUseRealDebridAccessToken.mockReturnValue([null, true, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		const WrappedComponent = withAuth(() => null);
		const { rerender } = render(<WrappedComponent />);
		expect(mockPush).toHaveBeenCalledWith('/show/tt0903747/1');

		mockRouter.asPath = '/show/tt0903747/1';
		for (const key of ['rd:refreshToken', 'rd:clientId', 'rd:clientSecret'])
			localStorage.removeItem(key);
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		rerender(<WrappedComponent />);
		await waitFor(() => expect(mockPush).toHaveBeenLastCalledWith('/start'));
		expect(localStorage.getItem('dmm_return_url')).toBe('/show/tt0903747/1');
	});

	it('does not redirect when on start route', () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.pathname = '/start';

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		expect(mockPush).not.toHaveBeenCalled();
	});

	it('does not redirect when on login route', () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.pathname = '/realdebrid/login';

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		expect(mockPush).not.toHaveBeenCalled();
	});

	it('does not redirect when RD token is refreshing', () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, true]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		mockRouter.pathname = '/some-page';

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		expect(mockPush).not.toHaveBeenCalled();
	});

	it('shows the page once a renewal has run past its wait, rather than loading forever', () => {
		vi.useFakeTimers();
		try {
			mockUseRealDebridAccessToken.mockReturnValue([null, false, true]);
			mockUseAllDebridApiKey.mockReturnValue(null);
			localStorage.setItem('rd:refreshToken', 'refresh');
			localStorage.setItem('rd:clientId', 'client');
			localStorage.setItem('rd:clientSecret', 'secret');

			const TestComponent = () => <div data-testid="test-component">Test Content</div>;
			const WrappedComponent = withAuth(TestComponent);

			render(<WrappedComponent />);
			expect(screen.getByText(/Debrid Media Manager is loading/)).toBeInTheDocument();

			act(() => {
				vi.advanceTimersByTime(RD_REFRESH_WAIT_MS);
			});

			expect(screen.getByTestId('test-component')).toBeInTheDocument();
			expect(mockPush).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it('does not redirect when has refresh credentials', () => {
		mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);
		localStorage.setItem('rd:refreshToken', 'refresh');
		localStorage.setItem('rd:clientId', 'client');
		localStorage.setItem('rd:clientSecret', 'secret');
		mockRouter.pathname = '/some-page';

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		expect(mockPush).not.toHaveBeenCalled();
	});

	it('redirects to return URL when authenticated', async () => {
		localStorage.setItem('dmm_return_url', '/library?genre=action');
		mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(mockPush).toHaveBeenCalledWith('/library?genre=action');
		});
		expect(localStorage.getItem('dmm_return_url')).toBeNull();
	});

	it('does not redirect to start route as return URL', async () => {
		localStorage.setItem('dmm_return_url', '/start');
		mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
		expect(mockPush).not.toHaveBeenCalledWith('/start');
	});

	it('does not redirect to login route as return URL', async () => {
		localStorage.setItem('dmm_return_url', '/realdebrid/login');
		mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);

		const TestComponent = () => <div data-testid="test-component">Test Content</div>;
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent />);

		await waitFor(() => {
			expect(screen.getByTestId('test-component')).toBeInTheDocument();
		});
		expect(mockPush).not.toHaveBeenCalledWith('/realdebrid/login');
	});

	// Guest mode: a sponsor with a linked DMM key and no debrid account.
	describe('guest mode', () => {
		beforeEach(() => {
			mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
			mockUseAllDebridApiKey.mockReturnValue(null);
			localStorage.setItem(GUEST_MODE_KEY, 'true');
			localStorage.setItem('dmm:sponsorToken', '"token"');
		});

		// The old "Enter as Guest" button set the flag with nothing behind it.
		it('sends a flag with no DMM key or Easynews login to /start', async () => {
			localStorage.removeItem('dmm:sponsorToken');
			mockRouter.pathname = '/settings';

			const WrappedComponent = withAuth(() => <div data-testid="test-component" />);
			render(<WrappedComponent />);

			await waitFor(() => {
				expect(mockPush).toHaveBeenCalledWith('/start');
			});
		});

		it('lets a guest open a page without bouncing to /start', async () => {
			mockRouter.pathname = '/settings';

			const TestComponent = () => <div data-testid="test-component">Test Content</div>;
			const WrappedComponent = withAuth(TestComponent);

			render(<WrappedComponent />);

			await waitFor(() => {
				expect(screen.getByTestId('test-component')).toBeInTheDocument();
			});
			expect(mockPush).not.toHaveBeenCalledWith('/start');
		});

		it('keeps a guest out of a page that needs a provider account', async () => {
			mockRouter.pathname = '/library';
			mockRouter.asPath = '/library';

			const TestComponent = () => <div data-testid="test-component">Test Content</div>;
			const WrappedComponent = withAuth(TestComponent, { allowGuest: false });

			render(<WrappedComponent />);

			await waitFor(() => {
				expect(mockPush).toHaveBeenCalledWith('/');
			});
			expect(screen.queryByTestId('test-component')).toBeNull();
		});

		// /start does not know about guest mode, so it would sit there offering
		// a login the guest already declined - and the return URL stored on that
		// path sends them straight back to the blocked page on the next render.
		it('sends a blocked guest home rather than to /start with a return URL', async () => {
			mockRouter.pathname = '/library';
			mockRouter.asPath = '/library?genre=action';

			const TestComponent = () => <div data-testid="test-component">Test Content</div>;
			const WrappedComponent = withAuth(TestComponent, { allowGuest: false });

			render(<WrappedComponent />);

			await waitFor(() => {
				expect(mockPush).toHaveBeenCalledWith('/');
			});
			expect(mockPush).not.toHaveBeenCalledWith('/start');
			expect(localStorage.getItem('dmm_return_url')).toBeNull();
		});

		// A guest who signs in is no longer a guest. Left set, the flag outlives
		// its reason and keeps hiding the library from an account that has one.
		it('drops the flag once a real credential appears', async () => {
			mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
			mockRouter.pathname = '/library';

			const TestComponent = () => <div data-testid="test-component">Test Content</div>;
			const WrappedComponent = withAuth(TestComponent, { allowGuest: false });

			render(<WrappedComponent />);

			await waitFor(() => {
				expect(screen.getByTestId('test-component')).toBeInTheDocument();
			});
			expect(localStorage.getItem(GUEST_MODE_KEY)).toBeNull();
			expect(mockPush).not.toHaveBeenCalledWith('/');
		});

		it('leaves a signed-out non-guest heading for /start as before', async () => {
			localStorage.removeItem(GUEST_MODE_KEY);
			mockRouter.pathname = '/settings';

			const TestComponent = () => <div data-testid="test-component">Test Content</div>;
			const WrappedComponent = withAuth(TestComponent);

			render(<WrappedComponent />);

			await waitFor(() => {
				expect(mockPush).toHaveBeenCalledWith('/start');
			});
		});
	});

	// An Easynews login is no debrid account, but it is a sign-in: Settings, the
	// title pages and DMM Cast for Easynews work with it, so it must not bounce to
	// /start. The library still needs a debrid account. Found on a fresh phone
	// browser (2026-11-07): /settings?redirect=/kodi?code=… landed on /start.
	describe('signed in to Easynews only', () => {
		beforeEach(() => {
			mockUseRealDebridAccessToken.mockReturnValue([null, false, false]);
			mockUseAllDebridApiKey.mockReturnValue(null);
			localStorage.setItem('en:account', JSON.stringify({ username: 'u', password: 'p' }));
		});

		it.each(['/settings', '/stremio-easynews', '/movie/[imdbid]'])(
			'keeps %s instead of sending it to /start',
			async (pathname) => {
				mockRouter.pathname = pathname;
				const TestComponent = () => <div data-testid="test-component">Test Content</div>;
				const WrappedComponent = withAuth(TestComponent);
				render(<WrappedComponent />);
				await waitFor(() => {
					expect(screen.getByTestId('test-component')).toBeInTheDocument();
				});
				expect(mockPush).not.toHaveBeenCalledWith('/start');
			}
		);

		it('still keeps it out of the library, sending it home', async () => {
			mockRouter.pathname = '/library';
			mockRouter.asPath = '/library';
			const TestComponent = () => <div data-testid="test-component">Test Content</div>;
			const WrappedComponent = withAuth(TestComponent, { allowGuest: false });
			render(<WrappedComponent />);
			await waitFor(() => {
				expect(mockPush).toHaveBeenCalledWith('/');
			});
			expect(screen.queryByTestId('test-component')).toBeNull();
		});
	});

	it('passes props to wrapped component', async () => {
		mockUseRealDebridAccessToken.mockReturnValue(['rd-token', false, false]);
		mockUseAllDebridApiKey.mockReturnValue(null);

		interface TestProps {
			testProp: string;
		}
		const TestComponent = ({ testProp }: TestProps) => (
			<div data-testid="test-component">{testProp}</div>
		);
		const WrappedComponent = withAuth(TestComponent);

		render(<WrappedComponent testProp="test value" />);

		await waitFor(() => {
			expect(screen.getByText('test value')).toBeInTheDocument();
		});
	});
});
