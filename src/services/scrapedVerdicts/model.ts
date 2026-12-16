import { MEDIA_CHOICES, TITLE_CHOICES, type Media, type TitleMatch } from './rules';

/**
 * GPT-6 Luna on the OpenAI API, reasoning off, answers the two narrow questions
 * per filename. It replaced Gemma 4 26B through OpenRouter on 2026-12-07 (which
 * had replaced TypeSafe's Jev on 2026-11-10). On the 600 labelled filenames it
 * deleted 1.3% of the real releases, as Gemma and Jev did, and left 1.0% of the
 * junk (Gemma 3.1%, Jev 1.4%), at about $0.0117 per 1,000 filenames ($0.10 and
 * $0.50 per million input and output tokens; Gemma was $0.0074). Measured the
 * same day: GPT-5.6 Luna 1.0%/2.0%, GPT-5.4 mini 2.0%/1.7%, Claude Haiku 5.5
 * 3.0%/0.0% (2.0%/0.3% thinking, at five times the output). The movie's titles
 * go once per request and the filenames are numbered, so a filename costs about
 * 47 input and 14 output tokens.
 */
const ENDPOINT = 'https://api.openai.com/v1/chat/completions';
export const MODEL = 'gpt-6-luna';
/** The batch size measured on the labelled filenames. */
const FILENAMES_PER_REQUEST = 40;
const TIMEOUT_MS = 60_000;

const SYSTEM = [
	"You label torrent filenames found on a movie's page. For every numbered filename answer two questions.",
	'media: What kind of content is this torrent? One of:',
	...Object.entries(MEDIA_CHOICES).map(([key, text]) => `- ${key}: ${text}`),
	'',
	"title: How does the title in this filename relate to the movie's listed titles? One of:",
	...Object.entries(TITLE_CHOICES).map(([key, text]) => `- ${key}: ${text}`),
	'',
	'Reply with JSON only: {"1": {"media": "<KEY>", "title": "<KEY>"}, "2": ...}, one entry per filename, keys exactly as listed.',
].join('\n');

/**
 * The model is on whenever a key is set; unsetting both turns every verdict path
 * off. An OpenRouter key (`sk-or-`) wins and sends every question to OpenRouter's
 * decision models; without it GPT-6 Luna answers, as before 2026-12-16.
 */
export function modelKey(): string | undefined {
	return process.env.OPENROUTER_VERDICTS_KEY || process.env.OPENAI_VERDICTS_KEY || undefined;
}

const isOpenRouterKey = (key: string) => key.startsWith('sk-or-');

/**
 * Decision models on OpenRouter, measured 2026-12-16 on the 600 labelled names and
 * the five recorded season pages of show-adult-2026-12-15 (GPT-6 Luna: 1.3% of
 * real releases deleted, 1.0% of junk kept, and the 368 names it called adult on
 * the four mainstream shows):
 * - Movie pages: Perplexity Decider v1.3, free (1.3%, 1.4%). The free model allows
 *   1,000 requests a day for the whole OpenRouter account and 20 a minute; when it
 *   refuses, Decider v1.2 answers at $0.02 per million input tokens (1.7%, 1.7%).
 * - Show pages, where the one answer used is ADULT: Liquid d1.3-ultra, $0.042 per
 *   million (357 of Luna's 368; the rest it called adult were sex-education videos
 *   and adult comics, no release of the show). Decider v1.3 found 346 and missed
 *   plain porn such as "Peep Show #3, Scene 1"; Gemini Decision 2 refuses any
 *   request that names porn.
 * The definitions go once per request in `state` and each question offers bare
 * keys: about 150 input tokens a filename, against 350 when every question
 * carried the definitions, with the same answers. Output is free.
 */
export const DECISION_MODELS = {
	movie: ['perplexity/pplx-decider-v1.3:free', 'perplexity/pplx-decider-v1.2'],
	show: ['liquid/d1.3-ultra'],
} as const;
export type Page = keyof typeof DECISION_MODELS;
const DECISIONS_ENDPOINT = 'https://openrouter.ai/api/v1/decisions';
/** A free model that refused (its minute or day used up) is left alone this long. */
const FREE_REST_MS = 15 * 60 * 1000;
const resting = new Map<string, number>();
/** Forgets which free models are resting; for tests. */
export function resetDecisionModels() {
	resting.clear();
}

export type ModelAnswer = { media: Media; titleMatch: TitleMatch };
/** `tokens` counts input and output: unlike Jev, OpenAI bills both. */
/**
 * `null` where the model gave no valid answer for a filename: Gemma once answered
 * a mojibake name's title question with UNCLEAR. That filename stays unjudged;
 * the rest of its batch is used.
 */
export type ModelResult = { answers: (ModelAnswer | null)[]; model: string; tokens: number };

export class ModelError extends Error {}

type ChatResponse = {
	model?: string;
	choices?: { message?: { content?: string } }[];
	usage?: { prompt_tokens?: number; completion_tokens?: number };
};

const offered = (value: unknown, allowed: object) =>
	typeof value === 'string' && Object.hasOwn(allowed, value);

/**
 * `model` runs another OpenAI model on the same prompt, with reasoning off. `page`
 * picks the OpenRouter decision models (movie unless said).
 */
export type ModelOptions = { model?: string; page?: Page };

async function askOpenAI(
	apiKey: string,
	movie: { titles: string[]; year: number },
	filenames: string[],
	{ model = MODEL }: ModelOptions = {}
): Promise<ModelResult> {
	const user = [
		'Movie titles:',
		...movie.titles.map((t) => `- ${t}`),
		`Movie year: ${movie.year}`,
		'',
		'Filenames:',
		...filenames.map((f, i) => `${i + 1}. ${f}`),
	].join('\n');

	const response = await fetch(ENDPOINT, {
		method: 'POST',
		headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({
			model,
			response_format: { type: 'json_object' },
			// thinking multiplies the output tokens and changes little on two labels
			reasoning_effort: 'none',
			messages: [
				{ role: 'system', content: SYSTEM },
				{ role: 'user', content: user },
			],
		}),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!response.ok) throw new ModelError(`OpenAI answered HTTP ${response.status}`);

	const body = (await response.json()) as ChatResponse;
	const text = body.choices?.[0]?.message?.content ?? '';
	let parsed: Record<string, { media?: unknown; title?: unknown }>;
	try {
		// some providers wrap the object in a code fence despite response_format
		parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
	} catch {
		throw new ModelError('the model did not reply with JSON');
	}
	const answers = filenames.map((_, i) => {
		const answer = parsed[String(i + 1)];
		if (!offered(answer?.media, MEDIA_CHOICES) || !offered(answer?.title, TITLE_CHOICES)) {
			return null;
		}
		return { media: answer.media as Media, titleMatch: answer.title as TitleMatch };
	});
	return {
		answers,
		model: body.model ?? model,
		tokens: (body.usage?.prompt_tokens ?? 0) + (body.usage?.completion_tokens ?? 0),
	};
}

type DecisionsResponse = {
	model?: string;
	answers?: Record<string, { choice?: unknown }>;
	usage?: { input_tokens?: number; cost?: number };
};

const keysOf = (choices: object) =>
	Object.fromEntries(
		Object.keys(choices).map((key) => [key, key.toLowerCase().replace(/_/g, ' ')])
	);

async function askDecisionModel(
	apiKey: string,
	model: string,
	movie: { titles: string[]; year: number },
	filenames: string[]
): Promise<ModelResult> {
	const questions: Record<string, unknown> = {};
	filenames.forEach((_, i) => {
		questions[`m${i}`] = {
			type: 'choice',
			criteria: keysOf(MEDIA_CHOICES),
			instructions: `Filename ${i + 1}: what kind of content is it (see media definitions)?`,
		};
		questions[`t${i}`] = {
			type: 'choice',
			criteria: keysOf(TITLE_CHOICES),
			instructions: `Filename ${i + 1}: how does its title relate to the movie's titles (see title definitions)?`,
		};
	});
	const response = await fetch(DECISIONS_ENDPOINT, {
		method: 'POST',
		headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({
			model,
			state: {
				movie: { titles: movie.titles, year: movie.year },
				media_definitions: MEDIA_CHOICES,
				title_definitions: TITLE_CHOICES,
				filenames: Object.fromEntries(filenames.map((f, i) => [i + 1, f])),
			},
			questions,
		}),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!response.ok)
		throw new ModelError(`OpenRouter answered HTTP ${response.status} for ${model}`);
	const body = (await response.json()) as DecisionsResponse;
	const answers = filenames.map((_, i) => {
		const media = body.answers?.[`m${i}`]?.choice;
		const title = body.answers?.[`t${i}`]?.choice;
		if (!offered(media, MEDIA_CHOICES) || !offered(title, TITLE_CHOICES)) return null;
		return { media: media as Media, titleMatch: title as TitleMatch };
	});
	// the budget counts what is billed: a free model's tokens cost nothing
	const billed = (body.usage?.cost ?? 0) > 0 ? (body.usage?.input_tokens ?? 0) : 0;
	return { answers, model: body.model ?? model, tokens: billed };
}

/**
 * Asks the page's decision models in order. A free model that refuses rests for
 * `FREE_REST_MS` and the next model answers the same batch; the last one's
 * failure is the batch's failure.
 */
async function askDecisions(
	apiKey: string,
	movie: { titles: string[]; year: number },
	filenames: string[],
	page: Page
): Promise<ModelResult> {
	const models = DECISION_MODELS[page].filter((model) => (resting.get(model) ?? 0) <= Date.now());
	if (models.length === 0) throw new ModelError(`every ${page} decision model is resting`);
	for (const [i, model] of models.entries()) {
		try {
			return await askDecisionModel(apiKey, model, movie, filenames);
		} catch (error) {
			if (model.endsWith(':free')) resting.set(model, Date.now() + FREE_REST_MS);
			if (i === models.length - 1) throw error;
		}
	}
	throw new ModelError('unreachable');
}

/**
 * Classifies filenames in batches. A batch that fails throws; the caller records
 * nothing for it, so those filenames are retried on a later visit rather than
 * receiving a guessed verdict. A single invalid answer only nulls its filename.
 */
export async function classifyFilenames(
	apiKey: string,
	movie: { titles: string[]; year: number },
	filenames: string[],
	options: ModelOptions = {}
): Promise<ModelResult> {
	const answers: (ModelAnswer | null)[] = [];
	let model = options.model ?? MODEL;
	let tokens = 0;
	for (let start = 0; start < filenames.length; start += FILENAMES_PER_REQUEST) {
		const slice = filenames.slice(start, start + FILENAMES_PER_REQUEST);
		const batch =
			isOpenRouterKey(apiKey) && !options.model
				? await askDecisions(apiKey, movie, slice, options.page ?? 'movie')
				: await askOpenAI(apiKey, movie, slice, options);
		answers.push(...batch.answers);
		model = batch.model;
		tokens += batch.tokens;
	}
	return { answers, model, tokens };
}
