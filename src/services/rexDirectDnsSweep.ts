import { repository as db } from '@/services/repository';
import { withRexDirectLock } from '@/services/rexDirectLock';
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
 * A server calls every 6 hours, so a week of silence is 28 missed calls: it is off or
 * gone. Home IPs are handed to other customers, and a name under our domain must not
 * keep pointing at one (a month was the limit until 2026-12-27, when 159 of the 365
 * names with records had been silent for over a week). Its row stays, hash and all: if it
 * comes back, `register` sees no stored IP and writes the records again under the same
 * name, so its clients keep the address they knew.
 */
export const IDLE_MS = 7 * 24 * 60 * 60 * 1000;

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
			// No wait: a name someone holds is one its server is calling about, or one
			// another replica's sweep has. Without Redis nothing says so, and a sweep
			// can wait for the next tick.
			const swept = await withRexDirectLock(
				row.machineIdentifier,
				0,
				async () => {
					// The list is older than the lock: the server may have called since, or
					// another replica may have swept it.
					const current = await db.rexDirectOwner(row.machineIdentifier);
					if (
						!current ||
						current.hash !== row.hash ||
						current.updatedAt.getTime() !== row.updatedAt.getTime() ||
						(current.lastIp === null && current.lastLanIp === null)
					) {
						return false;
					}
					await db.rexDirectMarkRecordsRemoving(row.machineIdentifier, row.updatedAt);
					await removeRexDirectRecords(hostname, 'A');
					await removeRexDirectRecords(rexDirectLanHostname(row.hash), 'A');
					await removeRexDirectRecords(hostname, 'AAAA');
					await db.rexDirectForgetRecords(row.machineIdentifier, row.updatedAt);
					return true;
				},
				{ holdOnError: true }
			);
			if (swept.status === 'done' && swept.value) removed++;
		} catch (error) {
			failed++;
			console.error(`rex-direct: sweeping ${hostname} failed:`, error);
		}
	}
	return { removed, failed };
}
