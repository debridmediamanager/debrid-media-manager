import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
	DAILY_BYTES_CAP,
	downloadStep,
	getServerSpeed,
	measureServers,
	onServer,
	parseServers,
	runServerSpeedCheck,
	STEPS_MB,
	type DownloadStep,
	type SpeedRedis,
} from './serverSpeedCheck';
import { judgeServers } from './serverSpeedVerdict';

class FakeRedis {
	data = new Map<string, string>();
	async get(key: string) {
		return this.data.get(key) ?? null;
	}
	async set(key: string, value: string, _ex: string, _seconds: number, nx?: string) {
		if (nx && this.data.has(key)) return null;
		this.data.set(key, value);
		return 'OK';
	}
	async incrby(key: string, by: number) {
		const next = Number(this.data.get(key) ?? 0) + by;
		this.data.set(key, String(next));
		return next;
	}
	async expire() {
		return 1;
	}
	booked() {
		return Number([...this.data].find(([k]) => k.startsWith('rd-speed:bytes:'))?.[1] ?? 0);
	}
}

const LIST = [
	'generated|1798836918',
	'20.download.real-debrid.com|185.126.33.1',
	'20.download.real-debrid.com|2a10:13c0:da7a:1::1',
	'21-4.download.real-debrid.com|94.140.5.2',
	'100.download.real-debrid.com|2a10:13c0:da7a:1::9',
	'akl1-4.download.real-debrid.com|79.127.173.209',
].join('\n');
const ALL_STEPS = STEPS_MB.reduce((a, b) => a + b, 0) * 1e6;

/** Answers at `mbps(url)`; null is a refused connection. */
const at =
	(mbps: (url: string, offset: number) => number | null): DownloadStep =>
	async (url, offset, mb) => {
		const speed = mbps(url, offset);
		if (speed === null) return { mb, status: 0, bytes: 0, ttfb: 0, total: 4 };
		return { mb, status: 206, bytes: mb * 1e6, ttfb: 0, total: (mb * 8) / speed };
	};

const countryUrl = 'https://hkg1-4.download.real-debrid.com/d/ABC/x.mkv';
const file = { url: 'https://41-4.download.real-debrid.com/d/ABC/x.mkv', size: 5e9 };

describe('servers', () => {
	it('takes every server with an IPv4 address once, every one of a country too', () => {
		const more = `${LIST}\nakl2-4.download.real-debrid.com|79.127.173.210\nrbx.download.real-debrid.com|91.134.74.167`;
		expect(parseServers(more).map((s) => s.id)).toEqual(['20', '21', 'akl1', 'akl2', 'rbx']);
	});
	it('asks another server for the same link', () => {
		expect(onServer(file.url, '20')).toBe('https://20-4.download.real-debrid.com/d/ABC/x.mkv');
	});
});

describe('measureServers', () => {
	const servers = Array.from({ length: 29 }, (_, i) => String(i + 100));

	it('runs at most 16 servers at once and one request per server', async () => {
		const open = new Map<string, number>();
		let most = 0;
		let mostPerServer = 0;
		const result = await measureServers([file, file], servers, async (url, offset, mb) => {
			const host = new URL(url).hostname;
			open.set(host, (open.get(host) ?? 0) + 1);
			most = Math.max(
				most,
				[...open.values()].reduce((a, b) => a + b, 0)
			);
			mostPerServer = Math.max(mostPerServer, open.get(host)!);
			await new Promise((r) => setTimeout(r, 0));
			open.set(host, open.get(host)! - 1);
			return at(() => 500)(url, offset, mb);
		});
		expect(most).toBe(16);
		expect(mostPerServer).toBe(1);
		expect(result.readings).toHaveLength(58);
		expect(result.bytes).toBe(58 * ALL_STEPS);
	});

	it('forgives one bad result and keeps one that repeats', async () => {
		const second = file.size * 0.5;
		const { readings } = await measureServers(
			[file],
			servers,
			at((url, offset) => {
				if (url.includes('//100-4')) return offset < second ? 5 : 500;
				if (url.includes('//101-4')) return 5;
				if (url.includes('//102-4')) return offset < second ? null : 500;
				if (url.includes('//103-4')) return null;
				return 500;
			})
		);
		const verdicts = Object.fromEntries(
			judgeServers(readings).map((s) => [s.server, s.verdict])
		);
		expect(verdicts).toMatchObject({ 100: 'fast', 101: 'slow', 102: 'fast', 103: 'down' });
	});

	it('does not blame a server on one result because another one recovered', async () => {
		const first = [10, 60, 100, 500, 500];
		const { readings } = await measureServers(
			[file],
			['1', '2', '3', '4', '5'],
			at((url, offset) =>
				offset < file.size * 0.5 ? first[Number(new URL(url).hostname[0]) - 1] : 500
			)
		);
		expect(judgeServers(readings).map((s) => s.verdict)).toEqual(Array(5).fill('fast'));
	});

	it('stops after a step that is cut off', async () => {
		const asked: number[] = [];
		await measureServers([file], ['20'], async (_url, _offset, mb) => {
			asked.push(mb);
			return { mb, status: 206, bytes: mb >= 4 ? 1e6 : mb * 1e6, ttfb: 0, total: 6 };
		});
		expect(asked).toEqual([1, 2, 4]);
	});
});

describe('downloadStep', () => {
	let server: Server;
	let base: string;
	const asked: Array<{ url?: string; range?: string }> = [];

	beforeEach(async () => {
		asked.length = 0;
		server = createServer((req, res) => {
			asked.push({ url: req.url, range: req.headers.range });
			if (req.url?.includes('ignores-range')) {
				res.writeHead(200, { 'content-length': 50_000_000 });
				res.end(Buffer.alloc(50_000_000));
				return;
			}
			res.writeHead(206, { 'content-length': 1_000_000 });
			res.end(Buffer.alloc(1_000_000));
		});
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});
	afterEach(() => new Promise((done) => server.close(done)));

	it('reads one range, brackets in the name included', async () => {
		const step = await downloadStep(`${base}/d/Film[01-03][1080p].mkv`, 500, 1);
		expect(step).toMatchObject({ status: 206, bytes: 1_000_000 });
		expect(asked).toEqual([{ url: '/d/Film[01-03][1080p].mkv', range: 'bytes=500-1000499' }]);
	});

	it('does not read a whole film from a server that ignores the range', async () => {
		const step = await downloadStep(`${base}/ignores-range`, 0, 1);
		expect(step.status).not.toBe(206);
		expect(step.bytes).toBeLessThanOrEqual(1_000_000);
	});
});

describe('a process that cannot start', () => {
	it('is a failed step, not a crash', async () => {
		vi.stubEnv('PATH', '/nonexistent');
		expect(await downloadStep('http://127.0.0.1:9/', 0, 1)).toMatchObject({ status: 0 });
		vi.unstubAllEnvs();
	});
});

describe('runServerSpeedCheck', () => {
	let redis: FakeRedis;
	const store = () => redis as unknown as SpeedRedis;

	beforeEach(() => {
		redis = new FakeRedis();
		vi.stubEnv('REALDEBRID_KEY', 'test-key');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.includes('servers.txt')) return new Response(LIST);
				if (url.includes('/torrents')) {
					return Response.json(
						Array.from({ length: 12 }, (_, i) => ({
							status: 'downloaded',
							bytes: 5e9 + i,
							links: [`https://real-debrid.com/d/${i}`],
							filename: 'A Private Title',
						}))
					);
				}
				return Response.json({ download: countryUrl, filesize: 5e9 });
			})
		);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('stores a result without titles or links, and books what it read', async () => {
		expect(
			await runServerSpeedCheck(
				store(),
				at(() => 500)
			)
		).toBe('done');
		const speed = await getServerSpeed(store());
		expect(speed?.files).toBe(10);
		expect(speed?.countryFiles).toBe(5);
		expect(speed?.servers.map((s) => s.server)).toEqual(['20', '21', 'akl1']);
		expect(JSON.stringify(speed)).not.toMatch(/Title|real-debrid|mkv/);
		expect(redis.booked()).toBe(25 * ALL_STEPS);
	});

	it('runs once an hour whichever replica is asked', async () => {
		const download = vi.fn(at(() => 500));
		const outcomes = await Promise.all([
			runServerSpeedCheck(store(), download),
			runServerSpeedCheck(store(), download),
		]);
		expect(outcomes.sort()).toEqual(['done', 'not-due']);
	});

	it('reads nothing when switched off, over the cap, or without Redis', async () => {
		const download = vi.fn(at(() => 500));
		expect(await runServerSpeedCheck(null, download)).toBe('not-configured');
		redis.data.set('rd-speed:off', '1');
		expect(await runServerSpeedCheck(store(), download)).toBe('off');
		redis.data.delete('rd-speed:off');
		const day = `rd-speed:bytes:${new Date().toISOString().slice(0, 10)}`;
		redis.data.set(day, String(DAILY_BYTES_CAP));
		expect(await runServerSpeedCheck(store(), download)).toBe('cap');
		expect(redis.booked()).toBe(DAILY_BYTES_CAP);
		expect(download).not.toHaveBeenCalled();
	});

	it('tries again on the next ticks, not in an hour, when a run could not start', async () => {
		const ttl: Array<[string, number]> = [];
		const set = redis.set.bind(redis);
		redis.set = async (key, value, ex, seconds, nx) => {
			ttl.push([key, seconds]);
			return set(key, value, ex, seconds, nx);
		};
		const working = globalThis.fetch;
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('', { status: 503 }))
		);
		await expect(
			runServerSpeedCheck(
				store(),
				at(() => 500)
			)
		).rejects.toThrow('503');
		expect(ttl.at(-1)).toEqual(['rd-speed:claim', 9 * 60]);
		expect(redis.booked()).toBe(0);
		redis.data.delete('rd-speed:claim');
		vi.stubGlobal('fetch', working);
		expect(
			await runServerSpeedCheck(
				store(),
				at(() => 500)
			)
		).toBe('done');
	});

	it('does not show a result older than two and a half hours, whatever its expiry', async () => {
		const put = (minutes: number) =>
			redis.data.set(
				'rd-speed:latest',
				JSON.stringify({ checkedAt: Date.now() - minutes * 60_000, files: 1, servers: [] })
			);
		put(149);
		expect(await getServerSpeed(store())).not.toBeNull();
		put(151);
		expect(await getServerSpeed(store())).toBeNull();
	});

	it('shows nothing rather than failing when Redis is down', async () => {
		redis.get = async () => {
			throw new Error('down');
		};
		expect(await getServerSpeed(store())).toBeNull();
		expect(await getServerSpeed(null)).toBeNull();
	});
});
