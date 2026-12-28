import {
	pairKeyOf,
	ScrapedVerdictService,
	titleKeyOf,
	type NewVerdict,
	type StoredPair,
	type VerdictUpdate,
} from '@/services/database/scrapedVerdict';
import { getSiteSetting } from '@/services/siteSettings';
import { releaseDates } from '@/utils/firstSeen';
import { namedEpisodes, namedSeasons } from '@/utils/seasonNaming';
import { identifiedAnswers, identifiedShowVerdicts } from './identified';
import { classifyFilenames, modelKey, type ModelAnswer } from './model';
import { countsMoreThanSeasons, isOtherMedia } from './otherMedia';
import { adultTagged, decide, decideWithoutModel, fold, foundTitles, type Verdict } from './rules';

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
 * Billed tokens a day; a free model's count nothing. On OpenRouter's decision
 * models (since 2026-12-16) a filename takes about 150 input tokens and output is
 * free: at most about $0.33 a day with the show share below spent on d1.3-ultra
 * ($0.042 a million) and the rest on Decider v1.2 ($0.02) when the free model
 * refuses. On GPT-6 Luna (61 tokens, $0.0000117 a filename, until 2026-12-16)
 * 5,200,000 was $1.00; Gemma 4 26B was held to the same dollar with 11,000,000.
 */
const DEFAULT_DAILY_TOKENS = 10_000_000;

/**
 * The show-page pass: content-identifier, the season reader and the adult check
 * (the XXX tag, then the model for names nothing else settled), whose answers also
 * remove music, games, books and films (`isOtherMedia`). Bump it when a rule changes
 * so every season page is checked again.
 */
export const SHOW_ENGINE = 'show-v3+identified+media';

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
 * moved off this one. What neither settles is asked of the model, which removes
 * porn and what is plainly music, a game, a book or a film.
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
		const byTitle = new Map<string, Verdict>();
		const storedVerdicts = new Map<string, Verdict>();
		// filenames the model has answered for, whatever decided the verdict
		const modelAsked = new Set<string>();
		// its answers on names it decided; a keep content-identifier gave stands
		const storedMedia = new Map<string, string | null>();
		const namedOurs = new Set<string>();
		for (const v of stored) {
			if (byTitle.get(v.titleKey) !== 'trash') byTitle.set(v.titleKey, v.verdict);
			storedVerdicts.set(`${v.hash.toLowerCase()}:${v.titleKey}`, v.verdict);
			if (v.media) modelAsked.add(v.titleKey);
			if (v.media) {
				// one name answered in two ways under two hashes settles nothing
				const before = storedMedia.get(v.titleKey);
				const agrees = before === undefined || before === v.media;
				storedMedia.set(v.titleKey, agrees ? v.media : null);
			}
			if (v.rule === 'identified' && v.verdict === 'keep') namedOurs.add(v.titleKey);
		}
		const titles = [...new Set(pairs.map((p) => p.title))];
		// An adult show's own releases are adult content: the check would empty its pages.
		// A release named only by a title the show dropped is the other work going by it.
		const tagged = new Set(
			titles.filter(
				(title) =>
					(!show.adult && adultTagged(title, show.titles)) ||
					namedAsDroppedTitle(title, show)
			)
		);
		const unjudged = titles.filter(
			(title) => !byTitle.has(titleKeyOf(title)) && !tagged.has(title)
		);
		const workTitles = new Map<string, Promise<string[]>>();
		const titlesOfWork = (id: string) => {
			const known = workTitles.get(id) ?? db.getWorkTitles(id);
			workTitles.set(id, known);
			return known;
		};
		// null when content-identifier could not be asked; either way, and while
		// names wait for a later pass, the page stays due
		const asked = await identifiedShowVerdicts({ imdbId, ...show }, unjudged, titlesOfWork);
		const identified = asked?.verdicts ?? new Map<string, Verdict>();
		let done = asked !== null && asked.deferred.size === 0;

		// Asked about every name nothing trashed yet, content-identifier's own included:
		// it names `Peep Show #3, Scene 1` and 72 Sex Education porn releases as the show.
		// A name that carries the show's title and a season or episode is its own, but
		// for a film series counted as `Series 1-7`.
		const adult = await adultShowVerdicts(
			show,
			titles.filter((title) => {
				if (show.adult) return false;
				const key = titleKeyOf(title);
				return (
					asked !== null &&
					!tagged.has(title) &&
					!asked.deferred.has(title) &&
					byTitle.get(key) !== 'trash' &&
					identified.get(title) !== 'trash' &&
					!modelAsked.has(key) &&
					(!ownRelease(title, show.titles) || countsMoreThanSeasons(title, seasons))
				);
			}),
			db
		);
		if (adult.left > 0) done = false;
		const engine = adult.model ? `${SHOW_ENGINE}/${adult.model}` : SHOW_ENGINE;
		const isAdult = (title: string) => adult.answers.get(title)?.media === 'ADULT';

		const mediaOf = (title: string) => {
			const key = titleKeyOf(title);
			if (show.adult || namedOurs.has(key) || identified.get(title) === 'keep') return null;
			return adult.answers.get(title)?.media ?? storedMedia.get(key) ?? null;
		};
		const filmYears = titles.some((title) => mediaOf(title) === 'FILM')
			? await db.getFilmYears(show.titles)
			: [];
		const facts = { titles: show.titles, year: show.year, seasons, filmYears };
		const other = new Set(titles.filter((title) => isOtherMedia(title, mediaOf(title), facts)));
		const trashedByModel = (title: string) => isAdult(title) || other.has(title);

		const recorded = new Set<string>();
		const newVerdicts: NewVerdict[] = [];
		const updates: VerdictUpdate[] = [];
		for (const pair of pairs) {
			const key = titleKeyOf(pair.title);
			const id = pairKeyOf(pair.hash, pair.title);
			if (recorded.has(id)) continue; // the same pair in both tables
			recorded.add(id);
			const answer = adult.answers.get(pair.title);
			if (storedVerdicts.has(id)) {
				if (tagged.has(pair.title) && storedVerdicts.get(id) !== 'trash') {
					updates.push({ ...pair, engine, verdict: 'trash', rule: 'rules' });
				} else if (answer) {
					updates.push({
						hash: pair.hash,
						title: pair.title,
						media: answer.media,
						titleMatch: answer.titleMatch,
						engine,
						...(trashedByModel(pair.title) ? { verdict: 'trash', rule: 'jev' } : {}),
					});
				} else if (other.has(pair.title) && storedVerdicts.get(id) !== 'trash') {
					// answered on an earlier view, when only ADULT removed anything
					updates.push({ ...pair, engine, verdict: 'trash', rule: 'jev' });
				}
				continue;
			}
			const identifiedAs = identified.get(pair.title);
			let verdict: Verdict | undefined;
			let rule: NewVerdict['rule'] = 'jev';
			if (tagged.has(pair.title)) [verdict, rule] = ['trash', 'rules'];
			else if (trashedByModel(pair.title)) verdict = 'trash';
			else if (identifiedAs) [verdict, rule] = [identifiedAs, 'identified'];
			else if (answer) verdict = 'keep';
			if (!verdict) continue;
			newVerdicts.push({
				imdbId,
				hash: pair.hash,
				title: pair.title,
				verdict,
				rule,
				media: answer?.media ?? mediaOf(pair.title),
				titleMatch: answer?.titleMatch ?? null,
				engine,
			});
		}
		await db.saveVerdicts(newVerdicts);
		if (updates.length > 0) await db.updateVerdicts(imdbId, updates);

		const toTrash: (StoredPair & { rule: string })[] = [];
		for (const pair of pairs) {
			// adult content goes whatever else was said about the release: content-identifier
			// named `XXX Peep Show - 2003 Pitbull.scr` as Peep Show itself
			if (tagged.has(pair.title)) {
				toTrash.push({ ...pair, rule: 'rules' });
				continue;
			}
			const known = byTitle.get(titleKeyOf(pair.title));
			const verdict = known ?? identified.get(pair.title);
			if (verdict === 'trash')
				toTrash.push({ ...pair, rule: known ? 'reused' : 'identified' });
			else if (trashedByModel(pair.title)) toTrash.push({ ...pair, rule: 'jev' });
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
			? `${identified.size} identified, ${adult.answers.size} asked of the model, ${asked.deferred.size + adult.left} left for later`
			: 'identifier unreachable';
		console.log(
			`[verdicts] ${pageKey}: judged ${newVerdicts.length} (${progress}), trashed ${trashed}, ${adult.tokens} tokens`
		);
		return { status: 'done', judged: newVerdicts.length, trashed };
	} finally {
		await db.releaseLock(pageKey).catch(() => {});
	}
}

/**
 * The show pages' share of the day's model budget. A season page sends the model
 * about a third of its names once (233 of Peep Show's 467, 246 of Sex Education's
 * 953), and 1,679 season pages were viewed on 2026-12-14: a backlog that would
 * take the movie pages' share. 6,000,000 is about 40,000 names a day on
 * d1.3-ultra (about 150 tokens each, $0.25), close to the 3,000,000 GPT-6 Luna
 * tokens it replaced (about 50 each), so the backlog still drains over a week or
 * two, leaving the movie pages 4,000,000 for when the free model refuses.
 */
const DEFAULT_SHOW_DAILY_TOKENS = 6_000_000;
const SHOW_TOKENS_DAY = (day: string) => `shows:${day}`;

/**
 * Names one view sends the model, five requests: a big season page waits for
 * later views rather than holding one of the instance's two job slots for 25
 * requests, and a failed request loses less.
 */
export const MODEL_PER_PASS = 200;

/** `off` when the show share is set to 0: pages are then checked without the model. */
async function showBudget(db: ScrapedVerdictService): Promise<'off' | 'spent' | 'open'> {
	const setting = await getSiteSetting('verdictsShowDailyTokens');
	const limit = setting === '' ? DEFAULT_SHOW_DAILY_TOKENS : Number(setting);
	if (!(limit > 0)) return 'off';
	if ((await db.getTokensSpent(SHOW_TOKENS_DAY(utcDay()))) >= limit) return 'spent';
	return (await underBudget(db)) ? 'open' : 'spent';
}

/**
 * The model's question on a show page: is this release adult content, or some other
 * medium than the show (`isOtherMedia`)? Asked
 * about each name once, never about a release that names the show with a season
 * or episode, nor on a show IMDb lists as adult. On Peep Show's first season
 * (2026-12-15) it answered ADULT for 194 of 467 names: Brazzers' "Peep Show And
 * Tell", "So Young So Sexy P.O.V." (P.O.V. is one of the show's titles) and the
 * like, all porn by their names but `Peep Show**`, 963 MB and in no cache to
 * look inside. On Sex and the City, Masters of Sex and Sex Education it called
 * none of the 1,855 releases naming the show with a season or episode adult. It
 * also calls real season packs a game now and then, so its other answers remove
 * only names without a season or episode. `left` counts the names the budget, the per-view cap or a failure
 * left for a later view.
 */
async function adultShowVerdicts(
	show: { titles: string[]; year: number },
	names: string[],
	db: ScrapedVerdictService
): Promise<{
	answers: Map<string, ModelAnswer>;
	model: string | null;
	tokens: number;
	left: number;
}> {
	const answers = new Map<string, ModelAnswer>();
	const key = modelKey();
	if (!key || names.length === 0) return { answers, model: null, tokens: 0, left: 0 };
	const later = Math.max(0, names.length - MODEL_PER_PASS);
	names = names.slice(0, MODEL_PER_PASS);
	const budget = await showBudget(db);
	if (budget === 'off') return { answers, model: null, tokens: 0, left: 0 };
	if (budget === 'spent') return { answers, model: null, tokens: 0, left: names.length + later };
	try {
		const result = await classifyFilenames(key, show, names, { page: 'show' });
		await db.addTokensSpent(utcDay(), result.tokens);
		await db.addTokensSpent(SHOW_TOKENS_DAY(utcDay()), result.tokens);
		names.forEach((name, i) => {
			const answer = result.answers[i];
			if (answer) answers.set(name, answer);
		});
		return { answers, model: result.model, tokens: result.tokens, left: later };
	} catch (error) {
		console.warn(
			`[verdicts] show model failed, ${names.length} names left for later:`,
			error instanceof Error ? error.message : error
		);
		return { answers, model: null, tokens: 0, left: names.length + later };
	}
}

/** A release of the show itself: one of its titles with a season or episode named. */
/**
 * Named by a working title the show dropped that another work goes by, and by none
 * of the show's own titles. Nocturne was made as "Lazarus": `Lazarus.S01E08.Unforgettable.Fire`
 * on its page is the 2025 anime, which content-identifier could not tell from Harlan
 * Coben's Lazarus, so it never named either with confidence. On the first pages of 45
 * popular shows and 120 random ones, and every season of 24, made as "24 Hours"
 * (2026-12-15), this matched 215 names, all another work: 207 Lazarus releases on
 * Nocturne and 8 of the anime Mechanical Marie on Silo, made as "Mechanical". A name
 * holding a title of the show's own is never one, though shorter than foundTitles reads:
 * `24.Hours.In.A.And.E` stays on 24's page for the identifier to judge.
 */
export function namedAsDroppedTitle(
	title: string,
	show: { titles: string[]; droppedTitles?: string[] }
): boolean {
	const dropped = show.droppedTitles ?? [];
	if (dropped.length === 0 || foundTitles(title, dropped).length === 0) return false;
	// foundTitles passes over a title shorter than three letters, as 24 is
	const folded = fold(title);
	const own = show.titles.map(fold).filter((t) => t.trim().length >= 2);
	return !own.some((t) => folded.includes(t)) && foundTitles(title, show.titles).length === 0;
}

export function ownRelease(title: string, showTitles: string[]): boolean {
	return (
		foundTitles(title, showTitles).length > 0 &&
		(namedSeasons(title).size > 0 || namedEpisodes(title).size > 0)
	);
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
 * move, and for trashed results a scraper wrote back. A release is judged by
 * hash and filename, but a scraper can write a trashed pack back under one of
 * its other files' names: the "Law & Order SVU 1999 Season 26 Complete" pack
 * was trashed off Law & Order's S26 page under five of its file names between
 * 2026-11-07 and 12-01 and came back under a sixth, which the feed served and
 * zurg grabbed for Law & Order. So a hash judged trash under this title and
 * never kept under it is hidden whatever name it comes back under. A pack
 * holding this title's files and another's (a crossover, a box of several
 * shows) has keeps as well and is still judged file name by file name. Serving
 * never fails on this: on any error the results pass through unfiltered.
 */
export async function withoutTrashedResults<T extends { hash?: string; title?: string }>(
	imdbId: string,
	results: T[],
	db: ScrapedVerdictService = verdicts()
): Promise<T[]> {
	if (!modelKey() || results.length === 0) return results;
	try {
		const hashes = results.flatMap((r) => (r.hash ? [r.hash] : []));
		const rows = await db.getHashVerdicts(imdbId, hashes);
		const trashedPairs = new Set<string>();
		const trashedHashes = new Set<string>();
		const keptHashes = new Set<string>();
		for (const row of rows) {
			if (row.verdict === 'trash') {
				trashedPairs.add(`${row.hash}:${row.titleKey}`);
				trashedHashes.add(row.hash);
			} else if (row.verdict === 'keep') keptHashes.add(row.hash);
		}
		if (trashedHashes.size === 0) return results;
		return results.filter((r) => {
			if (!r.hash) return true;
			const hash = r.hash.toLowerCase();
			if (trashedHashes.has(hash) && !keptHashes.has(hash)) return false;
			return !(r.title && trashedPairs.has(pairKeyOf(r.hash, r.title)));
		});
	} catch (error) {
		console.warn(
			'[verdicts] trash filter failed:',
			error instanceof Error ? error.message : error
		);
		return results;
	}
}

/** `releaseDates` for a title. Serving never fails on this: on any error nothing has a date. */
export async function firstSeenDates(
	imdbId: string,
	db: ScrapedVerdictService = verdicts()
): Promise<Map<string, Date>> {
	try {
		return releaseDates(await db.getFirstSeen(imdbId));
	} catch (error) {
		console.warn(
			'[verdicts] first seen lookup failed:',
			error instanceof Error ? error.message : error
		);
		return new Map();
	}
}
