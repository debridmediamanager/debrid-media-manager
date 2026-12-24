import type { EnrichedHashlistTorrent, SearchResult } from '@/services/mediasearch';

/**
 * Marks a row Premiumize or Offcloud holds, unless a listing says it has no video.
 * Runs after a hit and after every listing, so the mark is the same whichever came
 * first. A row neither check has hit keeps what it had.
 */
export function settleCloudMarks(torrent: SearchResult | EnrichedHashlistTorrent): void {
	const playable = !torrent.noVideos || ('playable' in torrent && !!torrent.playable);
	if (torrent.cloudHits?.pm) torrent.pmAvailable = playable;
	if (torrent.cloudHits?.oc) torrent.ocAvailable = playable;
}
