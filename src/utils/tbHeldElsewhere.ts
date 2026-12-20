// TorBox can file an added magnet under the hash of a copy it already held and
// list the added hash only in `alternative_hashes` (2026-12-20: 8b4509e2… added,
// listed as 51934599…). A search card keys its TorBox button on the hash it
// added, so it kept offering the add for a release the library held.
//
// This only tells a card that TorBox holds its release under another hash. It
// never decides what to delete: such a card shows the held state without a
// remove action, and the row is removed from the Library page.
import type { UserTorrent } from '@/torrent/userTorrent';

const INFOHASH = /^[a-f0-9]{40}$/i;

type TbRow = Pick<UserTorrent, 'id' | 'hash' | 'progress' | 'tbData'>;

/**
 * The hashes TorBox holds only under another row, each with that row's
 * progress: no TorBox row owns the hash and exactly one lists it among its
 * `alternative_hashes`. Hashes are compared as stored (TorBox returns them
 * lowercase; checked against 555 rows on 2026-12-20).
 */
export function tbHeldUnderAnotherHash(rows: TbRow[]): Map<string, number> {
	const tbRows = rows.filter((t) => t.id.startsWith('tb:'));
	const owned = new Set(tbRows.map((t) => t.hash));
	const listing = new Map<string, TbRow[]>();
	for (const t of tbRows) {
		for (const alt of new Set(t.tbData?.alternative_hashes ?? [])) {
			if (typeof alt !== 'string' || !INFOHASH.test(alt) || alt === t.hash) continue;
			listing.set(alt, [...(listing.get(alt) ?? []), t]);
		}
	}
	const held = new Map<string, number>();
	for (const [alt, listers] of listing) {
		if (listers.length === 1 && !owned.has(alt)) held.set(alt, listers[0].progress);
	}
	return held;
}

/** Shown on a card's held TorBox state when the release is held under another hash. */
export const TB_HELD_ELSEWHERE_TITLE =
	'Held in TorBox under another hash; remove it from the Library page';
