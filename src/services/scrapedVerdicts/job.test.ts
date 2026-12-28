import { forgetIdentifications } from '@/services/contentIdentifier';
import { titleKeyOf, type ScrapedVerdictService } from '@/services/database/scrapedVerdict';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/labelled-filenames.json';
import { IDENTIFY_PER_PASS } from './identified';
import {
	cleanMovieResultsInBackground,
	ENGINE,
	firstSeenDates,
	judgeMoviePage,
	withoutTrashedResults,
} from './job';

const { mockClassify } = vi.hoisted(() => ({ mockClassify: vi.fn() }));
vi.mock('./model', async (importOriginal) => ({
	...(await importOriginal<typeof import('./model')>()),
	classifyFilenames: mockClassify,
}));
vi.mock('@/services/database/client', () => ({ DatabaseClient: class {} }));

const ministry = { imdbId: 'tt5177120', ...fixture.movies.tt5177120 };
const MOVIE = 'The.Ministry.of.Ungentlemanly.Warfare.2024.1080p.WEBRip';
const EPISODE = 'Some.Show.S01E02.1080p.WEB';
const OLD_JUNK = 'Old.Junk.2011.DVDRip';
const GAME = 'Ungentlemanly Warfare Tactics v1.2 Repack';

function fakeDb(overrides: Partial<Record<keyof ScrapedVerdictService, any>> = {}) {
	return {
		getStoredPairs: vi.fn().mockResolvedValue({
			pairs: [
				{ source: 'ScrapedTrue', hash: 'h1', title: MOVIE, fileSize: 8000 },
				{ source: 'Scraped', hash: 'h1', title: MOVIE, fileSize: 8000 },
				{ source: 'Scraped', hash: 'h2', title: EPISODE, fileSize: 900 },
				{ source: 'Scraped', hash: 'aaa', title: OLD_JUNK, fileSize: 700 },
				{ source: 'Scraped', hash: 'h4', title: OLD_JUNK, fileSize: 700 },
				{ source: 'ScrapedTrue', hash: 'h5', title: GAME, fileSize: 30000 },
			],
			lastChanged: new Date('2026-09-27T00:00:00Z'),
		}),
		getCheckpoint: vi.fn().mockResolvedValue(null),
		acquireLock: vi.fn().mockResolvedValue(true),
		releaseLock: vi.fn().mockResolvedValue(undefined),
		getMovieContext: vi.fn().mockResolvedValue(ministry),
		getVerdicts: vi
			.fn()
			.mockResolvedValue([{ hash: 'aaa', titleKey: titleKeyOf(OLD_JUNK), verdict: 'trash' }]),
		saveVerdicts: vi.fn().mockResolvedValue(undefined),
		trashPairs: vi.fn().mockImplementation(async (_k, _m, pairs) => pairs.length),
		setCheckpoint: vi.fn().mockResolvedValue(undefined),
		getTrashedPairKeys: vi.fn().mockResolvedValue(new Set()),
		getHashVerdicts: vi.fn().mockResolvedValue([]),
		getTokensSpent: vi.fn().mockResolvedValue(0),
		addTokensSpent: vi.fn().mockResolvedValue(undefined),
		...overrides,
	} as unknown as ScrapedVerdictService & Record<string, ReturnType<typeof vi.fn>>;
}

describe('judgeMoviePage', () => {
	beforeEach(() => {
		forgetIdentifications();
		vi.stubEnv('OPENAI_VERDICTS_KEY', 'test-key');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		mockClassify.mockReset();
		mockClassify.mockResolvedValue({
			answers: [
				{ media: 'FILM', titleMatch: 'SAME_TITLE' },
				{ media: 'GAME_SOFTWARE', titleMatch: 'DIFFERENT_TITLE' },
			],
			model: 'jev-1.13.0',
			tokens: 1234,
		});
	});
	afterEach(() => vi.unstubAllEnvs());

	it('does nothing without an API key', async () => {
		vi.stubEnv('OPENAI_VERDICTS_KEY', '');
		const db = fakeDb();
		await expect(judgeMoviePage('tt5177120', db)).resolves.toEqual({
			status: 'skipped',
			reason: 'no api key',
		});
		expect(db.getStoredPairs).not.toHaveBeenCalled();
	});

	it('skips a page that has not changed since its last check', async () => {
		const db = fakeDb({
			getCheckpoint: vi
				.fn()
				.mockResolvedValue({ engine: ENGINE, checkedAt: new Date('2026-09-27T01:00:00Z') }),
		});
		const outcome = await judgeMoviePage('tt5177120', db);
		expect(outcome).toEqual({ status: 'skipped', reason: 'unchanged since last check' });
		expect(db.acquireLock).not.toHaveBeenCalled();
		expect(mockClassify).not.toHaveBeenCalled();
	});

	it('revisits a checked page once the rules engine changes', async () => {
		const db = fakeDb({
			getCheckpoint: vi.fn().mockResolvedValue({
				engine: 'older',
				checkedAt: new Date('2026-09-27T01:00:00Z'),
			}),
		});
		await expect(judgeMoviePage('tt5177120', db)).resolves.toMatchObject({ status: 'done' });
	});

	it('stops once the fleet has spent the day’s token budget', async () => {
		vi.stubEnv('SCRAPED_VERDICTS_DAILY_TOKENS', '1000');
		const db = fakeDb({ getTokensSpent: vi.fn().mockResolvedValue(1000) });
		await expect(judgeMoviePage('tt5177120', db)).resolves.toEqual({
			status: 'skipped',
			reason: 'daily token budget spent',
		});
		expect(db.getTokensSpent).toHaveBeenCalledWith(new Date().toISOString().slice(0, 10));
		expect(mockClassify).not.toHaveBeenCalled();
	});

	it('leaves the page to the instance holding the lock', async () => {
		const db = fakeDb({ acquireLock: vi.fn().mockResolvedValue(false) });
		await expect(judgeMoviePage('tt5177120', db)).resolves.toEqual({
			status: 'skipped',
			reason: 'another instance is on it',
		});
		expect(db.getMovieContext).not.toHaveBeenCalled();
	});

	it('judges only unjudged results and sends the model only what code cannot settle', async () => {
		const db = fakeDb();
		const outcome = await judgeMoviePage('tt5177120', db);

		expect(mockClassify).toHaveBeenCalledTimes(1);
		expect(mockClassify).toHaveBeenCalledWith('test-key', ministry, [MOVIE, GAME]);

		const saved = (db.saveVerdicts as any).mock.calls[0][0];
		expect(
			saved.map((v: any) => [v.hash, v.title, v.verdict, v.rule, v.media, v.titleMatch])
		).toEqual([
			['h1', MOVIE, 'keep', 'jev', 'FILM', 'SAME_TITLE'],
			['h2', EPISODE, 'trash', 'rules', null, null],
			['h4', OLD_JUNK, 'trash', 'reused', null, null],
			['h5', GAME, 'trash', 'jev', 'GAME_SOFTWARE', 'DIFFERENT_TITLE'],
		]);
		expect(saved.every((v: any) => v.engine === `${ENGINE}/jev-1.13.0`)).toBe(true);

		const [pageKey, movie, trashed] = (db.trashPairs as any).mock.calls[0];
		expect(pageKey).toBe('movie:tt5177120');
		expect(movie).toBe(ministry);
		// The previously judged 'aaa' is trashed again: a scraper wrote it back.
		expect(trashed.map((p: any) => [p.source, p.hash, p.rule])).toEqual([
			['Scraped', 'h2', 'rules'],
			['Scraped', 'aaa', 'reused'],
			['Scraped', 'h4', 'reused'],
			['ScrapedTrue', 'h5', 'jev'],
		]);

		expect(outcome).toEqual({
			status: 'done',
			judged: 4,
			modelTitles: 2,
			trashed: 4,
			tokens: 1234,
		});
		expect(db.addTokensSpent).toHaveBeenCalledWith(new Date().toISOString().slice(0, 10), 1234);
		expect(db.setCheckpoint).toHaveBeenCalledWith('movie:tt5177120', ENGINE, expect.any(Date));
		expect(db.releaseLock).toHaveBeenCalledWith('movie:tt5177120');
	});

	it('applies what code settled when Jev refuses, and keeps the page due', async () => {
		// TypeSafe out of credit from 2026-10-24: every pass on tt33764258 threw this,
		// so known game repacks under new hashes stayed on the page for two weeks
		mockClassify.mockRejectedValue(new Error('Jev answered HTTP 402'));
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const db = fakeDb();
		const outcome = await judgeMoviePage('tt5177120', db);

		const saved = (db.saveVerdicts as any).mock.calls[0][0];
		expect(saved.map((v: any) => [v.hash, v.verdict, v.rule])).toEqual([
			['h2', 'trash', 'rules'],
			['h4', 'trash', 'reused'],
		]);
		const trashed = (db.trashPairs as any).mock.calls[0][2];
		expect(trashed.map((p: any) => p.hash)).toEqual(['h2', 'aaa', 'h4']);
		expect(outcome).toMatchObject({ status: 'done', modelTitles: 0, trashed: 3 });
		expect(db.addTokensSpent).not.toHaveBeenCalled();
		// the movie and the game still need the model, so the next visit asks again
		expect(db.setCheckpoint).not.toHaveBeenCalled();
		expect(db.releaseLock).toHaveBeenCalled();
	});

	it('saves the answered names of a batch, leaves an unanswered one on the page, and checkpoints', async () => {
		// production 2026-11-11, tt0057569: one invalid answer used to drop the whole batch
		// on every visit; now only that name waits, until the page changes
		mockClassify.mockResolvedValue({
			answers: [null, { media: 'GAME_SOFTWARE', titleMatch: 'DIFFERENT_TITLE' }],
			model: 'google/gemma-4-26b-a4b-it',
			tokens: 900,
		});
		const db = fakeDb();
		const outcome = await judgeMoviePage('tt5177120', db);

		const saved = (db.saveVerdicts as any).mock.calls[0][0];
		expect(saved.map((v: any) => [v.hash, v.verdict, v.rule])).toEqual([
			['h2', 'trash', 'rules'],
			['h4', 'trash', 'reused'],
			['h5', 'trash', 'jev'],
		]);
		expect(saved.some((v: any) => v.title === MOVIE)).toBe(false);
		expect(db.addTokensSpent).toHaveBeenCalledWith(expect.any(String), 900);
		expect(outcome).toMatchObject({ status: 'done', judged: 3, tokens: 900 });
		expect(db.setCheckpoint).toHaveBeenCalledWith('movie:tt5177120', ENGINE, expect.any(Date));
	});

	it('keeps a release content-identifier names as the movie without asking Jev', async () => {
		// content-identifier's answers for both filenames, read 2026-10-18
		const answers = {
			[MOVIE]: {
				confident: true,
				kind: 'movie',
				matches: [
					{
						imdbId: 'tt5177120',
						score: 2.6983,
						title: 'The Ministry of Ungentlemanly Warfare',
						year: 2024,
					},
				],
				parsedTitle: 'The Ministry of Ungentlemanly Warfare',
				parsedYear: 2024,
				probability: 0.9092,
			},
			[GAME]: {
				confident: false,
				kind: 'movie',
				matches: [{ imdbId: 'tt31434639', score: -0.4261, title: 'Warfare', year: 2025 }],
				parsedTitle: 'Ungentlemanly Warfare Tactics v1 2',
				parsedYear: null,
				probability: 0.0864,
			},
		};
		vi.stubEnv('CONTENT_IDENTIFIER_URL', 'http://identifier.test');
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				const { filenames } = JSON.parse(init.body as string) as { filenames: string[] };
				const results = filenames.map((n) => answers[n as keyof typeof answers]);
				return new Response(JSON.stringify({ results }));
			})
		);
		mockClassify.mockResolvedValue({
			answers: [{ media: 'GAME_SOFTWARE', titleMatch: 'DIFFERENT_TITLE' }],
			model: 'jev-1.13.0',
			tokens: 600,
		});
		const db = fakeDb();

		const outcome = await judgeMoviePage('tt5177120', db);
		vi.unstubAllGlobals();

		expect(mockClassify).toHaveBeenCalledWith('test-key', ministry, [GAME]);
		const saved = (db.saveVerdicts as any).mock.calls[0][0];
		expect(saved.map((v: any) => [v.hash, v.verdict, v.rule])).toEqual([
			['h1', 'keep', 'identified'],
			['h2', 'trash', 'rules'],
			['h4', 'trash', 'reused'],
			['h5', 'trash', 'jev'],
		]);
		expect(outcome).toMatchObject({ status: 'done', modelTitles: 1, tokens: 600 });
	});

	it('asks the identifier about no more names per pass than its budget, and keeps the page due', async () => {
		// the show-page pass sent pages of thousands of names (3,204 on one) on every
		// view and held content-identifier at 1,400% CPU on 2026-10-18
		const names = Array.from({ length: IDENTIFY_PER_PASS + 50 }, (_, i) => `${MOVIE}.part${i}`);
		vi.stubEnv('CONTENT_IDENTIFIER_URL', 'http://identifier.test');
		const asked: string[][] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				const { filenames } = JSON.parse(init.body as string) as { filenames: string[] };
				asked.push(filenames);
				const results = filenames.map(() => ({ confident: false, matches: [] }));
				return new Response(JSON.stringify({ results }));
			})
		);
		mockClassify.mockImplementation(async (_key, _movie, titles: string[]) => ({
			answers: titles.map(() => ({ media: 'FILM', titleMatch: 'SAME_TITLE' })),
			model: 'jev-1.13.0',
			tokens: titles.length,
		}));
		const db = fakeDb({
			getStoredPairs: vi.fn().mockResolvedValue({
				pairs: names.map((title, i) => ({
					source: 'Scraped',
					hash: `h${i}`,
					title,
					fileSize: 1000,
				})),
				lastChanged: new Date('2026-09-27T00:00:00Z'),
			}),
			getVerdicts: vi.fn().mockResolvedValue([]),
		});

		await judgeMoviePage('tt5177120', db);
		expect(asked.flat()).toHaveLength(IDENTIFY_PER_PASS);
		expect(mockClassify.mock.calls[0][2]).toHaveLength(IDENTIFY_PER_PASS);
		expect((db.saveVerdicts as any).mock.calls[0][0]).toHaveLength(IDENTIFY_PER_PASS);
		expect(db.setCheckpoint).not.toHaveBeenCalled();

		await judgeMoviePage('tt5177120', db);
		expect(asked.flat()).toHaveLength(names.length);
		expect(db.setCheckpoint).toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	it('checkpoints a page IMDb knows nothing about instead of retrying every view', async () => {
		const db = fakeDb({ getMovieContext: vi.fn().mockResolvedValue(null) });
		await expect(judgeMoviePage('tt5177120', db)).resolves.toEqual({
			status: 'skipped',
			reason: 'no IMDb record',
		});
		expect(db.setCheckpoint).toHaveBeenCalled();
		expect(mockClassify).not.toHaveBeenCalled();
	});
});

describe('cleanMovieResultsInBackground', () => {
	it('never throws into the route', async () => {
		vi.stubEnv('OPENAI_VERDICTS_KEY', 'test-key');
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		// The real service is built lazily; its missing prisma makes the pass fail.
		await expect(cleanMovieResultsInBackground('tt5177120')).resolves.toBeUndefined();
		vi.unstubAllEnvs();
	});
});

describe('withoutTrashedResults', () => {
	beforeEach(() => {
		forgetIdentifications();
		vi.stubEnv('OPENAI_VERDICTS_KEY', 'test-key');
	});
	afterEach(() => vi.unstubAllEnvs());

	it('drops results whose hash and filename carry a trash verdict', async () => {
		const db = fakeDb({
			getHashVerdicts: vi.fn().mockResolvedValue([
				{ hash: 'h2', titleKey: titleKeyOf(EPISODE), verdict: 'trash' },
				{
					hash: 'h2',
					titleKey: titleKeyOf('A file of the pack that is the title'),
					verdict: 'keep',
				},
			]),
		});
		const results = [
			{ hash: 'H1', title: MOVIE },
			{ hash: 'H2', title: EPISODE },
			{ hash: 'h2', title: 'Same hash, filename never judged' },
		];
		await expect(withoutTrashedResults('tt5177120', results, db)).resolves.toEqual([
			results[0],
			results[2],
		]);
		expect(db.getHashVerdicts).toHaveBeenCalledWith('tt5177120', ['H1', 'H2', 'h2']);
	});

	it('drops a hash only ever judged trash under the title, under any filename', async () => {
		const db = fakeDb({
			getHashVerdicts: vi
				.fn()
				.mockResolvedValue([
					{ hash: 'h2', titleKey: titleKeyOf(EPISODE), verdict: 'trash' },
				]),
		});
		const results = [
			{ hash: 'H1', title: MOVIE },
			{ hash: 'H2', title: 'Another file of the trashed pack' },
		];
		await expect(withoutTrashedResults('tt5177120', results, db)).resolves.toEqual([
			results[0],
		]);
	});

	it('serves the results unfiltered when the lookup fails', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const db = fakeDb({ getHashVerdicts: vi.fn().mockRejectedValue(new Error('db down')) });
		const results = [{ hash: 'h1', title: MOVIE }];
		await expect(withoutTrashedResults('tt5177120', results, db)).resolves.toBe(results);
	});
});

describe('firstSeenDates', () => {
	it('gives no dates when the lookup fails', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const db = fakeDb({ getFirstSeen: vi.fn().mockRejectedValue(new Error('db down')) });
		await expect(firstSeenDates('tt5177120', db)).resolves.toEqual(new Map());
	});
});
