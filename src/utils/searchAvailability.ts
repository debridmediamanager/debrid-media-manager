import type { SearchResult } from '@/services/mediasearch';
import type { Dispatch, SetStateAction } from 'react';
import {
	checkAvailabilityOc,
	checkAvailabilityPm,
	checkDatabaseAvailabilityAd,
	checkDatabaseAvailabilityDl,
	checkDatabaseAvailabilityRd,
	checkDatabaseAvailabilityTb,
} from './instantChecks';
import { generateTokenAndHash } from './token';

type Keys = {
	rdKey: string | null;
	adKey: string | null;
	torboxKey: string | null;
	premiumizeKey: string | null;
	offcloudKey: string | null;
	debridLinkKey: string | null;
};

// A search can receive several batches. Leave the cards in place while answers
// arrive, then let the page sort once all sources and batches have settled.
export async function checkSearchBatch(
	imdbId: string,
	hashes: string[],
	setRows: Dispatch<SetStateAction<SearchResult[]>>,
	keys: Keys
) {
	const keepOrder = (rows: SearchResult[]) => rows;
	const database = async (check: typeof checkDatabaseAvailabilityRd) => {
		const [token, solution] = await generateTokenAndHash();
		return check(token, solution, imdbId, hashes, setRows, keepOrder);
	};
	// A failed check is not a cache miss. The other services still have answers.
	const checks = [
		keys.rdKey && database(checkDatabaseAvailabilityRd),
		keys.adKey && database(checkDatabaseAvailabilityAd),
		keys.debridLinkKey && database(checkDatabaseAvailabilityDl),
		keys.premiumizeKey && checkAvailabilityPm(keys.premiumizeKey, hashes, setRows, keepOrder),
		keys.offcloudKey && checkAvailabilityOc(keys.offcloudKey, hashes, setRows, keepOrder),
		keys.torboxKey && checkDatabaseAvailabilityTb(keys.torboxKey, hashes, setRows, keepOrder),
	];
	await Promise.allSettled(checks);
}

// React may defer state updaters until after the request promise resolves.
// Count the same playable rows the user sees, once the updates have rendered.
export function cachedResultsMessage(rows: SearchResult[], keys: Keys) {
	const services = {
		rd: keys.rdKey,
		ad: keys.adKey,
		tb: keys.torboxKey,
		pm: keys.premiumizeKey,
		oc: keys.offcloudKey,
		dl: keys.debridLinkKey,
	};
	const parts: string[] = [];
	let total = 0;
	for (const service of Object.keys(services) as (keyof typeof services)[]) {
		if (!services[service]) continue;
		const count = rows.filter((row) => row[`${service}Available`]).length;
		if (count) parts.push(`${service.toUpperCase()}: ${count}`);
		total += count;
	}
	return total ? `${total} cached (${parts.join(', ')})` : null;
}
