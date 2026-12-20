// A release TorBox holds under another hash must show as held on its search card.
//
// Discord report, 2026-12-20: DMM serves The Cat in the Hat (2026) SUPPLY 2160p as
// 8b4509e2…. TorBox takes that magnet as "Found Cached Torrent" and lists the row under
// 51934599…, the hash of the copy it already held, with 8b4509e2… only in
// `alternative_hashes`. Cards key their TorBox button on the hash they carry, so the card
// kept offering "Instant TB" for a release the Library page showed as ready.
//
// Such a card only shows the held state: it never offers a remove, which stays on the
// Library page. The rows are that captured listing and search row, re-filed under other
// ids and hashes where a case needs more than one.
import MovieSearchResults from '@/components/MovieSearchResults';
import TvSearchResults from '@/components/TvSearchResults';
import { useTorrentManagement } from '@/hooks/useTorrentManagement';
import type { SearchResult } from '@/services/mediasearch';
import type { TorBoxTorrentInfo } from '@/services/types';
import fixture from '@/test/fixtures/torbox/alternative-hash-2026-12-20.json';
import type { UserTorrent } from '@/torrent/userTorrent';
import { convertToTbUserTorrent } from '@/utils/fetchTorrents';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
	rows: [] as any[],
	db: {
		all: vi.fn(),
		getAllByHash: vi.fn(),
		deleteByHash: vi.fn(),
		deleteById: vi.fn(),
	},
}));
vi.mock('@/torrent/db', () => ({
	default: vi.fn().mockImplementation(function () {
		return m.db;
	}),
}));
vi.mock('@/contexts/LibraryCacheContext', () => ({
	useLibraryCache: () => ({ libraryItems: [], removeTorrent: vi.fn(), addTorrent: vi.fn() }),
}));
vi.mock('@/components/ReportButton', () => ({ default: () => null }));

const X = fixture.dmmSearchResult.hash; // the hash DMM's card carries
const P = fixture.listing.hash; // the hash TorBox filed it under
const OTHER = 'a'.repeat(40);

const captured = convertToTbUserTorrent(fixture.listing as unknown as TorBoxTorrentInfo);

/** The captured listing as another TorBox row. */
const tbRow = (id: number, hash: string, alternatives: string[], progress = 100): UserTorrent => ({
	...convertToTbUserTorrent({
		...(fixture.listing as unknown as TorBoxTorrentInfo),
		id,
		hash,
		alternative_hashes: alternatives,
	}),
	progress,
});

const card: SearchResult = {
	title: fixture.dmmSearchResult.title,
	fileSize: fixture.dmmSearchResult.fileSize,
	hash: X,
	rdAvailable: false,
	adAvailable: false,
	tbAvailable: true,
	pmAvailable: false,
	ocAvailable: false,
	dlAvailable: false,
	files: [],
	noVideos: false,
	medianFileSize: fixture.dmmSearchResult.fileSize,
	biggestFileSize: fixture.dmmSearchResult.fileSize,
	videoCount: 1,
	imdbId: 'tt2321555',
};

/** What the page holds after its first full library read. */
async function libraryState() {
	const hook = renderHook(() =>
		useTorrentManagement(null, null, 'tb', null, null, null, 'tt2321555', [], vi.fn())
	);
	await act(async () => {
		await hook.result.current.fetchHashAndProgress();
	});
	return hook.result.current as ReturnType<typeof useTorrentManagement> & {
		tbHeldElsewhere?: ReadonlySet<string>;
	};
}

const shared = (state: Awaited<ReturnType<typeof libraryState>>, deleteTb: any) => ({
	onlyShowCached: false,
	rdKey: null,
	adKey: null,
	torboxKey: 'tb',
	premiumizeKey: null,
	offcloudKey: null,
	debridLinkKey: null,
	player: '',
	hashAndProgress: state.hashAndProgress,
	tbHeldElsewhere: state.tbHeldElsewhere,
	handleShowInfo: vi.fn(),
	handleCast: vi.fn(),
	handleCopyMagnet: vi.fn(),
	checkServiceAvailability: vi.fn(),
	addRd: vi.fn(),
	addAd: vi.fn(),
	addTb: vi.fn(),
	addPm: vi.fn(),
	addOc: vi.fn(),
	addDl: vi.fn(),
	deleteRd: vi.fn(),
	deleteAd: vi.fn(),
	deleteTb,
	deletePm: vi.fn(),
	deleteOc: vi.fn(),
	deleteDl: vi.fn(),
	isHashServiceChecking: () => false,
});

const cards = {
	movie: (state: Awaited<ReturnType<typeof libraryState>>, deleteTb: any) =>
		render(
			<MovieSearchResults
				{...(shared(state, deleteTb) as any)}
				filteredResults={[card]}
				movieMaxSize="0"
				imdbId="tt2321555"
			/>
		),
	season: (state: Awaited<ReturnType<typeof libraryState>>, deleteTb: any) =>
		render(
			<TvSearchResults
				{...(shared(state, deleteTb) as any)}
				filteredResults={[card]}
				expectedEpisodeCount={1}
				episodeMaxSize="0"
				imdbId="tt2321555"
			/>
		),
};

const tbGroup = () => document.querySelector('[data-action-group="tb"]') as HTMLElement;

beforeEach(() => {
	vi.clearAllMocks();
	localStorage.clear();
	m.rows = [];
	m.db.all.mockImplementation(async () => [...m.rows]);
	m.db.getAllByHash.mockImplementation(async (h: string) => m.rows.filter((t) => t.hash === h));
});
afterEach(() => cleanup());

it('is the shape the report describes', () => {
	expect(fixture.createtorrent.data.hash).toBe(X);
	expect(captured.hash).toBe(P);
	expect(fixture.listing.alternative_hashes).toContain(X);
});

describe.each(['movie', 'season'] as const)('%s card', (kind) => {
	it('shows a release TorBox holds under another hash as held', async () => {
		m.rows = [captured];
		const state = await libraryState();
		expect(state.hashAndProgress[`tb:${X}`]).toBe(100);
		cards[kind](state, vi.fn());
		expect(tbGroup()).toHaveTextContent('TB (100%)');
		expect(tbGroup()).not.toHaveTextContent('Instant TB');
	});

	it('offers no remove for a release held only under another hash', async () => {
		m.rows = [captured];
		const deleteTb = vi.fn();
		cards[kind](await libraryState(), deleteTb);
		const held = screen.getByText('TB (100%)');
		expect(held.closest('button')).toBeNull();
		expect(held.closest('[title]')?.getAttribute('title')).toMatch(/Library page/);
		expect(tbGroup().querySelectorAll('button')).toHaveLength(0);
		held.click();
		expect(deleteTb).not.toHaveBeenCalled();
	});

	it('stays on Instant when two TorBox rows list the hash', async () => {
		m.rows = [captured, tbRow(2, OTHER, [X])];
		const state = await libraryState();
		expect(state.hashAndProgress[`tb:${X}`]).toBeUndefined();
		cards[kind](state, vi.fn());
		expect(tbGroup()).toHaveTextContent('Instant TB');
	});

	it('keeps the remove button for a row that owns the hash', async () => {
		m.rows = [tbRow(1, X, [], 12), captured];
		const deleteTb = vi.fn();
		const state = await libraryState();
		expect(state.hashAndProgress[`tb:${X}`]).toBe(12);
		cards[kind](state, deleteTb);
		const remove = screen.getByRole('button', { name: /TB \(12%\)/ });
		remove.click();
		expect(deleteTb).toHaveBeenCalledWith(X);
	});
});

it('stops showing the held state once a later full read no longer supports it', async () => {
	m.rows = [captured];
	const hook = renderHook(() =>
		useTorrentManagement(null, null, 'tb', null, null, null, 'tt2321555', [], vi.fn())
	);
	await act(async () => {
		await hook.result.current.fetchHashAndProgress();
	});
	expect(hook.result.current.hashAndProgress[`tb:${X}`]).toBe(100);
	m.rows = [];
	await act(async () => {
		await hook.result.current.fetchHashAndProgress();
	});
	expect(hook.result.current.hashAndProgress[`tb:${X}`]).toBeUndefined();
});

describe.each(['movie', 'season'] as const)(
	'%s card from a page that passes no held set',
	(kind) => {
		// The anime page rendered TvSearchResults without `tbHeldElsewhere`, so a card held
		// only under another hash got a remove button there. A card now offers a TorBox
		// remove only when the page says which hashes are held elsewhere.
		it('offers no TorBox remove', async () => {
			m.rows = [captured];
			const deleteTb = vi.fn();
			const state = await libraryState();
			cards[kind]({ ...state, tbHeldElsewhere: undefined } as any, deleteTb);
			expect(tbGroup().querySelectorAll('button')).toHaveLength(0);
			expect(deleteTb).not.toHaveBeenCalled();
		});
	}
);

it('refreshes TorBox keys at the end of a bulk add without importing other services', async () => {
	m.rows = [];
	const hook = renderHook(() =>
		useTorrentManagement('rd', null, 'tb', null, null, null, 'tt2321555', [], vi.fn())
	);
	await act(async () => {
		await hook.result.current.fetchHashAndProgress();
	});
	// Another tab adds an RD transfer; this tab's TorBox bulk add lands a row filed
	// under another hash.
	m.rows = [{ ...captured, id: 'rd:ABC', hash: OTHER }, captured];
	const refresh = (hook.result.current as any).refreshTbKeys as () => Promise<void>;
	await act(async () => {
		await refresh();
	});
	expect(hook.result.current.hashAndProgress[`rd:${OTHER}`]).toBeUndefined();
	expect(hook.result.current.hashAndProgress[`tb:${P}`]).toBe(100);
	expect(hook.result.current.hashAndProgress[`tb:${X}`]).toBe(100);
	expect((hook.result.current as any).tbHeldElsewhere.has(X)).toBe(true);
});
