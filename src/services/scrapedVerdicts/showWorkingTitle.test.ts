import { forgetIdentifications } from '@/services/contentIdentifier';
import { titleKeyOf, type ScrapedVerdictService } from '@/services/database/scrapedVerdict';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/nocturne-working-title-2026-12-15.json';
import { judgeShowPage, namedAsDroppedTitle } from './job';
import { classifyFilenames } from './model';

vi.mock('./model', async (importOriginal) => ({
	...(await importOriginal<typeof import('./model')>()),
	classifyFilenames: vi.fn(),
}));
vi.mock('@/services/database/client', () => ({ DatabaseClient: class {} }));
vi.mock('@/services/siteSettings', () => ({ getSiteSetting: async () => '' }));

const working = fixture.akas.filter((a) => a.types === 'working').map((a) => a.title);
const droppedTitles = working.filter((t) => fixture.otherWorksTitled.includes(t));
// what getShowTitles gives for Nocturne: every title but the one another work goes by
const show = {
	name: fixture.basics.primaryTitle,
	titles: [
		...new Set([
			fixture.basics.primaryTitle,
			...fixture.akas.map((a) => a.title).filter((t) => !droppedTitles.includes(t)),
			...fixture.tmdbTitles,
		]),
	],
	droppedTitles,
	year: fixture.basics.startYear,
	adult: false,
};

// The releases of the anime Lazarus and of Harlan Coben's Lazarus on the page:
// they say Lazarus and never Nocturne. Nocturne's own episode 1 is
// `Nocturne.S01E01.Lazarus.Come.Forth`.
const otherShows = [
	...new Set(
		fixture.results
			.map((r) => r.title)
			.filter((t) => /lazarus/i.test(t) && !/nocturne/i.test(t))
	),
];
const striker = 'Lazarus.S01E08.Unforgettable.Fire.1080p.AMZN.WEB-DL.MULTi.DDP2.0.H.264-VARYG.mkv';

type Row = { hash: string; titleKey: string; verdict: string; rule: string; media: string | null };

function fakeDb(stored: typeof fixture.stored) {
	const rows = new Map<string, Row>(
		stored.map((v) => [
			`${v.hash.toLowerCase()}:${titleKeyOf(v.title)}`,
			{
				hash: v.hash,
				titleKey: titleKeyOf(v.title),
				verdict: v.verdict,
				rule: v.rule,
				media: null,
			},
		])
	);
	return {
		rows,
		getStoredPairs: vi.fn().mockResolvedValue({
			pairs: fixture.results.map(({ source, hash, title, fileSize }) => ({
				source,
				hash,
				title,
				fileSize,
			})),
			lastChanged: new Date('2026-12-15T19:41:43Z'),
		}),
		getCheckpoint: vi.fn().mockResolvedValue(null),
		acquireLock: vi.fn().mockResolvedValue(true),
		releaseLock: vi.fn().mockResolvedValue(undefined),
		getShowTitles: vi.fn().mockResolvedValue(show),
		getShowSeasons: vi.fn().mockResolvedValue(new Set(fixture.seasons)),
		getWorkTitles: vi.fn().mockResolvedValue([]),
		getFilmYears: vi.fn().mockResolvedValue([]),
		getVerdicts: vi.fn().mockImplementation(async () => [...rows.values()]),
		saveVerdicts: vi.fn().mockResolvedValue(undefined),
		updateVerdicts: vi.fn().mockImplementation(async (_id: string, updates: any[]) => {
			for (const u of updates) {
				const row = rows.get(`${u.hash.toLowerCase()}:${titleKeyOf(u.title)}`);
				if (row && u.verdict) row.verdict = u.verdict;
			}
		}),
		trashPairs: vi.fn().mockImplementation(async (_k, _s, pairs) => pairs.length),
		setCheckpoint: vi.fn().mockResolvedValue(undefined),
		getTokensSpent: vi.fn().mockResolvedValue(0),
		addTokensSpent: vi.fn().mockResolvedValue(undefined),
	} as unknown as ScrapedVerdictService &
		Record<string, ReturnType<typeof vi.fn>> & { rows: Map<string, Row> };
}

const trashed = (db: ReturnType<typeof fakeDb>): Map<string, string> =>
	new Map(
		((db.trashPairs as any).mock.calls.at(-1)?.[2] ?? []).map(
			(t: { title: string; rule: string }) => [t.title, t.rule] as [string, string]
		)
	);

describe('a show page holding releases named by the show’s working title', () => {
	beforeEach(() => {
		forgetIdentifications();
		vi.stubEnv('CONTENT_IDENTIFIER_URL', 'http://identifier.test');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const answers = new Map(fixture.results.map((r) => [r.title, r.identifier]));
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				const { filenames } = JSON.parse(init.body as string) as { filenames: string[] };
				return new Response(
					JSON.stringify({ results: filenames.map((n) => answers.get(n)) })
				);
			})
		);
		vi.mocked(classifyFilenames).mockImplementation(async (_key, _show, names) => ({
			answers: names.map(() => null),
			model: 'test',
			tokens: 0,
		}));
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it('holds the other shows’ releases, the one striker_1010 got among them', () => {
		expect(show.droppedTitles).toEqual(['Lazarus']);
		expect(show.titles).not.toContain('Lazarus');
		// 207 among the releases Torznab serves (ScrapedTrue), more in Scraped
		const served = fixture.results.filter(
			(r) => r.source === 'ScrapedTrue' && otherShows.includes(r.title)
		);
		expect(new Set(served.map((r) => r.title)).size).toBe(207);
		expect(otherShows).toContain(striker);
		// content-identifier could not tell the two Lazarus shows apart for most of them
		expect(served.filter((r) => r.identifier.confident).length).toBeLessThan(30);
	});

	it('trashes every release named only Lazarus and none of Nocturne’s own', async () => {
		const db = fakeDb([]);
		await judgeShowPage(fixture.imdbId, fixture.season, db);
		const got = trashed(db);
		for (const title of otherShows) expect([title, got.get(title)]).toEqual([title, 'rules']);
		const own = [...got.keys()].filter((t) => /nocturne/i.test(t));
		expect(own).toEqual([]);
	});

	it('turns the keep verdicts the page already had for them into trash', async () => {
		const db = fakeDb(fixture.stored);
		const keptBefore = fixture.stored.filter(
			(v) => v.verdict === 'keep' && otherShows.includes(v.title)
		);
		expect(keptBefore.length).toBeGreaterThan(0);
		await judgeShowPage(fixture.imdbId, fixture.season, db);
		expect(trashed(db).get(striker)).toBe('rules');
		for (const v of keptBefore) {
			expect([v.title, db.rows.get(`${v.hash}:${titleKeyOf(v.title)}`)?.verdict]).toEqual([
				v.title,
				'trash',
			]);
		}
	});
});

describe('namedAsDroppedTitle', () => {
	it('needs the dropped title and none of the show’s own', () => {
		expect(namedAsDroppedTitle(striker, show)).toBe(true);
		expect(
			namedAsDroppedTitle(
				'Nocturne.S01E01.Lazarus.Come.Forth.2160p.Apple.TV+.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv',
				show
			)
		).toBe(false);
		expect(namedAsDroppedTitle(striker, { titles: show.titles })).toBe(false);
	});

	it('counts a title of the show’s own shorter than three letters', () => {
		// 24 was made as "24 Hours", which 46 other works go by; this name was on
		// its season 3 page on 2026-12-15
		const twentyFour = { titles: ['24', '24 horas'], droppedTitles: ['24 Hours'] };
		expect(namedAsDroppedTitle('24.Hours.In.A.And.E.S03E02.HDTV.x264-BARGE', twentyFour)).toBe(
			false
		);
	});
});
