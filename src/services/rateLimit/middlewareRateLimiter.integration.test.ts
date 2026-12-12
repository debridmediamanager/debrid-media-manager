import grabs from '@/test/fixtures/newznab/grab-recovery-2026-12-12.json';
import fixture from '@/test/fixtures/stremioStreamRateLimit/npm-access-log.json';
import torznabTraffic from '@/test/fixtures/torznabRateLimit/zurg-acquisition-2026-10-06.json';
import { createMockResponse } from '@/test/utils/api';
import { castStreamRequest, parseNpmAccessLine } from '@/test/utils/npmAccessLog';
import Redis from 'ioredis';
import { GenericContainer, StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
	extractIdentifier,
	getRateLimitConfig,
	HybridRateLimiter,
	RATE_LIMIT_CONFIGS,
	rateLimitBucket,
	REDIS_CHECK_INTERVAL,
	RedisRateLimiter,
} from './middlewareRateLimiter';

let dockerAvailable = false;
try {
	const { getContainerRuntimeClient } = await import('testcontainers');
	await getContainerRuntimeClient();
	dockerAvailable = true;
} catch {
	dockerAvailable = false;
}

describe.skipIf(!dockerAvailable)('Redis Rate Limiter Integration Tests', () => {
	let container: StartedTestContainer;
	let redisUrl: string;
	let redis: Redis;

	beforeAll(async () => {
		// Start Redis container
		container = await new GenericContainer('redis:7-alpine')
			.withExposedPorts(6379)
			.withStartupTimeout(60000)
			.start();

		const host = container.getHost();
		const port = container.getMappedPort(6379);
		redisUrl = `redis://${host}:${port}`;

		redis = new Redis(redisUrl);
	}, 120000);

	afterAll(async () => {
		if (redis) {
			await redis.quit();
		}
		if (container) {
			await container.stop();
		}
	});

	describe('RedisRateLimiter', () => {
		const testConfig = { rateLimit: 5, windowSeconds: 60 };

		it('should allow requests under the limit', async () => {
			const limiter = new RedisRateLimiter(redis);

			const result1 = await limiter.check('redis-user1', testConfig);
			expect(result1.success).toBe(true);
			expect(result1.remaining).toBe(4);
			expect(result1.limit).toBe(5);

			const result2 = await limiter.check('redis-user1', testConfig);
			expect(result2.success).toBe(true);
			expect(result2.remaining).toBe(3);
		});

		it('should block requests over the limit', async () => {
			const limiter = new RedisRateLimiter(redis);
			const config = { rateLimit: 3, windowSeconds: 60 };

			// Use up all requests
			for (let i = 0; i < 3; i++) {
				await limiter.check('redis-user2', config);
			}

			const result = await limiter.check('redis-user2', config);
			expect(result.success).toBe(false);
			expect(result.remaining).toBe(0);
		});

		it('should track different users independently', async () => {
			const limiter = new RedisRateLimiter(redis);
			const config = { rateLimit: 2, windowSeconds: 60 };

			// Use up all requests for user3
			await limiter.check('redis-user3', config);
			await limiter.check('redis-user3', config);
			expect((await limiter.check('redis-user3', config)).success).toBe(false);

			// user4 should still be allowed
			const result = await limiter.check('redis-user4', config);
			expect(result.success).toBe(true);
		});

		it('should track different configs independently', async () => {
			const limiter = new RedisRateLimiter(redis);
			const streamConfig = RATE_LIMIT_CONFIGS.stream;
			const defaultConfig = RATE_LIMIT_CONFIGS.default;

			// Use up stream limit (1 req)
			await limiter.check('redis-user5', streamConfig);
			expect((await limiter.check('redis-user5', streamConfig)).success).toBe(false);

			// Default should still work (different window)
			const result = await limiter.check('redis-user5', defaultConfig);
			expect(result.success).toBe(true);
		});

		it('should include reset timestamp', async () => {
			const limiter = new RedisRateLimiter(redis);
			const before = Date.now();

			const result = await limiter.check('redis-user6', testConfig);

			expect(result.reset).toBeGreaterThanOrEqual(before);
			expect(result.reset).toBeLessThanOrEqual(Date.now() + 61000);
		});

		it('should give same-window configs separate keys', async () => {
			const limiter = new RedisRateLimiter(redis);

			// torrents and sponsor are both 1-per-2s, and zurg used to be a third.
			// Keying on the window alone gave the three of them one shared 1-per-2s
			// budget, so a movie page that fetched sponsor status and then searched
			// 429'd on the search.
			expect((await limiter.check('redis-buckets', RATE_LIMIT_CONFIGS.sponsor)).success).toBe(
				true
			);
			expect(
				(await limiter.check('redis-buckets', RATE_LIMIT_CONFIGS.torrents)).success
			).toBe(true);
			expect((await limiter.check('redis-buckets', RATE_LIMIT_CONFIGS.zurg)).success).toBe(
				true
			);

			const keys = await redis.keys('ratelimit:redis-buckets:*');
			expect(keys.sort()).toEqual([
				'ratelimit:redis-buckets:sponsor',
				'ratelimit:redis-buckets:torrents',
				'ratelimit:redis-buckets:zurg',
			]);
		});

		it('should not count a refused request when countRefused is false', async () => {
			const limiter = new RedisRateLimiter(redis);
			const config = {
				rateLimit: 2,
				windowSeconds: 60,
				name: 'uncounted',
				countRefused: false,
			};

			expect((await limiter.check('redis-uncounted', config)).success).toBe(true);
			expect((await limiter.check('redis-uncounted', config)).success).toBe(true);
			for (let i = 0; i < 5; i++) {
				expect((await limiter.check('redis-uncounted', config)).success).toBe(false);
			}

			// Only the two admitted requests hold the window: counting the refusals
			// would keep a busy caller locked out long after those two expire.
			expect(await redis.zcard('ratelimit:redis-uncounted:uncounted')).toBe(2);
		});

		it.each([RATE_LIMIT_CONFIGS.newznabGrabDay, RATE_LIMIT_CONFIGS.newznabGrab])(
			'keeps rejected retries out of $name and reports the first available slot',
			async (config) => {
				const limiter = new RedisRateLimiter(redis);
				const id = 'replay-' + config.name;
				const key = 'ratelimit:' + id + ':' + config.name;
				const now = Math.floor(Date.now() / 1000);
				const times =
					config.windowSeconds === 86400
						? grabs.seconds.slice(0, 250)
						: Array.from({ length: 15 }, (_, i) => i);
				const start = now - times[times.length - 1] - 5;
				await redis.zadd(key, ...times.flatMap((time, i) => [start + time, String(i)]));
				const { checkRateLimitFor } =
					await vi.importActual<typeof import('./withRateLimit')>('./withRateLimit');
				const check = vi
					.spyOn(HybridRateLimiter.prototype, 'check')
					.mockImplementation(limiter.check.bind(limiter));
				const peek = vi
					.spyOn(HybridRateLimiter.prototype, 'peek')
					.mockImplementation(limiter.peek.bind(limiter));
				try {
					for (let i = 250; i < grabs.seconds.length; i++) {
						const res = createMockResponse();
						expect(await checkRateLimitFor(id, config, res)).toBe(false);
						expect(await redis.zcard(key)).toBe(config.rateLimit);
						expect(Number(res._getHeaders()['X-RateLimit-Reset'])).toBe(
							(start + config.windowSeconds) * 1000
						);
						expect(Number(res._getHeaders()['Retry-After'])).toBeLessThan(
							config.windowSeconds
						);
					}
					expect(await redis.zcard(key)).toBe(config.rateLimit);
					await redis.zrem(key, '0');
					expect((await limiter.check(id, config)).success).toBe(true);
				} finally {
					check.mockRestore();
					peek.mockRestore();
					await redis.del(key);
				}
			}
		);

		it('should handle concurrent requests correctly', async () => {
			const limiter = new RedisRateLimiter(redis);
			const config = { rateLimit: 10, windowSeconds: 60 };

			// Fire 15 concurrent requests
			const promises = Array.from({ length: 15 }, () =>
				limiter.check('redis-concurrent', config)
			);
			const results = await Promise.all(promises);

			const successCount = results.filter((r) => r.success).length;
			const failedCount = results.filter((r) => !r.success).length;

			expect(successCount).toBe(10);
			expect(failedCount).toBe(5);
		});
	});

	describe('HybridRateLimiter', () => {
		const testConfig = { rateLimit: 5, windowSeconds: 60 };

		it('should use Redis when available', async () => {
			const limiter = new HybridRateLimiter(redisUrl);

			const result = await limiter.check('hybrid-user1', testConfig);
			expect(result.success).toBe(true);

			// Verify it's using Redis by checking the key exists
			const keys = await redis.keys('ratelimit:hybrid-user1:*');
			expect(keys.length).toBe(1);

			await limiter.disconnect();
		});

		// The path /api/newznab/usage takes: peek through the wrapper reads the
		// Redis set check wrote, not an empty in-memory map beside it.
		it('peeks at the same Redis counter check spends', async () => {
			const limiter = new HybridRateLimiter(redisUrl);
			await limiter.check('hybrid-peek', testConfig);
			await limiter.check('hybrid-peek', testConfig);

			// Another swarm replica's grab, written straight to Redis: only a peek
			// that reads Redis can see it.
			const key = `ratelimit:hybrid-peek:${rateLimitBucket(testConfig)}`;
			expect(await redis.zcard(key)).toBe(2);
			await redis.zadd(key, Math.floor(Date.now() / 1000), 'other-replica');

			expect((await limiter.peek('hybrid-peek', testConfig)).used).toBe(3);
			expect((await limiter.peek('hybrid-peek', testConfig)).used).toBe(3);
			expect(await redis.zcard(key)).toBe(3);

			await limiter.disconnect();
		});

		// A replica that lost Redis once must come back to it for reads too. Peek
		// used to skip the 30-second retry check runs, so a replica that only
		// served /api/newznab/usage after the blip kept answering from its empty
		// in-memory map for good.
		it('peek retries Redis once the recheck interval has passed', async () => {
			const limiter = new HybridRateLimiter(redisUrl);
			await limiter.check('hybrid-peek-retry', testConfig);
			await limiter.check('hybrid-peek-retry', testConfig);

			const state = limiter as unknown as { redisAvailable: boolean; lastRedisCheck: number };
			state.redisAvailable = false;
			state.lastRedisCheck = Date.now();
			// Inside the interval it stays on the in-memory map, as check does.
			expect((await limiter.peek('hybrid-peek-retry', testConfig)).used).toBe(0);

			state.lastRedisCheck = Date.now() - REDIS_CHECK_INTERVAL - 1;
			expect((await limiter.peek('hybrid-peek-retry', testConfig)).used).toBe(2);
			expect(limiter.isRedisAvailable()).toBe(true);

			await limiter.disconnect();
		});

		it('should fall back to in-memory when Redis URL is not provided', async () => {
			const limiter = new HybridRateLimiter(undefined);

			const result = await limiter.check('hybrid-user2', testConfig);
			expect(result.success).toBe(true);
			expect(result.remaining).toBe(4);

			// Verify no Redis keys were created
			const keys = await redis.keys('ratelimit:hybrid-user2:*');
			expect(keys.length).toBe(0);

			await limiter.disconnect();
		});

		it('should report Redis availability when connected', async () => {
			const limiter = new HybridRateLimiter(redisUrl);
			await limiter.check('test-redis-available', testConfig);
			expect(limiter.isRedisAvailable()).toBe(true);
			await limiter.disconnect();
		});

		it('should enforce rate limits across multiple checks', async () => {
			const limiter = new HybridRateLimiter(redisUrl);
			const config = { rateLimit: 3, windowSeconds: 60 };

			const results = [];
			for (let i = 0; i < 5; i++) {
				results.push(await limiter.check('hybrid-user3', config));
			}

			expect(results[0].success).toBe(true);
			expect(results[1].success).toBe(true);
			expect(results[2].success).toBe(true);
			expect(results[3].success).toBe(false);
			expect(results[4].success).toBe(false);

			await limiter.disconnect();
		});

		it('should handle stream vs default configs separately', async () => {
			const limiter = new HybridRateLimiter(redisUrl);

			// Use up stream limit
			await limiter.check('hybrid-user4', RATE_LIMIT_CONFIGS.stream);
			expect((await limiter.check('hybrid-user4', RATE_LIMIT_CONFIGS.stream)).success).toBe(
				false
			);

			// Default should still work
			const result = await limiter.check('hybrid-user4', RATE_LIMIT_CONFIGS.default);
			expect(result.success).toBe(true);

			await limiter.disconnect();
		});
	});

	// The /newznab grab counter reads the budget the endpoint spends. A read that
	// spent from it, or bumped its expiry, would move the limit it reports.
	describe('RedisRateLimiter.peek', () => {
		const config = { name: 'peekGrabDay', rateLimit: 3, windowSeconds: 86400 };

		// Another replica's check can trim the set between two separate reads. The
		// count and the member that dates `freesAt` have to come from one snapshot,
		// or a full budget is reported with no time it frees up.
		it('reads the count and freesAt from one snapshot', async () => {
			const key = 'ratelimit:peek-race:peekGrabDay';
			const now = Math.floor(Date.now() / 1000);
			await redis.zadd(key, now - 300, 'a', now - 200, 'b', now - 100, 'c');

			// Deletes the key once the first command sent straight to the client
			// has answered: what another replica's trim would do in that gap.
			let interfered = false;
			const racing = new Proxy(redis, {
				get(target, prop, receiver) {
					const value = Reflect.get(target, prop, receiver);
					if (typeof value !== 'function') return value;
					return (...args: unknown[]) => {
						const out = value.apply(target, args);
						if (!interfered && out instanceof Promise) {
							return out.then(async (result) => {
								if (!interfered) {
									interfered = true;
									await redis.del(key);
								}
								return result;
							});
						}
						return out;
					};
				},
			});

			const usage = await new RedisRateLimiter(racing as Redis).peek('peek-race', config);

			if (usage.used >= usage.limit) {
				expect(usage.freesAt).toBe((now - 300 + config.windowSeconds) * 1000);
			} else {
				expect(usage.freesAt).toBeNull();
			}
			await redis.del(key);
		});

		it('reports what check counted and spends nothing', async () => {
			const limiter = new RedisRateLimiter(redis);
			await limiter.check('peek-user1', config);
			await limiter.check('peek-user1', config);
			const key = 'ratelimit:peek-user1:peekGrabDay';
			const ttl = await redis.ttl(key);

			const first = await limiter.peek('peek-user1', config);
			const second = await limiter.peek('peek-user1', config);

			expect(first).toEqual({ used: 2, limit: 3, windowSeconds: 86400, freesAt: null });
			expect(second).toEqual(first);
			expect(await redis.zcard(key)).toBe(2);
			expect(await redis.ttl(key)).toBeLessThanOrEqual(ttl);
			// The third check is still let through: two peeks took no slot.
			expect((await limiter.check('peek-user1', config)).success).toBe(true);
		});

		it('reads zero for an identifier that never spent', async () => {
			const limiter = new RedisRateLimiter(redis);
			expect(await limiter.peek('peek-nobody', config)).toEqual({
				used: 0,
				limit: 3,
				windowSeconds: 86400,
				freesAt: null,
			});
			expect(await redis.exists('ratelimit:peek-nobody:peekGrabDay')).toBe(0);
		});

		it('leaves out members check would trim, and names when the next request frees up', async () => {
			const limiter = new RedisRateLimiter(redis);
			const key = 'ratelimit:peek-user2:peekGrabDay';
			const now = Math.floor(Date.now() / 1000);
			const windowStart = now - config.windowSeconds;
			// One at the window start exactly (check trims it), then four inside:
			// a refused retry pushed the count past the limit of three.
			await redis.zadd(
				key,
				windowStart,
				'edge',
				now - 5000,
				'a',
				now - 4000,
				'b',
				now - 3000,
				'c',
				now - 2000,
				'd'
			);

			const usage = await limiter.peek('peek-user2', config);

			expect(usage.used).toBe(4);
			// Allowed again once two of the four have aged out: when `b` does.
			expect(usage.freesAt).toBe((now - 4000 + config.windowSeconds) * 1000);
		});
	});

	describe('Redis Sliding Window Behavior', () => {
		it('should use sliding window algorithm', async () => {
			const limiter = new RedisRateLimiter(redis);
			const config = { rateLimit: 5, windowSeconds: 2 };
			const userId = 'sliding-window-user';

			// Make 5 requests
			for (let i = 0; i < 5; i++) {
				await limiter.check(userId, config);
			}

			// Should be blocked
			expect((await limiter.check(userId, config)).success).toBe(false);

			// Wait for window to expire
			await new Promise((resolve) => setTimeout(resolve, 2500));

			// Should be allowed again
			const result = await limiter.check(userId, config);
			expect(result.success).toBe(true);
		}, 10000);
	});

	describe('Torrents Rate Limiting', () => {
		it('should enforce torrents rate limit config (1 req / 2 sec)', async () => {
			const limiter = new RedisRateLimiter(redis);
			const torrentsConfig = RATE_LIMIT_CONFIGS.torrents;

			// First request should succeed
			const result1 = await limiter.check('torrents-ip-1.2.3.4', torrentsConfig);
			expect(result1.success).toBe(true);
			expect(result1.remaining).toBe(0); // 1 - 1 = 0

			// Second request should be blocked
			const result2 = await limiter.check('torrents-ip-1.2.3.4', torrentsConfig);
			expect(result2.success).toBe(false);
			expect(result2.remaining).toBe(0);
		});

		it('should track different IPs independently for torrents', async () => {
			const limiter = new RedisRateLimiter(redis);
			const torrentsConfig = RATE_LIMIT_CONFIGS.torrents;

			// IP 1 uses up limit
			await limiter.check('torrents-ip-5.6.7.8', torrentsConfig);
			expect((await limiter.check('torrents-ip-5.6.7.8', torrentsConfig)).success).toBe(
				false
			);

			// IP 2 should still work
			const result = await limiter.check('torrents-ip-9.10.11.12', torrentsConfig);
			expect(result.success).toBe(true);
		});

		it('should allow torrents request after window expires', async () => {
			const limiter = new RedisRateLimiter(redis);
			const torrentsConfig = RATE_LIMIT_CONFIGS.torrents;
			const ipAddress = 'torrents-window-test-ip';

			// Use up the limit
			await limiter.check(ipAddress, torrentsConfig);
			expect((await limiter.check(ipAddress, torrentsConfig)).success).toBe(false);

			// Wait for window to expire (2 seconds + buffer)
			await new Promise((resolve) => setTimeout(resolve, 2500));

			// Should be allowed again
			const result = await limiter.check(ipAddress, torrentsConfig);
			expect(result.success).toBe(true);
		}, 10000);

		it('should track torrents and stream configs separately for same identifier', async () => {
			const limiter = new HybridRateLimiter(redisUrl);
			const identifier = 'hybrid-torrents-stream-user';

			// Use up torrents limit
			await limiter.check(identifier, RATE_LIMIT_CONFIGS.torrents);
			expect((await limiter.check(identifier, RATE_LIMIT_CONFIGS.torrents)).success).toBe(
				false
			);

			// Stream should still work (different bucket)
			const streamResult = await limiter.check(identifier, RATE_LIMIT_CONFIGS.stream);
			expect(streamResult.success).toBe(true);

			// Default should also still work
			const defaultResult = await limiter.check(identifier, RATE_LIMIT_CONFIGS.default);
			expect(defaultResult.success).toBe(true);

			await limiter.disconnect();
		});
	});

	// One sponsor's zurg acquisition queue and Prowlarr on 2026-10-06, 13:00-15:00
	// UTC. The key sent about 21 searches a minute against a budget of 20, and
	// zurg asks a refused search again once Retry-After has passed. While the
	// refusals held slots in the window, every retry kept the key at the limit
	// and only 1,597 of the 2,495 arrivals were served, about 13 a minute.
	describe('Torznab search budget, replayed from the access log', () => {
		const requests = torznabTraffic.requests as [string, number][];
		const { rateLimit, windowSeconds } = RATE_LIMIT_CONFIGS.torznabSearch;

		// What a sliding window that holds only served requests admits, worked
		// out here rather than by the limiter under test.
		function servedByBudget(): number[] {
			const served: number[] = [];
			for (const [at] of requests) {
				const now = Date.parse(at) / 1000;
				const held = served.filter((t) => t > now - windowSeconds).length;
				if (held < rateLimit) served.push(now);
			}
			return served;
		}

		it('serves a key that retries refused searches its whole budget', async () => {
			const limiter = new RedisRateLimiter(redis);
			vi.useFakeTimers({ toFake: ['Date'] });
			const served: number[] = [];
			try {
				for (const [at] of requests) {
					vi.setSystemTime(new Date(at));
					const { success } = await limiter.check(
						'sponsor:replay',
						RATE_LIMIT_CONFIGS.torznabSearch
					);
					if (success) served.push(Date.parse(at) / 1000);
				}
			} finally {
				vi.useRealTimers();
			}

			expect(served).toEqual(servedByBudget());
			// Still a budget: no window of a minute served more than it allows.
			for (const t of served) {
				expect(
					served.filter((u) => u > t - windowSeconds && u <= t).length
				).toBeLessThanOrEqual(rateLimit);
			}
			expect(served.length).toBeGreaterThan(
				requests.filter(([, status]) => status === 200).length
			);
		}, 120000);
	});

	// Card 203 on the backend production runs: the sliding window that also
	// counts refusals. Same recordings as src/test/api/stremioStreamRateLimit.test.ts.
	describe('DMM Cast stream budget, replayed from the access log', () => {
		it.each(fixture.sequences.map((s) => [s.name, s] as const))(
			'%s',
			async (_name, sequence) => {
				const limiter = new RedisRateLimiter(redis);
				vi.useFakeTimers({ toFake: ['Date'] });
				try {
					const outcomes: string[] = [];
					for (const line of sequence.lines) {
						const logged = parseNpmAccessLine(line);
						if (!castStreamRequest(logged.path)) continue;
						vi.setSystemTime(logged.at);
						const { success } = await limiter.check(
							extractIdentifier(logged.path, logged.clientIp, null, null),
							getRateLimitConfig(logged.path)
						);
						outcomes.push(success ? 'served' : 'refused');
					}
					expect(outcomes).toEqual(sequence.expect);
				} finally {
					vi.useRealTimers();
				}
			}
		);
	});
});
