import { randomBytes } from 'crypto';
import Redis from 'ioredis';

/**
 * One writer at a time for a rex-direct name: its row and its DNS records.
 *
 * `register` writes a server's records and then stores the IPs they hold; the idle
 * sweep deletes them and then clears the IPs. Run at once, on two of the web replicas,
 * the sweep could delete a record `register` had just written, or `register` could skip a
 * write because the IP of a record being deleted was still stored. Either way the
 * server's name stopped resolving until its next call, 6 hours later. Redis is what
 * every replica shares, so the lock lives there.
 */
const key = (machineIdentifier: string) => `rex-direct:lock:${machineIdentifier}`;

// Longer than any holder: at most twelve Cloudflare calls of 10 s each
// (`utils/rexDirectDns`) and one 5 s connect back (`utils/rexDirectReach`).
const LOCK_TTL_S = 180;
const RETRY_MS = 100;

// Deletes the key only while it still holds this holder's token, so a holder whose
// lock expired cannot release the next holder's.
const RELEASE_SCRIPT =
	'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

let client: Redis | null = null;

function redis(): Redis | null {
	if (client) return client;
	const url = process.env.REDIS_URL;
	if (!url) return null;
	client = new Redis(url, {
		maxRetriesPerRequest: 1,
		connectTimeout: 2000,
		commandTimeout: 2000,
	});
	// A connection failure surfaces as a rejected command below; without a listener
	// ioredis also reports it as an unhandled error event.
	client.on('error', () => {});
	return client;
}

export type RexDirectLockResult<T> =
	{ status: 'done'; value: T } | { status: 'busy' } | { status: 'unavailable' };

/**
 * Run `work` holding this server's lock. `busy`: someone else held it for all of
 * `waitMs`. `unavailable`: Redis is not configured or does not answer. `work` has not
 * run in either case, and the caller decides what that means for it.
 *
 * `holdOnError` leaves the lock to its TTL when `work` throws, for work whose failed call
 * may still take effect: a DELETE that timed out here can reach the zone later, and must
 * not land on a record `register` has written since.
 */
export async function withRexDirectLock<T>(
	machineIdentifier: string,
	waitMs: number,
	work: () => Promise<T>,
	{ holdOnError = false } = {}
): Promise<RexDirectLockResult<T>> {
	const connection = redis();
	if (!connection) return { status: 'unavailable' };
	const token = randomBytes(16).toString('hex');
	const deadline = Date.now() + waitMs;
	for (;;) {
		try {
			const taken = await connection.set(
				key(machineIdentifier),
				token,
				'EX',
				LOCK_TTL_S,
				'NX'
			);
			if (taken === 'OK') break;
		} catch {
			return { status: 'unavailable' };
		}
		if (Date.now() >= deadline) return { status: 'busy' };
		await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
	}
	let failed = true;
	try {
		const value = await work();
		failed = false;
		return { status: 'done', value };
	} finally {
		// If the release fails, the TTL frees it.
		if (!failed || !holdOnError) {
			await connection
				.eval(RELEASE_SCRIPT, 1, key(machineIdentifier), token)
				.catch(() => undefined);
		}
	}
}
