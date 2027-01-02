// Which Real-Debrid servers answer, asked on every cron tick (5 minutes).
//
// It is the first step of the hourly speed check (serverSpeedCheck.ts) on its own: 1 MB from
// each numbered server and from one server per location. An hourly run alone would show an
// outage up to an hour late. A server that fails is asked once more before it counts as
// failed. It says nothing about speed; 1 MB is over before a connection is up to speed.
//
// Results go to MySQL and also feed the history charts.

import { repository } from '@/services/repository';

import {
	downloadStep,
	inParallel,
	onServer,
	parseNumberedServers,
	type DownloadStep,
} from './serverSpeedCheck';

const REQUEST_TIMEOUT_MS = 5000;
const UNRESTRICT_TIMEOUT_MS = 10000;
const TEST_LINK = 'https://real-debrid.com/d/H757DI7ELP4NC';
const RD_API_BASE = 'https://api.real-debrid.com/rest/1.0';
const PROBE_MB = 1;
/** Nothing is refused at 32 reads at once (2027-01-02). */
const SERVERS_AT_ONCE = 32;
const SERVERS_LIST_URL =
	'https://nzimhzbfnannoxumremm.supabase.co/storage/v1/object/public/public-files/servers.txt';

// Track if a check is currently running (to prevent concurrent runs)
let checkInProgress = false;

export interface WorkingStreamServerStatus {
	id: string;
	url: string;
	status: number | null;
	contentLength: number | null;
	ok: boolean;
	checkedAt: number;
	error: string | null;
	latencyMs: number | null;
}

/**
 * Extracts the location base and instance number from a server prefix.
 * e.g. "chi1" → { base: "chi", num: 1 }
 *      "rbx"  → { base: "rbx", num: 0 }
 * Returns null for non-location servers (purely numeric like "20", "21").
 */
function parseServerPrefix(prefix: string): { base: string; num: number } | null {
	// Location servers start with letters: "chi1", "akl1", "rbx"
	const match = prefix.match(/^([a-z]+)(\d+)?$/);
	if (!match) return null; // Purely numeric like "20", "86", "100"
	return { base: match[1], num: match[2] ? parseInt(match[2], 10) : 0 };
}

/**
 * From a list of servers, picks the lowest-numbered instance per location.
 * e.g. chi1, chi2, chi3 → only chi1; lax1, lax2 → only lax1
 */
function pickLowestPerLocation(
	servers: Array<{ id: string; host: string; ip: string }>
): Array<{ id: string; host: string; ip: string }> {
	const bestPerLocation = new Map<string, { server: (typeof servers)[0]; num: number }>();

	for (const server of servers) {
		// Extract prefix before "-4.download..."
		const prefix = server.host.split('-4.')[0];
		if (!prefix) continue;

		const parsed = parseServerPrefix(prefix);
		if (!parsed) continue; // Skip non-location servers (purely numeric)

		const { base, num } = parsed;
		const existing = bestPerLocation.get(base);

		if (!existing || num < existing.num) {
			bestPerLocation.set(base, { server, num });
		}
	}

	return Array.from(bestPerLocation.values()).map((entry) => entry.server);
}

interface ServerList {
	/** One server per location; each only takes a link made for its own address. */
	locations: Array<{ id: string; host: string; ip: string }>;
	/** Numbered servers, as "20"; any of them takes any link. */
	numbered: string[];
}

/**
 * Fetches the server list from the remote servers.txt file.
 * Parses lines like "akl1-4.download.real-debrid.com|79.127.173.209"
 * Only includes IPv4 entries (host containing -4).
 * Picks the lowest-numbered instance per location (e.g. chi1 over chi2).
 */
async function fetchServerList(): Promise<ServerList> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	try {
		const response = await fetch(SERVERS_LIST_URL, { signal: controller.signal });
		clearTimeout(timeoutId);

		if (!response.ok) {
			console.error(`[StreamHealth] Failed to fetch server list: HTTP ${response.status}`);
			return { locations: [], numbered: [] };
		}

		const text = await response.text();
		const allServers: Array<{ id: string; host: string; ip: string }> = [];

		for (const line of text.split('\n')) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith('generated|')) continue;

			const [host, ip] = trimmed.split('|');
			if (!host || !ip) continue;

			// Only include IPv4 entries (host contains -4)
			if (!host.includes('-4')) continue;

			allServers.push({ id: host, host, ip });
		}

		return {
			locations: pickLowestPerLocation(allServers),
			numbered: parseNumberedServers(text),
		};
	} catch (error) {
		clearTimeout(timeoutId);
		console.error('[StreamHealth] Failed to fetch server list:', error);
		return { locations: [], numbered: [] };
	}
}

/**
 * Makes a download link for the test file, for one server when given its IP.
 */
async function unrestrictForServer(
	accessToken: string,
	serverIp?: string
): Promise<{ download: string } | { error: string }> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), UNRESTRICT_TIMEOUT_MS);

	try {
		const params = new URLSearchParams();
		params.append('link', TEST_LINK);
		if (serverIp) params.append('ip', serverIp);

		const response = await fetch(`${RD_API_BASE}/unrestrict/link`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				Authorization: `Bearer ${accessToken}`,
			},
			body: params.toString(),
			signal: controller.signal,
		});

		clearTimeout(timeoutId);

		if (!response.ok) {
			return { error: `Unrestrict HTTP ${response.status}` };
		}

		const data = (await response.json()) as { download: string };
		return { download: data.download };
	} catch (error) {
		clearTimeout(timeoutId);
		if (error instanceof Error && error.name === 'AbortError') {
			return { error: 'Unrestrict timeout' };
		}
		return { error: error instanceof Error ? error.message : 'Unknown unrestrict error' };
	}
}

/** Whether the server behind `link` sends the first step; asked twice before it is failed. */
async function probe(
	id: string,
	link: { download: string } | { error: string },
	download: DownloadStep
): Promise<WorkingStreamServerStatus> {
	const result: WorkingStreamServerStatus = {
		id,
		url: TEST_LINK,
		status: null,
		contentLength: null,
		ok: false,
		checkedAt: Date.now(),
		error: 'error' in link ? link.error : null,
		latencyMs: null,
	};
	if ('error' in link) return result;
	for (let attempt = 0; attempt < 2 && !result.ok; attempt++) {
		const step = await download(link.download, attempt * PROBE_MB * 1_000_000, PROBE_MB);
		result.status = step.status || null;
		result.contentLength = step.bytes;
		result.ok = step.status === 206 && step.bytes > 0;
		result.error = result.ok ? null : step.status ? `HTTP ${step.status}` : 'No answer';
		result.latencyMs = result.ok ? step.ttfb * 1000 : null;
	}
	return result;
}

/** Asks every server for the first step. */
async function inspectServers(download: DownloadStep): Promise<WorkingStreamServerStatus[]> {
	const accessToken = process.env.REALDEBRID_KEY;
	if (!accessToken) {
		console.error('[StreamHealth] REALDEBRID_KEY not set, skipping health check');
		return [];
	}

	const { locations, numbered } = await fetchServerList();
	if (locations.length === 0 && numbered.length === 0) {
		console.error('[StreamHealth] No servers found, skipping health check');
		return [];
	}

	let shared = numbered.length > 0 ? await unrestrictForServer(accessToken) : null;
	// All numbered servers hang on this one request, so a single failure is not an outage.
	if (shared && 'error' in shared) shared = await unrestrictForServer(accessToken);
	const jobs = [
		...numbered.map((server) => async () => {
			const link =
				shared && 'download' in shared
					? { download: onServer(shared.download, server) }
					: (shared as { error: string });
			return probe(`${server}-4.download.real-debrid.com`, link, download);
		}),
		...locations.map(
			(server) => async () =>
				probe(server.id, await unrestrictForServer(accessToken, server.ip), download)
		),
	];
	const results: WorkingStreamServerStatus[] = [];
	await inParallel(jobs, SERVERS_AT_ONCE, async (job) => {
		results.push(await job());
	});
	return results;
}

/**
 * Executes a health check. Called by cron job.
 */
async function executeCheck(download: DownloadStep): Promise<void> {
	if (checkInProgress) {
		console.log('[StreamHealth] Check already in progress, skipping');
		return;
	}

	checkInProgress = true;
	try {
		const statuses = await inspectServers(download);
		if (statuses.length === 0) {
			console.log('[StreamHealth] No statuses to process, skipping DB updates');
			return;
		}

		const workingServers = statuses.filter((status) => status.ok);
		const working = workingServers.length;

		// Calculate average latency of working servers
		let avgLatencyMs: number | null = null;
		if (workingServers.length > 0) {
			const totalLatency = workingServers.reduce((sum, s) => sum + (s.latencyMs ?? 0), 0);
			avgLatencyMs = totalLatency / workingServers.length;
		}

		// Get fastest server (sort by latency first)
		const sortedByLatency = [...workingServers].sort(
			(a, b) => (a.latencyMs ?? Infinity) - (b.latencyMs ?? Infinity)
		);
		const fastestServer = sortedByLatency[0]?.id ?? null;

		// Clean up deprecated host entries (servers no longer in our test list)
		const validHosts = statuses.map((s) => s.id);
		await repository.deleteDeprecatedStreamHosts(validHosts);
		const dbResults = statuses.map((s) => ({
			host: s.id,
			status: s.status,
			latencyMs: s.latencyMs,
			ok: s.ok,
			error: s.error,
			checkedAt: new Date(s.checkedAt),
		}));
		await repository.upsertStreamHealthResults(dbResults);

		// Record to history for 90-day tracking
		const failedServers = statuses.filter((s) => !s.ok).map((s) => s.id);
		const minLatencyMs =
			workingServers.length > 0
				? Math.min(...workingServers.map((s) => s.latencyMs ?? Infinity))
				: null;
		const maxLatencyMs =
			workingServers.length > 0
				? Math.max(...workingServers.map((s) => s.latencyMs ?? 0))
				: null;

		await repository.recordStreamHealthSnapshot({
			totalServers: statuses.length,
			workingServers: working,
			avgLatencyMs,
			minLatencyMs: minLatencyMs === Infinity ? null : minLatencyMs,
			maxLatencyMs,
			fastestServer,
			failedServers,
		});

		// Record per-server reliability
		await repository.recordServerReliability(
			statuses.map((s) => ({
				host: s.id,
				ok: s.ok,
				latencyMs: s.latencyMs,
			}))
		);

		// Record individual check result for recent checks display
		const firstStatus = statuses[0];
		if (firstStatus) {
			await repository.recordStreamCheckResult({
				ok: firstStatus.ok,
				latencyMs: firstStatus.latencyMs,
				server: firstStatus.id,
				error: firstStatus.error,
			});
		}

		console.log(`[StreamHealth] Check complete: ${working}/${statuses.length} servers working`);
	} catch (error) {
		console.error('[StreamHealth] Check failed:', error);
	} finally {
		checkInProgress = false;
	}
}

/**
 * Checks if a health check is currently in progress.
 */
export function isHealthCheckInProgress(): boolean {
	return checkInProgress;
}

/**
 * Gets stream health metrics from MySQL database.
 */
export async function getStreamMetricsFromDb() {
	return repository.getStreamHealthMetrics();
}

/**
 * Gets all stream statuses from MySQL database.
 */
export function getStreamStatusesFromDb() {
	return repository.getAllStreamStatuses();
}

/**
 * Runs the stream health check immediately (on-demand).
 * Called by cron job endpoint.
 * Returns the updated metrics after the check completes.
 */
export async function runHealthCheckNow(download: DownloadStep = downloadStep) {
	await executeCheck(download);
	return repository.getStreamHealthMetrics();
}

export const __testing = {
	reset() {
		checkInProgress = false;
	},
	async runNow(download: DownloadStep) {
		return runHealthCheckNow(download);
	},
	async fetchServers() {
		return fetchServerList();
	},
};
