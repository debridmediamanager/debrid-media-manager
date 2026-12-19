import {
	deleteMagnetAd,
	flattenMagnetFiles,
	getMagnetFiles,
	unlockLink,
	uploadMagnetAd,
} from '@/services/allDebrid';
import { directDownloadPremiumize } from '@/services/premiumize';
import { createTorrent, getTorrentList, requestDownloadLink } from '@/services/torbox';
import { TorBoxTorrentInfo } from '@/services/types';
import { ListedFile } from './locate';

/**
 * The files a debrid service holds for a torrent, on the user's own account.
 *
 * Only cached torrents are ever asked for: TorBox is told `add_only_if_cached`,
 * Premiumize's directdl resolves nothing uncached, and an AllDebrid upload that
 * does not come back `ready` is deleted again. A torrent the service no longer
 * has is a NotCachedError, which the page reports instead of a download.
 *
 * TorBox keeps what it adds in the user's list (re-adding returns the same id),
 * as every DMM add does; Premiumize's directdl leaves nothing behind.
 */

export type BookProvider = 'tb' | 'pm' | 'ad';

export const PROVIDER_NAMES: Record<BookProvider, string> = {
	tb: 'TorBox',
	pm: 'Premiumize',
	ad: 'AllDebrid',
};

export class NotCachedError extends Error {}

async function torboxFiles(key: string, hash: string): Promise<ListedFile[]> {
	const added = await createTorrent(key, { magnet: hash, add_only_if_cached: true });
	const torrentId = added.data?.torrent_id;
	if (!added.success || !torrentId)
		throw new NotCachedError(added.detail || 'TorBox does not have it cached');
	const listed = await getTorrentList(key, { id: torrentId });
	const torrent = (
		Array.isArray(listed.data) ? listed.data[0] : listed.data
	) as TorBoxTorrentInfo | null;
	return (torrent?.files ?? []).map((f) => ({
		path: f.name,
		size: f.size,
		link: async () => {
			const dl = await requestDownloadLink(key, { torrent_id: torrentId, file_id: f.id });
			if (!dl.success || !dl.data)
				throw new Error(dl.detail || 'TorBox gave no download link');
			return dl.data;
		},
	}));
}

async function premiumizeFiles(key: string, hash: string): Promise<ListedFile[]> {
	const files = await directDownloadPremiumize(key, hash);
	if (files.length === 0) throw new NotCachedError('Premiumize does not have it cached');
	return files.map((f) => ({
		path: f.path,
		size: Number(f.size ?? 0),
		link: async () => f.link,
	}));
}

async function allDebridFiles(key: string, hash: string): Promise<ListedFile[]> {
	const upload = await uploadMagnetAd(key, hash);
	if (!upload.id) throw new Error(upload.error?.message || 'AllDebrid refused the magnet');
	if (!upload.ready) {
		await deleteMagnetAd(key, upload.id).catch(() => undefined);
		throw new NotCachedError('AllDebrid does not have it cached');
	}
	const files = (await getMagnetFiles(key, [upload.id])).magnets[0]?.files ?? [];
	return flattenMagnetFiles(files).map((f) => ({
		path: f.n,
		size: Number(f.s ?? 0),
		link: async () => (await unlockLink(key, f.l!)).link,
	}));
}

export function listTorrentFiles(provider: BookProvider, key: string, hash: string) {
	switch (provider) {
		case 'tb':
			return torboxFiles(key, hash);
		case 'pm':
			return premiumizeFiles(key, hash);
		case 'ad':
			return allDebridFiles(key, hash);
	}
}
