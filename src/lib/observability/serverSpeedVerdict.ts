// Turns speed readings into a verdict per Real-Debrid server. Pure, so the recorded
// slowdown of 2027-01-02 can drive it in a test.

/** One request of a server's 1, 2, 4, 8, 16, 32 MB steps. */
export interface SpeedStep {
	mb: number;
	/** HTTP status, 0 when no answer came. */
	status: number;
	bytes: number;
	/** Seconds to the first byte, and to the end. */
	ttfb: number;
	total: number;
	/** Seconds of one round trip to the server, from the time to connect. */
	rtt?: number;
}

export interface SpeedReading {
	server: string;
	/** Which test file, as an opaque number: titles never leave this process. */
	file: string;
	/** Mbit/s of the last step reached; null when the server never answered. */
	mbps: number | null;
	/** One round trip in milliseconds; set for country servers, judged by their distance. */
	rttMs?: number;
	/** Settled by a second measurement; judged from `mbps` alone when unset. */
	bad?: boolean;
}

export type SpeedVerdict = 'fast' | 'some' | 'slow' | 'down';

export interface ServerSpeed {
	server: string;
	verdict: SpeedVerdict;
	/** Median over the files it served. */
	mbps: number | null;
	slowFiles: number;
	failedFiles: number;
	files: number;
}

/** Slow is below this share of what the other servers give for the same file. */
const SLOW_SHARE = 0.25;
/** At or above this a server is never called slow: it plays any film. */
const NEVER_SLOW_MBPS = 250;
/** With this many files, one slow one is chance: four good servers had one on 2027-01-02. */
const CHANCE_FROM_FILES = 5;
/** From this share of the files on, the server itself is slow or down. */
const MOST_FILES = 0.5;

export function median(values: number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The speed of a server for one file: that of the last step, since a connection starts
 * slowly and 1 MB reads about 65 Mbit/s on every server.
 */
export function stepsToMbps(steps: SpeedStep[]): number | null {
	if (steps.length === 0 || steps[0].status !== 206) return null;
	const last = steps[steps.length - 1];
	if (last.status !== 206) return 0;
	const complete = last.bytes >= last.mb * 1_000_000;
	// A step cut off at the time limit is judged on all of its time, the wait included.
	const seconds = complete ? last.total - last.ttfb : last.total;
	return (last.bytes * 8) / 1e6 / Math.max(seconds, 0.001);
}

/** Country servers are named after an airport ("nyk1"), the others are numbers. */
export const isCountryServer = (server: string) => /^[a-z]/.test(server);

/** The shortest round trip seen, so that a busy moment does not read as distance. */
export function stepsToRttMs(steps: SpeedStep[]): number | undefined {
	const trips = steps.flatMap((s) => (s.rtt ? [s.rtt * 1000] : []));
	return trips.length > 0 ? Math.min(...trips) : undefined;
}

/**
 * What readings of one file are compared by. One connection carries a fixed amount per round
 * trip, so a healthy country server gives a speed that falls with distance: 220 Mbit/s from
 * Tel Aviv and 60 from Sao Paulo, but the same speed times round trip within a few percent.
 */
function score(reading: SpeedReading): number | null {
	return reading.mbps === null ? null : reading.mbps * (reading.rttMs ?? 1);
}

/** Country servers and numbered ones are compared among themselves. */
const peers = (reading: SpeedReading) =>
	`${isCountryServer(reading.server) ? 'country' : 'numbered'} ${reading.file}`;

/** The median a reading is compared with, from `fileMedians`. */
export const medianFor = (reading: SpeedReading, medians: Map<string, number | null>) =>
	medians.get(peers(reading)) ?? null;

/**
 * Whether a reading is bad for its file. Compared with the other servers' readings of the
 * same file, never with a fixed speed: one file gave about 100 Mbit/s from all servers,
 * while 113 from one server was an eighth of what the others gave for another file.
 */
export function isTroubled(reading: SpeedReading, fileMedian: number | null): boolean {
	// Hardly moving is bad even when it is so for most servers, and the median is 0 too.
	if (reading.mbps === null || reading.mbps < 1) return true;
	if (fileMedian === null || reading.mbps >= NEVER_SLOW_MBPS) return false;
	return (score(reading) ?? 0) < fileMedian * SLOW_SHARE;
}

export function fileMedians(readings: SpeedReading[]): Map<string, number | null> {
	const byFile = new Map<string, number[]>();
	for (const reading of readings) {
		const list = byFile.get(peers(reading)) ?? [];
		const value = score(reading);
		if (value !== null) list.push(value);
		byFile.set(peers(reading), list);
	}
	return new Map([...byFile].map(([file, list]) => [file, median(list)]));
}

/**
 * Corrects an hourly result with which servers answer right now: one that stopped since is
 * down, and one that came back is no longer.
 */
export function withAnswering(
	servers: ServerSpeed[],
	answering: { up: Set<string>; failed: Set<string> }
): ServerSpeed[] {
	return sortServers(
		servers.map((s) => {
			if (answering.failed.has(s.server)) return { ...s, verdict: 'down' };
			if (s.verdict === 'down' && answering.up.has(s.server))
				return { ...s, verdict: 'some' };
			return s;
		})
	);
}

function sortServers(servers: ServerSpeed[]): ServerSpeed[] {
	return [...servers].sort(
		(a, b) =>
			ORDER[a.verdict] - ORDER[b.verdict] ||
			a.server.localeCompare(b.server, 'en', { numeric: true })
	);
}

const ORDER: Record<SpeedVerdict, number> = { down: 0, slow: 1, some: 2, fast: 3 };

/** One verdict per server, worst first. */
export function judgeServers(readings: SpeedReading[]): ServerSpeed[] {
	const medians = fileMedians(readings);
	const byServer = new Map<string, SpeedReading[]>();
	for (const reading of readings) {
		byServer.set(reading.server, [...(byServer.get(reading.server) ?? []), reading]);
	}
	return sortServers(
		[...byServer].map(([server, own]): ServerSpeed => {
			const failedFiles = own.filter((r) => r.mbps === null).length;
			const troubled = own.filter(
				(r) => r.bad ?? isTroubled(r, medianFor(r, medians))
			).length;
			const verdict: SpeedVerdict =
				failedFiles >= own.length * MOST_FILES
					? 'down'
					: troubled >= own.length * MOST_FILES
						? 'slow'
						: troubled > (own.length >= CHANCE_FROM_FILES ? 1 : 0)
							? 'some'
							: 'fast';
			const mbps = median(own.flatMap((r) => (r.mbps === null ? [] : [r.mbps])));
			return {
				server,
				verdict,
				mbps: mbps === null ? null : Math.round(mbps),
				slowFiles: troubled - failedFiles,
				failedFiles,
				files: own.length,
			};
		})
	);
}
