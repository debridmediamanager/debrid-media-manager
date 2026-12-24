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
 * `skipped`, and `settled` resolves once their work ends (null where none is left). `deadline` starts no release past it but
 * never cut one short, so a batch of long packs outran zurg's 60 s; zurg dropped the answer and sent
 * the same batch ten minutes on, for ever (2026-12-24: eight of them, a tenth of dmm_web's CPU).
 * What such a call places is kept an hour, so the next one starts where it ended. An answer its
 * caller got is never kept: placing it again reads whatever has changed since.
 */
export async function placeWithin(
	releases: PlaceRequest[],
	identify: Identify,
	sources: PlacementSources,
	{
		deadline,
		answerBy,
		gone = () => false,
	}: { deadline: number; answerBy: number; gone?: () => boolean }
): Promise<Placed & { settled: Promise<unknown> | null }> {
	const keys = releases.map(keyOf);
	const kept = await cache().get(keys);
	const out: (PlacedRelease | undefined)[] = kept.map((value) =>
		value ? (JSON.parse(value) as PlacedRelease) : undefined
	);
	const left = releases.flatMap((_, at) => (out[at] ? [] : [at]));
	let late = false;
	const keep = (at: number, placed: PlacedRelease) =>
		placed.skipped
			? Promise.resolve()
			: cache()
					.set([[keys[at], JSON.stringify(placed), KEPT_SECONDS]])
					.catch((error) => console.error('Failed to keep a late placement', error));
	const answer = (): Placed => {
		const all = releases.map((release, at) => out[at] ?? skipped(release));
		return { releases: all, complete: all.every((release) => !release.skipped) };
	};
	if (!left.length) return { ...answer(), settled: null };

	const work = placeReleases(
		left.map((at) => releases[at]),
		identify,
		sources,
		deadline,
		(n, placed) => {
			// an answer already sent stays as it was sent
			if (!late) out[left[n]] = placed;
			if (late || gone()) void keep(left[n], placed);
		}
	);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<'late'>((resolve) => {
		timer = setTimeout(() => resolve('late'), Math.max(0, answerBy - Date.now()));
	});
	const first = await Promise.race([work, limit]).finally(() => clearTimeout(timer));
	if (first === 'late') {
		late = true;
		const settled = work.catch((error) => console.error('Late placement failed', error));
		return { ...answer(), settled };
	}
	first.releases.forEach((placed, n) => (out[left[n]] = placed));
	if (gone()) await Promise.all(left.map((at) => keep(at, out[at] ?? skipped(releases[at]))));
	return { ...answer(), settled: null };
}
