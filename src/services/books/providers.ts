import { directDownloadPremiumize } from '@/services/premiumize';
import {
	createTorrent,
	deleteTorrent,
	getTorrentList,
	requestDownloadLink,
} from '@/services/torbox';
import { TorBoxTorrentInfo } from '@/services/types';
import { ListedFile } from './locate';

/**
 * The files a debrid service holds for a torrent, on the user's own account.
 *
 * Only cached torrents are ever asked for: TorBox is told `add_only_if_cached`,
 * Premiumize's directdl resolves nothing uncached. A torrent the service no longer
 * has is a NotCachedError, which the page reports instead of a download.
 *
 * Nothing is left on the account. Premiumize's directdl adds nothing. TorBox has
 * to add the torrent to hand out links, and its links keep serving after the
 * torrent is deleted (a range read still answered 206 65 s after the delete,
 * 2026-12-19), so `release` deletes a torrent this download added once its links
 * are out. A torrent TorBox already listed before (re-adding returns the same id,
 * with its original `created_at`) is the user's own and stays.
 */

export type ServerBookProvider = 'tb' | 'pm';
export type BookProvider = ServerBookProvider | 'ad' | 'rd';
export const ENABLED_PROVIDERS: BookProvider[] = ['tb', 'pm', 'ad', 'rd'];

export type TorrentFiles = { files: ListedFile[]; release: () => Promise<void> };

/** How recent `created_at` has to be for the torrent to count as added by this download. */
const ADDED_JUST_NOW_MS = 5 * 60_000;

export const PROVIDER_NAMES: Record<BookProvider, string> = {
	tb: 'TorBox',
	pm: 'Premiumize',
	ad: 'AllDebrid',
	rd: 'Real-Debrid',
};

export class NotCachedError extends Error {}

/** Times to ask for a torrent TorBox just accepted, a second apart, before giving up. */
const LISTING_TRIES = 6;

/**
 * The torrent as TorBox lists it. For a moment after an add, asking for it can answer
 * 404 or no files (5 of 20 live downloads on 2026-12-23), so that is asked again.
 */
async function listedTorrent(key: string, id: number): Promise<TorBoxTorrentInfo | null> {
	for (let attempt = 1; ; attempt++) {
		try {
			const { data } = await getTorrentList(key, { id });
			const torrent = (Array.isArray(data) ? data[0] : data) as TorBoxTorrentInfo | null;
			if (torrent?.files?.length || attempt === LISTING_TRIES) return torrent;
		} catch (error) {
			const status = (error as { response?: { status?: number } })?.response?.status;
			if (status !== 404 || attempt === LISTING_TRIES) throw error;
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
}

async function torboxFiles(key: string, hash: string, addTimeout?: number): Promise<TorrentFiles> {
	const addedAt = Date.now();
	const added = await createTorrent(
		key,
		{ magnet: hash, add_only_if_cached: true, seed: '3' },
		{ timeout: addTimeout }
	).catch((error) => {
		// a miss is an error status: 400 in September, 404 on 2026-12-24, told apart by its body
		if (error?.response?.data?.error === 'DOWNLOAD_NOT_CACHED')
			throw new NotCachedError(error.response.data.detail);
		throw error;
	});
	const torrentId = added.data?.torrent_id;
	if (!added.success || !torrentId)
		throw new NotCachedError(added.detail || 'TorBox does not have it cached');
	const torrent = await listedTorrent(key, torrentId);
	const created = Date.parse(torrent?.created_at ?? '');
	const ours = Number.isFinite(created) && created >= addedAt - ADDED_JUST_NOW_MS;
	return {
		files: (torrent?.files ?? []).map((f) => ({
			path: f.name,
			size: f.size,
			link: async () => {
				const dl = await requestDownloadLink(key, { torrent_id: torrentId, file_id: f.id });
				if (!dl.success || !dl.data)
					throw new Error(dl.detail || 'TorBox gave no download link');
				return dl.data;
			},
		})),
		release: async () => {
			if (ours) await deleteTorrent(key, torrentId).catch(() => undefined);
		},
	};
}

async function premiumizeFiles(key: string, hash: string): Promise<TorrentFiles> {
	const files = await directDownloadPremiumize(key, hash);
	if (files.length === 0) throw new NotCachedError('Premiumize does not have it cached');
	return {
		files: files.map((f) => ({
			path: f.path,
			size: Number(f.size ?? 0),
			link: async () => f.link,
		})),
		release: async () => undefined,
	};
}

export function listTorrentFiles(
	provider: ServerBookProvider,
	key: string,
	hash: string,
	addTimeout?: number
): Promise<TorrentFiles> {
	switch (provider) {
		case 'tb':
			return torboxFiles(key, hash, addTimeout);
		case 'pm':
			return premiumizeFiles(key, hash);
	}
}
