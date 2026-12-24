import { identificationItem, identifyItems } from '@/pages/api/library/identify';
import { sponsorOfDmmApiKeyHeader } from '@/pages/api/zurg/auth';
import { PlacementMissService } from '@/services/database/placementMisses';
import {
	cachedSources,
	PLACEMENT_RULES,
	readOnce,
	skipped,
	titled,
	type Identify,
	type PlaceRequest,
} from '@/services/placement';
import { placeWithin } from '@/services/placeWithin';
import { checkRateLimitFor, RATE_LIMIT_CONFIGS } from '@/services/rateLimit/withRateLimit';
import type { NextApiRequest, NextApiResponse } from 'next';

export const MAX_RELEASES = 100;
export const MAX_FILES = 2000;
/** Releases still waiting past this are answered `skipped`, for zurg to ask again. */
const BUDGET_MS = 25_000;
/** When a call answers with what it has, releases still being placed `skipped`: zurg hangs up at 60 s. */
const ANSWER_MS = 40_000;
/** When it stops waiting for the names of what it placed. */
const NAMED_MS = 50_000;
/**
 * Placements one replica works on at once. A rules bump makes every sponsor's zurg ask again
 * about its whole library, and placing is CPU work on the same event loop as every other route:
 * on 2026-12-05 about four at once per replica held DMM's p99 near 25 s. A call over the cap is
 * answered 429, which zurg waits out by Retry-After, keeping the placement it already has.
 */
export const MAX_PLACING = 2;
/** Retry-After for a call over the cap, spread so shed zurgs do not come back together. */
export const BUSY_RETRY_SECONDS = [30, 90] as const;
let placing = 0;
const IMDB_ID = /^tt\d{7,}$/;
const misses = new PlacementMissService();

function parseReleases(body: unknown): PlaceRequest[] | null {
	const { releases, parts, shows } = (body ?? {}) as {
		releases?: unknown;
		parts?: unknown;
		shows?: unknown;
	};
	if (!Array.isArray(releases) || releases.length === 0 || releases.length > MAX_RELEASES) {
		return null;
	}
	if (parts != null && typeof parts !== 'boolean') return null;
	if (shows != null && typeof shows !== 'boolean') return null;
	let files = 0;
	const out: PlaceRequest[] = [];
	for (const raw of releases) {
		const { name, hash, imdbId, files: list } = (raw ?? {}) as Record<string, unknown>;
		if (typeof name !== 'string' || !name.trim() || name.length > 1024) return null;
		if (hash != null && typeof hash !== 'string') return null;
		if (imdbId != null && typeof imdbId !== 'string') return null;
		if (!Array.isArray(list)) return null;
		files += list.length;
		if (files > MAX_FILES) return null;
		const parsed: PlaceRequest['files'] = [];
		for (const file of list) {
			const { path, folder, duration } = (file ?? {}) as Record<string, unknown>;
			if (typeof path !== 'string' || !path || path.length > 1024) return null;
			if (folder != null && (typeof folder !== 'string' || folder.length > 1024)) return null;
			if (duration != null && (typeof duration !== 'number' || !Number.isFinite(duration)))
				return null;
			parsed.push({
				path,
				folder: typeof folder === 'string' ? folder : null,
				...(typeof duration === 'number' && duration > 0 ? { duration } : {}),
			});
		}
		out.push({
			name: name.trim(),
			hash:
				typeof hash === 'string' && /^[a-f0-9]{40}$/i.test(hash)
					? hash.toLowerCase()
					: null,
			// zurg sends "" when it knows nothing
			imdbId: typeof imdbId === 'string' && IMDB_ID.test(imdbId) ? imdbId : null,
			files: parsed,
			// a caller that reads `part`: an older one files a second part as a copy of the episode
			...(parts ? { parts: true as const } : {}),
			// a caller that reads a file's own show: an older one files it as an episode of the release's
			...(shows ? { shows: true as const } : {}),
		});
	}
	return out;
}

/**
 * What each release of a sponsor's library is, and its files' TMDB season and episode:
 * `{"releases": [{name, hash?, imdbId?, files: [{path, folder, duration?}]}], "parts"?: true, "shows"?: true}` answers
 * `{"releases": [{kind, imdbId, tmdbId, series?, files: [{path, season, episode, episodeEnd, how, part?, series?}]}],
 * "complete", "rules"}` in request order; every file carries `part` when `parts` was sent, a file of
 * another show its own `kind` `tv` and ids when `shows` was, and a One Pace release `series` (a show
 * DMM numbers itself). See docs/sponsor-api.md.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	const sponsor = await sponsorOfDmmApiKeyHeader(req, res, { surface: 'sponsor-api' });
	if (!sponsor) return;
	if (
		!(await checkRateLimitFor(
			`sponsor:${sponsor.shortId}`,
			RATE_LIMIT_CONFIGS.sponsorPlace,
			res
		))
	) {
		return res.status(429).json({ error: 'Rate limit exceeded' });
	}
	const releases = parseReleases(req.body);
	if (!releases) {
		return res.status(400).json({
			error: `Expected {"releases": [{"name": string, "hash"?: string, "imdbId"?: string, "files": [{"path": string, "folder"?: string, "duration"?: number}]}], "parts"?: boolean, "shows"?: boolean} with 1-${MAX_RELEASES} releases and at most ${MAX_FILES} files`,
		});
	}

	if (placing >= MAX_PLACING) {
		const [low, high] = BUSY_RETRY_SECONDS;
		res.setHeader('Retry-After', String(low + Math.floor(Math.random() * (high - low + 1))));
		return res.status(429).json({ error: 'Placement is busy, ask again later' });
	}
	placing++;
	// the slot is held until the work is done, not only until the answer is sent
	let settled: Promise<unknown> | null = null;
	try {
		const started = Date.now();
		const identify: Identify = async (unknown) => {
			const { results, complete } = await identifyItems(
				unknown.map((release) => identificationItem(release.name, release.hash))
			);
			// a name content-identifier could not be asked about is answered `skipped`
			return results.map((result) => result ?? (complete ? null : undefined));
		};
		// one set of answers for the placing and the names after it
		const sources = readOnce(cachedSources);
		const placed = await placeWithin(releases, identify, sources, {
			deadline: started + BUDGET_MS,
			answerBy: started + ANSWER_MS,
		});
		settled = placed.settled;
		const parts = releases[0].parts;
		// the names come from TMDB too: a release still waiting for them is asked about again
		let timer: ReturnType<typeof setTimeout> | undefined;
		const limit = new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), Math.max(0, started + NAMED_MS - Date.now()));
		});
		const unnamed = new Set<number>();
		const named = await Promise.all(
			placed.releases.map(async (r, at) => {
				let release = await Promise.race([titled(r, sources), limit]);
				if (!release) {
					unnamed.add(at);
					release = skipped(releases[at]);
				}
				return parts
					? {
							...release,
							files: release.files.map((f) => ({ ...f, part: f.part ?? null })),
						}
					: release;
			})
		).finally(() => clearTimeout(timer));
		// kept to improve the rules; never fails or holds up the answer
		void misses
			.record(releases, placed.releases, PLACEMENT_RULES)
			.catch((error) => console.error('Failed to record placement misses', error));
		const reached = !res.destroyed;
		res.status(200).json({
			releases: named,
			complete: placed.complete && !unnamed.size,
			rules: PLACEMENT_RULES,
		});
		await placed.sent((at) => reached && !unnamed.has(at));
		return;
	} catch (error) {
		console.error('Failed to place sponsor releases', error);
		return res.status(500).json({ error: 'Internal server error' });
	} finally {
		if (settled) void (settled as Promise<unknown>).finally(() => placing--);
		else placing--;
	}
}
