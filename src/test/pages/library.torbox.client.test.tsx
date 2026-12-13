import evicted from '@/test/fixtures/torbox/createtorrent-not-cached-404-2026-12-12.json';
import queued from '@/test/fixtures/torbox/createtorrent-queued-zurg-228.json';
import { type UserTorrent } from '@/torrent/userTorrent';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mockRouter = {
	pathname: '/library',
	asPath: '/library',
	query: {} as Record<string, string | string[]>,
	push: vi.fn(),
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

const mockModalFire = vi.fn();

vi.mock('@/components/modals/modal', () => ({
	default: {
		fire: (...args: unknown[]) => mockModalFire(...args),
		DismissReason: { cancel: 'cancel' },
	},
}));
// A restore to RD is spaced a minute per add; do not wait the gaps out
vi.mock('@/utils/delay', () => ({ delay: vi.fn(async () => {}) }));

vi.mock('@/services/torbox', async (orig) => ({
	...(await orig<typeof import('@/services/torbox')>()),
	__esModule: true,
	checkCachedStatus: vi.fn(),
	createTorrent: vi.fn(),
	getTorrentList: vi.fn(),
	controlTorrent: vi.fn(),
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

import LibraryPage from '@/pages/library';

import { checkCachedStatus, createTorrent, getTorrentList } from '@/services/torbox';
import tb from '@/test/fixtures/torbox/cache-only-2026-12-12.json';
import { cleanup } from '@testing-library/react';

const check = vi.mocked(checkCachedStatus),
	create = vi.mocked(createTorrent);
const hash = tb.listing.hash;
beforeEach(() => {
	vi.clearAllMocks();
	mockRouter.query = {};
	mockCredentials.rd = mockCredentials.ad = null;
	mockCredentials.tb = 'test-tb';
	localStorage.setItem('tb:apiKey', 'test-tb');
	localStorage.setItem('settings:tbCacheOnly', 'true');
	check.mockResolvedValue(tb.hit as any);
	create.mockResolvedValue(tb.create as any);
	vi.mocked(getTorrentList).mockResolvedValue({ data: tb.listing, success: true } as any);
});
afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
});
async function restore(h = hash, cachedOnly = true) {
	mockModalFire.mockImplementation(async (opts: any) => {
		document.body.insertAdjacentHTML(
			'beforeend',
			'<div id="testModal">' + opts.html + '</div>'
		);
		const input = document.getElementById('restoreFile') as HTMLInputElement;
		const backup = [{ hash: h, filename: tb.listing.name }];
		Object.defineProperty(input, 'files', {
			value: [new File([JSON.stringify(backup)], 'backup.json')],
		});
		expect(document.getElementById('tb-cached-only')).toBeChecked();
		if (!cachedOnly)
			(document.getElementById('tb-cached-only') as HTMLInputElement).checked = false;
		const value = await opts.preConfirm();
		document.getElementById('testModal')?.remove();
		return { isConfirmed: true, value };
	});
	render(<LibraryPage />);
	await act(async () => {
		fireEvent.click(await screen.findByRole('button', { name: /TB Restore/ }));
	});
	await waitFor(() => expect(mockToast.promise).toHaveBeenCalled());
	const [promise, strings] = mockToast.promise.mock.calls[0];
	const result = await promise;
	vi.useFakeTimers();
	expect(strings.success(result)).toContain('Restored ' + result.success);
	vi.useRealTimers();

	return result;
}
it('guards the final create with the restore checkbox selected', async () => {
	await restore();
	expect(create).toHaveBeenCalledTimes(1);
	expect(create.mock.calls[0][1].add_only_if_cached).toBe(true);
});
it('matches a capitalized backup hash to the lowercase provider hit', async () => {
	const result = await restore(hash.toUpperCase());
	expect(check).toHaveBeenCalled();
	expect(result.success).toBe(1);
});
it('counts skipped rows during restore', async () => {
	check.mockResolvedValue(tb.miss as any);
	const result = await restore();
	expect(create).not.toHaveBeenCalled();
	expect(result.notCached).toBe(1);
});
it('accounts for rows left unchecked after a failed lookup', async () => {
	check.mockRejectedValue(new Error('simulated connection failure'));
	const result = await restore();
	expect(check).toHaveBeenCalled();
	expect(create).not.toHaveBeenCalled();
	expect(result.error).toBe(1);
});
it('honours cache-only when opening Library with an addMagnet query', async () => {
	check.mockResolvedValue(tb.miss as any);
	mockRouter.query = { addMagnet: hash };
	render(<LibraryPage />);
	await waitFor(() =>
		expect(check.mock.calls.length + create.mock.calls.length).toBeGreaterThan(0)
	);

	expect(create).not.toHaveBeenCalled();
});
it('honours cache-only for hashes pasted in TB Add', async () => {
	check.mockResolvedValue(tb.miss as any);
	mockModalFire.mockResolvedValue({
		value: {
			torrentInputs: [{ kind: 'hash', hash, source: hash }],
			torrentFiles: [],
			webDownloadLinks: [],
		},
	});
	render(<LibraryPage />);
	await act(async () => {
		fireEvent.click(await screen.findByRole('button', { name: /TB\s+Add/ }));
	});
	await waitFor(() =>
		expect(check.mock.calls.length + create.mock.calls.length).toBeGreaterThan(0)
	);

	expect(create).not.toHaveBeenCalled();
});
it('positive control for a cached restore', async () => {
	const result = await restore();
	expect(create).toHaveBeenCalledTimes(1);
	expect(result.success).toBe(1);
});

it('keeps unrestricted magnet metadata when cache-only is off', async () => {
	localStorage.setItem('settings:tbCacheOnly', 'false');
	const source = 'magnet:?xt=urn:btih:' + hash + '&dn=Test';
	mockRouter.query = { addMagnet: source };
	render(<LibraryPage />);
	await waitFor(() => expect(create).toHaveBeenCalledWith('test-tb', { magnet: source }));
	expect(check).not.toHaveBeenCalled();
});
it('respects an explicitly unchecked restore even on a miss', async () => {
	check.mockResolvedValue(tb.miss as any);
	const result = await restore(hash, false);
	expect(create).toHaveBeenCalledWith('test-tb', { magnet: 'magnet:?xt=urn:btih:' + hash });
	expect(result.success).toBe(1);
});
it('sends the final cache-only guard for uploaded torrent files', async () => {
	const file = new File(['fixture'], 'sample.torrent');
	mockModalFire.mockResolvedValue({
		value: { torrentInputs: [], torrentFiles: [file], webDownloadLinks: [] },
	});
	render(<LibraryPage />);
	fireEvent.click(await screen.findByRole('button', { name: /TB\s+Add/ }));
	await waitFor(() =>
		expect(create).toHaveBeenCalledWith(
			'test-tb',
			expect.objectContaining({ file, add_only_if_cached: true })
		)
	);
});
it('keeps the successful batch when another lookup fails', async () => {
	const files = [
		{ hash, filename: tb.listing.name },
		...Array.from({ length: 100 }, (_, i) => ({
			hash: (i + 1).toString(16).padStart(40, '0'),
			filename: 'sample',
		})),
	];
	mockModalFire.mockResolvedValue({ isConfirmed: true, value: { files, cachedOnly: true } });
	check.mockResolvedValueOnce(tb.hit as any).mockRejectedValueOnce(new Error('offline'));
	render(<LibraryPage />);
	fireEvent.click(await screen.findByRole('button', { name: /TB Restore/ }));
	await waitFor(() => expect(mockToast.promise).toHaveBeenCalled());
	expect(await mockToast.promise.mock.calls[0][0]).toMatchObject({
		success: 1,
		notCached: 99,
		error: 1,
	});
	expect(create).toHaveBeenCalledTimes(1);
	expect(check).toHaveBeenCalledTimes(2);
});

it('reports eviction after the batch check as skipped and never falls back', async () => {
	create.mockRejectedValue({ response: { data: evicted.body, status: evicted.status } });
	expect(await restore()).toMatchObject({ success: 0, notCached: 1, error: 0 });
	expect(create).toHaveBeenCalledTimes(1);
	expect(create.mock.calls[0][1].add_only_if_cached).toBe(true);
});
it('does not report a queued torrent as restored', async () => {
	create.mockResolvedValue(queued as any);
	expect(await restore()).toMatchObject({ success: 0, queued: 1, error: 0 });
	expect(getTorrentList).not.toHaveBeenCalled();
});
