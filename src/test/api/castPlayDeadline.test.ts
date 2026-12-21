/**
 * Every DMM Cast play route answers within CAST_PLAY_DEADLINE_MS however long
 * its provider takes. Nginx Proxy Manager cuts a request at 60 s, and a player
 * that gets nothing shows a generic error with no retry (Fizzy #1021: Offcloud
 * and Debrid-Link chained calls reached 63 s).
 *
 * Here every provider call never settles, the worst case, so a route passes
 * only with a deadline of its own. A new play route fails the coverage check
 * until it is listed below as bounded or, with a reason, as exempt.
 */
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { CAST_PLAY_DEADLINE_MS } from '@/utils/castAddonFailure';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Replaces each function export with one that never settles; classes and constants stay. */
const hanging = async (importOriginal: () => Promise<Record<string, unknown>>) => {
	const actual = await importOriginal();
	return Object.fromEntries(
		Object.entries(actual).map(([name, value]) => [
			name,
			typeof value === 'function' && !/^[A-Z]/.test(name)
				? () => new Promise(() => undefined)
				: value,
		])
	);
};

vi.mock('@/services/torbox', (importOriginal) => hanging(importOriginal));
vi.mock('@/services/allDebrid', (importOriginal) => hanging(importOriginal));
vi.mock('@/services/premiumize', (importOriginal) => hanging(importOriginal));
vi.mock('@/services/offcloud', (importOriginal) => hanging(importOriginal));
vi.mock('@/services/debridLink', (importOriginal) => hanging(importOriginal));
vi.mock('@/services/repository', () => ({
	repository: new Proxy(
		{},
		{
			get: (_, name) =>
				typeof name === 'string' && /^get\w*CastProfile$/.test(name)
					? async () => ({ apiKey: 'viewer-key', refreshToken: null })
					: async () => null,
		}
	),
}));

type Handler = (req: any, res: any) => Promise<unknown>;

/** Play routes bounded by the deadline, with the query each one reads. */
const BOUNDED: Record<string, [() => Promise<{ default: Handler }>, Record<string, string>]> = {
	'stremio-tb/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-tb/[userid]/play/[hash]'),
		{ hash: 'a'.repeat(40) },
	],
	'stremio-ad/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-ad/[userid]/play/[hash]'),
		{ hash: 'a'.repeat(40) },
	],
	'stremio-pm/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-pm/[userid]/play/[hash]'),
		{ hash: 'a'.repeat(40) },
	],
	'stremio-oc/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-oc/[userid]/play/[hash]'),
		{ hash: 'a'.repeat(40) },
	],
	'stremio-dl/[userid]/play/[hash].ts': [
		() => import('@/pages/api/stremio-dl/[userid]/play/[hash]'),
		{ hash: 'a'.repeat(40) },
	],
	'stremio-dl/[userid]/play/item/[id].ts': [
		() => import('@/pages/api/stremio-dl/[userid]/play/item/[id]'),
		{ id: 's86ee5b544e2d8c1a1ac6414' },
	],
};

/**
 * Play routes without the deadline yet, each under 60 s on its client's own
 * timeouts as measured 2026-12-21. Adding a deadline moves a route to BOUNDED.
 */
const EXEMPT: Record<string, string> = {
	'stremio/[userid]/play/[link].ts':
		'Real-Debrid: token, unrestrict, fresh token and retried unrestrict at 10 s each',
	'stremio-en/[userid]/play/[hash].ts': 'Easynews: one 20 s resolve',
	'stremio-oc/[userid]/play/item/[id].ts': 'Offcloud library item: one 30 s explore',
	'stremio-pm/[userid]/play/item/[id].ts': 'Premiumize library item: one 30 s call',
};

/** Every play route under src/pages/api/stremio*, relative to src/pages/api. */
const playRoutes = (): string[] => {
	const root = path.join(process.cwd(), 'src/pages/api');
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (/\.tsx?$/.test(entry.name)) found.push(path.relative(root, full));
		}
	};
	for (const dir of fs.readdirSync(root)) {
		if (dir.startsWith('stremio')) walk(path.join(root, dir));
	}
	return found.filter((route) => route.split(path.sep).includes('play')).sort();
};

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('DMM Cast play deadline', () => {
	it('keeps the deadline well inside the proxy cut', () => {
		expect(CAST_PLAY_DEADLINE_MS).toBeLessThanOrEqual(30_000);
	});

	it('knows every play route as bounded or exempt', () => {
		expect(playRoutes()).toEqual(
			[...Object.keys(BOUNDED), ...Object.keys(EXEMPT)]
				.map((r) => r.split('/').join(path.sep))
				.sort()
		);
	});

	it.each(Object.entries(BOUNDED))(
		'%s answers within the deadline when the provider never does',
		async (_, [load, query]) => {
			const { default: handler } = await load();
			const res = createMockResponse();
			void handler(createMockRequest({ query: { userid: 'u', ...query } }), res);

			await vi.advanceTimersByTimeAsync(CAST_PLAY_DEADLINE_MS + 100);

			const answered =
				vi.mocked(res.status).mock.calls.length + vi.mocked(res.redirect).mock.calls.length;
			expect(answered).toBeGreaterThan(0);
		}
	);
});
