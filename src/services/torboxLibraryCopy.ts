import { RedisWithMemory } from '@/services/torznab/redisWithMemory';
import { createHash } from 'crypto';

/** One library entry as the catalog shows it. Only torrents carry a hash. */
export type LibraryEntry = { id: string; name: string; hash?: string | null };

/**
 * A member's TorBox library as last read. `torrents` holds the playable ones
 * from the newest down, as far as that read had to go; `complete` says it
 * reached the end of the account.
 */
export type TorBoxLibrary = {
	readAt: number;
	web: LibraryEntry[];
	usenet: LibraryEntry[];
	torrents: LibraryEntry[];
	complete: boolean;
};

/** 98% of catalog loads come within two days of the member's last one (2026-12-27 to 01-01). */
const KEEP_SECONDS = 7 * 24 * 60 * 60;

/** One refresh per account in this long, across all replicas. Most reads take far less. */
export const REFRESH_SECONDS = 30;

/** A deep scroll through a huge account must not park megabytes in the shared Redis. */
const MAX_TORRENTS = 5000;

let store: RedisWithMemory | null = null;
const cache = () => (store ??= new RedisWithMemory(process.env.REDIS_URL, 1000));

/**
 * By account rather than by cast id, so a member who connects another TorBox
 * account never sees the old one's library. The key itself is never stored.
 */
const keyOf = (apiKey: string) =>
	`tb:library:v1:${createHash('sha256').update(apiKey).digest('hex')}`;

/** What is stored: a library, or the mark a refused account leaves in place of one. */
type Stored = TorBoxLibrary | { readAt: number; refused: true };

/** Outlasts any read that was already under way when the account was refused. */
const REFUSED_SECONDS = 10 * 60;

async function stored(apiKey: string): Promise<Stored | null> {
	const [value] = await cache().get([keyOf(apiKey)]);
	return value ? (JSON.parse(value) as Stored) : null;
}

/** A read can outlast the refresh window, so a later one may have finished first: it stands. */
async function replace(apiKey: string, next: Stored, seconds: number): Promise<void> {
	const current = await stored(apiKey);
	if (current && current.readAt > next.readAt) return;
	await cache().set([[keyOf(apiKey), JSON.stringify(next), seconds]]);
}

export async function readLibraryCopy(apiKey: string): Promise<TorBoxLibrary | null> {
	const current = await stored(apiKey);
	return current && !('refused' in current) ? current : null;
}

export async function keepLibraryCopy(apiKey: string, library: TorBoxLibrary): Promise<void> {
	const copy =
		library.torrents.length > MAX_TORRENTS
			? { ...library, torrents: library.torrents.slice(0, MAX_TORRENTS), complete: false }
			: library;
	await replace(apiKey, copy, KEEP_SECONDS);
}

/** Forgets the copy of an account TorBox refused in a read begun at `readAt`. */
export async function dropLibraryCopy(apiKey: string, readAt: number): Promise<void> {
	await replace(apiKey, { readAt, refused: true }, REFUSED_SECONDS);
}

/** True for the one caller that should refresh this copy now. */
export async function claimLibraryRefresh(apiKey: string, copy: TorBoxLibrary): Promise<boolean> {
	if (Date.now() - copy.readAt < REFRESH_SECONDS * 1000) return false;
	return cache().setIfAbsent(`${keyOf(apiKey)}:refresh`, '1', REFRESH_SECONDS);
}

/** Test seam: forgets what this process holds. */
export function _resetLibraryCopiesForTest(): void {
	store = null;
}
