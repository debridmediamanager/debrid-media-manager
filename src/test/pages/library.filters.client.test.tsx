import library from '@/test/fixtures/torbox/mylist-library-2026-12-24.json';
import { type UserTorrent } from '@/torrent/userTorrent';
import { convertToTbUserTorrent } from '@/utils/fetchTorrents';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mockRouter = {
	pathname: '/library',
	asPath: '/library',
	query: {} as Record<string, string | string[]>,
	push: vi.fn(),
	isReady: true,
	replace: vi.fn().mockResolvedValue(true),
	events: {
		on: vi.fn(),
		off: vi.fn(),
	},
};

vi.mock('next/router', () => ({
	__esModule: true,
	useRouter: () => mockRouter,
}));

vi.mock('next/config', () => ({
	default: () => ({
		publicRuntimeConfig: {
			traktClientId: 'test-trakt-client-id',
		},
	}),
}));

const mockAddTorrent = vi.fn();
const mockRefreshLibrary = vi.fn();
const mockLibraryCache = {
	libraryItems: [] as UserTorrent[],
	isLoading: false,
	isFetching: false,
	refreshLibrary: mockRefreshLibrary,
	setLibraryItems: vi.fn(),
	addTorrent: mockAddTorrent,
	removeTorrent: vi.fn(),
	removeTorrents: vi.fn(),
	updateTorrent: vi.fn(),
	error: null,
	lastFetchTime: null,
};

vi.mock('@/contexts/LibraryCacheContext', () => ({
	__esModule: true,
	useLibraryCache: () => mockLibraryCache,
}));

const mockCredentials = vi.hoisted(
	(): {
		rd: string | null;
		ad: string | null;
		tb: string | null;
		pm: string | null;
		pt: string | null;
	} => ({
		rd: 'test-rd-key',
		ad: 'test-ad-key',
		tb: 'test-tb-key',
		pm: null,
		pt: null,
	})
);

vi.mock('@/hooks/auth', () => ({
	__esModule: true,
	useRealDebridAccessToken: () => [mockCredentials.rd],
	useAllDebridApiKey: () => mockCredentials.ad,
	useTorBoxAccessToken: () => mockCredentials.tb,
	usePremiumizeCredential: () => mockCredentials.pm,
	useOffcloudApiKey: () => null,
	useDebridLinkCredential: () => null,
	usePutioAccessToken: () => mockCredentials.pt,
}));

vi.mock('@/hooks/useRelativeTimeLabel', () => ({
	__esModule: true,
	useRelativeTimeLabel: () => 'Just now',
}));

const mockToast = vi.hoisted(() =>
	Object.assign(vi.fn(), {
		success: vi.fn(),
		error: vi.fn(),
		loading: vi.fn(),
		dismiss: vi.fn(),
		promise: vi.fn(),
	})
);

vi.mock('react-hot-toast', () => ({
	__esModule: true,
	default: mockToast,
	toast: mockToast,
	Toaster: () => null,
}));

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
	__esModule: true,
	default: ({ children, href }: { children: React.ReactNode; href: string }) => (
		<a href={href}>{children}</a>
	),
}));

// The row's title icon stands in for the row: how often it is drawn is how often the row is
const drawn = vi.hoisted(() => ({ rows: 0 }));
vi.mock('@/utils/torBoxStatus', () => ({
	getTorBoxStatusText: (status: string) => {
		drawn.rows++;
		return status;
	},
}));

// The query the list still shows while it catches up with the box
const lag = vi.hoisted(() => ({ query: null as string | null }));
vi.mock('react', async (original) => {
	const actual = await original<typeof import('react')>();
	return { ...actual, useDeferredValue: (value: unknown) => lag.query ?? value };
});

import LibraryPage from '@/pages/library';

const base = library.data.map((t) => convertToTbUserTorrent(t as any));
const onePiece = base.find((t) => t.filename.startsWith('[HorribleSubs] One Piece   811'))!;

/** The page after the router has moved to `query`, as next/router re-renders it. */
const at = (query: Record<string, string>) => {
	mockRouter.query = query;
	return <LibraryPage />;
};
const shows = ({ filename }: UserTorrent) =>
	[...document.querySelectorAll('tbody td[title]')].some(
		(cell) => cell.getAttribute('title') === filename
	);
const rowCount = () => document.querySelectorAll('tbody tr').length;
const type = (value: string) =>
	act(async () => {
		fireEvent.change(document.getElementById('query')!, { target: { value } });
	});

beforeEach(() => {
	vi.clearAllMocks();
	mockCredentials.rd = mockCredentials.ad = null;
	localStorage.setItem('tb:apiKey', 'test-tb');
	mockLibraryCache.libraryItems = base;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_url: string, init: { body: string }) => ({
			ok: true,
			status: 200,
			json: async () => ({
				results: JSON.parse(init.body).items.map(({ hash }: { hash: string }) =>
					hash === onePiece.hash
						? { imdbId: 'tt0388629', title: 'One Piece', year: 1999, kind: 'tv' }
						: null
				),
			}),
		}))
	);
});
afterEach(() => {
	cleanup();
	lag.query = null;
	vi.unstubAllGlobals();
	localStorage.clear();
});

it('moves an identified episode from Movies to TV shows and finds it by its shown title', async () => {
	const { rerender } = render(at({ page: '1', mediaType: 'movie' }));
	await waitFor(() => expect(fetch).toHaveBeenCalled());
	await waitFor(() => expect(shows(onePiece)).toBe(false));

	rerender(at({ page: '1', mediaType: 'tv' }));
	expect(shows(onePiece)).toBe(true);

	rerender(at({ page: '1' }));
	await type('one piece 1999');
	expect(rowCount()).toBe(1);
	expect(shows(onePiece)).toBe(true);
});

const many = Array.from({ length: 250 }, (_, i) => ({
	...base[0],
	id: `tb:${i}`,
	hash: i.toString(16).padStart(40, '0'),
	filename: `Show.S01E${i}.mkv`,
	title: `Show ${i}`,
}));

// Searching from page 2 shows page 1 but leaves ?page=2 in the URL, so pushing page 2
// changed nothing and Next did nothing.
it('turns to page 2 of a search that was typed on page 2', async () => {
	mockLibraryCache.libraryItems = many;
	render(at({ page: '2' }));
	await type('show');
	expect(screen.getByText('1/3')).toBeInTheDocument();

	fireEvent.click(screen.getByLabelText('Next page'));
	expect(screen.getByText('2/3')).toBeInTheDocument();
	fireEvent.click(screen.getByLabelText('Previous page'));
	expect(screen.getByText('1/3')).toBeInTheDocument();
});

it('does not draw rows again that a keystroke leaves on screen', async () => {
	mockLibraryCache.libraryItems = many;
	render(at({ page: '1' }));
	await waitFor(() => expect(fetch).toHaveBeenCalled());
	await act(async () => {});
	drawn.rows = 0;

	await type('s');
	await type('sh');

	expect(rowCount()).toBe(100);
	expect(drawn.rows).toBe(0);
});

// Delete List a moment after typing would have taken the rows of the search before.
it('acts on the shown list only once it is the list that was searched for', async () => {
	mockLibraryCache.libraryItems = many;
	const { rerender } = render(at({ page: '1' }));
	lag.query = '';
	await type('nothing has this name');
	fireEvent.click(screen.getByText('Select Shown'));
	expect(document.querySelectorAll('tbody tr')).toHaveLength(100);
	expect(screen.queryByText(/\(100\)/)).toBeNull();

	await type('');
	lag.query = null;
	rerender(at({ page: '1' }));
	fireEvent.click(screen.getByText('Select Shown'));
	expect(screen.getAllByText(/\(100\)/).length).toBeGreaterThan(0);
});
