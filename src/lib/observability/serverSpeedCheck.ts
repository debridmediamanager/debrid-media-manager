// Hourly speed check of Real-Debrid's numbered download servers, the ones that serve most
// films. streamServersHealth only asks whether servers answer, and one that answers but
// crawls passes that: on 2027-01-01 servers 20 and 21 gave one film
// 0.5 to 16 Mbit/s and the status page showed nothing.
//
// Each server sends 1, 2, 4, 8, 16 and 32 MB of each test file, one request after another,
// with SERVERS_AT_ONCE servers in parallel. A bad result is measured again at the end of the
// run and only counts when both are bad.
//
// Every download runs in a curl process of its own: read through fetch, about 1.7 Gbit/s
// would pass through the event loop that answers page requests.

import { spawn } from 'child_process';
import Redis from 'ioredis';

import {
	fileMedians,
	isTroubled,
	judgeServers,
	stepsToMbps,
	type ServerSpeed,
	type SpeedReading,
	type SpeedStep,
} from './serverSpeedVerdict';

const RD_API_BASE = 'https://api.real-debrid.com/rest/1.0';
const SERVERS_LIST_URL =
	'https://nzimhzbfnannoxumremm.supabase.co/storage/v1/object/public/public-files/servers.txt';
const API_TIMEOUT_MS = 20_000;

export const STEPS_MB = [1, 2, 4, 8, 16, 32];
const MB = 1_000_000;
const BYTES_PER_LADDER = STEPS_MB.reduce((sum, mb) => sum + mb, 0) * MB;
const STEP_SECONDS = 6;
/** Measured 2027-01-02: nothing is refused at 32, but each read gets half the speed. */
const SERVERS_AT_ONCE = 16;
const MAX_FILES = 10;
/** Room for every step of a first and a second measurement at different places. */
const MIN_FILE_BYTES = 1_000 * MB;
/** A run stops starting new files after this, so it never meets the next one. */
const RUN_LIMIT_MS = 20 * 60_000;

/** Just under the hour: the cron ticks every 5 minutes and the next tick may come early. */
const CLAIM_SECONDS = 57 * 60;
/** Two runs and a half: an older result is not shown as the current speed. */
const RESULT_TTL_SECONDS = 150 * 60;
/** After a run that could not start, such as during an outage of Real-Debrid's API. */
const RETRY_SECONDS = 9 * 60;
/** One account moved 947 GB in a day unthrottled; hourly runs of 29 servers need about 440. */
export const DAILY_BYTES_CAP = 600_000 * MB;

const CLAIM_KEY = 'rd-speed:claim';
const LATEST_KEY = 'rd-speed:latest';
/** Set this key to any value to stop the check without a deploy. */
const OFF_KEY = 'rd-speed:off';
const bytesKey = (now: number) => `rd-speed:bytes:${new Date(now).toISOString().slice(0, 10)}`;

export interface ServerSpeedSummary {
	checkedAt: number;
	files: number;
	servers: ServerSpeed[];
}

/** The ioredis commands the check uses, so a test can hand it a fake. */
export interface SpeedRedis {
	get(key: string): Promise<string | null>;
	set(key: string, value: string, ex: 'EX', seconds: number): Promise<unknown>;
	set(key: string, value: string, ex: 'EX', seconds: number, nx: 'NX'): Promise<unknown>;
	incrby(key: string, by: number): Promise<number>;
	expire(key: string, seconds: number): Promise<unknown>;
}

export type DownloadStep = (url: string, offset: number, mb: number) => Promise<SpeedStep>;

interface TestFile {
	url: string;
	size: number;
}

/** The numbered servers with an IPv4 address in servers.txt, as "20". */
export function parseNumberedServers(text: string): string[] {
	const ids = new Set<string>();
	for (const line of text.split('\n')) {
		const match = line.trim().match(/^(\d+)(?:-4)?\.download\.real-debrid\.com\|\d+\.\d+\./);
		if (match) ids.add(match[1]);
	}
	return [...ids].sort((a, b) => Number(a) - Number(b));
}

export function onServer(url: string, server: string): string {
	const target = new URL(url);
	target.hostname = `${server}-4.download.real-debrid.com`;
	return target.toString();
}

/** One ranged download, thrown away as it arrives. The URL goes in on stdin, not in `ps`. */
export const downloadStep: DownloadStep = (url, offset, mb) =>
	new Promise((resolve) => {
		const failed: SpeedStep = { mb, status: 0, bytes: 0, ttfb: 0, total: 0 };
		const child = spawn(
			'curl',
			[
				// -g: a release name may hold [brackets], which curl would read as a pattern.
				...['-4', '-g', '-s', '-K', '-', '-o', '/dev/null'],
				// A server that ignores the range would otherwise send the whole film.
				...['--max-filesize', String(mb * MB)],
				...['--connect-timeout', '4', '--max-time', String(STEP_SECONDS)],
				...['-w', '%{http_code} %{size_download} %{time_starttransfer} %{time_total}'],
			],
			{ stdio: ['pipe', 'pipe', 'ignore'] }
		);
		// First: with no file descriptors left there are no pipes, only this event, and
		// unheard it would end the web process.
		child.on('error', () => resolve(failed));
		if (!child.stdout || !child.stdin) return;
		let out = '';
		child.stdout.on('data', (chunk) => (out += chunk));
		child.stdin.on('error', () => {});
		child.on('close', () => {
			const [status, bytes, ttfb, total] = out.trim().split(' ').map(Number);
			resolve(Number.isFinite(total) ? { mb, status, bytes, ttfb, total } : failed);
		});
		child.stdin.end(`url = "${url}"\nrange = "${offset}-${offset + mb * MB - 1}"\n`);
	});

/** The steps of one server and file; a step that fails or is cut off is the last. */
async function runLadder(
	file: TestFile,
	server: string,
	part: number,
	download: DownloadStep
): Promise<{ mbps: number | null; bytes: number }> {
	const url = onServer(file.url, server);
	let offset = Math.floor(file.size * part);
	const steps: SpeedStep[] = [];
	for (const mb of STEPS_MB) {
		const step = await download(url, offset, mb);
		steps.push(step);
		offset += mb * MB;
		if (step.status !== 206 || step.bytes < mb * MB) break;
	}
	return { mbps: stepsToMbps(steps), bytes: steps.reduce((sum, s) => sum + s.bytes, 0) };
}

export async function inParallel<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
	const queue = [...items];
	await Promise.all(
		Array.from({ length: Math.min(limit, queue.length) }, async () => {
			for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
				await work(item);
			}
		})
	);
}

/** Measures every server with every file. One server never has two requests at once. */
export async function measureServers(
	files: TestFile[],
	servers: string[],
	download: DownloadStep,
	now: () => number = Date.now
): Promise<{ readings: SpeedReading[]; files: number; bytes: number }> {
	const started = now();
	const readings: SpeedReading[] = [];
	let bytes = 0;
	let done = 0;
	for (const [index, file] of files.entries()) {
		if (now() - started > RUN_LIMIT_MS) break;
		await inParallel(servers, SERVERS_AT_ONCE, async (server) => {
			const result = await runLadder(file, server, 0.3, download);
			bytes += result.bytes;
			readings.push({ server, file: String(index), mbps: result.mbps });
		});
		done++;
	}

	// Good servers dip too, so a bad result is only kept when it happens twice.
	const medians = fileMedians(readings);
	for (const reading of readings) reading.bad = false;
	const again = new Map<string, SpeedReading[]>();
	for (const reading of readings) {
		if (!isTroubled(reading, medians.get(reading.file) ?? null)) continue;
		again.set(reading.server, [...(again.get(reading.server) ?? []), reading]);
	}
	await inParallel([...again], SERVERS_AT_ONCE, async ([server, bad]) => {
		for (const reading of bad) {
			const result = await runLadder(files[Number(reading.file)], server, 0.6, download);
			bytes += result.bytes;
			const second = { ...reading, mbps: result.mbps };
			// Against the same median as the first time, so one result cannot turn bad later
			// because another server recovered.
			reading.bad = isTroubled(second, medians.get(reading.file) ?? null);
			if (result.mbps !== null) reading.mbps = Math.max(reading.mbps ?? 0, result.mbps);
		}
	});
	return { readings, files: done, bytes };
}

async function rdApi<T>(key: string, path: string, body?: URLSearchParams): Promise<T> {
	const response = await fetch(`${RD_API_BASE}${path}`, {
		method: body ? 'POST' : 'GET',
		headers: { Authorization: `Bearer ${key}` },
		body,
		signal: AbortSignal.timeout(API_TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`Real-Debrid answered HTTP ${response.status}`);
	return (await response.json()) as T;
}

/** The largest files of the check's own account, one per torrent. */
async function pickFiles(key: string): Promise<TestFile[]> {
	const torrents = await rdApi<Array<{ status: string; bytes: number; links: string[] }>>(
		key,
		'/torrents?limit=100'
	);
	const links = torrents
		.filter((t) => t.status === 'downloaded' && t.links.length > 0)
		.sort((a, b) => b.bytes / b.links.length - a.bytes / a.links.length)
		.slice(0, MAX_FILES)
		.map((t) => t.links[0]);
	const files: TestFile[] = [];
	for (const link of links) {
		try {
			const made = await rdApi<{ download: string; filesize: number }>(
				key,
				'/unrestrict/link',
				new URLSearchParams({ link })
			);
			if (made.filesize >= MIN_FILE_BYTES) {
				files.push({ url: made.download, size: made.filesize });
			}
		} catch (error) {
			console.warn('[ServerSpeed] A test file was skipped:', (error as Error).message);
		}
	}
	return files;
}

async function fetchServers(): Promise<string[]> {
	const response = await fetch(SERVERS_LIST_URL, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
	if (!response.ok) throw new Error(`The server list answered HTTP ${response.status}`);
	return parseNumberedServers(await response.text());
}

let redis: Redis | null = null;

function defaultRedis(): SpeedRedis | null {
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
	return redis as unknown as SpeedRedis;
}

export type SpeedRunOutcome = 'done' | 'not-configured' | 'off' | 'not-due' | 'cap' | 'no-data';

/**
 * Runs the check when it is due. Any replica may be asked on any tick, so the hour is claimed
 * in Redis first, and a run that dies waits for the next hour instead of starting over.
 */
export async function runServerSpeedCheck(
	store: SpeedRedis | null = defaultRedis(),
	download: DownloadStep = downloadStep
): Promise<SpeedRunOutcome> {
	const key = process.env.REALDEBRID_KEY;
	if (!store || !key) return 'not-configured';
	if (await store.get(OFF_KEY)) return 'off';
	if (!(await store.set(CLAIM_KEY, '1', 'EX', CLAIM_SECONDS, 'NX'))) return 'not-due';

	let servers: string[];
	let files: TestFile[];
	try {
		[servers, files] = await Promise.all([fetchServers(), pickFiles(key)]);
	} catch (error) {
		await store.set(CLAIM_KEY, '1', 'EX', RETRY_SECONDS);
		throw error;
	}
	if (servers.length === 0 || files.length === 0) {
		await store.set(CLAIM_KEY, '1', 'EX', RETRY_SECONDS);
		return 'no-data';
	}

	// Booked before the first byte with every measurement repeated, and corrected afterwards:
	// a run that dies still counts. One that crosses midnight is booked on its first day.
	const planned = servers.length * files.length * BYTES_PER_LADDER * 2;
	const dayKey = bytesKey(Date.now());
	const booked = await store.incrby(dayKey, planned);
	await store.expire(dayKey, 2 * 24 * 60 * 60);
	if (booked > DAILY_BYTES_CAP) {
		await store.incrby(dayKey, -planned);
		console.warn('[ServerSpeed] Skipped: the daily traffic cap is reached');
		return 'cap';
	}

	const started = Date.now();
	const result = await measureServers(files, servers, download);
	const summary: ServerSpeedSummary = {
		checkedAt: Date.now(),
		files: result.files,
		servers: judgeServers(result.readings),
	};
	await store.set(LATEST_KEY, JSON.stringify(summary), 'EX', RESULT_TTL_SECONDS);
	await store.incrby(dayKey, result.bytes - planned);
	const bad = summary.servers.filter((s) => s.verdict !== 'fast');
	console.log(
		`[ServerSpeed] ${servers.length} servers, ${result.files} files, ` +
			`${(result.bytes / 1e9).toFixed(1)} GB in ${Math.round((Date.now() - started) / 1000)} s; ` +
			`not fast: ${bad.map((s) => `${s.server} ${s.verdict}`).join(', ') || 'none'}`
	);
	return 'done';
}

/** Starts a due run without making the caller wait for its minutes. */
export function startServerSpeedCheck(): void {
	runServerSpeedCheck().catch((error: unknown) => {
		console.error(
			'[ServerSpeed] Check failed:',
			error instanceof Error ? error.message : error
		);
	});
}

/** The last run, or null when there is none recent enough. */
export async function getServerSpeed(
	store: SpeedRedis | null = defaultRedis()
): Promise<ServerSpeedSummary | null> {
	if (!store) return null;
	try {
		const raw = await store.get(LATEST_KEY);
		const speed = raw ? (JSON.parse(raw) as ServerSpeedSummary) : null;
		const recent = speed && Date.now() - speed.checkedAt < RESULT_TTL_SECONDS * 1000;
		return recent ? speed : null;
	} catch {
		return null;
	}
}
