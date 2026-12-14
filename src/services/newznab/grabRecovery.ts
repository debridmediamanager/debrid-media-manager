import { nativeReleaseId, type UsenetResult } from '@/services/nzb2rd';
import { RedisWithMemory } from '@/services/torznab/redisWithMemory';
import { deadPostings } from '@/services/usenetCopies';

// These postings are usable only here. The NZB uploader's copy list is
// deliberately restricted to the indexers its own download route can reach.
let cache: RedisWithMemory | undefined;
const store = () => (cache ??= new RedisWithMemory(process.env.REDIS_URL, 500));
const missingKey = (id: string) => 'newznab:missing:' + id;
const copiesKey = (id: string) => 'newznab:copies:' + id;
const failedKey = (budget: string, id: string) => `newznab:failed:${budget}:${id}`;
const HOUR = 3600;

// Match the ID that toRssItem hands to the client, including old cached GUID URLs.
function postingId(row: UsenetResult) {
	const split = row.id.indexOf(':');
	if (split < 1) return;
	const native = nativeReleaseId(row.id.slice(split + 1));
	if (native) return row.id.slice(0, split + 1) + native;
}

// Only write for the page handed out, including cache hits. Look across the
// entire filtered answer for exact matches, even beyond the client's limit.
export async function rememberCopies(results: UsenetResult[], page: UsenetResult[]) {
	const groups = new Map<string, Set<string>>();
	const key = (row: UsenetResult) => row.size + ':' + row.title;
	for (const row of page) {
		if (row.size > 0 && row.title.trim()) groups.set(key(row), new Set());
	}
	for (const row of results) {
		const group = groups.get(key(row));
		if (!group) continue;
		const id = postingId(row);
		if (id) group.add(id);
	}
	const entries: [string, string, number][] = [];
	for (const row of page) {
		const group = groups.get(key(row));
		if (!group || group.size < 2) continue;
		const id = postingId(row);
		if (!id) continue;
		const copies = [...group].filter((other) => other !== id).slice(0, 8);
		entries.push([copiesKey(id), JSON.stringify(copies), HOUR]);
	}
	if (entries.length) await store().set(entries);
}

export async function markMissing(id: string) {
	await store().set([[missingKey(id), '1', HOUR]]);
}

/**
 * A grab that failed is answered from memory for a while, so a client retrying
 * it every few seconds (one did 73 times in 5 minutes on 2026-12-14) reaches no
 * upstream and spends nothing. A release that is gone stays failed for the
 * longest wait. An upstream error or a spent upstream cap may clear on its own,
 * so it is held briefly at first and longer each time it fails again.
 *
 * Per sponsorship: one sponsor's failure never holds back another's grab of the
 * same release, which still tries the upstream (or the copies) as before.
 */
export const FAILED_GRAB_MAX_SECONDS = 600;
const TRANSIENT_FIRST_SECONDS = 30;

export async function markFailed(budget: string, id: string, transient: boolean) {
	const [raw] = await store().get([failedKey(budget, id)]);
	const failures = (Number(raw?.split('|')[1]) || 0) + 1;
	const seconds = transient
		? Math.min(FAILED_GRAB_MAX_SECONDS, TRANSIENT_FIRST_SECONDS * 2 ** (failures - 1))
		: FAILED_GRAB_MAX_SECONDS;
	const until = Date.now() + seconds * 1000;
	// Remembered past its own wait, so a failure right after it counts as a repeat.
	await store().set([
		[failedKey(budget, id), `${until}|${failures}`, FAILED_GRAB_MAX_SECONDS * 2],
	]);
}

/** When a recent failure of this posting stops being answered from memory, if one is. */
export async function failedUntil(budget: string, id: string): Promise<number | undefined> {
	const [raw] = await store().get([failedKey(budget, id)]);
	const until = Number(raw?.split('|')[0]);
	return until > Date.now() ? until : undefined;
}

export async function isMissing(id: string) {
	return !!(await store().get([missingKey(id)]))[0];
}

export async function replacementFor(id: string, enabled: Set<string>, capped: boolean) {
	const [raw] = await store().get([copiesKey(id)]);
	if (!raw) return;
	const copies = (JSON.parse(raw) as string[]).filter((other) => {
		const prefix = other.split(':', 1)[0];
		return enabled.has(prefix) && (!capped || !id.startsWith(prefix + ':'));
	});
	if (!copies.length) return;
	const [missing, dead] = await Promise.all([
		store().get(copies.map(missingKey)),
		deadPostings(copies),
	]);
	return copies.find((other, i) => !missing[i] && !dead.has(other.toLowerCase()));
}

/** Each endpoint test starts with its own store, like the limiter. */
export function _resetGrabRecoveryForTest() {
	cache = undefined;
}
