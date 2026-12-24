import type { EnrichedHashlistTorrent, SearchResult } from '@/services/mediasearch';

/**
 * Marks a row Premiumize or Offcloud holds, unless a listing says it has no video and
 * no provider plays it. A hashlist knows the latter without a listing. Runs after a hit
 * and after every other answer, so the mark is the same whichever came first. A row
 * neither check has hit keeps what it had.
 */
export function settleCloudMarks(torrent: SearchResult | EnrichedHashlistTorrent): void {
	const { noVideos, rdAvailable, adAvailable, dlAvailable } = torrent;
	const playable = !noVideos || !!(rdAvailable || adAvailable || dlAvailable);
	if (torrent.cloudHits?.pm) torrent.pmAvailable = playable;
	if (torrent.cloudHits?.oc) torrent.ocAvailable = playable;
}
