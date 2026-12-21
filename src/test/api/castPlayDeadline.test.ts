/**
 * Every DMM Cast play route answers within CAST_PLAY_DEADLINE_MS however its
 * provider behaves. Nginx Proxy Manager cuts a request at 60 s, and a player
 * that gets nothing shows a generic error (Fizzy #1021: Offcloud and
 * Debrid-Link chained calls reached 63 s; the Real-Debrid client's retries
 * could pass 98 s).
 *
 * Each route runs against providers that never answer, and against providers
 * whose every call fails after 20 s, which catches a chain of calls a single
 * hang would hide. Database reads take 2 s each, so a deadline that starts
 * after the profile lookup shows too. A route passes only by sending a whole
 * answer in time after its provider was reached. A new play route fails the
 * coverage check until it is listed here.
 */
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { CAST_PLAY_DEADLINE_MS } from '@/utils/castAddonFailure';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** How each provider call behaves in the current test, and how many were made. */
const provider = vi.hoisted(() => ({ mode: 'hang' as 'hang' | 'slow-fail', calls: 0 }));
const DB_MS = 2_000;
const ANSWER_BY_MS = CAST_PLAY_DEADLINE_MS + 500;
/** Routes that may read the database once after the deadline, for a fallback. */
const AFTER_DEADLINE_READ = new Set(['stremio-dl/[userid]/play/[hash].ts']);

/** A provider call in the current mode. */
const providerCall = vi.hoisted(() => () => {
	provider.calls++;
	if (provider.mode === 'hang') return new Promise<never>(() => undefined);
	return new Promise<never>((_, reject) =>
		setTimeout(() => reject(new Error('provider failed slowly')), 20_000)
	);
});

/**
 * Each async export becomes a provider call; sync helpers, classes and
 * constants stay. A non-async export that returns a promise reaches `fetch`,
 * which is a provider call too.
 */
const providerModule = async (importOriginal: () => Promise<Record<string, unknown>>) => {
	const actual = await importOriginal();
	return Object.fromEntries(
		Object.entries(actual).map(([name, value]) => [
			name,
			typeof value === 'function' && value.constructor.name === 'AsyncFunction'
				? providerCall
				: value,
		])
	);
};

vi.mock('@/services/torbox', (importOriginal) => providerModule(importOriginal));
vi.mock('@/services/allDebrid', (importOriginal) => providerModule(importOriginal));
vi.mock('@/services/premiumize', (importOriginal) => providerModule(importOriginal));
vi.mock('@/services/offcloud', (importOriginal) => providerModule(importOriginal));
vi.mock('@/services/debridLink', (importOriginal) => providerModule(importOriginal));
vi.mock('@/services/realDebrid', (importOriginal) => providerModule(importOriginal));
vi.mock('@/services/easynews', (importOriginal) => providerModule(importOriginal));
vi.mock('@/services/takedown/blocklist', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	getBlocklist: async () => ({ hashes: new Set<string>() }),
}));

/** A profile every route accepts: an API key, or the Easynews key encoding of one. */
const PROFILE = { apiKey: btoa('viewer:secret'), refreshToken: null };
vi.mock('@/services/repository', () => ({
	repository: new Proxy(
		{},
		{
			get: (_, name) => () =>
				new Promise((resolve) =>
					setTimeout(
						() =>
							resolve(
								typeof name === 'string' && /^get\w*CastProfile$/.test(name)
									? PROFILE
									: null
							),
						DB_MS
					)
				),
		}
	),
}));

type Handler = (req: any, res: any) => Promise<unknown>;
type Route = [load: () => Promise<{ default: Handler }>, query: Record<string, string>];

const HASH = 'a'.repeat(40);

/** Every DMM Cast play route, with a query that gets it as far as its provider. */
const ROUTES: Record<string, Route> = {
	'stremio/[userid]/play/[link].ts': [
		() => import('@/pages/api/stremio/[userid]/play/[link]'),
		{ link: 'ABCDEFGHIJKLM' },
	],
	'stremio-tb/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-tb/[userid]/play/[hash]'),
		{ hash: HASH },
	],
	'stremio-ad/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-ad/[userid]/play/[hash]'),
		{ hash: '123456:0' },
	],
	'stremio-pm/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-pm/[userid]/play/[hash]'),
		{ hash: HASH },
	],
	'stremio-pm/[userid]/play/item/[id].ts': [
		() => import('@/pages/api/stremio-pm/[userid]/play/item/[id]'),
		{ id: 'item1' },
	],
	'stremio-oc/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-oc/[userid]/play/[hash]'),
		{ hash: HASH },
	],
	'stremio-oc/[userid]/play/item/[id].ts': [
		() => import('@/pages/api/stremio-oc/[userid]/play/item/[id]'),
		{ id: '000000000000000000000000' },
	],
	'stremio-dl/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-dl/[userid]/play/[hash]'),
		{ hash: HASH },
	],
	'stremio-dl/[userid]/play/item/[id].ts': [
		() => import('@/pages/api/stremio-dl/[userid]/play/item/[id]'),
		{ id: 's86ee5b544e2d8c1a1ac6414' },
	],
	'stremio-en/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-en/[userid]/play/[hash]'),
		{ hash: HASH, path: `${HASH}.mkv/Movie.mkv` },
	],
};

/** Every source file under src/pages/api/stremio* that a play URL can reach. */
const playRoutes = (): string[] => {
	const root = path.join(process.cwd(), 'src/pages/api');
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (/\.[cm]?[jt]sx?$/.test(entry.name)) found.push(path.relative(root, full));
		}
	};
	for (const dir of fs.readdirSync(root)) {
		if (dir.startsWith('stremio')) walk(path.join(root, dir));
	}
	return found
		.map((route) => route.split(path.sep).join('/'))
		.filter((route) => route.split('/').some((part) => /^play(\.|$)/.test(part)))
		.sort();
};

/** A whole answer: a redirect, or a status with its body. */
const answered = (res: ReturnType<typeof createMockResponse>) =>
	vi.mocked(res.redirect).mock.calls.length > 0 ||
	(vi.mocked(res.status).mock.calls.length > 0 &&
		vi.mocked(res.json).mock.calls.length + vi.mocked(res.end).mock.calls.length > 0);

beforeEach(() => {
	vi.useFakeTimers();
	provider.calls = 0;
	vi.stubGlobal('fetch', providerCall);
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('DMM Cast play deadline', () => {
	it('keeps the deadline well inside the proxy cut', () => {
		expect(ANSWER_BY_MS + DB_MS).toBeLessThanOrEqual(30_000);
	});

	it('covers every play route', () => {
		expect(playRoutes()).toEqual(Object.keys(ROUTES).sort());
	});

	describe.each(['hang', 'slow-fail'] as const)('when every provider call %s', (mode) => {
		it.each(Object.entries(ROUTES))('%s answers in time', async (route, [load, query]) => {
			provider.mode = mode;
			const { default: handler } = await load();
			const res = createMockResponse();
			void handler(createMockRequest({ query: { userid: 'u', ...query } }), res);

			await vi.advanceTimersByTimeAsync(
				ANSWER_BY_MS + (AFTER_DEADLINE_READ.has(route) ? DB_MS : 0)
			);

			expect(provider.calls).toBeGreaterThan(0);
			expect(answered(res)).toBe(true);
		});
	});
});
