import {
	pairKeyOf,
	ScrapedVerdictService,
	titleKeyOf,
	type NewVerdict,
	type StoredPair,
} from '@/services/database/scrapedVerdict';
import { getSiteSetting } from '@/services/siteSettings';
import { namedSeasons } from '@/utils/seasonNaming';
import { identifiedAnswers, identifiedShowVerdicts } from './identified';
import { classifyFilenames, modelKey } from './model';
import { decide, decideWithoutModel, type Verdict } from './rules';

/**
 * Keeps movie pages free of results that are not the movie. A page view hides
 * results already judged trash and, in the background, judges whatever is new
 * on the page since its last check, so the next visit is already clean.
 *
 * Bump ENGINE when the rules or the prompt change: the checkpoint then no longer
 * matches and each page is revisited, though existing verdicts are kept and only
 * unjudged results are sent to the model.
 */
export const ENGINE = 'rules-v6.10+gemma4-26b';

/** Jobs a single instance runs at once; the rest wait for a later visit. */
const MAX_CONCURRENT_JOBS = 2;
/** A lock this old belonged to a job that died. */
const LOCK_STALE_MS = 15 * 60 * 1000;
/**
 * About 85,000 filenames, $1.00, a day: GPT-6 Luna spends about 61 tokens
 * (47 in, 14 out) and $0.0000117 per filename. Days of a backlog stop here.
 * (11,000,000 held Gemma 4 26B to the same dollar until 2026-12-07.)
 */
const DEFAULT_DAILY_TOKENS = 5_200_000;

/**
 * The show-page pass: content-identifier and the season reader, no model. Bump
 * it when either rule changes so every season page is checked again.
 */
export const SHOW_ENGINE = 'show-v1+identified';

const inFlight = new Set<string>();
let service: ScrapedVerdictService | undefined;

const verdicts = () => (service ??= new ScrapedVerdictService());

export const utcDay = () => new Date().toISOString().slice(0, 10);

/**
 * Fleet-wide cap on model spend per UTC day, counted in the database. A
 * per-process counter reset on every deploy and let two deploys on 2026-09-27
 * spend past the ceiling.
 */
export async function underBudget(db: ScrapedVerdictService): Promise<boolean> {
	const limit = Number(await getSiteSetting('verdictsDailyTokens')) || DEFAULT_DAILY_TOKENS;
	return (await db.getTokensSpent(utcDay())) < limit;
}

type Judged = {
	verdict: Verdict;
	rule: 'rules' | 'identified' | 'jev' | 'reused';
	media: string | null;
	titleMatch: string | null;
};

export type JobOutcome =
	| { status: 'skipped'; reason: string }
	| { status: 'done'; judged: number; modelTitles: number; trashed: number; tokens: number };

/**
 * One pass over a movie page. Exported for tests and for a manual backfill;
 * page views go through `cleanMovieResultsInBackground`.
 */
export async function judgeMoviePage(
	imdbId: string,
	db: ScrapedVerdictService = verdicts()
): Promise<JobOutcome> {
	const key = modelKey();
	if (!key) return { status: 'skipped', reason: 'no api key' };

	const pageKey = `movie:${imdbId}`;
	const startedAt = new Date();
	const { pairs, lastChanged } = await db.getStoredPairs(pageKey);
	if (pairs.length === 0) return { status: 'skipped', reason: 'empty page' };

	const checkpoint = await db.getCheckpoint(pageKey);
	if (
		checkpoint?.engine === ENGINE &&
		lastChanged !== null &&
		checkpoint.checkedAt >= lastChanged
	) {
		return { status: 'skipped', reason: 'unchanged since last check' };
	}
	if (!(await underBudget(db))) return { status: 'skipped', reason: 'daily token budget spent' };
	if (!(await db.acquireLock(pageKey, LOCK_STALE_MS))) {
		return { status: 'skipped', reason: 'another instance is on it' };
	}

	try {
		const movie = await db.getMovieContext(imdbId);
		if (!movie) {
			// Nothing to judge against. Recheck only when the page changes.
			await db.setCheckpoint(pageKey, ENGINE, startedAt);
			return { status: 'skipped', reason: 'no IMDb record' };
		}

		// A verdict depends on the filename alone, so one recorded under another
		// hash applies to every hash carrying the same filename.
		const stored = await db.getVerdicts(imdbId);
		const byPair = new Set(stored.map((v) => `${v.hash.toLowerCase()}:${v.titleKey}`));
		const byTitle = new Map(stored.map((v) => [v.titleKey, v.verdict]));

		const unjudged = pairs.filter((p) => !byPair.has(pairKeyOf(p.hash, p.title)));
		const judged = new Map<string, Judged>();
		let forModel: string[] = [];
		for (const title of new Set(unjudged.map((p) => p.title))) {
			const reused = byTitle.get(titleKeyOf(title));
			const settled = reused ?? decideWithoutModel(movie, title);
			if (settled) {
				const rule = reused ? 'reused' : 'rules';
				judged.set(title, { verdict: settled, rule, media: null, titleMatch: null });
			} else {
				forModel.push(title);
			}
		}

		const { answers: identified, deferred } = await identifiedAnswers(movie, forModel);
		for (const [title, { media, titleMatch }] of identified) {
			judged.set(title, {
				verdict: decide(movie, title, media, titleMatch),
				rule: 'identified',
				media,
				titleMatch,
			});
		}
		// a name the identifier has not been asked about yet waits for the next view
		forModel = forModel.filter((title) => !identified.has(title) && !deferred.has(title));

		let tokens = 0;
		let model = 'none';
		let modelFailed = false;
		if (forModel.length > 0) {
			try {
				const result = await classifyFilenames(key, movie, forModel);
				tokens = result.tokens;
				await db.addTokensSpent(utcDay(), tokens);
				model = result.model;
				forModel.forEach((title, i) => {
					// no valid answer: the name stays unjudged, and on the page, until the page changes
					const answer = result.answers[i];
					if (!answer) return;
					const { media, titleMatch } = answer;
					judged.set(title, {
						verdict: decide(movie, title, media, titleMatch),
						rule: 'jev',
						media,
						titleMatch,
					});
				});
			} catch (error) {
				// The model's names wait for a later pass; what code settled is applied now.
				console.warn(
					`[verdicts] ${imdbId}: model failed, ${forModel.length} names left for later:`,
					error instanceof Error ? error.message : error
				);
				forModel = [];
				modelFailed = true;
			}
		}

		const engine = `${ENGINE}/${model}`;
		const recorded = new Set<string>();
		const newVerdicts: NewVerdict[] = [];
		for (const pair of unjudged) {
			const id = pairKeyOf(pair.hash, pair.title);
			const j = judged.get(pair.title);
			if (!j || recorded.has(id)) continue; // deferred, or the same pair in both tables
			recorded.add(id);
			newVerdicts.push({ imdbId, hash: pair.hash, title: pair.title, engine, ...j });
		}
		await db.saveVerdicts(newVerdicts);

		// Trash every result on the page with a trash verdict, not only the new
		// ones: a scraper may have written a trashed result back since.
		const trashVerdicts = new Map<string, string>();
		for (const v of stored)
			if (v.verdict === 'trash')
				trashVerdicts.set(`${v.hash.toLowerCase()}:${v.titleKey}`, 'reused');
		for (const v of newVerdicts)
			if (v.verdict === 'trash') trashVerdicts.set(pairKeyOf(v.hash, v.title), v.rule);
		const toTrash: (StoredPair & { rule: string })[] = [];
		for (const pair of pairs) {
			const rule = trashVerdicts.get(pairKeyOf(pair.hash, pair.title));
			if (rule) toTrash.push({ ...pair, rule });
		}
		const trashed = await db.trashPairs(pageKey, movie, toTrash, engine);

		if (deferred.size === 0 && !modelFailed) await db.setCheckpoint(pageKey, ENGINE, startedAt);
		console.log(
			`[verdicts] ${imdbId}: judged ${newVerdicts.length} (${identified.size} identified, ${forModel.length} by model), trashed ${trashed}, ${tokens} tokens`
		);
		return {
			status: 'done',
			judged: newVerdicts.length,
			modelTitles: forModel.length,
			trashed,
			tokens,
		};
	} finally {
		await db.releaseLock(pageKey).catch(() => {});
	}
}

/**
 * Fire-and-forget from the movie route. Never throws and never holds the
 * response; a skipped or failed pass is retried on a later visit because the
 * checkpoint only advances when a pass completes.
 */
export async function cleanMovieResultsInBackground(imdbId: string): Promise<void> {
	if (!modelKey() || inFlight.has(imdbId) || inFlight.size >= MAX_CONCURRENT_JOBS) return;
	inFlight.add(imdbId);
	try {
		await judgeMoviePage(imdbId);
	} catch (error) {
		console.warn(
			`[verdicts] ${imdbId} failed:`,
			error instanceof Error ? error.message : error
		);
	} finally {
		inFlight.delete(imdbId);
	}
}

export type ShowOutcome =
	{ status: 'skipped'; reason: string } | { status: 'done'; judged: number; trashed: number };

/**
 * A release on a season page that names only seasons IMDb lists for the show,
 * none of them this page's: `Mister Rogers Neighborhood Season 13 - 1982` on
 * season 17's page. A season IMDb does not list keeps it here, so an anime IMDb
 * files as one long season keeps its `S2` releases on that season's page.
 */
export function namesOnlyOtherSeasons(title: string, season: number, seasons: Set<number>) {
	const named = namedSeasons(title);
	return named.size > 0 && !named.has(season) && [...named].every((n) => seasons.has(n));
}

/**
 * One pass over a show's season page: results content-identifier names as
 * another title are trashed (and the verdict kept under the show, as it holds
 * on every season page), and results that belong on another season page are
 * moved off this one. Nothing is asked of Jev, so a release the identifier is
 * unsure of stays.
 */
export async function judgeShowPage(
	imdbId: string,
	season: number,
	db: ScrapedVerdictService = verdicts()
): Promise<ShowOutcome> {
	const pageKey = `tv:${imdbId}:${season}`;
	const startedAt = new Date();
	const { pairs, lastChanged } = await db.getStoredPairs(pageKey);
	if (pairs.length === 0) return { status: 'skipped', reason: 'empty page' };

	const checkpoint = await db.getCheckpoint(pageKey);
	if (
		checkpoint?.engine === SHOW_ENGINE &&
		lastChanged !== null &&
		checkpoint.checkedAt >= lastChanged
	) {
		return { status: 'skipped', reason: 'unchanged since last check' };
	}
	if (!(await db.acquireLock(pageKey, LOCK_STALE_MS))) {
		return { status: 'skipped', reason: 'another instance is on it' };
	}

	try {
		const show = await db.getShowTitles(imdbId);
		if (!show) {
			await db.setCheckpoint(pageKey, SHOW_ENGINE, startedAt);
			return { status: 'skipped', reason: 'no IMDb record' };
		}
		const seasons = await db.getShowSeasons(imdbId);

		const stored = await db.getVerdicts(imdbId);
		const byTitle = new Map(stored.map((v) => [v.titleKey, v.verdict]));
		const unjudged = [...new Set(pairs.map((p) => p.title))].filter(
			(title) => !byTitle.has(titleKeyOf(title))
		);
		// null when content-identifier could not be asked; either way, and while
		// names wait for a later pass, the page stays due
		const asked = await identifiedShowVerdicts({ imdbId, ...show }, unjudged);
		const identified = asked?.verdicts ?? new Map<string, Verdict>();
		const done = asked !== null && asked.deferred.size === 0;

		const recorded = new Set<string>();
		const newVerdicts: NewVerdict[] = [];
		for (const pair of pairs) {
			const verdict = identified.get(pair.title);
			const id = pairKeyOf(pair.hash, pair.title);
			if (!verdict || recorded.has(id)) continue;
			recorded.add(id);
			newVerdicts.push({
				imdbId,
				hash: pair.hash,
				title: pair.title,
				verdict,
				rule: 'identified',
				media: null,
				titleMatch: null,
				engine: SHOW_ENGINE,
			});
		}
		await db.saveVerdicts(newVerdicts);

		const toTrash: (StoredPair & { rule: string })[] = [];
		for (const pair of pairs) {
			const known = byTitle.get(titleKeyOf(pair.title));
			const verdict = known ?? identified.get(pair.title);
			if (verdict === 'trash')
				toTrash.push({ ...pair, rule: known ? 'reused' : 'identified' });
			else if (namesOnlyOtherSeasons(pair.title, season, seasons)) {
				toTrash.push({ ...pair, rule: 'season' });
			}
		}
		const trashed = await db.trashPairs(
			pageKey,
			{ imdbId, name: show.name },
			toTrash,
			SHOW_ENGINE
		);

		if (done) await db.setCheckpoint(pageKey, SHOW_ENGINE, startedAt);
		const progress = asked
			? `${identified.size} identified, ${asked.deferred.size} left for later`
			: 'identifier unreachable';
		console.log(
			`[verdicts] ${pageKey}: judged ${newVerdicts.length} (${progress}), trashed ${trashed}`
		);
		return { status: 'done', judged: newVerdicts.length, trashed };
	} finally {
		await db.releaseLock(pageKey).catch(() => {});
	}
}

/** Fire-and-forget from the show route, as `cleanMovieResultsInBackground` is. */
export async function cleanShowResultsInBackground(imdbId: string, season: number): Promise<void> {
	const page = `${imdbId}:${season}`;
	if (inFlight.has(page) || inFlight.size >= MAX_CONCURRENT_JOBS) return;
	inFlight.add(page);
	try {
		await judgeShowPage(imdbId, season);
	} catch (error) {
		console.warn(
			`[verdicts] tv:${page} failed:`,
			error instanceof Error ? error.message : error
		);
	} finally {
		inFlight.delete(page);
	}
}

/**
 * Hides results already judged trash, for the window between a verdict and the
 * move, and for trashed results a scraper wrote back. Serving never fails on
 * this: on any error the results pass through unfiltered.
 */
export async function withoutTrashedResults<T extends { hash?: string; title?: string }>(
	imdbId: string,
	results: T[],
	db: ScrapedVerdictService = verdicts()
): Promise<T[]> {
	if (!modelKey() || results.length === 0) return results;
	try {
		const hashes = results.flatMap((r) => (r.hash ? [r.hash] : []));
		const trashed = await db.getTrashedPairKeys(imdbId, hashes);
		if (trashed.size === 0) return results;
		return results.filter(
			(r) => !(r.hash && r.title && trashed.has(pairKeyOf(r.hash, r.title)))
		);
	} catch (error) {
		console.warn(
			'[verdicts] trash filter failed:',
			error instanceof Error ? error.message : error
		);
		return results;
	}
}
