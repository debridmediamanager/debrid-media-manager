import { repository as db } from '@/services/repository';
import {
	removeRexDirectRecords,
	rexDirectHostname,
	rexDirectLanHostname,
} from '@/utils/rexDirectDns';

/**
 * Remove the DNS records of rex-direct names whose server has stopped calling.
 *
 * Every claimed rex gets an A record for its public name, often a second for its LAN
 * name, and sometimes an AAAA (`src/pages/api/rex-direct/register`). Nothing ever
 * removed them, and the zone's plan holds 1,000 records: on 2026-12-12 it filled
 * (Cloudflare 81045 "Record quota exceeded"), and from then on every new server, every
 * changed IP and every certificate order (its DNS-01 TXT) failed with a 500. 352 of
 * the 576 names had not called in a week, 144 in a month.
 *
 * A server calls every 6 hours, so a month of silence means it is gone. Its row stays,
 * hash and all: if it comes back, `register` sees no stored IP and writes the records
 * again under the same name, so its clients keep the address they knew.
 */
export const IDLE_MS = 30 * 24 * 60 * 60 * 1000;

/** Names per cron tick (every 5 minutes); each costs up to six Cloudflare calls. */
export const BATCH = 50;

export interface RexDirectSweepResult {
	removed: number;
	failed: number;
}

export async function sweepIdleRexDirectRecords(
	now = Date.now()
): Promise<RexDirectSweepResult | undefined> {
	// Not configured (a dev or test deploy): there is no zone to sweep.
	if (!process.env.REXDIRECT_CF_TOKEN || !process.env.REXDIRECT_CF_ZONE) return undefined;

	const idle = await db.rexDirectIdleWithRecords(new Date(now - IDLE_MS), BATCH);
	let removed = 0;
	let failed = 0;
	for (const row of idle) {
		const hostname = rexDirectHostname(row.hash);
		try {
			// Records first, then the stored IPs: a server that calls in between finds
			// its IP still stored and skips the write, and the cleared IP has its next
			// call write the records again. The other order could leave a stored IP
			// with no record behind it until the server's IP changed.
			await removeRexDirectRecords(hostname, 'A');
			await removeRexDirectRecords(rexDirectLanHostname(row.hash), 'A');
			await removeRexDirectRecords(hostname, 'AAAA');
			await db.rexDirectForgetRecords(row.machineIdentifier, row.updatedAt);
			removed++;
		} catch (error) {
			failed++;
			console.error(`rex-direct: sweeping ${hostname} failed:`, error);
		}
	}
	return { removed, failed };
}
