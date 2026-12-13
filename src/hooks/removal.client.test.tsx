import { useTorrentManagement } from '@/hooks/useTorrentManagement';
import ad from '@/test/fixtures/allDebridRestore/upload-ready-and-not-2026-11-04.json';
import dl from '@/test/fixtures/libraryAvailability/dl_movie.json';
import rd from '@/test/fixtures/libraryAvailability/rdinfo_movie.json';
import tb from '@/test/fixtures/torbox/cache-only-2026-12-12.json';
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
	db: { all: vi.fn(), getAllByHash: vi.fn(), deleteByHash: vi.fn(), deleteById: vi.fn() },
	del: vi.fn(),
	cacheRemove: vi.fn(),
}));
vi.mock('@/services/allDebrid', async (orig) => ({
	...(await orig<typeof import('@/services/allDebrid')>()),
	deleteMagnet: m.del,
}));
vi.mock('@/services/realDebrid', async (orig) => ({
	...(await orig<typeof import('@/services/realDebrid')>()),
	deleteTorrent: m.del,
}));
vi.mock('@/services/torbox', async (orig) => ({
	...(await orig<typeof import('@/services/torbox')>()),
	deleteTorrent: m.del,
}));
vi.mock('@/services/premiumize', async (orig) => ({
	...(await orig<typeof import('@/services/premiumize')>()),
	deletePremiumizeTransfer: m.del,
}));
vi.mock('@/services/offcloud', async (orig) => ({
	...(await orig<typeof import('@/services/offcloud')>()),
	removeOffcloudCloud: m.del,
}));
vi.mock('@/services/debridLink', async (orig) => ({
	...(await orig<typeof import('@/services/debridLink')>()),
	deleteSeedboxTorrents: m.del,
}));
vi.mock('@/torrent/db', () => ({
	default: vi.fn().mockImplementation(function () {
		return m.db;
	}),
}));
vi.mock('@/contexts/LibraryCacheContext', () => ({
	useLibraryCache: () => ({
		libraryItems: [],
		removeTorrent: m.cacheRemove,
		addTorrent: vi.fn(),
	}),
}));
const cases = [
	['deleteAd', 'ad:' + ad.sintelStatus.id, ad.sintelStatus.hash],
	['deleteRd', 'rd:' + rd.id, rd.hash],
	['deleteTb', 'tb:' + tb.listing.id, tb.listing.hash],
	['deleteDl', 'dl:' + dl.id, dl.hashString],
	['deletePm', 'pm:tC_c5ShzmbWdwiIc-KMP_5A', tb.listing.hash],
	['deleteOc', 'oc:pQR7Zs3', tb.listing.hash],
] as const;
for (const [method, id, hash] of cases)
	it(method + ' retains the local entry on a rejected removal', async () => {
		vi.clearAllMocks();
		m.del.mockRejectedValue(new Error('simulated offline'));
		const rows = [{ id, hash, progress: 100 }];
		m.db.all.mockResolvedValue(rows);
		m.db.getAllByHash.mockResolvedValue(rows);
		const { result } = renderHook(() =>
			useTorrentManagement('rd', 'ad', 'tb', 'pm', 'oc', 'dl', 'tt123', [], vi.fn())
		);
		await act(async () => {
			await result.current.fetchHashAndProgress();
		});
		const key = id.slice(0, 3) + hash;
		expect(result.current.hashAndProgress[key]).toBe(100);
		await act(async () => {
			await result.current[method](hash);
		});
		expect(m.del).toHaveBeenCalledTimes(1);
		expect(result.current.hashAndProgress[key]).toBe(100);
		expect(m.cacheRemove).not.toHaveBeenCalled();
		expect(m.db.deleteByHash).not.toHaveBeenCalled();
		expect(m.db.deleteById).not.toHaveBeenCalled();
	});
