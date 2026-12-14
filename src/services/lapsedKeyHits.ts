import Redis from 'ioredis';

/**
 * Which lapsed sponsors still have tools calling DMM with their key.
 *
 * Every place DMM refuses a key (or a sponsor token minted from one) because the
 * sponsorship behind it ended records a hit here, per Sponsorship ID: when it was
 * last seen, on which surface, and how often per UTC day. A tool still knocking
 * weeks after the lapse is the clearest sign the person still needs it, so
 * gatekeeper reads these through `/api/internal/lapsed-key-hits` to decide whom
 * to contact first.
 *
 * Only a key that resolved to a `Sponsors` row is recorded, never an unknown or
 * malformed one, so random key spam cannot write anything. Writes are capped per
 * sponsorship per minute, since an *arr fleet polling every few seconds would
 * otherwise write on every poll.
 *
 * Best effort: recording must never slow or fail the request it rides on, so the
 * caller awaits nothing and every error is swallowed.
 *
 * Redis layout, all expiring 30 days after the last hit:
 * - `lapsed-key:seen` sorted set, member = Sponsorship ID, score = last hit (ms).
 * - `lapsed-key:sponsor:<Sponsorship ID>` hash: `githubUsername`, `firstSeen`,
 *   `lastSeen` (ms), `seen:<surface>` = that surface's last hit (ms) and
 *   `day:<YYYY-MM-DD>` = that UTC day's hit count.
 */

/** Where a lapsed key was refused. */
export type LapsedSurface =
	| 'torznab'
	| 'newznab'
	| 'arr'
	| 'zurg'
	| 'sponsor-api'
	| 'metadata'
	| 'sabnzbd'
	| 'jellyfin-plugins'
	| 'emby-plugins'
	| 'cast'
	| 'sponsor-token'
	| 'nzb2rd'
	| 'debrid-uploader'
	| 'rex-direct'
	| 'kodi'
	| 'link'
	| 'browser-state'
	| 'season-paging';

export const LAPSED_HITS_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Writes per sponsorship per minute, per DMM instance; hits beyond it are dropped. */
export const LAPSED_HITS_PER_MINUTE = 6;

const SEEN_KEY = 'lapsed-key:seen';
const SPONSOR_PREFIX = 'lapsed-key:sponsor:';
const DAY_MS = 24 * 60 * 60 * 1000;
const TTL_MS = LAPSED_HITS_TTL_SECONDS * 1000;
/** Bounds the in-process rate-cap map against a flood of distinct sponsorships. */
const CAP_MAX_ENTRIES = 5_000;

/** The sponsorship a refused key resolved to. */
export interface LapsedSponsor {
	isSponsor: boolean;
	shortId: string;
	githubUsername: string;
}

export interface LapsedKeyHit {
	sponsorshipId: string;
	githubUsername: string;
	firstSeen: string;
	lastSeen: string;
	/** Hits on the UTC days from `since` on, as capped by LAPSED_HITS_PER_MINUTE. */
	hits: number;
	/** Each surface's last hit at or after `since`. */
	surfaces: Partial<Record<LapsedSurface, string>>;
	/** Hits per UTC day from `since` on. */
	daily: Record<string, number>;
}

type Multi = {
	hset(key: string, values: Record<string, string | number>): Multi;
	hsetnx(key: string, field: string, value: string | number): Multi;
	hincrby(key: string, field: string, by: number): Multi;
	hdel(key: string, ...fields: string[]): Multi;
	expire(key: string, seconds: number): Multi;
	zadd(key: string, score: number, member: string): Multi;
	zremrangebyscore(key: string, min: string | number, max: string | number): Multi;
	hgetall(key: string): Multi;
	exec(): Promise<Array<[Error | null, unknown]> | null>;
};

/** The ioredis commands the store uses, so a test can hand it a fake. */
export interface LapsedHitsRedis {
	multi(): Multi;
	zrangebyscore(key: string, min: string | number, max: string | number): Promise<string[]>;
}

function utcDay(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

export class LapsedKeyHitStore {
	private window = new Map<string, { start: number; count: number }>();

	constructor(
		private client: () => LapsedHitsRedis | null,
		private perMinute: number = LAPSED_HITS_PER_MINUTE
	) {}

	/** Whether this sponsorship may write again in the current minute. */
	private allow(shortId: string, now: number): boolean {
		const entry = this.window.get(shortId);
		if (entry && now - entry.start < 60_000) {
			if (entry.count >= this.perMinute) return false;
			entry.count++;
			return true;
		}
		if (!entry && this.window.size >= CAP_MAX_ENTRIES) {
			for (const [id, e] of this.window) {
				if (now - e.start >= 60_000) this.window.delete(id);
			}
			if (this.window.size >= CAP_MAX_ENTRIES) return false;
		}
		this.window.set(shortId, { start: now, count: 1 });
		return true;
	}

	/**
	 * Records one hit. Resolves without writing when the cap is reached, and
	 * rejects only when Redis does; `recordLapsedKeyHit` swallows that.
	 */
	async record(
		sponsor: { shortId: string; githubUsername: string },
		surface: LapsedSurface,
		now: number = Date.now()
	): Promise<boolean> {
		if (!this.allow(sponsor.shortId, now)) return false;
		const client = this.client();
		if (!client) return false;

		const key = `${SPONSOR_PREFIX}${sponsor.shortId}`;
		// Day fields older than the window, so a sponsor whose tool never stops
		// does not grow the hash forever. A week of them covers a gap in hits.
		const stale = Array.from({ length: 7 }, (_, i) => `day:${utcDay(now - (31 + i) * DAY_MS)}`);
		const results = await client
			.multi()
			.hsetnx(key, 'firstSeen', now)
			.hset(key, {
				githubUsername: sponsor.githubUsername,
				lastSeen: now,
				[`seen:${surface}`]: now,
			})
			.hincrby(key, `day:${utcDay(now)}`, 1)
			.hdel(key, ...stale)
			.expire(key, LAPSED_HITS_TTL_SECONDS)
			.zadd(SEEN_KEY, now, sponsor.shortId)
			.zremrangebyscore(SEEN_KEY, '-inf', now - TTL_MS)
			.expire(SEEN_KEY, LAPSED_HITS_TTL_SECONDS)
			.exec();
		const failed = results?.find(([error]) => error)?.[0];
		if (failed) throw failed;
		return true;
	}

	/** Every sponsorship with a hit at or after `since` (ms), most recent first. */
	async list(since: number): Promise<LapsedKeyHit[]> {
		const client = this.client();
		if (!client) throw new Error('Redis is not configured');

		const ids = await client.zrangebyscore(SEEN_KEY, since, '+inf');
		if (ids.length === 0) return [];
		const multi = client.multi();
		for (const id of ids) multi.hgetall(`${SPONSOR_PREFIX}${id}`);
		const results = (await multi.exec()) ?? [];

		const sinceDay = utcDay(since);
		const out: LapsedKeyHit[] = [];
		results.forEach(([error, raw], i) => {
			if (error) throw error;
			const hit = parseHit(ids[i], raw as Record<string, string>, since, sinceDay);
			if (hit) out.push(hit);
		});
		return out.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
	}
}

function parseHit(
	sponsorshipId: string,
	raw: Record<string, string> | null,
	since: number,
	sinceDay: string
): LapsedKeyHit | null {
	if (!raw || !raw.lastSeen) return null;
	const lastSeen = Number(raw.lastSeen);
	if (!(lastSeen >= since)) return null;

	const surfaces: Partial<Record<LapsedSurface, string>> = {};
	const daily: Record<string, number> = {};
	let hits = 0;
	for (const [field, value] of Object.entries(raw)) {
		if (field.startsWith('seen:')) {
			const at = Number(value);
			if (at >= since) {
				surfaces[field.slice(5) as LapsedSurface] = new Date(at).toISOString();
			}
		} else if (field.startsWith('day:')) {
			const day = field.slice(4);
			if (day >= sinceDay) {
				daily[day] = Number(value);
				hits += Number(value);
			}
		}
	}
	return {
		sponsorshipId,
		githubUsername: raw.githubUsername ?? '',
		firstSeen: new Date(Number(raw.firstSeen ?? lastSeen)).toISOString(),
		lastSeen: new Date(lastSeen).toISOString(),
		hits,
		surfaces,
		daily: Object.fromEntries(Object.entries(daily).sort(([a], [b]) => a.localeCompare(b))),
	};
}

let redis: Redis | null = null;

function defaultClient(): LapsedHitsRedis | null {
	if (!process.env.REDIS_URL) return null;
	if (!redis) {
		redis = new Redis(process.env.REDIS_URL, {
			maxRetriesPerRequest: 1,
			connectTimeout: 2000,
			commandTimeout: 1000,
			lazyConnect: true,
		});
		redis.on('error', () => {}); // an unhandled 'error' event would crash the process
	}
	return redis as unknown as LapsedHitsRedis;
}

let store: LapsedKeyHitStore | null = null;

export function getLapsedKeyHitStore(): LapsedKeyHitStore {
	if (!store) store = new LapsedKeyHitStore(defaultClient);
	return store;
}

/** For tests: replaces the shared store, or restores the default with null. */
export function setLapsedKeyHitStoreForTests(next: LapsedKeyHitStore | null): void {
	store = next;
}

/**
 * Records a refusal when `sponsor` is a sponsorship that exists and has lapsed;
 * does nothing for an active one or for no sponsorship at all (an unknown key).
 * Never throws and never makes the caller wait.
 */
export function recordLapsedKeyHit(
	sponsor: LapsedSponsor | null | undefined,
	surface: LapsedSurface
): void {
	if (!sponsor || sponsor.isSponsor || !sponsor.shortId) return;
	try {
		getLapsedKeyHitStore()
			.record(sponsor, surface)
			.catch((error: unknown) => {
				console.debug(
					'Recording a lapsed key hit failed:',
					error instanceof Error ? error.message : String(error)
				);
			});
	} catch (error) {
		console.debug(
			'Recording a lapsed key hit failed:',
			error instanceof Error ? error.message : String(error)
		);
	}
}
