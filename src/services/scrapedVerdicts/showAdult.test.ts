import { forgetIdentifications } from '@/services/contentIdentifier';
import { titleKeyOf, type ScrapedVerdictService } from '@/services/database/scrapedVerdict';
import { namedEpisodes, namedSeasons } from '@/utils/seasonNaming';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/show-adult-2026-12-15.json';
import { judgeShowPage, MODEL_PER_PASS, ownRelease, SHOW_ENGINE } from './job';
import { classifyFilenames, type ModelAnswer } from './model';
import { adultTagged } from './rules';

vi.mock('./model', async (importOriginal) => ({
	...(await importOriginal<typeof import('./model')>()),
	classifyFilenames: vi.fn(),
}));
vi.mock('@/services/database/client', () => ({ DatabaseClient: class {} }));
const settings = vi.hoisted(() => new Map<string, string>());
vi.mock('@/services/siteSettings', () => ({
	getSiteSetting: async (key: string) => settings.get(key) ?? '',
}));

type Page = {
	key: string;
	imdbId: string;
	season: number;
	show: { name: string; titles: string[]; year: number; adult: boolean };
	seasons: number[];
	stored: { hash: string; titleKey: string; verdict: string; rule: string }[];
	results: { source: string; hash: string; title: string; fileSize: number | null }[];
	identifier: Record<string, unknown>;
	model: Record<string, ModelAnswer | null>;
};
const pages = fixture.pages as unknown as Page[];
const page = (imdbId: string) => pages.find((p) => p.imdbId === imdbId)!;
const PEEP_SHOW = 'tt0387764';

/** content-identifier and the model answering each name as they did on 2026-12-15. */
function recordedAnswers(p: Page) {
	forgetIdentifications();
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_url: string, init: RequestInit) => {
			const { filenames } = JSON.parse(init.body as string) as { filenames: string[] };
			return new Response(JSON.stringify({ results: filenames.map((n) => p.identifier[n]) }));
		})
	);
	vi.mocked(classifyFilenames).mockImplementation(async (_key, _show, names) => ({
		answers: names.map((n) => p.model[n] ?? null),
		model: fixture.model,
		tokens: names.length * 61,
	}));
}

type Row = {
	hash: string;
	titleKey: string;
	verdict: string;
	rule: string;
	media: string | null;
};

/** A verdict table that keeps what each view writes, one row per pair as in MySQL. */
function fakeDb(
	p: Page,
	overrides: Partial<Record<keyof ScrapedVerdictService, any>> = {},
	stored: { hash: string; titleKey: string; verdict: string; rule: string }[] = p.stored
) {
	const rows = new Map<string, Row>(
		stored.map((v) => [`${v.hash.toLowerCase()}:${v.titleKey}`, { ...v, media: null }])
	);
	return {
		rows,
		getStoredPairs: vi.fn().mockResolvedValue({
			pairs: p.results,
			lastChanged: new Date('2026-12-15T00:00:00Z'),
		}),
		getCheckpoint: vi.fn().mockResolvedValue(null),
		acquireLock: vi.fn().mockResolvedValue(true),
		releaseLock: vi.fn().mockResolvedValue(undefined),
		getShowTitles: vi.fn().mockResolvedValue(p.show),
		getShowSeasons: vi.fn().mockResolvedValue(new Set(p.seasons)),
		getWorkTitles: vi.fn().mockResolvedValue([]),
		getFilmYears: vi.fn().mockResolvedValue([]),
		getVerdicts: vi.fn().mockImplementation(async () => [...rows.values()]),
		saveVerdicts: vi.fn().mockImplementation(async (verdicts: any[]) => {
			for (const v of verdicts) {
				const id = `${v.hash.toLowerCase()}:${titleKeyOf(v.title)}`;
				if (!rows.has(id)) {
					rows.set(id, {
						hash: v.hash.toLowerCase(),
						titleKey: titleKeyOf(v.title),
						verdict: v.verdict,
						rule: v.rule,
						media: v.media,
					});
				}
			}
		}),
		updateVerdicts: vi.fn().mockImplementation(async (_id: string, updates: any[]) => {
			for (const u of updates) {
				const row = rows.get(`${u.hash.toLowerCase()}:${titleKeyOf(u.title)}`);
				if (!row) continue;
				if (u.media) row.media = u.media;
				if (u.verdict) row.verdict = u.verdict;
				if (u.rule) row.rule = u.rule;
			}
		}),
		trashPairs: vi.fn().mockImplementation(async (_k, _s, pairs) => pairs.length),
		setCheckpoint: vi.fn().mockResolvedValue(undefined),
		getTokensSpent: vi.fn().mockResolvedValue(0),
		addTokensSpent: vi.fn().mockResolvedValue(undefined),
		...overrides,
	} as unknown as ScrapedVerdictService &
		Record<string, ReturnType<typeof vi.fn>> & { rows: Map<string, Row> };
}

/** What the latest view moved off the page, by title, with the rule it went under. */
const trashed = (db: ReturnType<typeof fakeDb>): Map<string, string> =>
	new Map(
		((db.trashPairs as any).mock.calls.at(-1)?.[2] ?? []).map(
			(t: { title: string; rule: string }) => [t.title, t.rule] as [string, string]
		)
	);
/**
 * Views the page until it is checked: content-identifier answers 300 new names a
 * view and the model 200. Returns every name the model was asked about.
 */
async function viewUntilChecked(p: Page, db: ReturnType<typeof fakeDb>): Promise<string[]> {
	const asked: string[] = [];
	for (let view = 0; view < 10 && !vi.mocked(db.setCheckpoint).mock.calls.length; view++) {
		vi.mocked(classifyFilenames).mockClear();
		await judgeShowPage(p.imdbId, 1, db);
		// the show model: its one answer used here is ADULT
		expect(
			vi
				.mocked(classifyFilenames)
				.mock.calls.every(([, , , options]) => options?.page === 'show')
		).toBe(true);
		const calls = vi.mocked(classifyFilenames).mock.calls.map(([, , names]) => names);
		expect(calls.every((names) => names.length <= MODEL_PER_PASS)).toBe(true);
		asked.push(...calls.flat());
	}
	expect([p.key, vi.mocked(db.setCheckpoint).mock.calls.length]).toEqual([p.key, 1]);
	return asked;
}
const mainstream = pages.filter((p) => !p.show.adult);
const adult = (p: Page) =>
	Object.keys(p.model).filter((n) => p.model[n]?.media === 'ADULT' || adultTagged(n, []));

describe('judgeShowPage adult content', () => {
	beforeEach(() => {
		settings.clear();
		vi.stubEnv('CONTENT_IDENTIFIER_URL', 'http://identifier.test');
		vi.stubEnv('OPENAI_VERDICTS_KEY', 'test-key');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.mocked(classifyFilenames).mockReset();
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it("removes the porn a user found on Peep Show's first season", async () => {
		// r/debridmediamanager 1yl10zu, 2026-12-14: the first two results on the page
		const p = page(PEEP_SHOW);
		recordedAnswers(p);
		const db = fakeDb(p);
		await viewUntilChecked(p, db);
		const gone = trashed(db);
		const ruleOf = (title: string) => {
			const hash = p.results.find((r) => r.title === title)!.hash.toLowerCase();
			const row = db.rows.get(`${hash}:${titleKeyOf(title)}`)!;
			return [gone.has(title), row.verdict, row.rule];
		};
		expect(
			ruleOf('POVROriginals 23 01 18 Angel Gostosa Kay Lovely XXX VR180 3600p MP4 VACCiNE XC')
		).toEqual([true, 'trash', 'rules']);
		expect(ruleOf('Ellie Eilish Girl From That Viral PAINAL Scene Teen Natalie Po')).toEqual([
			true,
			'trash',
			'jev',
		]);
		// content-identifier named both as the show, and their keeps were stored on 2026-12-14
		expect(ruleOf('XXX Peep Show - 2003 Pitbull.scr')).toEqual([true, 'trash', 'rules']);
		expect(ruleOf('Peep Show #3, Scene 1')).toEqual([true, 'trash', 'jev']);
		expect(adult(p).filter((n) => !gone.has(n))).toEqual([]);
		expect(db.setCheckpoint).toHaveBeenCalledWith(p.key, SHOW_ENGINE, expect.any(Date));
		// its row, a keep since 2026-12-14, becomes a trash verdict
		const pitbull = 'XXX Peep Show - 2003 Pitbull.scr';
		const hash = p.results.find((r) => r.title === pitbull)!.hash.toLowerCase();
		const before = p.stored.find((v) => v.hash === hash && v.titleKey === titleKeyOf(pitbull));
		expect(before).toMatchObject({ verdict: 'keep', rule: 'identified' });
		expect(db.rows.get(`${hash}:${titleKeyOf(pitbull)}`)).toMatchObject({
			verdict: 'trash',
			rule: 'rules',
		});
	});

	it('removes only what the model reads as adult or another medium, or what is tagged XXX, on every page', async () => {
		for (const p of mainstream) {
			recordedAnswers(p);
			const db = fakeDb(p);
			await viewUntilChecked(p, db);
			const gone = trashed(db);
			const byAdultCheck = [...gone].filter(
				([title, rule]) =>
					rule === 'jev' || (rule === 'rules' && adultTagged(title, p.show.titles))
			);
			const marked = new Set(adult(p));
			// music, books and games go too since 2026-12-25, never a name with a season or episode
			const otherMedia = byAdultCheck.filter(([t]) => !marked.has(t));
			const kinds = ['AUDIO', 'BOOK_IMAGES', 'GAME_SOFTWARE'];
			expect([
				p.key,
				otherMedia.filter(
					([t]) =>
						!kinds.includes(p.model[t]?.media ?? '') ||
						namedSeasons(t).size > 0 ||
						namedEpisodes(t).size > 0
				),
			]).toEqual([p.key, []]);
			expect([p.key, [...marked].filter((n) => !gone.has(n))]).toEqual([p.key, []]);
		}
	});

	it("keeps the shows' own releases, which the model sometimes calls games", async () => {
		const p = page(PEEP_SHOW);
		recordedAnswers(p);
		const db = fakeDb(p);
		await viewUntilChecked(p, db);
		const gone = trashed(db);
		for (const title of [
			'Peep Show 2003 Season 1 9 S01 S09 Extras 576p 1080p DVD AMZN WEB DL x265 HEVC 10bit AAC 2 0 Ghost - ',
			'Peep Show (2003) Season 1-9 S01-S09   Extras (576p-1080p DVD-AMZN WEB-DL x265 HEVC 10bit AAC 2 0 Gho',
			'Peep show.mkv',
		]) {
			expect(p.model[title]?.media).not.toBe('ADULT');
			expect([title, gone.get(title)]).toEqual([title, undefined]);
		}
		for (const q of mainstream) {
			recordedAnswers(q);
			const qdb = fakeDb(q);
			await viewUntilChecked(q, qdb);
			const qgone = trashed(qdb);
			const own = Object.keys(q.model).filter((n) => ownRelease(n, q.show.titles));
			expect(own.length).toBeGreaterThan(50);
			expect(
				own.filter(
					(n) => ['jev', 'rules'].includes(qgone.get(n) ?? '') && !adultTagged(n, [])
				)
			).toEqual([]);
		}
	});

	it('asks the model once per name, never about the show’s own episodes', async () => {
		for (const [name, stored] of [
			['as stored on 2026-12-15', page('tt7767422').stored],
			// content-identifier answers 300 new names a view, so this takes several
			['on a page never judged', []],
		] as const) {
			const p = page('tt7767422');
			recordedAnswers(p);
			const db = fakeDb(p, {}, [...stored]);
			const asked = await viewUntilChecked(p, db);
			expect([name, asked.length > 0]).toEqual([name, true]);
			expect([name, asked.length]).toEqual([name, new Set(asked).size]);
			expect([name, asked.filter((n) => ownRelease(n, p.show.titles))]).toEqual([name, []]);
			// every answer is kept, also on pairs content-identifier had already judged
			const answered = new Set(
				[...db.rows.values()].filter((r) => r.media).map((r) => r.titleKey)
			);
			expect([name, asked.filter((n) => !answered.has(titleKeyOf(n)))]).toEqual([name, []]);
			const removed = new Set(trashed(db).keys());
			expect([name, adult(p).filter((n) => !removed.has(n))]).toEqual([name, []]);

			// a later view finds every answer stored, asks about nothing and removes the same
			vi.mocked(classifyFilenames).mockClear();
			forgetIdentifications();
			await judgeShowPage(p.imdbId, 1, db);
			expect([name, vi.mocked(classifyFilenames).mock.calls.flatMap(([, , n]) => n)]).toEqual(
				[name, []]
			);
			expect([name, new Set(trashed(db).keys())]).toEqual([name, removed]);
		}
	});

	it('turns a stored keep into a trash verdict when the model reads adult content', async () => {
		// content-identifier named it as Peep Show; its keep was stored on 2026-12-14
		const p = page(PEEP_SHOW);
		const title = 'Peep Show #3, Scene 1';
		const hash = p.results.find((r) => r.title === title)!.hash.toLowerCase();
		const id = `${hash}:${titleKeyOf(title)}`;
		recordedAnswers(p);
		const db = fakeDb(p);
		expect(db.rows.get(id)).toMatchObject({ verdict: 'keep', rule: 'identified' });
		await viewUntilChecked(p, db);
		expect(db.rows.get(id)).toMatchObject({ verdict: 'trash', rule: 'jev', media: 'ADULT' });
	});

	it('leaves a show IMDb lists as adult to its own releases', async () => {
		// Overflow (2020): the model calls 123 of its 277 names adult, its episodes among them
		const p = page('tt14962432');
		expect(p.show.adult).toBe(true);
		expect(adult(p).length).toBeGreaterThan(100);
		recordedAnswers(p);
		const db = fakeDb(p);
		await viewUntilChecked(p, db);
		expect(classifyFilenames).not.toHaveBeenCalled();
		expect([...trashed(db)].filter(([, rule]) => rule === 'jev' || rule === 'rules')).toEqual(
			[]
		);
	});

	it("leaves the page due when the show pages' share of the budget is spent", async () => {
		const p = page(PEEP_SHOW);
		recordedAnswers(p);
		const db = fakeDb(p, { getTokensSpent: vi.fn().mockResolvedValue(6_000_000) });
		await judgeShowPage(p.imdbId, 1, db);
		expect(classifyFilenames).not.toHaveBeenCalled();
		expect(db.setCheckpoint).not.toHaveBeenCalled();
		// the XXX tag needs no model
		expect(trashed(db).get('XXX Peep Show - 2003 Pitbull.scr')).toBe('rules');
		expect(db.getTokensSpent).toHaveBeenCalledWith(expect.stringMatching(/^shows:/));
	});

	it('counts what the model spends against both the show share and the day', async () => {
		const p = page(PEEP_SHOW);
		recordedAnswers(p);
		const db = fakeDb(p);
		await judgeShowPage(p.imdbId, 1, db);
		const days = (db.addTokensSpent as any).mock.calls.map(([day]: [string]) => day);
		expect(days).toHaveLength(2);
		expect(days[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(days[1]).toBe(`shows:${days[0]}`);
	});

	it('checks pages without the model when its show share is set to 0', async () => {
		settings.set('verdictsShowDailyTokens', '0');
		const p = page(PEEP_SHOW);
		recordedAnswers(p);
		const db = fakeDb(p);
		await judgeShowPage(p.imdbId, 1, db);
		expect(classifyFilenames).not.toHaveBeenCalled();
		expect(db.setCheckpoint).toHaveBeenCalledWith(p.key, SHOW_ENGINE, expect.any(Date));
		expect(trashed(db).get('XXX Peep Show - 2003 Pitbull.scr')).toBe('rules');
	});

	it('leaves the page due when the model fails, and still applies the XXX tag', async () => {
		const p = page(PEEP_SHOW);
		recordedAnswers(p);
		vi.mocked(classifyFilenames).mockRejectedValue(new Error('OpenAI answered HTTP 500'));
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const db = fakeDb(p);
		await judgeShowPage(p.imdbId, 1, db);
		expect(db.setCheckpoint).not.toHaveBeenCalled();
		const gone = trashed(db);
		expect(gone.get('XXX Peep Show - 2003 Pitbull.scr')).toBe('rules');
		expect(gone.has('Ellie Eilish Girl From That Viral PAINAL Scene Teen Natalie Po')).toBe(
			false
		);
	});
});

describe('adultTagged', () => {
	it('reads XXX as a word, never inside one', () => {
		expect(adultTagged('Marc Dorcel   Dirty Peep Show.DVDRip.XxX', [])).toBe(true);
		expect(adultTagged('XXXTreme Big Tit P.O.V', [])).toBe(false);
	});

	it("leaves the tag alone on a title that carries it, as the film xXx's own releases do", () => {
		expect(adultTagged('xXx.2002.1080p.BluRay.x264', ['xXx'])).toBe(false);
	});
});
