import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryRaw = vi.fn();
vi.mock('@/utils/prisma', () => ({ prisma: { $queryRaw: (...a: unknown[]) => queryRaw(...a) } }));
const getBlocked = vi.fn();
vi.mock('@/services/database/takedown', () => ({
	TakedownService: class {
		getBlocked = getBlocked;
	},
}));

import { _resetSharedAnswersForTest } from '@/services/sharedAnswers';
import { resetBlocklistForTests, setBlocklistForTests } from '@/services/takedown/blocklist';
import { audioBookMagnet } from './audiobookMagnet';
import { BlocklistUnavailableError, newestAudioBooks, searchAudioBooks } from './audiobooks';

const row = (id: number, title: string, cachedTb: number, cachedPm: number) => ({
	id,
	btih: 'A'.repeat(40),
	title,
	authors: '',
	narrators: '',
	format: '',
	bitrate: '',
	language: 'English',
	published: '2011-02-03',
	size: BigInt(355446292),
	fileCount: 78,
	trackers:
		'udp://tracker.opentrackr.org:1337/announce\nhttp://tracker.baravik.org:6970/announce',
	cachedTb,
	cachedPm,
	checkedAt: new Date('2026-12-20T15:30:00Z'),
});

beforeEach(() => queryRaw.mockReset());

describe('searchAudioBooks', () => {
	it('ranks a cached copy above an uncached one with the same title', async () => {
		// The fulltext order put the uncached post first (two real posts titled "Dune").
		queryRaw.mockResolvedValue([row(2942, 'Dune', 0, 0), row(207000, 'Dune', 1, 0)]);
		const found = (await searchAudioBooks('Dune'))!.results;
		expect(found.map((b) => [b.id, b.cached])).toEqual([
			[207000, ['tb']],
			[2942, []],
		]);
		expect(found[0]).toMatchObject({ btih: 'a'.repeat(40), size: 355446292, fileCount: 78 });
		expect(found[0].trackers).toHaveLength(2);
	});

	it('still puts the better title match first', async () => {
		queryRaw.mockResolvedValue([
			row(1476, 'Dune (complete series)', 1, 1),
			row(2942, 'Dune', 0, 0),
		]);
		expect((await searchAudioBooks('Dune'))!.results.map((b) => b.id)).toEqual([2942, 1476]);
	});

	it('tells a post never checked from one checked and found uncached', async () => {
		queryRaw.mockResolvedValue([
			row(2942, 'Dune', 0, 0),
			{ ...row(207700, 'Dune', 0, 0), checkedAt: null },
		]);
		const found = (await searchAudioBooks('Dune'))!.results;
		expect(found.map((b) => [b.id, b.checked])).toEqual([
			[2942, true],
			[207700, false],
		]);
	});

	it('refuses to list magnets while a cold replica has no takedown list', async () => {
		// The page hands the magnet straight to the service, so nothing re-checks it later.
		resetBlocklistForTests();
		getBlocked.mockRejectedValue(new Error("Can't reach database server"));
		queryRaw.mockResolvedValue([row(2942, 'Dune', 1, 1)]);
		await expect(searchAudioBooks('Dune')).rejects.toBeInstanceOf(BlocklistUnavailableError);
	});

	it('refuses a query with no indexable word without asking the database', async () => {
		expect(await searchAudioBooks('ab')).toBeNull();
		expect(queryRaw).not.toHaveBeenCalled();
	});
});

describe('audioBookMagnet', () => {
	it('carries the name and every tracker for an uncached torrent', () => {
		const magnet = audioBookMagnet({
			btih: '91f10f71a878d435679b21943c8ad3c31cfb170d',
			title: 'Children of Dune [2007 recording]',
			trackers: [
				'udp://tracker.opentrackr.org:1337/announce',
				'http://tracker.baravik.org:6970/announce',
			],
		});
		expect(
			magnet.startsWith('magnet:?xt=urn:btih:91f10f71a878d435679b21943c8ad3c31cfb170d&')
		).toBe(true);
		const params = new URLSearchParams(magnet.slice(magnet.indexOf('?') + 1));
		expect(params.get('dn')).toBe('Children of Dune [2007 recording]');
		expect(params.getAll('tr')).toHaveLength(2);
	});
});

describe('newestAudioBooks', () => {
	beforeEach(() => {
		_resetSharedAnswersForTest();
		setBlocklistForTests([]);
	});

	// the hundred newest Real-Debrid holds took up to 0.9 s a call (2026-12-24)
	it('reads one list once, and another source or length apart', async () => {
		queryRaw.mockResolvedValue([row(2942, 'Dune', 0, 0)]);
		const first = await newestAudioBooks(100, { cachedIn: ['rd'] });
		expect(await newestAudioBooks(100, { cachedIn: ['rd'] })).toEqual(first);
		expect(queryRaw).toHaveBeenCalledTimes(1);
		await newestAudioBooks(100, { cachedIn: ['tb'] });
		await newestAudioBooks(50, { cachedIn: ['rd'] });
		await newestAudioBooks(100);
		expect(queryRaw).toHaveBeenCalledTimes(4);
	});

	it('leaves out a torrent taken down since the list was read', async () => {
		queryRaw.mockResolvedValue([row(2942, 'Dune', 0, 0)]);
		expect(await newestAudioBooks(100)).toHaveLength(1);
		setBlocklistForTests(['a'.repeat(40)]);
		expect(await newestAudioBooks(100)).toEqual([]);
	});
});
