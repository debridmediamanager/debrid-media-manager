import { RdOverallStats } from '@/services/database/rdOperational';
import { repository } from '@/services/repository';
import { redactCheck } from './redactResolveKey';
import { getServerSpeed, type ServerSpeedSummary } from './serverSpeedCheck';
import { withAnswering } from './serverSpeedVerdict';

import {
	getStreamMetricsFromDb,
	getStreamStatusesFromDb,
	isHealthCheckInProgress,
} from './streamServersHealth';
import { isTorrentioHealthCheckInProgress } from './torrentioHealth';

export interface RecentCheckResult {
	ok: boolean;
	latencyMs: number | null;
	server: string | null;
	checkedAt: number;
}

export interface ServerWithLatency {
	server: string;
	latencyMs: number | null;
}

export interface CompactWorkingStreamMetrics {
	total: number;
	working: number;
	rate: number;
	lastChecked: number | null;
	failedServers: string[];
	workingServers: ServerWithLatency[];
	lastError: string | null;
	inProgress: boolean;
	avgLatencyMs: number | null;
	fastestServer: string | null;
	recentChecks: RecentCheckResult[];
	/** The check has stopped running, so its last answer says nothing about now. */
	stale?: boolean;
}

/** Four missed ticks of the 5-minute check. */
const STALE_AFTER_MS = 20 * 60_000;

/** "20-4.download.real-debrid.com" as "20", the name the speed check uses. */
const shortId = (host: string) => host.replace(/-4\.download\.real-debrid\.com$/, '');

export interface TorrentioUrlCheckResult {
	url: string;
	ok: boolean;
	status: number | null;
	hasLocation: boolean;
	locationValid: boolean;
	latencyMs: number | null;
	error: string | null;
}

export interface TorrentioCheckResult {
	ok: boolean;
	latencyMs: number | null;
	error: string | null;
	urls: TorrentioUrlCheckResult[];
	checkedAt: number;
}

export interface TorrentioHealthMetrics {
	inProgress: boolean;
	recentChecks: TorrentioCheckResult[];
}

export interface RealDebridObservabilityStats {
	workingStream: CompactWorkingStreamMetrics;
	rdApi: RdOverallStats | null;
	torrentio: TorrentioHealthMetrics | null;
	/** Null until a run has finished, and when the last one is too old to show. */
	serverSpeed?: ServerSpeedSummary | null;
}

/**
 * Gets Real-Debrid stream health stats from MySQL database.
 */
export async function getRealDebridObservabilityStatsFromDb(): Promise<RealDebridObservabilityStats> {
	const [streamMetrics, streamStatuses, recentChecks, rdStats, torrentioChecks, serverSpeed] =
		await Promise.all([
			getStreamMetricsFromDb(),
			getStreamStatusesFromDb(),
			repository.getRecentStreamChecks(5),
			repository.getRdStats(1),
			repository.getRecentTorrentioChecks(5),
			getServerSpeed(),
		]);

	// Extract working servers with latencies, sorted by latency (fastest first)
	const workingServers: ServerWithLatency[] = streamStatuses
		.filter((s) => s.ok)
		.map((s) => ({
			server: s.host,
			latencyMs: s.latencyMs,
		}))
		.sort((a, b) => (a.latencyMs ?? Infinity) - (b.latencyMs ?? Infinity));

	const stale =
		streamMetrics.lastChecked !== null &&
		Date.now() - streamMetrics.lastChecked > STALE_AFTER_MS;
	const current =
		serverSpeed && !stale
			? {
					...serverSpeed,
					servers: withAnswering(serverSpeed.servers, {
						// An answer from before the run cannot clear a failure the run found.
						up: new Set(
							(streamMetrics.lastChecked ?? 0) > serverSpeed.checkedAt
								? workingServers.map((s) => shortId(s.server))
								: []
						),
						failed: new Set(streamMetrics.failedServers.map(shortId)),
					}),
				}
			: serverSpeed;

	return {
		workingStream: {
			stale,
			total: streamMetrics.total,
			working: streamMetrics.working,
			rate: streamMetrics.rate,
			lastChecked: streamMetrics.lastChecked,
			failedServers: streamMetrics.failedServers,
			workingServers,
			lastError: null,
			inProgress: isHealthCheckInProgress(),
			avgLatencyMs: streamMetrics.avgLatencyMs,
			fastestServer: streamMetrics.fastestServer,
			recentChecks: recentChecks.map((check) => ({
				ok: check.ok,
				latencyMs: check.latencyMs,
				server: check.server,
				checkedAt: check.checkedAt.getTime(),
			})),
		},
		rdApi: rdStats,
		serverSpeed: current,
		torrentio: {
			inProgress: isTorrentioHealthCheckInProgress(),
			recentChecks: torrentioChecks.map(redactCheck).map((check) => ({
				ok: check.ok,
				latencyMs: check.latencyMs,
				error: check.error,
				urls: check.urls,
				checkedAt: check.checkedAt.getTime(),
			})),
		},
	};
}

// Alias for backward compatibility
export const getRealDebridObservabilityStats = getRealDebridObservabilityStatsFromDb;

export const __testing = {
	resetState() {
		// No-op: MySQL state is managed by the database
	},
};
