import type UserTorrentDB from '@/torrent/db';
import type { Dispatch, SetStateAction } from 'react';

// Several transfers can share a hash. Only discard the IDs the provider accepted.
// Debrid-Link can acknowledge a no-op, which the next library sync reconciles.
export async function removeProviderRows(
	db: UserTorrentDB,
	service: string,
	hash: string,
	remove: (id: string) => Promise<boolean>,
	removeFromCache: (id: string) => void,
	setProgress: Dispatch<SetStateAction<Record<string, number>>>
) {
	const rows = (await db.getAllByHash(hash)).filter((t) => t.id.startsWith(service + ':'));
	let remaining: number | undefined;
	let changed = false;
	for (const row of rows) {
		if (!(await remove(row.id))) {
			remaining = row.progress;
			continue;
		}
		await db.deleteById(row.id);
		removeFromCache(row.id);
		changed = true;
	}
	if (!changed) return;
	const key = service + ':' + hash;
	setProgress((prev) => {
		const next = { ...prev };
		if (remaining === undefined) delete next[key];
		else next[key] = remaining;
		return next;
	});
}
