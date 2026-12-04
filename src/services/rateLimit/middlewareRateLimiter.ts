import Redis from 'ioredis';

import { RATE_LIMIT_CONFIGS } from './configs';

// Re-exported so every existing importer keeps working; the numbers themselves
// live in `./configs`, which a page can import without pulling ioredis in.
export { RATE_LIMIT_CONFIGS };

export const REDIS_CHECK_INTERVAL = 30_000; // Re-check Redis availability every 30s

export interface RateLimitResult {
	success: boolean;
	remaining: number;
	reset: number;
	limit: number;
}

/**
 * How much of a budget an identifier has spent, read without spending any.
 *
 * `freesAt` is when the next request would be let through again, in ms, or null
 * while one would be let through now.
 */
export interface RateLimitUsage {
	used: number;
	limit: number;
	windowSeconds: number;
	freesAt: number | null;
}

export interface RateLimitConfig {
	rateLimit: number;
	windowSeconds: number;
	/**
	 * Counter bucket. Two configs sharing a name share a budget, so every entry
	 * in RATE_LIMIT_CONFIGS names itself. An ad-hoc config may leave it out and
	 * gets a bucket derived from its own shape instead.
	 */
	name?: string;
	/**
	 * Whether a refused request takes a slot in the window. Defaults to true,
	 * which is what a client-facing budget wants: a caller that keeps hammering
	 * stays locked out. A budget DMM spends against an upstream wants false,
	 * because there a refusal never reached the upstream and must not keep the
	 * window full after the requests that did reach it have aged out.
	 */
	countRefused?: boolean;
}

/**
 * The per-identifier counter a config draws from.
 */
export function rateLimitBucket(config: RateLimitConfig): string {
	return config.name ?? `${config.rateLimit}p${config.windowSeconds}`;
}

// Every DMM Cast addon's path prefix; Real-Debrid's has no suffix. The
// Premiumize, Offcloud and Debrid-Link stream routes wrapped the limiter from the
// start but were missing here, so they ran on `default` keyed on the client
// address instead of the stream budget.
const CAST_ADDON = String.raw`^\/api\/stremio(?:-(?:tb|ad|pm|dl|oc))?\/`;
const CAST_STREAM_PATH = new RegExp(`${CAST_ADDON}[A-Za-z0-9]+\\/stream\\/`);
const CAST_USERID = new RegExp(`${CAST_ADDON}([A-Za-z0-9]{10,})`);
const CAST_STREAM_ITEM = new RegExp(`${CAST_ADDON}[A-Za-z0-9]{10,}\\/stream\\/[^/]+\\/([^/]+)$`);

// Longer than any real item id (`kitsu:12345:678`, `tt12345678:12:345`); only
// keeps a junk path segment from becoming a junk-sized limiter key.
const MAX_STREAM_ITEM_KEY = 64;

/**
 * The item a stream request asks for, spelled one way however it arrived.
 *
 * Clients send the same episode as `tt0437005%3A24%3A4.json` and as
 * `tt0437005:24:4.json`, and nothing stops `TT0437005:024:04.json`. Each spelling
 * would otherwise be a fresh budget for the same work, so decoding, the `.json`
 * suffix, case and leading zeros are all folded away. Folding can only merge two
 * spellings into one budget, never split one item into two. The media type is
 * left out on purpose for the same reason.
 */
export function streamItemKey(segment: string): string {
	let id = segment;
	try {
		id = decodeURIComponent(segment);
	} catch {
		// A malformed escape is its own spelling; keep it as sent.
	}
	return id
		.trim()
		.replace(/\.json$/i, '')
		.trim()
		.toLowerCase()
		.replace(/\d+/g, (digits) => digits.replace(/^0+(?=\d)/, ''))
		.slice(0, MAX_STREAM_ITEM_KEY);
}

/**
 * Determine which rate limit config to use based on the path
 */
export function getRateLimitConfig(pathname: string): RateLimitConfig {
	// Stream endpoints: /api/stremio[-tb|-ad|-pm|-dl|-oc]/USERID/stream/...
	if (CAST_STREAM_PATH.test(pathname)) {
		return RATE_LIMIT_CONFIGS.stream;
	}
	// Torrents API endpoints
	if (pathname.startsWith('/api/torrents')) {
		return RATE_LIMIT_CONFIGS.torrents;
	}
	return RATE_LIMIT_CONFIGS.default;
}

/**
 * In-memory fallback rate limiter using a Map
 * Supports per-request config for different rate limits based on endpoint
 */
export class InMemoryRateLimiter {
	private map = new Map<string, { count: number; resetTime: number; windowSeconds: number }>();

	check(identifier: string, config: RateLimitConfig): RateLimitResult {
		const now = Date.now();
		const windowMs = config.windowSeconds * 1000;
		// Bucket per config, not per window - see rateLimitBucket
		const key = `${identifier}:${rateLimitBucket(config)}`;
		const userLimit = this.map.get(key);

		// Clean up old entries periodically (1% chance per request)
		if (Math.random() < 0.01) {
			this.cleanup(now);
		}

		if (!userLimit || now > userLimit.resetTime) {
			this.map.set(key, {
				count: 1,
				resetTime: now + windowMs,
				windowSeconds: config.windowSeconds,
			});
			return {
				success: true,
				remaining: config.rateLimit - 1,
				reset: now + windowMs,
				limit: config.rateLimit,
			};
		}

		if (userLimit.count >= config.rateLimit) {
			return {
				success: false,
				remaining: 0,
				reset: userLimit.resetTime,
				limit: config.rateLimit,
			};
		}

		userLimit.count++;
		return {
			success: true,
			remaining: config.rateLimit - userLimit.count,
			reset: userLimit.resetTime,
			limit: config.rateLimit,
		};
	}

	peek(identifier: string, config: RateLimitConfig): RateLimitUsage {
		const entry = this.map.get(`${identifier}:${rateLimitBucket(config)}`);
		const now = Date.now();
		const used = entry && now <= entry.resetTime ? entry.count : 0;
		return {
			used,
			limit: config.rateLimit,
			windowSeconds: config.windowSeconds,
			freesAt: used >= config.rateLimit ? entry!.resetTime : null,
		};
	}

	cleanup(now: number = Date.now()): void {
		for (const [key, value] of this.map.entries()) {
			if (now > value.resetTime) {
				this.map.delete(key);
			}
		}
	}

	clear(): void {
		this.map.clear();
	}

	size(): number {
		return this.map.size;
	}
}

/**
 * Redis-based rate limiter using sliding window with sorted sets
 * Supports per-request config for different rate limits based on endpoint
 */
export class RedisRateLimiter {
	constructor(private client: Redis) {}

	async check(identifier: string, config: RateLimitConfig): Promise<RateLimitResult> {
		// Bucket per config, not per window - see rateLimitBucket
		const key = `ratelimit:${identifier}:${rateLimitBucket(config)}`;
		const now = Math.floor(Date.now() / 1000);
		const windowStart = now - config.windowSeconds;

		// Use Redis pipeline for atomic operations
		const pipeline = this.client.pipeline();

		// Remove old entries outside the window
		pipeline.zremrangebyscore(key, 0, windowStart);
		// Add current request
		const member = `${now}:${Math.random()}`;
		pipeline.zadd(key, now, member);
		// Count requests in window
		pipeline.zcard(key);
		// Set expiry
		pipeline.expire(key, config.windowSeconds);

		const results = await pipeline.exec();
		const count = (results?.[2]?.[1] as number) || 0;

		const success = count <= config.rateLimit;
		const remaining = Math.max(0, config.rateLimit - count);
		const reset = (now + config.windowSeconds) * 1000;

		// The in-memory limiter never counts a refusal, so this is the one path
		// that needs to take it back out.
		if (!success && config.countRefused === false) {
			await this.client.zrem(key, member);
		}

		return { success, remaining, reset, limit: config.rateLimit };
	}

	/**
	 * Reads what `check` would count, and writes nothing: no trim, no entry, no
	 * expiry bump. `check` trims everything at or before the window start, so the
	 * lower bound here is exclusive to count exactly the members it keeps.
	 *
	 * One MULTI, so the count and the member that dates `freesAt` come from the
	 * same snapshot: another replica's `check` can trim the set between two
	 * separate reads and leave a full budget with no time it frees up.
	 */
	async peek(identifier: string, config: RateLimitConfig): Promise<RateLimitUsage> {
		const key = `ratelimit:${identifier}:${rateLimitBucket(config)}`;
		const windowStart = Math.floor(Date.now() / 1000) - config.windowSeconds;
		// A budget that counts refusals can hold more than its limit. The next
		// request goes through once all but `limit - 1` of the members have aged
		// out, so the one that has to age out last is the `limit`-th newest,
		// whatever the count: it can be asked for in the same transaction.
		const results = await this.client
			.multi()
			.zcount(key, `(${windowStart}`, '+inf')
			.zrevrangebyscore(
				key,
				'+inf',
				`(${windowStart}`,
				'WITHSCORES',
				'LIMIT',
				config.rateLimit - 1,
				1
			)
			.exec();
		if (!results) throw new Error('Rate limit peek transaction was discarded');
		const [[countError, count], [rangeError, range]] = results;
		if (countError) throw countError;
		if (rangeError) throw rangeError;

		const used = Number(count);
		const score = (range as string[])[1];
		const freesAt =
			used >= config.rateLimit && score !== undefined
				? (Number(score) + config.windowSeconds) * 1000
				: null;

		return { used, limit: config.rateLimit, windowSeconds: config.windowSeconds, freesAt };
	}
}

/**
 * Hybrid rate limiter that uses Redis when available, falls back to in-memory
 * Supports per-request config for different rate limits based on endpoint
 */
export class HybridRateLimiter {
	private redis: Redis | null = null;
	private redisRateLimiter: RedisRateLimiter | null = null;
	private inMemoryRateLimiter: InMemoryRateLimiter;
	private redisAvailable = true;
	private lastRedisCheck = 0;

	constructor(private redisUrl: string | undefined) {
		this.inMemoryRateLimiter = new InMemoryRateLimiter();
	}

	private initRedis(): Redis | null {
		if (this.redis) return this.redis;

		if (!this.redisUrl) {
			console.warn('[RateLimit] REDIS_URL not configured, using in-memory fallback');
			this.redisAvailable = false;
			return null;
		}

		try {
			this.redis = new Redis(this.redisUrl, {
				maxRetriesPerRequest: 1,
				retryStrategy: () => null,
				connectTimeout: 2000,
				commandTimeout: 1000,
				lazyConnect: true,
			});

			this.redis.on('error', (err) => {
				console.error('[RateLimit] Redis error:', err.message);
				this.redisAvailable = false;
			});

			this.redis.on('connect', () => {
				console.log('[RateLimit] Redis connected');
				this.redisAvailable = true;
			});

			this.redisRateLimiter = new RedisRateLimiter(this.redis);
			return this.redis;
		} catch (error) {
			console.error('[RateLimit] Failed to initialize Redis:', error);
			this.redisAvailable = false;
			return null;
		}
	}

	async check(identifier: string, config: RateLimitConfig): Promise<RateLimitResult> {
		const client = this.initRedis();
		const now = Date.now();

		// Try Redis if available
		if (client && this.redisRateLimiter && this.redisAvailable) {
			try {
				return await this.redisRateLimiter.check(identifier, config);
			} catch (error) {
				console.error('[RateLimit] Redis error, falling back to in-memory:', error);
				this.redisAvailable = false;
				this.lastRedisCheck = now;
			}
		} else {
			// Re-enable Redis check periodically
			if (!this.redisAvailable && now - this.lastRedisCheck > REDIS_CHECK_INTERVAL) {
				this.redisAvailable = true;
				this.lastRedisCheck = now;
			}
		}

		return this.inMemoryRateLimiter.check(identifier, config);
	}

	/**
	 * `check` without spending: the same store answers, so the count is the one
	 * enforced. It runs the same 30-second Redis retry as `check`, so a replica
	 * that lost Redis once does not answer reads from its in-memory map for good.
	 * Unlike `check` it tries Redis on the call that re-enables it: a failed read
	 * costs nothing and falls back below.
	 */
	async peek(identifier: string, config: RateLimitConfig): Promise<RateLimitUsage> {
		const client = this.initRedis();
		const now = Date.now();
		if (!this.redisAvailable && now - this.lastRedisCheck > REDIS_CHECK_INTERVAL) {
			this.redisAvailable = true;
			this.lastRedisCheck = now;
		}
		if (client && this.redisRateLimiter && this.redisAvailable) {
			try {
				return await this.redisRateLimiter.peek(identifier, config);
			} catch (error) {
				console.error('[RateLimit] Redis error, falling back to in-memory:', error);
				this.redisAvailable = false;
				this.lastRedisCheck = Date.now();
			}
		}
		return this.inMemoryRateLimiter.peek(identifier, config);
	}

	isRedisAvailable(): boolean {
		return this.redisAvailable;
	}

	async disconnect(): Promise<void> {
		if (this.redis) {
			await this.redis.quit();
			this.redis = null;
			this.redisRateLimiter = null;
		}
	}
}

/**
 * Get client IP from request headers.
 * Priority: x-real-ip (nginx) > cf-connecting-ip (Cloudflare) > x-forwarded-for > unknown
 *
 * x-real-ip comes first because the proxy in front of DMM overwrites it with the
 * connecting address. It does not touch cf-connecting-ip, so a client could send
 * any value there and get a fresh rate-limit budget per request (or claim a
 * whitelisted IP). cf-connecting-ip still serves a self-hosted DMM behind a
 * Cloudflare tunnel, which sets no x-real-ip.
 */
export function getClientIp(
	cfConnectingIp: string | null,
	xRealIp: string | null,
	xForwardedFor: string | null
): string {
	if (xRealIp?.trim()) {
		return xRealIp.trim();
	}
	if (cfConnectingIp?.trim()) {
		return cfConnectingIp.trim();
	}
	if (xForwardedFor?.trim()) {
		return xForwardedFor.split(',')[0]?.trim() || 'unknown';
	}
	return 'unknown';
}

/**
 * Extract identifier for rate limiting
 * - For DMM Cast stream endpoints: the user ID and the requested item
 * - For other DMM Cast endpoints: the user ID from the path
 * - For Torrents endpoints: always use IP
 * - Anything else falls back to the IP
 */
export function extractIdentifier(
	pathname: string,
	cfConnectingIp: string | null,
	xRealIp: string | null,
	xForwardedFor: string | null
): string {
	// For torrents API, always use IP-based rate limiting
	if (pathname.startsWith('/api/torrents')) {
		return getClientIp(cfConnectingIp, xRealIp, xForwardedFor);
	}

	// For Stremio API, try to extract user ID from path
	const userId = pathname.match(CAST_USERID)?.[1];
	if (userId) {
		// The stream budget is per item, not per viewer. When playback starts,
		// Stremio asks for the next episode's streams so it can autoplay into
		// it; keyed on the viewer alone, that ask was refused whenever play was
		// pressed within the window of opening the list, and autoplay with it.
		// Asking for the same item again inside the window is still refused.
		const item = pathname.match(CAST_STREAM_ITEM)?.[1];
		return item === undefined ? userId : `${userId}:${streamItemKey(item)}`;
	}

	// Fallback to IP
	return getClientIp(cfConnectingIp, xRealIp, xForwardedFor);
}

/**
 * Check if path should be rate limited
 */
export function shouldRateLimit(pathname: string): boolean {
	return pathname.startsWith('/api/stremio') || pathname.startsWith('/api/torrents');
}
