import {
	PLACEMENT_RULES,
	placeReleases,
	skipped,
	type Identify,
	type PlacedRelease,
	type PlacementSources,
	type PlaceRequest,
} from '@/services/placement';
import { RedisWithMemory } from '@/services/torznab/redisWithMemory';
import { createHash } from 'crypto';

/** How long an answer its caller never got waits to be asked for again; zurg asks every ten minutes. */
const KEPT_SECONDS = 60 * 60;

let store: RedisWithMemory | null = null;
const cache = () => (store ??= new RedisWithMemory(process.env.REDIS_URL, 1000));

const keyOf = (release: PlaceRequest) =>
	`place:late:v1:${createHash('sha1')
		.update(`${PLACEMENT_RULES}|${JSON.stringify(release)}`)
		.digest('hex')}`;

type Placed = { releases: PlacedRelease[]; complete: boolean };

/**
 * `placeReleases`, answered by `answerBy` whatever is still being placed: those releases are
 * `skipped`, and `settled` resolves once their work ends (null where none is left). `deadline`
 * starts no release past it but never cut one short, so a batch of long packs outran zurg's 60 s;
 * zurg dropped the answer and sent the same batch ten minutes on, for ever (2026-12-24: eight of
 * them, a tenth of dmm_web's CPU). What is placed for a caller that is not there to take it is
 * kept an hour, so its next call starts where this one ended, and dropped once a caller has it:
 * placing it again reads whatever has changed since.
 */
export async function placeWithin(
	releases: PlaceRequest[],
	identify: Identify,
	sources: PlacementSources,
	{ deadline, answerBy }: { deadline: number; answerBy: number }
): Promise<
	Placed & {
		settled: Promise<unknown> | null;
		/** To call once answered, with which releases the caller was there to get. */
		sent: (reached: (at: number) => boolean) => Promise<void>;
	}
> {
	const keys = releases.map(keyOf);
	const kept = await cache().get(keys);
	const out: (PlacedRelease | undefined)[] = kept.map((value) =>
		value ? (JSON.parse(value) as PlacedRelease) : undefined
	);
	const left = releases.flatMap((_, at) => (out[at] ? [] : [at]));
	const keep = async (at: number, placed: PlacedRelease | undefined) => {
		if (!placed || placed.skipped) return;
		await cache().set([[keys[at], JSON.stringify(placed), KEPT_SECONDS]]);
	};
	const answer = (settled: Promise<unknown> | null) => {
		const all = releases.map((release, at) => out[at] ?? skipped(release));
		return {
			releases: all,
			complete: all.every((release) => !release.skipped),
			settled,
			sent: async (reached: (at: number) => boolean) => {
				await Promise.all(left.map((at) => !reached(at) && keep(at, out[at])));
				// an empty value reads as none
				const taken = keys.filter((_, at) => kept[at] && reached(at));
				if (taken.length) await cache().set(taken.map((key) => [key, '', 1]));
			},
		};
	};
	if (!left.length) return answer(null);

	let late = false;
	const work = placeReleases(
		left.map((at) => releases[at]),
		identify,
		sources,
		deadline,
		(n, placed) => {
			// an answer already given stays as it was
			if (late) void keep(left[n], placed);
			else out[left[n]] = placed;
		}
	);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<'late'>((resolve) => {
		timer = setTimeout(() => resolve('late'), Math.max(0, answerBy - Date.now()));
	});
	const first = await Promise.race([work, limit]).finally(() => clearTimeout(timer));
	if (first === 'late') {
		late = true;
		return answer(work.catch((error) => console.error('Late placement failed', error)));
	}
	first.releases.forEach((placed, n) => (out[left[n]] = placed));
	return answer(null);
}
