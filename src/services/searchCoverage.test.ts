import { describe, expect, it } from 'vitest';
import castNov14 from '../test/fixtures/searchCoverage/cast-2026-11-14.json';
import castNov18Week from '../test/fixtures/searchCoverage/cast-2026-11-18-7d.json';
import castDec1 from '../test/fixtures/searchCoverage/cast-2026-12-01.json';
import { bucketOf, isMissByDesign, summarizeCoverage, type StreamedTitle } from './searchCoverage';

// Ids and user counts from the `Cast` table on 2026-09-29, before search's
// title types were fixed; `searchable` is what search answered then.
const title = (
	imdbId: string,
	titleType: string | null,
	users: number,
	searchable: boolean,
	isAdult = false,
	startYear: number | null = null,
	numVotes: number | null = null
): StreamedTitle => ({
	imdbId,
	titleType,
	users,
	// Each of these users streamed only this title.
	userIds: Array.from({ length: users }, (_, i) => `${imdbId}-${i}`),
	searchable,
	isAdult,
	startYear,
	numVotes,
});

// What the coverage check saw on 2026-12-01, when it failed at 98.95%: every
// title streamed through the cast tables in the 30 days before, with the users
// who streamed it as ordinals. Only the titles search missed keep their IMDb
// id; the rest are labels, as the repository is public. On 2026-11-11 user 1182 cast a library of 28
// titles in 30 minutes, 22 of them TV films and videos with too few votes for
// search to offer, which took the old share from 99.5% to the threshold.
const BULK_CASTER = '1182';
const dec1: StreamedTitle[] = castDec1.titles.map((t) => ({
	imdbId: t.imdbId,
	titleType: t.titleType,
	isAdult: t.isAdult,
	startYear: null,
	numVotes: null,
	searchable: t.searchable,
	users: t.users.length,
	userIds: t.users.map(String),
}));

// Every title streamed through the cast tables in a window, as above;
// `searchable` is search's condition with 2025 as its recent year, as it was
// then. Titles search missed keep their id, start year and IMDb votes on
// 2026-12-05. The labelled ones keep only what `isMissByDesign` reads when the
// check runs in 2026, so they cannot be looked up: TV films, videos and shorts
// their votes as 0, 50 or 1000 and their year as 2024 or 2025, the rest neither.
type CastFixture = {
	titles: Array<{
		imdbId: string;
		titleType: string | null;
		isAdult: boolean;
		startYear: number | null;
		numVotes: number | null;
		searchable: boolean;
		users: number[];
	}>;
};
const fromFixture = (fixture: CastFixture): StreamedTitle[] =>
	fixture.titles.map((t) => ({ ...t, users: t.users.length, userIds: t.users.map(String) }));
// The seven days to 2026-11-18 06:00 UTC: 799 users, 31 titles search missed.
const nov18Week = fromFixture(castNov18Week);
// The 30 days to 2026-11-14 03:45 UTC, the time the daily check runs.
const nov14 = fromFixture(castNov14);

const futuramaEra = [
	title('tt0149460', 'tvSeries', 400, true), // Futurama
	title('tt41368989', 'tvSpecial', 35, false, false, 2026, 1044), // Finding Harry
	title('tt0108598', 'short', 29, false, false, 1993, 64500), // The Wrong Trousers
	title('tt26748649', null, 96, false), // High Potential, as Cinemeta ids it
	title('tt1630885', 'tvEpisode', 3, false),
	title('tt0377952', 'videoGame', 2, false),
	title('tt0259297', 'video', 6, false, true),
];

describe('bucketOf', () => {
	it.each([
		[futuramaEra[0], 'searchable'],
		[futuramaEra[1], 'unsearchable'],
		[futuramaEra[2], 'unsearchable'],
		[futuramaEra[3], 'not in IMDb dump'],
		[futuramaEra[4], 'excluded on purpose'],
		[futuramaEra[5], 'excluded on purpose'],
		[futuramaEra[6], 'excluded on purpose'],
	])('files %o as %s', (t, bucket) => {
		expect(bucketOf(t)).toBe(bucket);
	});
});

describe('summarizeCoverage', () => {
	it('alerts on each movie or show title enough users streamed but search cannot find', () => {
		const report = summarizeCoverage(futuramaEra);

		expect(report.alerts).toContain(
			'tt41368989 (tvSpecial) was streamed by 35 users but search cannot find it'
		);
		expect(report.alerts).toContain(
			'tt0108598 (short) was streamed by 29 users but search cannot find it'
		);
	});

	it('reports but never alerts on titles the IMDb dump lacks or search leaves out on purpose', () => {
		const report = summarizeCoverage(futuramaEra);

		expect(report.top['not in IMDb dump'].map((t) => t.imdbId)).toEqual(['tt26748649']);
		expect(report.alerts.join(' ')).not.toMatch(/tt26748649|tt1630885|tt0377952|tt0259297/);
	});

	it('counts the share over titles that have a page', () => {
		const report = summarizeCoverage(futuramaEra, { minUsers: 1000, minShare: 0.95 }, 2026);

		expect(report.share).toBeCloseTo(400 / 464);
		expect(report.shareOutsideDesign).toBeCloseTo(400 / 464);
		expect(report.alerts).toEqual([
			'search finds 86.21% of what the average user streamed outside misses by design, under 95%',
		]);
	});

	it('stays quiet when search finds what users stream', () => {
		// About as many users as stream in 30 days. Two who miss an unrated film
		// are 0.05% of them; a whole kind of title would be far more.
		const report = summarizeCoverage([
			title('tt0149460', 'tvSeries', 2800, true),
			title('tt0471711', 'video', 40, true),
			title('tt0350345', 'movie', 2, false), // Drowning (1995), no ratings row
		]);

		expect(report.alerts).toEqual([]);
		expect(report.top.unsearchable.map((t) => t.imdbId)).toEqual(['tt0350345']);
	});

	it('lists the fifteen biggest misses, most users first', () => {
		const many = Array.from({ length: 20 }, (_, i) =>
			title(`tt${1000 + i}`, 'movie', i + 1, false)
		);
		const report = summarizeCoverage(many);

		expect(report.top.unsearchable).toHaveLength(15);
		expect(report.top.unsearchable[0]).toMatchObject({ imdbId: 'tt1019', users: 20 });
	});

	it("is not swung by one user's bulk cast", () => {
		const report = summarizeCoverage(dec1);
		const without = summarizeCoverage(
			dec1
				.map((t) => {
					const userIds = t.userIds.filter((u) => u !== BULK_CASTER);
					return { ...t, userIds, users: userIds.length };
				})
				.filter((t) => t.userIds.length > 0)
		);

		expect(report.top.unsearchable.length).toBeGreaterThan(0);
		expect(report.alerts).toEqual([]);
		const users = new Set(dec1.flatMap((t) => t.userIds)).size;
		expect(Math.abs(report.share - without.share)).toBeLessThanOrEqual(1 / users);
	});

	it('still alerts when search loses the TV films and videos many users stream', () => {
		// The 2025-12-31 regression: search's type list dropped every non-theatrical film.
		const lost = nov14.map((t) =>
			t.titleType !== null && !['movie', 'tvSeries', 'tvMiniSeries'].includes(t.titleType)
				? { ...t, searchable: false }
				: t
		);
		const report = summarizeCoverage(lost, undefined, 2026);

		expect(report.shareOutsideDesign).toBeLessThan(0.99);
		expect(report.alerts.some((a) => /^search finds .* under 99.9%$/.test(a))).toBe(true);
	});

	it('stays quiet on a healthy week whose only misses are by design', () => {
		const report = summarizeCoverage(nov18Week, undefined, 2026);

		// The plain per-user share reads 98.83%: 31 low-vote TV films, videos
		// and shorts, most streamed by users who streamed little else.
		expect(report.share).toBeLessThan(0.99);
		expect(report.top.unsearchable.length).toBeGreaterThan(0);
		expect(report.shareOutsideDesign).toBeGreaterThanOrEqual(0.999);
		expect(report.alerts).toEqual([]);
	});

	it('alerts when search loses one kind of TV special that has its votes', () => {
		// Take tvSpecial out of search's types: those with the votes search asks
		// for become misses that are not by design. The plain share hardly moves.
		const lost = nov14.map((t) =>
			t.titleType === 'tvSpecial' ? { ...t, searchable: false } : t
		);
		const healthy = summarizeCoverage(nov14, undefined, 2026);
		const report = summarizeCoverage(lost, undefined, 2026);

		expect(healthy.alerts).toEqual([]);
		expect(report.share).toBeGreaterThanOrEqual(0.99);
		expect(report.shareOutsideDesign).toBeLessThan(0.999);
		expect(report.alerts).toEqual([
			`search finds ${(report.shareOutsideDesign * 100).toFixed(2)}% of what the average user streamed outside misses by design, under 99.9%`,
		]);
	});

	it('leaves out a user whose every stream is a miss by design', () => {
		const report = summarizeCoverage(
			[
				title('tt0149460', 'tvSeries', 3, true),
				title('tt9000001', 'tvMovie', 2, false, false, 2010, 40),
			],
			undefined,
			2026
		);

		expect(report.share).toBeCloseTo(3 / 5);
		expect(report.shareOutsideDesign).toBe(1);
		expect(report.alerts).toEqual([]);
	});
});

describe('isMissByDesign', () => {
	const special = (startYear: number | null, numVotes: number | null, isAdult = false) =>
		title('tt9000002', 'tvSpecial', 1, false, isAdult, startYear, numVotes);

	it.each([
		['an adult title', true, title('tt9000003', 'movie', 1, false, true, 2020, 5000)],
		['a film with no votes', false, title('tt0350345', 'movie', 1, false, false, 1995, null)],
		['a series', false, title('tt9000004', 'tvSeries', 1, false, false, 1990, 3)],
		['a special with 999 votes', true, special(2010, 999)],
		['a special with 1000 votes', false, special(2010, 1000)],
		['an old special with 50 votes', true, special(2024, 50)],
		['last year’s special with 50 votes', false, special(2025, 50)],
		['last year’s special with 49 votes', true, special(2025, 49)],
		['a special with no ratings row', true, special(2026, null)],
		['a special with no year', true, special(null, 500)],
	])('takes %s as by design: %s', (_, byDesign, t) => {
		expect(isMissByDesign(t, 2026)).toBe(byDesign);
	});

	it('moves the recent floor on 1 January, as search does', () => {
		expect(isMissByDesign(special(2025, 300), 2026)).toBe(false);
		expect(isMissByDesign(special(2025, 300), 2027)).toBe(true);
	});
});
