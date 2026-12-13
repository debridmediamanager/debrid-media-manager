import {
	parsePolled,
	polledKey,
	type WantedPolled,
	type WantedTakes,
} from '@/services/database/wantedItems';
import { repository as db } from '@/services/repository';
import { RedisWithMemory } from '@/services/torznab/redisWithMemory';

/**
 * When a sponsor's zurg last read its wanted list, and what it said it takes.
 * Server only: it holds the Redis client, which the browser bundle cannot.
 *
 * Each zurg reads its list about once a minute. That read used to stamp
 * `lastPolledAt` on every row of the list, 30k-40k row updates a minute across the
 * fleet, which on 2026-12-13 was 97% of the MySQL binlog (55 GB a day) and filled
 * dmm's disk. A read now goes to the Redis the replicas share; MySQL's `Cache` row
 * is written at most once per `POLLED_FLUSH_SECONDS` per sponsor, or at once when
 * what the zurg takes changes, so a read survives a Redis that evicted it
 * (dmm-01's runs `allkeys-lru`) or lost it.
 */
export const POLLED_FLUSH_SECONDS = 60 * 60;
const POLLED_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Set while this sponsor's read is already in MySQL for the hour. */
const flushKey = (shortId: string) => `wanted:polled-flush:v1:${shortId}`;

let store: RedisWithMemory | null = null;
const cache = () => (store ??= new RedisWithMemory(process.env.REDIS_URL, 1000));

/** The sponsor's last read: Redis's, else MySQL's; `at` null before the first. */
export async function wantedPolled(shortId: string): Promise<WantedPolled> {
	const [cached] = await cache().get([polledKey(shortId)]);
	const hot = parsePolled(cached);
	return hot.at ? hot : db.wantedPolledRecord(shortId);
}

/**
 * Records that the sponsor's zurg read the list, for the page's "last checked", and
 * what it said it takes, so Send to zurg is offered only where an NZB can be played.
 * `takes` null is a zurg that did not say, and replaces what an earlier one said.
 */
export async function touchWantedPolled(
	shortId: string,
	takes: WantedTakes[] | null = null
): Promise<void> {
	const value = { at: new Date().toISOString(), takes };
	const redis = cache();
	const [previous] = await redis.get([polledKey(shortId)]);
	await redis.set([[polledKey(shortId), JSON.stringify(value), POLLED_TTL_SECONDS]]);
	const takesChanged =
		!previous || JSON.stringify(parsePolled(previous).takes) !== JSON.stringify(takes);
	const due = await redis.setIfAbsent(flushKey(shortId), '1', POLLED_FLUSH_SECONDS);
	if (due || takesChanged) await db.saveWantedPolled(shortId, value);
}
