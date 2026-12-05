/**
 * Whether search can find what users actually stream.
 *
 * Search's hand-kept list of IMDb title types left out every direct-to-video
 * and TV film for nine months (2025-12-31 to 2026-09-29) before a user noticed
 * that the Futurama films could not be found. Nothing compared search with
 * demand. This does: every title streamed through a cast profile is checked
 * against the condition search itself uses, and a movie or show title enough
 * users streamed but search cannot offer is a defect to report.
 *
 * Two other kinds of miss are reported but never alert. A title IMDb's dump
 * does not carry (High Potential's tt26748649, which Cinemeta still serves) is
 * a gap in the source, not in search. Episodes, adult titles and games are
 * left out of search on purpose.
 *
 * The shares are per user: each user counts once, with the part of their own
 * streams that search finds. Counting every user-title pair let one user swing
 * it: on 2026-11-11 one cast a library of 28 titles in 30 minutes, 23 of them
 * TV films and videos with too few votes for search to offer, and the share
 * fell from 99.5% to the 99% line, where it flapped for three weeks (failed
 * 2026-11-19, 11-30 and 12-01).
 *
 * Per user alone still flapped. Every miss left in it was by design: a TV film,
 * video or short with too few votes, streamed by a user who streamed only one
 * or two titles, so that one miss cost a whole user's share. It read 99.20% on
 * 2026-12-05, 98.83% over the seven days to 11-18, and would read about 99.0%
 * once search's recent-year cut moves on 2027-01-01. So the share that alerts
 * leaves such misses out of each user's streams (`isMissByDesign`), by a rule
 * written down here rather than taken from search, and stays at 99.97% to 100%
 * on every healthy day since 2026-10-17. The plain per-user share is still
 * logged.
 */
import { isMovieTitleType, isShowTitleType } from '../utils/imdbTitleTypes';

export interface StreamedTitle {
	imdbId: string;
	/** Distinct users who streamed it. */
	users: number;
	/** Who streamed it, so that each user weighs the same in the share. */
	userIds: string[];
	/** `null` when `imdb_title_basics` has no row for the id. */
	titleType: string | null;
	isAdult: boolean;
	/** `null` when unknown. */
	startYear: number | null;
	/** IMDb votes; `null` when `imdb_title_ratings` has no row. */
	numVotes: number | null;
	/** Whether search's own condition admits the title. */
	searchable: boolean;
}

export type Bucket = 'searchable' | 'unsearchable' | 'not in IMDb dump' | 'excluded on purpose';

export function bucketOf(title: StreamedTitle): Bucket {
	if (title.titleType === null) return 'not in IMDb dump';
	if (title.searchable) return 'searchable';
	if (title.isAdult) return 'excluded on purpose';
	if (isMovieTitleType(title.titleType) || isShowTitleType(title.titleType))
		return 'unsearchable';
	return 'excluded on purpose';
}

/**
 * The types with a page and the vote floors a non-theatrical film needs before
 * search offers it, written out again on purpose. Taking them from search's own
 * code (`src/utils/imdbTitleTypes.ts`) would let a change there move the check
 * with it: the 2025-12-31 defect was a type list, and a check reading that
 * list would have agreed with it.
 */
const NON_THEATRICAL_TYPES = ['tvMovie', 'video', 'short', 'tvSpecial', 'tvShort'];
const PAGE_TYPES = ['movie', 'tvSeries', 'tvMiniSeries', ...NON_THEATRICAL_TYPES];
const MIN_VOTES = 1000;
/** A title from last year or this one needs only this many. */
const MIN_VOTES_RECENT = 50;

/**
 * Whether search leaves a title out on purpose: adult, or a TV film, video,
 * short or special with fewer votes than the floors above. `year` is the UTC
 * year the check runs in; the recent floor covers it and the year before, as
 * search's does, so the two move together on 1 January.
 */
export function isMissByDesign(title: StreamedTitle, year: number): boolean {
	if (title.isAdult) return true;
	if (title.titleType === null || !NON_THEATRICAL_TYPES.includes(title.titleType)) return false;
	const votes = title.numVotes ?? 0;
	if (votes >= MIN_VOTES) return false;
	return !(title.startYear !== null && title.startYear >= year - 1 && votes >= MIN_VOTES_RECENT);
}

export interface CoverageReport {
	titles: Record<Bucket, number>;
	streams: Record<Bucket, number>;
	/**
	 * Over the users who streamed a movie or show title, the mean part of
	 * their streams that search finds. Logged, never alerts.
	 */
	share: number;
	/**
	 * The same over the types written out here (`PAGE_TYPES`), with each
	 * user's misses by design (`isMissByDesign`) left out of their streams; a
	 * user left with none is left out. This one alerts.
	 */
	shareOutsideDesign: number;
	/** Searchable streams over every stream of a movie or show title. */
	streamShare: number;
	/** The biggest misses in each reported bucket, most users first. */
	top: Record<'unsearchable' | 'not in IMDb dump', StreamedTitle[]>;
	alerts: string[];
}

export interface CoverageThresholds {
	/** An unsearchable title streamed by this many users alerts on its own. */
	minUsers: number;
	/** Alert when `shareOutsideDesign` falls under this. */
	minShare: number;
}

/**
 * Over the 30 days to 2026-09-30, after the fixes, search found 99.56% of
 * streams and no unsearchable title had more than two users. Before them,
 * Finding Harry alone had 35 users who could not search for it.
 *
 * Leaving misses by design out, every day from 2026-10-17 to 12-05 read
 * 99.969% to 100%. Taking one kind of non-theatrical film out of search again
 * reads at most 99.73% over 10-31 to 12-05 (tvSpecial; tvMovie 99.53%, video
 * 99.55%), and all of them, as on 2025-12-31, 97.6% to 98.3%.
 */
export const DEFAULT_THRESHOLDS: CoverageThresholds = { minUsers: 10, minShare: 0.999 };

export function summarizeCoverage(
	titles: StreamedTitle[],
	thresholds: CoverageThresholds = DEFAULT_THRESHOLDS,
	year: number = new Date().getUTCFullYear()
): CoverageReport {
	const zero = (): Record<Bucket, number> => ({
		searchable: 0,
		unsearchable: 0,
		'not in IMDb dump': 0,
		'excluded on purpose': 0,
	});
	const report: CoverageReport = {
		titles: zero(),
		streams: zero(),
		share: 1,
		shareOutsideDesign: 1,
		streamShare: 1,
		top: { unsearchable: [], 'not in IMDb dump': [] },
		alerts: [],
	};
	const perUser = new Map<string, { found: number; all: number }>();
	const perUserOutsideDesign = new Map<string, { found: number; all: number }>();
	const add = (users: typeof perUser, userIds: string[], found: boolean) => {
		for (const userId of userIds) {
			const user = users.get(userId) ?? { found: 0, all: 0 };
			user.all++;
			if (found) user.found++;
			users.set(userId, user);
		}
	};
	for (const title of titles) {
		const bucket = bucketOf(title);
		report.titles[bucket]++;
		report.streams[bucket] += title.users;
		if (bucket === 'unsearchable' || bucket === 'not in IMDb dump')
			report.top[bucket].push(title);
		if (bucket === 'searchable' || bucket === 'unsearchable')
			add(perUser, title.userIds, bucket === 'searchable');
		if (
			title.searchable ||
			(title.titleType !== null &&
				PAGE_TYPES.includes(title.titleType) &&
				!isMissByDesign(title, year))
		)
			add(perUserOutsideDesign, title.userIds, title.searchable);
	}
	for (const list of Object.values(report.top)) {
		list.sort((a, b) => b.users - a.users || a.imdbId.localeCompare(b.imdbId));
		list.splice(15);
	}

	const counted = report.streams.searchable + report.streams.unsearchable;
	report.streamShare = counted === 0 ? 1 : report.streams.searchable / counted;
	const mean = (users: typeof perUser) => {
		let sum = 0;
		for (const user of users.values()) sum += user.found / user.all;
		return users.size === 0 ? 1 : sum / users.size;
	};
	report.share = mean(perUser);
	report.shareOutsideDesign = mean(perUserOutsideDesign);

	for (const title of report.top.unsearchable) {
		if (title.users >= thresholds.minUsers) {
			report.alerts.push(
				`${title.imdbId} (${title.titleType}) was streamed by ${title.users} users but search cannot find it`
			);
		}
	}
	if (report.shareOutsideDesign < thresholds.minShare) {
		report.alerts.push(
			`search finds ${(report.shareOutsideDesign * 100).toFixed(2)}% of what the average user streamed outside misses by design, under ${+(thresholds.minShare * 100).toFixed(2)}%`
		);
	}
	return report;
}
