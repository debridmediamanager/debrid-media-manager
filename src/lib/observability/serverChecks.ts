import { startServerSpeedCheck } from './serverSpeedCheck';
import { runHealthCheckNow } from './streamServersHealth';

type ServerMetrics = Awaited<ReturnType<typeof runHealthCheckNow>>;

/** The 5-minute check takes about 6 s, and about 20 when no server answers. */
const ANSWER_TIMEOUT_MS = 60_000;

/** Runs the server checks in this process: waits for the short one, only starts the long one. */
export async function runServerChecksHere(): Promise<ServerMetrics> {
	startServerSpeedCheck();
	return runHealthCheckNow();
}

/**
 * Runs the server checks where they cannot slow a page: in the `checks` service when
 * SERVER_CHECKS_URL names it. They start dozens of curl processes, and each start stops a web
 * replica for as long as its memory takes to map (see serverSpeedCheck.ts). When that service
 * does not answer, nothing runs here instead; the page then says it has no recent check.
 */
export async function runServerChecks(): Promise<ServerMetrics | null> {
	const url = process.env.SERVER_CHECKS_URL;
	if (!url) return runServerChecksHere();
	try {
		const response = await fetch(`${url}/api/observability/server-checks`, {
			method: 'POST',
			headers: { 'x-cron-secret': process.env.CRON_SECRET ?? '' },
			signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return (await response.json()) as ServerMetrics;
	} catch (error) {
		console.error(
			'[ServerChecks] The checks service did not answer:',
			error instanceof Error ? error.message : error
		);
		return null;
	}
}
