import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import corpus from './__fixtures__/decision-models-2026-12-16.json';
import labelled from './__fixtures__/labelled-filenames.json';
import recorded from './__fixtures__/openrouter-decisions-2026-12-16.json';
import showPages from './__fixtures__/show-adult-2026-12-15.json';
import { ownRelease } from './job';
import {
	classifyFilenames,
	DECISION_MODELS,
	modelKey,
	resetDecisionModels,
	type ModelAnswer,
} from './model';
import { decide, type Media, type MovieContext, type TitleMatch } from './rules';

const OPENROUTER_KEY = 'sk-or-v1-test';
const [movieExchange, showExchange] = recorded.exchanges;

/** Answers each decisions request with the response a model name maps to. */
function serving(replies: Record<string, () => Response>) {
	return vi.fn(async (_url: string, init: RequestInit) => {
		const { model } = JSON.parse(init.body as string);
		const reply = replies[model];
		if (!reply) throw new Error(`no reply for ${model}`);
		return reply();
	});
}
const json =
	(body: unknown, status = 200) =>
	() =>
		new Response(JSON.stringify(body), { status });
const modelsAsked = (fetchMock: ReturnType<typeof serving>) =>
	fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string).model);

describe('classifyFilenames on OpenRouter decision models', () => {
	beforeEach(() => resetDecisionModels());
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		vi.useRealTimers();
	});

	it('prefers the OpenRouter key over the OpenAI one', () => {
		vi.stubEnv('OPENAI_VERDICTS_KEY', 'sk-proj-test');
		vi.stubEnv('OPENROUTER_VERDICTS_KEY', '');
		expect(modelKey()).toBe('sk-proj-test');
		vi.stubEnv('OPENROUTER_VERDICTS_KEY', OPENROUTER_KEY);
		expect(modelKey()).toBe(OPENROUTER_KEY);
	});

	it('asks free Decider v1.3 about a movie page with the recorded request', async () => {
		const fetchMock = serving({
			'perplexity/pplx-decider-v1.3:free': json(movieExchange.response),
		});
		vi.stubGlobal('fetch', fetchMock);

		const { movie, filenames } = recorded.movie;
		const result = await classifyFilenames(OPENROUTER_KEY, movie, filenames);

		expect(result).toEqual(recorded.movie.result);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('https://openrouter.ai/api/v1/decisions');
		expect((init.headers as Record<string, string>).Authorization).toBe(
			`Bearer ${OPENROUTER_KEY}`
		);
		// the request the recorded answers and the corpus were given; a change needs both re-recorded
		expect(JSON.parse(init.body as string)).toEqual(movieExchange.request);
		// a free model's tokens cost nothing, so they do not count against the budget
		expect(result.tokens).toBe(0);
	});

	it("keeps the recorded Shawshank page's four real releases and trashes the other four", () => {
		const shawshank = { imdbId: 'tt0111161', ...labelled.movies.tt0111161 };
		const verdicts = recorded.movie.filenames.map((filename, i) => {
			const { media, titleMatch } = recorded.movie.result.answers[i];
			return decide(shawshank, filename, media as Media, titleMatch as TitleMatch);
		});
		expect(verdicts).toEqual([
			'keep',
			'keep',
			'keep',
			'keep',
			'trash',
			'trash',
			'trash',
			'trash',
		]);
	});

	it('asks Liquid d1.3-ultra about a show page and counts its billed tokens', async () => {
		const fetchMock = serving({ 'liquid/d1.3-ultra': json(showExchange.response) });
		vi.stubGlobal('fetch', fetchMock);

		const { show, filenames } = recorded.show;
		const result = await classifyFilenames(OPENROUTER_KEY, show, filenames, { page: 'show' });

		expect(result).toEqual(recorded.show.result);
		expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)).toEqual(
			showExchange.request
		);
		expect(result.tokens).toBe(showExchange.response.usage.input_tokens);
		const adult = filenames.filter((_, i) => result.answers[i]?.media === 'ADULT');
		expect(adult).toEqual([
			'Peep Show #3, Scene 1',
			'Ellie Eilish Girl From That Viral PAINAL Scene Teen Natalie Po',
		]);
	});

	it('hands a batch the free model refuses to Decider v1.2 and rests the free model', async () => {
		vi.useFakeTimers();
		const fetchMock = serving({
			'perplexity/pplx-decider-v1.3:free': json({ error: { code: 429 } }, 429),
			'perplexity/pplx-decider-v1.2': json({
				...movieExchange.response,
				model: 'perplexity/pplx-decider-v1.2-20261016',
				usage: { input_tokens: 2016, cost: 0.00004 },
			}),
		});
		vi.stubGlobal('fetch', fetchMock);
		const { movie, filenames } = recorded.movie;

		const first = await classifyFilenames(OPENROUTER_KEY, movie, filenames);
		expect(first.answers).toEqual(recorded.movie.result.answers);
		expect(first.model).toBe('perplexity/pplx-decider-v1.2-20261016');
		expect(first.tokens).toBe(2016);
		expect(modelsAsked(fetchMock)).toEqual([
			'perplexity/pplx-decider-v1.3:free',
			'perplexity/pplx-decider-v1.2',
		]);

		fetchMock.mockClear();
		await classifyFilenames(OPENROUTER_KEY, movie, filenames);
		expect(modelsAsked(fetchMock)).toEqual(['perplexity/pplx-decider-v1.2']);

		vi.advanceTimersByTime(15 * 60 * 1000 + 1);
		fetchMock.mockClear();
		await classifyFilenames(OPENROUTER_KEY, movie, filenames);
		expect(modelsAsked(fetchMock)[0]).toBe('perplexity/pplx-decider-v1.3:free');
	});

	it('fails a show batch d1.3-ultra cannot answer rather than asking a weaker model', async () => {
		const fetchMock = serving({ 'liquid/d1.3-ultra': json({}, 503) });
		vi.stubGlobal('fetch', fetchMock);
		const { show, filenames } = recorded.show;
		await expect(
			classifyFilenames(OPENROUTER_KEY, show, filenames, { page: 'show' })
		).rejects.toThrow('HTTP 503');
		expect(modelsAsked(fetchMock)).toEqual(['liquid/d1.3-ultra']);
	});

	it('leaves a filename unanswered when its choice is not offered', async () => {
		const answers = {
			...movieExchange.response.answers,
			t0: { type: 'choice', choice: 'UNCLEAR' },
		};
		vi.stubGlobal(
			'fetch',
			serving({
				'perplexity/pplx-decider-v1.3:free': json({ ...movieExchange.response, answers }),
			})
		);
		const { movie, filenames } = recorded.movie;
		const result = await classifyFilenames(OPENROUTER_KEY, movie, filenames);
		expect(result.answers[0]).toBeNull();
		expect(result.answers.slice(1)).toEqual(recorded.movie.result.answers.slice(1));
	});

	it('still asks GPT-6 Luna with an OpenAI key', async () => {
		const fetchMock = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						model: 'gpt-6-luna',
						choices: [
							{
								message: {
									content: '{"1": {"media": "FILM", "title": "SAME_TITLE"}}',
								},
							},
						],
						usage: { prompt_tokens: 50, completion_tokens: 10 },
					})
				)
		);
		vi.stubGlobal('fetch', fetchMock);
		await classifyFilenames('sk-proj-test', recorded.movie.movie, ['x'], { page: 'show' });
		expect(fetchMock).toHaveBeenCalledWith(
			'https://api.openai.com/v1/chat/completions',
			expect.anything()
		);
	});
});

/**
 * The corpus the two models were chosen on (2026-12-16), recorded with the request
 * shape above. GPT-6 Luna, which they replace, deleted 4 of the 301 real releases
 * (1.3%) and kept 3 of the 294 junk names (1.0%), and called 368 names adult on
 * the four mainstream season pages.
 */
describe('the chosen decision models on the recorded corpus', () => {
	it('names the models the corpus was recorded with', () => {
		expect(corpus.movie.model).toMatch(/^perplexity\/pplx-decider-v1\.3/);
		expect(DECISION_MODELS.movie[0]).toBe('perplexity/pplx-decider-v1.3:free');
		expect(corpus.show.model).toMatch(/^liquid\/d1\.3-ultra/);
		expect(DECISION_MODELS.show).toEqual(['liquid/d1.3-ultra']);
	});

	it('Decider v1.3 judges the 600 labelled movie filenames as well as GPT-6 Luna did', () => {
		const answers = corpus.movie.answers as Record<
			string,
			Record<string, { media: Media; title: TitleMatch }>
		>;
		let real = 0;
		let realDeleted = 0;
		let junk = 0;
		let junkKept = 0;
		for (const item of labelled.items) {
			if (item.humanLabel === 'AMBIG' || item.humanLabel === 'EITHER') continue;
			const movie: MovieContext = {
				imdbId: item.imdbId,
				...(labelled.movies as Record<string, Omit<MovieContext, 'imdbId'>>)[item.imdbId],
			};
			const answer = answers[item.imdbId][item.filename];
			const verdict = decide(movie, item.filename, answer.media, answer.title);
			if (item.humanLabel === 'OTHER') {
				junk++;
				if (verdict === 'keep') junkKept++;
			} else {
				real++;
				if (verdict !== 'keep') realDeleted++;
			}
		}
		expect([real, junk]).toEqual([301, 294]);
		expect(realDeleted).toBeLessThanOrEqual(4);
		expect(junkKept).toBeLessThanOrEqual(4);
	});

	type Page = {
		imdbId: string;
		show: { name: string; titles: string[]; adult: boolean };
		model: Record<string, ModelAnswer | null>;
	};
	const pages = (showPages.pages as unknown as Page[]).filter((p) => !p.show.adult);
	const answers = corpus.show.answers as Record<string, Record<string, { media: Media }>>;

	it('d1.3-ultra finds nearly all the porn GPT-6 Luna found on the season pages', () => {
		let lunaAdult = 0;
		let found = 0;
		for (const p of pages) {
			for (const [name, luna] of Object.entries(p.model)) {
				if (luna?.media !== 'ADULT') continue;
				lunaAdult++;
				if (answers[p.imdbId][name].media === 'ADULT') found++;
			}
		}
		expect(lunaAdult).toBe(368);
		expect(found).toBeGreaterThanOrEqual(357);
	});

	// The show pass never asks about these (ownRelease); among them it called only a
	// fan supercut of the show's sex scenes adult, twice.
	it('d1.3-ultra calls no release of the show itself adult but a sex-scene supercut', () => {
		const ownAdult = pages.flatMap((p) =>
			Object.keys(p.model).filter(
				(name) =>
					ownRelease(name, p.show.titles) && answers[p.imdbId][name].media === 'ADULT'
			)
		);
		expect(ownAdult).toEqual([
			'Masters of Sex - Season 1 Sex Scenes Supercut-5r35x34 flv',
			'Masters of Sex - Season 1 Sex Scenes Supercut-5r35x34.flv',
		]);
	});

	it('d1.3-ultra calls the untagged porn release in the Reddit screenshot adult', () => {
		// the other one, POVROriginals ... XXX, goes by its XXX tag without the model
		const peep = answers.tt0387764;
		expect(peep['Ellie Eilish Girl From That Viral PAINAL Scene Teen Natalie Po'].media).toBe(
			'ADULT'
		);
		expect(peep['Peep Show #3, Scene 1'].media).toBe('ADULT');
	});
});
