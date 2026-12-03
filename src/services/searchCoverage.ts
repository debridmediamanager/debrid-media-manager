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
 * The share that alerts is per user: each user counts once, with the part of
 * their own streams that search finds. Counting every user-title pair let one
 * user swing it: on 2026-11-11 one cast a library of 28 titles in 30 minutes,
 * 23 of them TV films and videos with too few votes for search to offer, and
 * the share fell from 99.5% to the 99% line, where it flapped for three weeks
 * (failed 2026-11-19, 11-30 and 12-01). Per user, that cast moves it by 1/2700;
 * losing a whole kind of title still moves it by points, because many users
 * stream each kind.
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

export interface CoverageReport {
	titles: Record<Bucket, number>;
	streams: Record<Bucket, number>;
	/**
	 * Over the users who streamed a movie or show title, the mean part of
	 * their streams that search finds.
	 */
	share: number;
	/** Searchable streams over every stream of a movie or show title. */
	streamShare: number;
	/** The biggest misses in each reported bucket, most users first. */
	top: Record<'unsearchable' | 'not in IMDb dump', StreamedTitle[]>;
	alerts: string[];
}

export interface CoverageThresholds {
	/** An unsearchable title streamed by this many users alerts on its own. */
	minUsers: number;
	/** Alert when searchable streams fall under this share. */
	minShare: number;
}

/**
 * Over the 30 days to 2026-09-30, after the fixes, search found 99.56% of
 * streams and no unsearchable title had more than two users. Before them,
 * Finding Harry alone had 35 users who could not search for it.
 *
 * Per user, every day from 2026-10-31 to 12-04 read 99.20% to 99.59%, the bulk
 * cast included. Taking the TV films and videos out of search again, as on
 * 2025-12-31, reads 96.9% to 97.8% over the same days, and dropping tvMovie
 * or video alone 98.6% to 99.05%.
 */
export const DEFAULT_THRESHOLDS: CoverageThresholds = { minUsers: 10, minShare: 0.99 };

export function summarizeCoverage(
	titles: StreamedTitle[],
	thresholds: CoverageThresholds = DEFAULT_THRESHOLDS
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
		streamShare: 1,
		top: { unsearchable: [], 'not in IMDb dump': [] },
		alerts: [],
	};
	const perUser = new Map<string, { found: number; all: number }>();
	for (const title of titles) {
		const bucket = bucketOf(title);
		report.titles[bucket]++;
		report.streams[bucket] += title.users;
		if (bucket === 'unsearchable' || bucket === 'not in IMDb dump')
			report.top[bucket].push(title);
		if (bucket === 'searchable' || bucket === 'unsearchable') {
			for (const userId of title.userIds) {
				const user = perUser.get(userId) ?? { found: 0, all: 0 };
				user.all++;
				if (bucket === 'searchable') user.found++;
				perUser.set(userId, user);
			}
		}
	}
	for (const list of Object.values(report.top)) {
		list.sort((a, b) => b.users - a.users || a.imdbId.localeCompare(b.imdbId));
		list.splice(15);
	}

	const counted = report.streams.searchable + report.streams.unsearchable;
	report.streamShare = counted === 0 ? 1 : report.streams.searchable / counted;
	let sum = 0;
	for (const user of perUser.values()) sum += user.found / user.all;
	report.share = perUser.size === 0 ? 1 : sum / perUser.size;

	for (const title of report.top.unsearchable) {
		if (title.users >= thresholds.minUsers) {
			report.alerts.push(
				`${title.imdbId} (${title.titleType}) was streamed by ${title.users} users but search cannot find it`
			);
		}
	}
	if (report.share < thresholds.minShare) {
		report.alerts.push(
			`search finds ${(report.share * 100).toFixed(1)}% of what the average user streamed, under ${(thresholds.minShare * 100).toFixed(0)}%`
		);
	}
	return report;
}
