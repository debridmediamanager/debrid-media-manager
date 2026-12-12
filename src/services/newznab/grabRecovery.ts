import { nativeReleaseId, type UsenetResult } from '@/services/nzb2rd';
import { RedisWithMemory } from '@/services/torznab/redisWithMemory';
import { deadPostings } from '@/services/usenetCopies';

// These postings are usable only here. The NZB uploader's copy list is
// deliberately restricted to the indexers its own download route can reach.
let cache: RedisWithMemory | undefined;
const store = () => (cache ??= new RedisWithMemory(process.env.REDIS_URL, 500));
const missingKey = (id: string) => 'newznab:missing:' + id;
const copiesKey = (id: string) => 'newznab:copies:' + id;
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
