import { directDownloadPremiumize } from '@/services/premiumize';
import { settleWithin } from '@/utils/castAddonFailure';
import { premiumizeVideoFiles } from '@/utils/premiumizeCastFiles';

/**
 * Cached Premiumize releases that hold nothing a player opens: a disc image, a
 * zip or a RAR set (2026-12-20 and 2026-12-21 fixtures). `cache/check` calls
 * them cached, so a stream list offered them and the play answered "no video".
 *
 * `cache/check`'s `transcoded: false` marks every one of them, but it marks
 * Blu-ray folders too, whose `.m2ts` the play route does open. So a `false`
 * is only a reason to ask: `transfer/directdl` lists the files, stateless and
 * without adding anything to the account, and the play route's own rule
 * decides. A release whose answer is late or failed stays listed.
 */

/** Whether a hash holds a video. A hash's files never change. */
const known = new Map<string, boolean>();
const MAX_KNOWN = 20_000;

/** The most directdl calls one stream list makes, and how long it waits for them. */
export const MAX_PROBES = 12;
export const PROBE_BUDGET_MS = 4_000;

const remember = (hash: string, hasVideo: boolean) => {
	if (known.size >= MAX_KNOWN) {
		const oldest = known.keys().next().value;
		if (oldest !== undefined) known.delete(oldest);
	}
	known.set(hash, hasVideo);
};

async function probe(apiKey: string, hash: string): Promise<void> {
	try {
		const content = await directDownloadPremiumize(apiKey, hash);
		// An empty listing says nothing about the files; only a listing that
		// holds files and no video counts against the release.
		if (content.length === 0) return;
		remember(hash, premiumizeVideoFiles(content).length > 0);
	} catch {
		// An outage or a refused key says nothing about the files.
	}
}

/** The hashes among `hashes` known to hold no video, lowercased. */
export async function premiumizeReleasesWithoutVideo(
	apiKey: string,
	hashes: string[]
): Promise<Set<string>> {
	const wanted = Array.from(new Set(hashes.map((hash) => hash.toLowerCase())));
	const unknown = wanted.filter((hash) => !known.has(hash)).slice(0, MAX_PROBES);
	if (unknown.length > 0) {
		// Late answers are still remembered for the next list.
		await settleWithin(
			Promise.all(unknown.map((hash) => probe(apiKey, hash))),
			PROBE_BUDGET_MS
		);
	}
	return new Set(wanted.filter((hash) => known.get(hash) === false));
}

export const _testing = { reset: () => known.clear() };
