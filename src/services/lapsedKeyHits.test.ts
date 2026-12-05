import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	LAPSED_HITS_PER_MINUTE,
	LAPSED_HITS_TTL_SECONDS,
	LapsedKeyHitStore,
	recordLapsedKeyHit,
	setLapsedKeyHitStoreForTests,
	type LapsedHitsRedis,
} from './lapsedKeyHits';

/**
 * Just the hash and sorted-set commands the store sends, applied in order as a
 * Redis MULTI applies them. `down` makes every command fail as ioredis does
 * with the connection gone.
 */
class FakeRedis implements LapsedHitsRedis {
	hashes = new Map<string, Map<string, string>>();
	zsets = new Map<string, Map<string, number>>();
	ttls = new Map<string, number>();
	down = false;
	execs = 0;

	private hash(key: string) {
		let h = this.hashes.get(key);
		if (!h) this.hashes.set(key, (h = new Map()));
		return h;
	}

	private zset(key: string) {
		let z = this.zsets.get(key);
		if (!z) this.zsets.set(key, (z = new Map()));
		return z;
	}

	multi() {
		const ops: Array<() => unknown> = [];
		const m = {
			hset: (key: string, values: Record<string, string | number>) => {
				ops.push(() => {
					for (const [f, v] of Object.entries(values)) this.hash(key).set(f, String(v));
				});
				return m;
			},
			hsetnx: (key: string, field: string, value: string | number) => {
				ops.push(() => {
					if (!this.hash(key).has(field)) this.hash(key).set(field, String(value));
				});
				return m;
			},
			hincrby: (key: string, field: string, by: number) => {
				ops.push(() => {
					const h = this.hash(key);
					h.set(field, String(Number(h.get(field) ?? 0) + by));
				});
				return m;
			},
			hdel: (key: string, ...fields: string[]) => {
				ops.push(() => fields.forEach((f) => this.hash(key).delete(f)));
				return m;
			},
			expire: (key: string, seconds: number) => {
				ops.push(() => this.ttls.set(key, seconds));
				return m;
			},
			zadd: (key: string, score: number, member: string) => {
				ops.push(() => this.zset(key).set(member, score));
				return m;
			},
			zremrangebyscore: (key: string, _min: string | number, max: string | number) => {
				ops.push(() => {
					for (const [member, score] of this.zset(key)) {
						if (score <= Number(max)) this.zset(key).delete(member);
					}
				});
				return m;
			},
			hgetall: (key: string) => {
				ops.push(() => Object.fromEntries(this.hashes.get(key) ?? new Map()));
				return m;
			},
			exec: async () => {
				this.execs++;
				if (this.down) throw new Error('Connection is closed.');
				return ops.map((op) => [null, op()] as [Error | null, unknown]);
			},
		};
		return m;
	}

	async zrangebyscore(key: string, min: string | number) {
		if (this.down) throw new Error('Connection is closed.');
		return [...(this.zsets.get(key) ?? new Map<string, number>())]
			.filter(([, score]) => score >= Number(min))
			.sort(([, a], [, b]) => a - b)
			.map(([member]) => member);
	}
}

const LAPSED = { isSponsor: false, shortId: 'ZP1M', githubUsername: 'octocat' };
const T0 = Date.parse('2026-12-05T10:00:00Z');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => setLapsedKeyHitStoreForTests(null));

describe('LapsedKeyHitStore', () => {
	it('records the sponsorship, surface and day, and lists them back', async () => {
		const redis = new FakeRedis();
		const store = new LapsedKeyHitStore(() => redis);

		await store.record(LAPSED, 'torznab', T0);
		await store.record(LAPSED, 'zurg', T0 + 1000);

		expect(await store.list(T0 - 1000)).toEqual([
			{
				sponsorshipId: 'ZP1M',
				githubUsername: 'octocat',
				firstSeen: '2026-12-05T10:00:00.000Z',
				lastSeen: '2026-12-05T10:00:01.000Z',
				hits: 2,
				surfaces: {
					torznab: '2026-12-05T10:00:00.000Z',
					zurg: '2026-12-05T10:00:01.000Z',
				},
				daily: { '2026-12-05': 2 },
			},
		]);
		expect(redis.ttls.get('lapsed-key:sponsor:ZP1M')).toBe(LAPSED_HITS_TTL_SECONDS);
		expect(redis.ttls.get('lapsed-key:seen')).toBe(LAPSED_HITS_TTL_SECONDS);
	});

	it('counts per UTC day and leaves out days and surfaces before `since`', async () => {
		const redis = new FakeRedis();
		const store = new LapsedKeyHitStore(() => redis);
		const day = 24 * 60 * 60 * 1000;

		await store.record(LAPSED, 'sabnzbd', T0 - 3 * day);
		await store.record(LAPSED, 'newznab', T0);
		await store.record(LAPSED, 'newznab', T0 + 60_000);

		const [hit] = await store.list(T0 - day);
		expect(hit.daily).toEqual({ '2026-12-05': 2 });
		expect(hit.hits).toBe(2);
		expect(hit.surfaces).toEqual({ newznab: '2026-12-05T10:01:00.000Z' });
		expect(hit.firstSeen).toBe('2026-12-02T10:00:00.000Z');
	});

	it('lists nobody whose last hit is older than `since`, most recent first otherwise', async () => {
		const redis = new FakeRedis();
		const store = new LapsedKeyHitStore(() => redis);
		await store.record({ ...LAPSED, shortId: 'OLD1' }, 'zurg', T0 - 10_000);
		await store.record({ ...LAPSED, shortId: 'NEW1' }, 'zurg', T0 + 5_000);
		await store.record({ ...LAPSED, shortId: 'NEW2' }, 'zurg', T0 + 9_000);

		expect((await store.list(T0)).map((h) => h.sponsorshipId)).toEqual(['NEW2', 'NEW1']);
	});

	// An *arr polls every few seconds; without a cap every poll is a write.
	it('caps writes per sponsorship per minute and opens again the next minute', async () => {
		const redis = new FakeRedis();
		const store = new LapsedKeyHitStore(() => redis);

		for (let i = 0; i < LAPSED_HITS_PER_MINUTE + 10; i++) {
			await store.record(LAPSED, 'torznab', T0 + i);
		}
		expect(redis.execs).toBe(LAPSED_HITS_PER_MINUTE);
		// Another sponsorship has its own allowance.
		expect(await store.record({ ...LAPSED, shortId: 'OTHR' }, 'torznab', T0 + 100)).toBe(true);

		expect(await store.record(LAPSED, 'torznab', T0 + 60_000)).toBe(true);
		const [hit] = (await store.list(T0)).filter((h) => h.sponsorshipId === 'ZP1M');
		expect(hit.hits).toBe(LAPSED_HITS_PER_MINUTE + 1);
	});

	it('rejects a read when Redis is down, rather than answering nobody', async () => {
		const redis = new FakeRedis();
		redis.down = true;
		await expect(new LapsedKeyHitStore(() => redis).list(T0)).rejects.toThrow();
	});
});

describe('recordLapsedKeyHit', () => {
	it('records a lapsed sponsorship', async () => {
		const redis = new FakeRedis();
		setLapsedKeyHitStoreForTests(new LapsedKeyHitStore(() => redis));

		recordLapsedKeyHit(LAPSED, 'sabnzbd');
		await flush();

		expect(redis.hashes.get('lapsed-key:sponsor:ZP1M')?.get('githubUsername')).toBe('octocat');
	});

	// Random key spam resolves to no sponsorship, so it must not write anything.
	it('writes nothing for an unknown key or an active sponsorship', async () => {
		const redis = new FakeRedis();
		setLapsedKeyHitStoreForTests(new LapsedKeyHitStore(() => redis));

		recordLapsedKeyHit(null, 'torznab');
		recordLapsedKeyHit(undefined, 'torznab');
		recordLapsedKeyHit({ ...LAPSED, isSponsor: true }, 'torznab');
		await flush();

		expect(redis.execs).toBe(0);
	});

	it('neither throws nor rejects when Redis fails', async () => {
		const redis = new FakeRedis();
		redis.down = true;
		setLapsedKeyHitStoreForTests(new LapsedKeyHitStore(() => redis));
		const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);

		expect(() => recordLapsedKeyHit(LAPSED, 'zurg')).not.toThrow();
		await flush();

		process.off('unhandledRejection', unhandled);
		expect(unhandled).not.toHaveBeenCalled();
		expect(debug).toHaveBeenCalled();
		debug.mockRestore();
	});

	it('does not make the caller wait for Redis', () => {
		let release!: () => void;
		const record = vi.fn(() => new Promise<boolean>((r) => (release = () => r(true))));
		setLapsedKeyHitStoreForTests({ record } as unknown as LapsedKeyHitStore);

		const returned = recordLapsedKeyHit(LAPSED, 'zurg');

		expect(returned).toBeUndefined();
		expect(record).toHaveBeenCalledWith(LAPSED, 'zurg');
		release();
	});
});
