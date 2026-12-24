import Client from 'bittorrent-tracker';
import { trackerManager } from './trackerManager';

interface TrackerResult {
	complete: number; // seeders
	incomplete: number; // leechers
	downloaded: number; // total downloads
}

interface TorrentStats {
	seeders: number;
	leechers: number;
	downloads: number;
	successfulTrackers: number;
	totalTrackers: number;
}

/** When a scrape stops waiting for more trackers than have answered. */
const SETTLED_ENOUGH_MS = 3000;

/** Resolves once this tracker names seeders, never if it does not. */
const seeded = (scrape: Promise<TrackerResult | null>) =>
	new Promise<void>((resolve) => void scrape.then((result) => result?.complete && resolve()));

class TorrentScraper {
	private async scrapeTracker(
		infoHash: Buffer,
		announceUrl: string,
		timeout: number = 10000
	): Promise<TrackerResult | null> {
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				resolve(null);
			}, timeout);

			// Use the static scrape method which is simpler and more reliable
			Client.scrape(
				{
					announce: announceUrl,
					infoHash,
				},
				(err: Error | null, data?: any) => {
					clearTimeout(timer);

					if (err) {
						// Don't log every error as there will be many failures
						resolve(null);
						return;
					}

					if (data) {
						resolve({
							complete: data.complete || 0,
							incomplete: data.incomplete || 0,
							downloaded: data.downloaded || 0,
						});
					} else {
						resolve(null);
					}
				}
			);
		});
	}

	/**
	 * `onComplete` gets the whole count once every tracker has answered or timed out, where the
	 * answer did not wait for them.
	 */
	async scrapeTorrent(
		infoHash: string,
		onComplete?: (stats: TorrentStats) => void
	): Promise<TorrentStats> {
		// Validate info hash format (40 hex characters)
		if (!/^[a-fA-F0-9]{40}$/i.test(infoHash)) {
			throw new Error('Invalid info hash format. Must be 40 hexadecimal characters.');
		}

		// Get current tracker list
		const trackers = await trackerManager.getTrackers();
		// UDP scrape packets require the 20 hash bytes, not the 40-character hex
		// spelling. Reuse the same decoded hash across every tracker protocol.
		const hashBytes = Buffer.from(infoHash, 'hex');

		// Scrape all trackers in parallel
		const scrapePromises = trackers.map((tracker) => this.scrapeTracker(hashBytes, tracker));

		// Some of a hundred trackers are always dead, and every call took their whole 10 s: once one
		// has named seeders, the rest get `SETTLED_ENOUGH_MS` from the start. A torrent none has
		// seeders for yet is still waited out.
		const results: (TrackerResult | null)[] = trackers.map(() => null);
		const count = (): TorrentStats => {
			let totalSeeders = 0;
			let totalLeechers = 0;
			let totalDownloads = 0;
			let successfulTrackers = 0;

			for (const result of results) {
				if (result) {
					// Take the maximum values since different trackers may have different counts
					// We don't sum them as they might be counting the same peers
					totalSeeders = Math.max(totalSeeders, result.complete);
					totalLeechers = Math.max(totalLeechers, result.incomplete);
					totalDownloads = Math.max(totalDownloads, result.downloaded);
					successfulTrackers++;
				}
			}

			return {
				seeders: totalSeeders,
				leechers: totalLeechers,
				downloads: totalDownloads,
				successfulTrackers,
				totalTrackers: trackers.length,
			};
		};
		let finished = false;
		const all = Promise.all(
			scrapePromises.map(async (scrape, at) => {
				results[at] = await scrape;
			})
		).then(() => {
			finished = true;
		});
		let timer: ReturnType<typeof setTimeout> | undefined;
		const enough = new Promise((resolve) => (timer = setTimeout(resolve, SETTLED_ENOUGH_MS)));
		await Promise.race([all, enough]);
		clearTimeout(timer);
		if (!results.some((result) => result?.complete))
			await Promise.race([all, ...scrapePromises.map(seeded)]);
		const early = results.some((result) => result?.complete) && !finished;
		if (early && onComplete)
			void all
				.then(() => onComplete(count()))
				.catch((error) => console.error('Failed to pass on the whole count', error));
		return count();
	}
}

// Export singleton instance
export const torrentScraper = new TorrentScraper();
