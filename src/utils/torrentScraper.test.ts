import TrackerClient from 'bittorrent-tracker';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { torrentScraper } from './torrentScraper';

// Mock trackerManager to return a fixed list of trackers
vi.mock('./trackerManager', () => ({
	trackerManager: {
		getTrackers: vi.fn(async () => [
			'udp://tracker.one',
			'udp://tracker.two',
			'udp://tracker.three',
		]),
	},
}));

// Mock bittorrent-tracker scrape behavior
vi.mock('bittorrent-tracker', () => ({
	default: { scrape: vi.fn() },
}));

beforeEach(() => {
	const scrape = vi.mocked((TrackerClient as any).scrape);
	scrape.mockReset();
});

describe('torrentScraper', () => {
	it('throws for invalid info hash format', async () => {
		await expect(torrentScraper.scrapeTorrent('not-a-hash')).rejects.toThrow(
			'Invalid info hash format'
		);
	});

	it('aggregates tracker results using maxima and counts successes', async () => {
		// For first two trackers, simulate successful scrape; third fails
		const scrape = vi.mocked((TrackerClient as any).scrape);
		scrape.mockImplementation((opts: any, cb: any) => {
			if (opts.announce.includes('one')) {
				cb(null, { complete: 5, incomplete: 3, downloaded: 100 });
			} else if (opts.announce.includes('two')) {
				cb(null, { complete: 2, incomplete: 4, downloaded: 50 });
			} else {
				cb(new Error('tracker error'));
			}
		});

		const hash = 'abcdef0123456789abcdef0123456789abcdef01';
		const stats = await torrentScraper.scrapeTorrent(hash);
		expect(stats).toEqual({
			seeders: 5,
			leechers: 4,
			downloads: 100,
			successfulTrackers: 2,
			totalTrackers: 3,
		});
	});

	// some of a hundred trackers are always dead: every call took the full 10 s (2026-12-24)
	it('stops waiting for silent trackers once another has answered', async () => {
		vi.useFakeTimers();
		try {
			vi.mocked((TrackerClient as any).scrape).mockImplementation((opts: any, cb: any) => {
				if (opts.announce.includes('one'))
					cb(null, { complete: 5, incomplete: 3, downloaded: 100 });
			});
			const whole = vi.fn();
			const stats = torrentScraper.scrapeTorrent(
				'abcdef0123456789abcdef0123456789abcdef01',
				whole
			);
			await vi.advanceTimersByTimeAsync(3500);
			expect(whole).not.toHaveBeenCalled();
			await expect(Promise.race([stats, Promise.resolve('waiting')])).resolves.toMatchObject({
				seeders: 5,
				successfulTrackers: 1,
				totalTrackers: 3,
			});
			await vi.advanceTimersByTimeAsync(7000);
			expect(whole).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('waits the slow trackers out while none has named seeders', async () => {
		vi.useFakeTimers();
		try {
			vi.mocked((TrackerClient as any).scrape).mockImplementation((opts: any, cb: any) => {
				if (opts.announce.includes('one')) cb(null, { complete: 0, incomplete: 1 });
				if (opts.announce.includes('two'))
					setTimeout(() => cb(null, { complete: 7, incomplete: 0 }), 6000);
			});
			const stats = torrentScraper.scrapeTorrent('abcdef0123456789abcdef0123456789abcdef01');
			await vi.advanceTimersByTimeAsync(6500);
			await expect(Promise.race([stats, Promise.resolve('waiting')])).resolves.toMatchObject({
				seeders: 7,
			});
		} finally {
			vi.useRealTimers();
		}
	});
});
