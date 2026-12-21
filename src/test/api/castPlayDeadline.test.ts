/**
 * Every DMM Cast play route answers within CAST_PLAY_DEADLINE_MS of the
 * request however its provider or the database behaves. Nginx Proxy Manager
 * cuts a request at 60 s, and a player that gets nothing shows a generic
 * error (Fizzy #1021: Offcloud and Debrid-Link chained calls reached 63 s; the
 * Real-Debrid client's retries could pass 98 s).
 *
 * Each route runs with database reads of 2 s against providers that never
 * answer, against providers whose every call fails after 20 s (a chain of
 * calls a single hang would hide), and with a profile read that never answers.
 * A route that never hears back must answer 503 at the deadline, not before,
 * and only after it reached its provider. Each route is loaded from its own
 * file, and a play route that is not listed fails the coverage check.
 */
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { CAST_PLAY_DEADLINE_MS } from '@/utils/castAddonFailure';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Mode = 'provider-hangs' | 'provider-fails-slowly' | 'profile-hangs';

const state = vi.hoisted(() => ({
	mode: 'provider-hangs' as string,
	profile: {} as Record<string, unknown>,
	firstProviderCallAt: undefined as number | undefined,
}));

/** A provider call in the current mode. */
const providerCall = vi.hoisted(() => () => {
	state.firstProviderCallAt ??= Date.now();
	if (state.mode === 'provider-fails-slowly') {
		return new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error('provider failed slowly')), 20_000)
		);
	}
	return new Promise<never>(() => undefined);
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

const DB_MS = 2_000;
vi.mock('@/services/repository', () => ({
	repository: new Proxy(
		{},
		{
			get: (_, name) => () => {
				const isProfile = typeof name === 'string' && /^get\w*CastProfile$/.test(name);
				if (isProfile && state.mode === 'profile-hangs')
					return new Promise(() => undefined);
				return new Promise((resolve) =>
					setTimeout(() => resolve(isProfile ? state.profile : null), 2_000)
				);
			},
		}
	),
}));

/** A key every route accepts: an API key, which is also the Easynews key encoding. */
const API_KEY_PROFILE = { apiKey: btoa('viewer:secret'), refreshToken: null };
/** A Real-Debrid OAuth sign-in, so the play mints a token first. */
const RD_OAUTH_PROFILE = { clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh' };

const HASH = 'a'.repeat(40);

/** Every DMM Cast play route, with a query that gets it as far as its provider. */
const ROUTES: Array<
	[route: string, query: Record<string, string>, profile?: Record<string, unknown>]
> = [
	['stremio/[userid]/play/[link].ts', { link: 'ABCDEFGHIJKLM' }],
	['stremio/[userid]/play/[link].ts', { link: 'ABCDEFGHIJKLM' }, RD_OAUTH_PROFILE],
	['stremio-tb/[userid]/play/[hash].ts', { hash: HASH }],
	['stremio-ad/[userid]/play/[hash].ts', { hash: '123456:0' }],
	['stremio-pm/[userid]/play/[hash].ts', { hash: HASH }],
	['stremio-pm/[userid]/play/item/[id].ts', { id: 'item1' }],
	['stremio-oc/[userid]/play/[hash].ts', { hash: HASH }],
	['stremio-oc/[userid]/play/item/[id].ts', { id: '000000000000000000000000' }],
	['stremio-dl/[userid]/play/[hash].ts', { hash: HASH }],
	['stremio-dl/[userid]/play/item/[id].ts', { id: 's86ee5b544e2d8c1a1ac6414' }],
	['stremio-en/[userid]/play/[hash].ts', { hash: HASH, path: `${HASH}.mkv/Movie.mkv` }],
];

/** Debrid-Link reads its stored keyless link once after the deadline, as its fallback. */
const AFTER_DEADLINE_READ = new Set(['stremio-dl/[userid]/play/[hash].ts']);
const SLACK_MS = 50;

const API_ROOT = path.join(process.cwd(), 'src/pages/api');

/** Every source file under src/pages/api/stremio* that a play URL can reach. */
const playRoutes = (): string[] => {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (/\.[cm]?[jt]sx?$/.test(entry.name)) found.push(path.relative(API_ROOT, full));
		}
	};
	for (const dir of fs.readdirSync(API_ROOT)) {
		if (dir.startsWith('stremio')) walk(path.join(API_ROOT, dir));
	}
	return found
		.map((route) => route.split(path.sep).join('/'))
		.filter((route) => route.split('/').some((part) => /^play(\.|$)/.test(part)))
		.sort();
};

/** Records when the route sent a whole answer: a redirect, or a status with its body. */
const watch = (res: ReturnType<typeof createMockResponse>) => {
	const seen = { at: undefined as number | undefined, status: undefined as number | undefined };
	const originals = {
		status: vi.mocked(res.status).getMockImplementation()!,
		json: vi.mocked(res.json).getMockImplementation()!,
		end: vi.mocked(res.end).getMockImplementation()!,
		redirect: vi.mocked(res.redirect).getMockImplementation()!,
	} as Record<string, (...args: unknown[]) => unknown>;
	vi.mocked(res.status).mockImplementation(((code: number) => {
		seen.status = code;
		return originals.status(code);
	}) as never);
	for (const name of ['json', 'end', 'redirect'] as const) {
		vi.mocked(res[name]).mockImplementation(((...args: unknown[]) => {
			seen.at ??= Date.now();
			return originals[name](...args);
		}) as never);
	}
	return seen;
};

beforeEach(() => {
	vi.useFakeTimers();
	state.firstProviderCallAt = undefined;
	vi.stubGlobal('fetch', providerCall);
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const play = async (
	route: string,
	query: Record<string, string>,
	profile?: Record<string, unknown>
) => {
	state.profile = profile ?? API_KEY_PROFILE;
	const { default: handler } = await import(/* @vite-ignore */ path.join(API_ROOT, route));
	const res = createMockResponse();
	const seen = watch(res);
	const started = Date.now();
	void handler(createMockRequest({ query: { userid: 'u', ...query } }), res);
	return { seen, started };
};

describe('DMM Cast play deadline', () => {
	it('covers every play route', () => {
		expect(playRoutes()).toEqual([...new Set(ROUTES.map(([route]) => route))].sort());
	});

	it('keeps the deadline well inside the proxy cut', () => {
		expect(CAST_PLAY_DEADLINE_MS + DB_MS + SLACK_MS).toBeLessThanOrEqual(30_000);
	});

	it.each(ROUTES)(
		'%s answers 503 at the deadline when its provider never does',
		async (route, query, profile) => {
			state.mode = 'provider-hangs' satisfies Mode;
			const { seen, started } = await play(route, query, profile);
			const allowance = AFTER_DEADLINE_READ.has(route) ? DB_MS : 0;

			await vi.advanceTimersByTimeAsync(CAST_PLAY_DEADLINE_MS - 1_000);
			expect(seen.at).toBeUndefined();
			await vi.advanceTimersByTimeAsync(1_000 + allowance + SLACK_MS);

			expect(state.firstProviderCallAt).toBeDefined();
			expect(seen.at).toBeDefined();
			// Not before the deadline either: a shorter one cuts off links that come in time.
			expect(seen.at! - started).toBeGreaterThanOrEqual(CAST_PLAY_DEADLINE_MS);
			expect(seen.at! - started).toBeLessThanOrEqual(
				CAST_PLAY_DEADLINE_MS + allowance + SLACK_MS
			);
			expect(seen.status).toBe(503);
		}
	);

	it.each(ROUTES)(
		'%s answers in time when every provider call fails slowly',
		async (route, query, profile) => {
			state.mode = 'provider-fails-slowly' satisfies Mode;
			const { seen, started } = await play(route, query, profile);
			const allowance = AFTER_DEADLINE_READ.has(route) ? DB_MS : 0;

			await vi.advanceTimersByTimeAsync(CAST_PLAY_DEADLINE_MS + allowance + SLACK_MS);

			expect(state.firstProviderCallAt).toBeDefined();
			expect(seen.at).toBeDefined();
			expect(seen.at!).toBeGreaterThanOrEqual(state.firstProviderCallAt!);
			expect(seen.at! - started).toBeLessThanOrEqual(
				CAST_PLAY_DEADLINE_MS + allowance + SLACK_MS
			);
		}
	);

	it.each(ROUTES)(
		'%s answers 503 in time when its profile read never does',
		async (route, query, profile) => {
			state.mode = 'profile-hangs' satisfies Mode;
			const { seen, started } = await play(route, query, profile);

			await vi.advanceTimersByTimeAsync(CAST_PLAY_DEADLINE_MS + SLACK_MS);

			expect(seen.at).toBeDefined();
			expect(seen.at! - started).toBeLessThanOrEqual(CAST_PLAY_DEADLINE_MS + SLACK_MS);
			expect(seen.status).toBe(503);
		}
	);
});
