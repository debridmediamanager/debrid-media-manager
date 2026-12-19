import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const currentUserMock = vi.fn();
const sponsorMock = vi.fn();

const { toastMock } = vi.hoisted(() => ({
	toastMock: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock('@/components/BrowseSection', () => ({
	__esModule: true,
	BrowseSection: () => <div data-testid="browse-section" />,
}));

vi.mock('@/components/InfoSection', () => ({
	__esModule: true,
	InfoSection: () => <div data-testid="info-section" />,
	CommunityLinks: () => <span data-testid="community-links" />,
}));

vi.mock('@/components/Logo', () => ({
	__esModule: true,
	Logo: () => <div data-testid="logo" />,
}));

vi.mock('@/components/MainActions', () => ({
	__esModule: true,
	MainActions: () => <div data-testid="main-actions" />,
}));

vi.mock('@/components/SearchBar', () => ({
	__esModule: true,
	SearchBar: () => <div data-testid="search-bar" />,
}));

vi.mock('@/components/ServiceCard', () => ({
	__esModule: true,
	ServiceCard: () => <div data-testid="service-card" />,
}));

vi.mock('@/components/TraktSection', () => ({
	__esModule: true,
	TraktSection: () => <div data-testid="trakt-section" />,
}));

vi.mock('@/components/ZurgBanner', () => ({
	__esModule: true,
	ZurgBanner: () => <div data-testid="zurg-banner" />,
}));

vi.mock('@/hooks/auth', () => ({
	__esModule: true,
	useCurrentUser: () => currentUserMock(),
	useDebridLogin: () => ({
		loginWithRealDebrid: vi.fn(),
		loginWithAllDebrid: vi.fn(),
		loginWithTorbox: vi.fn(),
		loginWithPremiumize: vi.fn(),
	}),
}));

vi.mock('@/hooks/castToken', () => ({
	__esModule: true,
	useCastToken: () => undefined,
}));

vi.mock('@/hooks/allDebridCastToken', () => ({
	__esModule: true,
	useAllDebridCastToken: () => undefined,
}));

vi.mock('@/hooks/torboxCastToken', () => ({
	__esModule: true,
	useTorBoxCastToken: () => undefined,
}));

vi.mock('@/hooks/useSponsor', () => ({
	__esModule: true,
	useSponsor: () => sponsorMock(),
	sponsorHeaders: () => ({}),
}));

vi.mock('@/utils/browseTerms', () => ({
	__esModule: true,
	getTerms: () => ['search-term'],
}));

vi.mock('@/utils/logout', () => ({
	__esModule: true,
	handleLogout: vi.fn(),
}));

vi.mock('@/utils/premiumCheck', () => ({
	__esModule: true,
	checkPremiumStatus: vi.fn().mockResolvedValue({ shouldLogout: false }),
}));

vi.mock('@/utils/toastOptions', () => ({
	toasterPosition: () => 'bottom-right',
	__esModule: true,
	genericToastOptions: {},
}));

vi.mock('@/utils/withAuth', () => ({
	__esModule: true,
	withAuth: (component: any) => component,
}));

vi.mock('lucide-react', () => ({
	__esModule: true,
	FileCode: () => <svg data-testid="file-code-icon" />,
	Settings: () => <svg data-testid="settings-icon" />,
}));

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
	__esModule: true,
	default: ({ href, children, ...rest }: any) => (
		<a href={typeof href === 'string' ? href : String(href)} {...rest}>
			{children}
		</a>
	),
}));

vi.mock('next/router', () => ({
	__esModule: true,
	useRouter: () => ({ push: vi.fn(), prefetch: vi.fn(), replace: vi.fn(), asPath: '/' }),
}));

vi.mock('react-hot-toast', () => ({
	__esModule: true,
	default: toastMock,
	toast: toastMock,
	Toaster: () => null,
}));

import IndexPage from '@/pages/index';

const settledFixture = {
	rdUser: { username: 'demo' },
	rdError: null,
	hasRDAuth: true,
	rdIsRefreshing: false,
	adUser: null,
	adError: null,
	hasADAuth: false,
	tbUser: null,
	tbError: null,
	hasTBAuth: false,
	pmUser: null,
	pmError: null,
	hasPMAuth: false,
	traktUser: null,
	traktError: null,
	hasTraktAuth: false,
	isLoading: false,
};

describe('IndexPage indexer entries', () => {
	beforeEach(() => {
		currentUserMock.mockReset();
		currentUserMock.mockReturnValue(settledFixture);
		sponsorMock.mockReset();
		// Sponsorship only decides whether the fold starts open, never which links exist.
		sponsorMock.mockReturnValue({ isSponsor: false });
		window.localStorage.clear();
	});

	// Both rows used to be hidden from non-sponsors, which meant the one page
	// that explains each feature and sells the sponsorship was reachable only by
	// people who had already sponsored. The endpoints check the DMM API key
	// server-side, so the links cost nothing and the setup pages carry the pitch.
	it('offers the way in to both indexer setup pages', () => {
		render(<IndexPage />);

		expect(screen.getByRole('link', { name: /Usenet Indexer/i })).toHaveAttribute(
			'href',
			'/newznab'
		);
		expect(screen.getByRole('link', { name: /Torrent Indexer/i })).toHaveAttribute(
			'href',
			'/torznab'
		);
	});

	// Visible is not the same as free: each row still has to say who it is for.
	it('says the indexers are a sponsor feature', () => {
		render(<IndexPage />);

		expect(screen.getByRole('link', { name: /Usenet Indexer/i })).toHaveTextContent(
			'for sponsors'
		);
		expect(screen.getByRole('link', { name: /Torrent Indexer/i })).toHaveTextContent(
			'for sponsors'
		);
	});

	it('keeps the entries next to the settings shortcut', () => {
		render(<IndexPage />);

		const settings = screen.getByRole('link', { name: /Settings/i });
		const indexer = screen.getByRole('link', { name: /Usenet Indexer/i });
		expect(settings).toHaveAttribute('href', '/settings');
		expect(
			settings.compareDocumentPosition(indexer) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		expect(indexer.closest('details')?.parentElement).toBe(settings.parentElement);
	});

	// Four always-open rows pushed the rest of the home page down for everyone, so
	// a non-sponsor sees them folded under one summary line, as a teaser.
	it('folds the sponsor features for a non-sponsor', () => {
		render(<IndexPage />);

		const disclosure = screen.getByText('Sponsor features').closest('details');
		expect(disclosure).not.toBeNull();
		expect(disclosure?.open).toBe(false);
		for (const name of [/Torrent Indexer/i, /Usenet Indexer/i, /Jellyfin/i, /Emby/i]) {
			expect(disclosure).toContainElement(screen.getByRole('link', { name }));
		}
	});

	// Sponsors could not find the wanted list behind the fold (Discord, 2026-11-02).
	it('opens the sponsor features for a sponsor', () => {
		sponsorMock.mockReturnValue({ isSponsor: true });
		render(<IndexPage />);

		expect(screen.getByText('Sponsor features').closest('details')?.open).toBe(true);
	});

	it('remembers the last open or closed choice over the default', () => {
		sponsorMock.mockReturnValue({ isSponsor: true });
		const { unmount } = render(<IndexPage />);
		fireEvent.click(screen.getByText('Sponsor features'));
		expect(screen.getByText('Sponsor features').closest('details')?.open).toBe(false);
		unmount();

		render(<IndexPage />);
		expect(screen.getByText('Sponsor features').closest('details')?.open).toBe(false);
	});

	it('gives each sponsor feature its own colour', () => {
		render(<IndexPage />);

		const borders = Array.from(
			screen.getByText('Sponsor features').closest('details')!.querySelectorAll('a')
		).map((link) => link.className.match(/border-[a-z]+-500/)?.[0]);
		expect(borders.every(Boolean)).toBe(true);
		expect(new Set(borders).size).toBe(borders.length);
	});

	// Indexers first, torrent before Usenet as everywhere else in DMM, then the
	// media server tools.
	it('lists the sponsor features indexers first, then server tools', () => {
		render(<IndexPage />);

		const hrefs = Array.from(
			screen.getByText('Sponsor features').closest('details')!.querySelectorAll('a')
		).map((link) => link.getAttribute('href'));
		expect(hrefs).toEqual([
			'/torznab',
			'/newznab',
			'/jellyfin',
			'/emby',
			'/books',
			'/wanted',
			'/mcp',
		]);
	});
});
