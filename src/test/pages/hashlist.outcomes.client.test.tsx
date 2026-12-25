import { ModalProvider } from '@/components/modals/ModalContext';
import list from '@/test/fixtures/hashlist/fe6e0436-b0c4-4163-9fbd-86a25a274396.json';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

// Naming rows is its own concern (libraryIdentify.test.ts); here it never answers.
const identify = vi.hoisted(() => ({ named: {} as Record<string, unknown> }));
vi.mock('@/utils/libraryIdentify', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/libraryIdentify')>()),
	identifyLibrary: vi.fn(async (_rows: unknown, onFound: (found: unknown) => void) => {
		if (Object.keys(identify.named).length) onFound(identify.named);
	}),
}));

vi.mock('next/router', () => ({
	useRouter: vi.fn(() => ({
		push: vi.fn(),
		replace: vi.fn(),
		query: mode.query,
		pathname: '/hashlist',
		asPath: '/hashlist',
		events: { on: vi.fn(), off: vi.fn() },
	})),
}));

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
	__esModule: true,
	default: ({
		children,
		href,
		className,
	}: {
		children: ReactNode;
		href: string;
		className?: string;
	}) => (
		<a href={href} className={className}>
			{children}
		</a>
	),
}));

vi.mock('@/hooks/auth', () => ({
	useRealDebridAccessToken: vi.fn(() => [null, false, false]),
	useAllDebridApiKey: vi.fn(() => (mode.service === 'AD' ? 'test-ad' : null)),
	useTorBoxAccessToken: vi.fn(() => (mode.service === 'TB' ? 'test-tb' : null)),
	usePremiumizeCredential: vi.fn(() => (mode.service === 'PM' ? 'test-pm' : null)),
	useOffcloudApiKey: vi.fn(() => (mode.service === 'OC' ? 'test-oc' : null)),
	useDebridLinkCredential: vi.fn(() => null),
	usePutioAccessToken: vi.fn(() => null),
}));

vi.mock('@/contexts/LibraryCacheContext', () => ({
	useLibraryCache: vi.fn(() => ({
		addTorrent: vi.fn(),
		removeTorrent: mode.cacheRemove,
	})),
}));

vi.mock('@/torrent/db', () => ({
	__esModule: true,
	default: vi.fn().mockImplementation(function () {
		return {
			initializeDB: vi.fn().mockResolvedValue(undefined),
			all: mode.localRows,
			hashes: vi.fn().mockResolvedValue(new Set()),
			addAll: vi.fn().mockResolvedValue(undefined),
			getAllByHash: mode.localRows,
			deleteByHash: mode.localDelete,
			deleteById: mode.localDelete,
		};
	}),
}));

vi.mock('lz-string', () => ({
	__esModule: true,
	default: {
		decompressFromEncodedURIComponent: vi.fn(() =>
			JSON.stringify({ ...list, torrents: mode.rows })
		),
	},
}));

vi.mock('react-hot-toast', () => {
	const toast = Object.assign(vi.fn(), {
		promise: async (p: Promise<number>, msg: any) => {
			try {
				mode.notice = msg.success(await p);
			} catch (e) {
				mode.notice = msg.error;
			}
		},
		error: vi.fn(),
		success: vi.fn(),
		loading: vi.fn(),
		custom: vi.fn(),
		dismiss: vi.fn(),
	});
	return { default: toast, toast, Toaster: () => null };
});

vi.mock('@/utils/takedownClient', () => ({
	fetchBlockedHashes: vi.fn().mockResolvedValue(new Set()),
}));

vi.mock('@/utils/token', () => ({
	generateTokenAndHash: vi.fn().mockResolvedValue(['problem', 'solution']),
}));

import ad from '@/test/fixtures/allDebridRestore/upload-ready-and-not-2026-11-04.json';
import tb from '@/test/fixtures/torbox/cache-only-2026-12-12.json';
import denied from '@/test/fixtures/torbox/createtorrent-plan-restricted-2026-09-23.json';
import queued from '@/test/fixtures/torbox/createtorrent-queued-zurg-228.json';
import { cleanup } from '@testing-library/react';
import { toast } from 'react-hot-toast';
import { afterEach } from 'vitest';
const mode = vi.hoisted(() => ({
	service: 'TB',
	query: {} as Record<string, string>,
	rows: [] as any[],
	notice: '',
	check: vi.fn(),
	create: vi.fn(),
	upload: vi.fn(),
	remove: vi.fn(),
	localRows: vi.fn(),
	localDelete: vi.fn(),
	cacheRemove: vi.fn(),
	rejectTransfer: vi.fn(),
}));
vi.mock('@/services/torbox', async (orig) => ({
	...(await orig<typeof import('@/services/torbox')>()),
	checkCachedStatus: mode.check,
	createTorrent: mode.create,
	deleteTorrent: mode.remove,
	getTorrentList: vi.fn(),
}));
vi.mock('@/services/allDebrid', async (orig) => ({
	...(await orig<typeof import('@/services/allDebrid')>()),
	uploadMagnet: mode.upload,
	deleteMagnetAd: mode.remove,
}));
vi.mock('@/utils/instantChecks', async (orig) => ({
	...(await orig<typeof import('@/utils/instantChecks')>()),
	checkPlayableAvailabilityAd: vi.fn().mockResolvedValue(0),
}));
const row = { filename: tb.listing.name, hash: tb.listing.hash, bytes: tb.listing.size };
beforeEach(() => {
	vi.clearAllMocks();
	mode.notice = '';
	mode.localRows.mockResolvedValue([]);
	mode.service = 'TB';
	mode.query = {};
	mode.rows = [row];
	Object.defineProperty(window, 'location', {
		writable: true,
		value: { hash: '#list', reload: vi.fn() },
	});
	localStorage.setItem('tb:apiKey', 'test-tb');
	mode.check.mockResolvedValue(tb.hit);
	mode.create.mockResolvedValue(queued);
});
afterEach(() => {
	cleanup();
	localStorage.clear();
});
async function open() {
	const Page = (await import('@/pages/hashlist')).default;
	render(
		<ModalProvider>
			<Page />
		</ModalProvider>
	);
	const showAll = await screen.findByText('Show All');
	await waitFor(() => expect(mode.notice).not.toBe(''));
	return showAll;
}
it('preserves a shared list transfer after an offline TorBox removal', async () => {
	mode.localRows.mockResolvedValue([{ id: 'tb:' + tb.listing.id, hash: row.hash, progress: 50 }]);
	mode.remove.mockRejectedValue(new Error('simulated offline'));
	const showAll = await open();
	fireEvent.click(showAll);
	fireEvent.click(await screen.findByRole('button', { name: 'TB (50%)' }));
	await waitFor(() => expect(toast.error).toHaveBeenCalled());
	expect(mode.remove).toHaveBeenCalledTimes(1);
	expect(mode.localDelete).not.toHaveBeenCalled();
	expect(mode.cacheRemove).not.toHaveBeenCalled();
	expect(screen.queryByRole('button', { name: 'TB (50%)' })).toBeTruthy();
});

async function bulk() {
	const all = await open();
	fireEvent.click(all);
	fireEvent.click(
		await screen.findByRole('button', {
			name: mode.service + ' Download (' + mode.rows.length + ')',
		})
	);
	fireEvent.click(await screen.findByRole('button', { name: 'Add ' + mode.rows.length }));
	await waitFor(() =>
		expect(
			vi.mocked(toast.error).mock.calls.length + vi.mocked(toast.success).mock.calls.length
		).toBeGreaterThan(0)
	);
}
it('guards the final shared-list create against eviction', async () => {
	await bulk();
	expect(mode.create).toHaveBeenCalledTimes(1);
	expect(mode.create.mock.calls[0][1].add_only_if_cached).toBe(true);
});
it('does not count skipped TorBox rows as started', async () => {
	mode.check.mockResolvedValue(tb.miss);
	await bulk();
	expect(mode.create).not.toHaveBeenCalled();
	expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/skipped/i), expect.anything());
	expect(toast.success).not.toHaveBeenCalledWith(
		expect.stringMatching(/^Started/),
		expect.anything()
	);
});
it('does not report success when the provider rejects every add', async () => {
	mode.create.mockRejectedValue({ response: { data: denied.body, status: denied.status } });
	await bulk();
	expect(mode.create).toHaveBeenCalledTimes(1);
	expect(toast.success).not.toHaveBeenCalledWith(
		expect.stringMatching(/^Started/),
		expect.anything()
	);
});
it('reports queued_id as queued', async () => {
	await bulk();
	expect(mode.create).toHaveBeenCalledTimes(1);
	expect(toast.error).not.toHaveBeenCalled();
	expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/queued/i), expect.anything());
});
it('removes a stale hit from Show Instant after preflight misses', async () => {
	mode.check.mockResolvedValueOnce(tb.hit).mockResolvedValue(tb.miss);
	await open();
	const button = await screen.findByRole('button', { name: 'TB' });
	fireEvent.click(button);
	await waitFor(() => expect(toast.error).toHaveBeenCalled());
	expect(mode.create).not.toHaveBeenCalled();
	await waitFor(() => expect(screen.queryByRole('button', { name: 'TB' })).toBeNull());
});
it('counts two AD skips as zero started after removing both', async () => {
	mode.service = 'AD';
	const misses = ad.uploads.filter((x) => !x.ready);
	mode.rows = misses.map((x) => ({ hash: x.hash, filename: x.name, bytes: x.size }));
	mode.upload.mockImplementation(async (_k, [m]) => ({
		magnets: [misses.find((x) => x.magnet === m)],
	}));
	mode.remove.mockResolvedValue(undefined);
	await bulk();
	expect(mode.remove).toHaveBeenCalledTimes(2);
	expect(toast.error).toHaveBeenCalledWith('2 skipped.', expect.anything());
	expect(toast.success).not.toHaveBeenCalledWith(
		expect.stringMatching(/^Started/),
		expect.anything()
	);
});
it('distinguishes a failed TorBox lookup from a definitive zero', async () => {
	mode.check.mockRejectedValue(new Error('simulated connection failure'));
	await open();
	expect(mode.check).toHaveBeenCalled();
	expect(mode.notice).toMatch(/fail|unconfirmed|unknown/i);
});
it('distinguishes a provider download from a cached hit without relying on color', async () => {
	mode.check.mockResolvedValue(tb.miss);
	fireEvent.click(await open());
	const button = await screen.findByRole('button', { name: 'TB' });
	expect(button.querySelector('.lucide-download')).toBeTruthy();
	expect(button).toHaveClass('border-[#4f46e5]');
});
it('counts the green TorBox entry on the initial single provider search', async () => {
	await open();
	const button = await screen.findByRole('button', { name: 'TB' });
	expect(button).toHaveClass('border-green-500');
	expect(button.querySelector('.lucide-zap')).toBeTruthy();
	expect(button).toHaveAccessibleDescription('Cached');
	expect(mode.notice).toBe('Found 1 torrents in TB.');
});
vi.mock('@/services/premiumize', async (orig) => ({
	...(await orig<typeof import('@/services/premiumize')>()),
	createPremiumizeTransfer: mode.rejectTransfer,
	checkPremiumizeCache: vi.fn(async () => []),
}));
vi.mock('@/services/offcloud', async (orig) => ({
	...(await orig<typeof import('@/services/offcloud')>()),
	addOffcloudCloud: mode.rejectTransfer,
	checkOffcloudCache: vi.fn(async () => []),
}));
for (const service of ['PM', 'OC'])
	it(service + ' excludes a rejected transfer from the bulk success total', async () => {
		mode.service = service;
		mode.rejectTransfer.mockRejectedValue(new Error('simulated provider failure'));
		await bulk();
		expect(mode.rejectTransfer).toHaveBeenCalledTimes(1);
		expect(toast.error).toHaveBeenCalledWith('1 failed.', expect.anything());
		expect(toast.success).not.toHaveBeenCalled();
	});
it('counts green TorBox markers even on a delayed network response', async () => {
	mode.check.mockImplementation(async () => {
		await new Promise((resolve) => setTimeout(resolve, 150));
		return tb.hit;
	});
	await open();
	expect(await screen.findByRole('button', { name: 'TB' })).toHaveClass('border-green-500');
	expect(mode.notice).toBe('Found 1 torrents in TB.');
});
it('matches a capitalized shared-list hash on immediate recheck', async () => {
	mode.rows = [{ ...row, hash: row.hash.toUpperCase() }];
	await open();
	const button = await screen.findByRole('button', { name: 'TB' });
	expect(button).toHaveClass('border-green-500');
	fireEvent.click(button);
	await waitFor(() => expect(mode.check).toHaveBeenCalledTimes(2));
	expect(mode.create).toHaveBeenCalledTimes(1);
});
it('positive control for a real TorBox miss', async () => {
	mode.check.mockResolvedValue(tb.miss);
	await open();
	expect(mode.notice).toBe('Found 0 torrents in TB.');
	await waitFor(() => expect(screen.queryByRole('button', { name: 'TB' })).toBeNull());
});
it('retains the successful check when one batch is unavailable', async () => {
	mode.rows = [
		row,
		...Array.from({ length: 100 }, (_, i) => ({
			...row,
			hash: (i + 1).toString(16).padStart(40, '0'),
		})),
	];
	mode.check.mockResolvedValueOnce(tb.hit).mockRejectedValueOnce(new Error('offline'));
	await open();
	expect(await screen.findByRole('button', { name: 'TB' })).toHaveClass('border-green-500');
	expect(mode.notice).toMatch(/fail|unknown|incomplete/i);
});

for (const service of ['PM', 'OC'])
	it(service + ' excludes missing transfer IDs from successes', async () => {
		mode.service = service;
		mode.rejectTransfer.mockResolvedValue({});
		await bulk();
		expect(toast.success).not.toHaveBeenCalled();
		expect(toast.error).toHaveBeenCalledWith('1 failed.', expect.anything());
	});

it('shows cached rows when the share URL includes an unrelated query parameter', async () => {
	mode.query = { visit: 'evict' };
	await open();
	expect(await screen.findByRole('button', { name: 'TB' })).toHaveClass('border-green-500');
});
