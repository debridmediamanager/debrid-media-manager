// @vitest-environment-options {"url":"https://debridmediamanager.com/"}
import accountPause from '@/test/fixtures/realdebrid/rd-add-account-pause-2026-10-05.json';
import burst from '@/test/fixtures/realdebrid/rd-add-burst-2026-12-13.json';
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/config', () => ({
	default: () => ({
		publicRuntimeConfig: {
			proxy: 'https://proxy.test/',
			authProxy: 'https://authproxy.test/',
			realDebridHostname: 'https://rd.test',
			realDebridClientId: 'CLIENT_ID',
		},
	}),
}));

vi.mock('@/lib/observability/rdOperationalStats', () => ({
	recordRdOperationEvent: vi.fn(),
}));

import {
	__testing,
	addHashAsMagnet,
	getTorrentInfo,
	isRdThrottling,
	RD_ADD_MIN_SPACING_MS,
	RD_BULK_ADD_SPACING_MS,
	rdAddPauseRemainingMs,
	resetRdThrottleTracking,
} from './realDebrid';

// Every request below goes through the real axios instance and its
// interceptors; only the transport is replaced. Hashes are ones the recorded
// test account accepted.
const accepted = accountPause.sequences.f1.adds.filter((add) => add.status === 201);
const HASH = accepted[0].hash;
const TOKEN = 'reinsert-account';
const OTHER_TOKEN = 'other-account';

type Answer = { status: number; data: unknown; headers?: Record<string, string> };
type Sent = { url: string; token: string; at: number; body: string };

const realAxios = __testing.realDebridAxios;
const originalAdapter = realAxios.defaults.adapter;

let sent: Sent[];
let answers: Map<string, Answer[]>;

const tooManyRequests = (headers: Record<string, string> = {}): Answer => ({
	status: 429,
	data: { error: 'too_many_requests', error_code: 34 },
	headers,
});
const created = (id: string): Answer => ({ status: 201, data: { id, uri: '' } });
const badGateway: Answer = { status: 502, data: '' };

const isAdd = (s: Sent) => s.url.includes('/torrents/addMagnet');
const addsOf = (token: string) => sent.filter((s) => isAdd(s) && s.token === token);

/** Queue RD's answers for one account's adds, in order; the last repeats. */
const answerAdds = (token: string, ...queue: Answer[]) => answers.set(token, queue);

const adapter = async (config: InternalAxiosRequestConfig) => {
	const auth = String(config.headers?.Authorization ?? '');
	const token = auth.replace(/^Bearer\s+/i, '');
	sent.push({
		url: String(config.url),
		token,
		at: Date.now(),
		body: String(config.data ?? ''),
	});
	let answer: Answer;
	if (String(config.url).includes('/torrents/addMagnet')) {
		const queue = answers.get(token) ?? [created('NEW')];
		answer = queue.length > 1 ? queue.shift()! : queue[0];
	} else {
		answer = answers.get(`get:${token}`)?.shift() ?? { status: 200, data: { id: 'X' } };
	}
	const response = {
		status: answer.status,
		statusText: '',
		data: answer.data,
		headers: new AxiosHeaders(answer.headers ?? {}),
		config,
	};
	if (answer.status >= 400) {
		throw new AxiosError(
			`Request failed with status code ${answer.status}`,
			answer.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
			config,
			null,
			response
		);
	}
	return response;
};

/** Settles a promise without an unhandled rejection, for inspection later. */
const settle = <T>(promise: Promise<T>) => {
	const state: { value?: T; error?: any; done: boolean } = { done: false };
	promise.then(
		(value) => Object.assign(state, { value, done: true }),
		(error) => Object.assign(state, { error, done: true })
	);
	return state;
};

// The module paces every request against the clock it last saw, so each case
// starts later than the previous one finished.
let clock = Date.parse('2026-12-01T00:00:00Z');

beforeEach(() => {
	clock += 6 * 60 * 60_000;
	vi.useFakeTimers();
	vi.setSystemTime(clock);
	resetRdThrottleTracking();
	sent = [];
	answers = new Map();
	realAxios.defaults.adapter = adapter;
});

afterEach(() => {
	realAxios.defaults.adapter = originalAdapter;
	vi.useRealTimers();
});

describe('what an RD add sends', () => {
	it('carries a magnet whole through the form encoding', async () => {
		answerAdds(TOKEN, created('NEW'));
		const magnet =
			`magnet:?xt=urn:btih:${HASH}&dn=` +
			encodeURIComponent("Amélie (2001) [1080p] Rock & Roll + it's 100% *new*!") +
			'&tr=udp%3A%2F%2Ftracker.example%3A1337%2Fannounce';
		const add = settle(addHashAsMagnet(TOKEN, magnet));
		await vi.advanceTimersByTimeAsync(20_000);

		expect(add).toMatchObject({ done: true, value: 'NEW' });
		const form = new URLSearchParams(addsOf(TOKEN)[0].body);
		expect([...form.keys()]).toEqual(['magnet']);
		expect(form.get('magnet')).toBe(magnet);
	});
});

describe('an RD add refused with 429', () => {
	it('is not sent again before the account has waited out the refusal', async () => {
		answerAdds(TOKEN, tooManyRequests(), created('NEW'));
		const add = settle(addHashAsMagnet(TOKEN, HASH));

		await vi.advanceTimersByTimeAsync(20_000);
		expect(addsOf(TOKEN)).toHaveLength(1);
		expect(isRdThrottling(TOKEN)).toBe(true);

		await vi.advanceTimersByTimeAsync(60_000);
		expect(add).toMatchObject({ done: true, value: 'NEW' });
		const [first, second] = addsOf(TOKEN);
		expect(second.at - first.at).toBeGreaterThanOrEqual(20_000);
	});

	it('never marks an add as a replay', async () => {
		answerAdds(TOKEN, tooManyRequests(), created('NEW'));
		const add = settle(addHashAsMagnet(TOKEN, HASH));
		await vi.advanceTimersByTimeAsync(5 * 60_000);

		expect(add.done).toBe(true);
		expect(addsOf(TOKEN).length).toBeGreaterThan(0);
		for (const { url } of addsOf(TOKEN)) expect(url).not.toContain('_cache_buster');
	});

	it("holds the account's next add too, but not another account's", async () => {
		answerAdds(TOKEN, tooManyRequests(), created('A'), created('B'));
		answerAdds(OTHER_TOKEN, created('C'));
		const first = settle(addHashAsMagnet(TOKEN, HASH));
		await vi.advanceTimersByTimeAsync(1_000);
		expect(addsOf(TOKEN)).toHaveLength(1);

		const next = settle(addHashAsMagnet(TOKEN, accepted[1].hash));
		const elsewhere = settle(addHashAsMagnet(OTHER_TOKEN, accepted[2].hash));
		await vi.advanceTimersByTimeAsync(5_000);

		expect(addsOf(TOKEN)).toHaveLength(1);
		expect(elsewhere).toMatchObject({ done: true, value: 'C' });
		expect(rdAddPauseRemainingMs(OTHER_TOKEN)).toBe(0);

		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(first.done && next.done).toBe(true);
		expect(addsOf(TOKEN)).toHaveLength(3);
	});

	it('waits as long as Retry-After asks', async () => {
		answerAdds(TOKEN, tooManyRequests({ 'retry-after': '45' }), created('NEW'));
		const add = settle(addHashAsMagnet(TOKEN, HASH));

		await vi.advanceTimersByTimeAsync(44_000);
		expect(addsOf(TOKEN)).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(5_000);
		expect(add).toMatchObject({ done: true, value: 'NEW' });
		expect(addsOf(TOKEN)).toHaveLength(2);
	});

	it('is tried once more at most, and then reported as RD answered it', async () => {
		answerAdds(TOKEN, tooManyRequests());
		const add = settle(addHashAsMagnet(TOKEN, HASH));

		await vi.advanceTimersByTimeAsync(30 * 60_000);

		expect(add.done).toBe(true);
		expect(add.error?.response?.status).toBe(429);
		expect(addsOf(TOKEN)).toHaveLength(2);
	});

	it('does not keep one add waiting through a long Retry-After', async () => {
		answerAdds(TOKEN, tooManyRequests({ 'retry-after': '3600' }), created('NEW'));
		const add = settle(addHashAsMagnet(TOKEN, HASH));

		await vi.advanceTimersByTimeAsync(5_000);

		expect(add.done).toBe(true);
		expect(add.error?.response?.status).toBe(429);
		expect(addsOf(TOKEN)).toHaveLength(1);
		expect(rdAddPauseRemainingMs(TOKEN)).toBeGreaterThan(60_000);
	});
});

describe('an RD add that failed on the way', () => {
	// RD may have created the torrent before the gateway gave up, so sending the
	// add again can leave a second copy on the account.
	it('is not sent again after a 5xx', async () => {
		answerAdds(TOKEN, badGateway, created('DUPLICATE'));
		const add = settle(addHashAsMagnet(TOKEN, HASH));

		await vi.advanceTimersByTimeAsync(5 * 60_000);

		expect(add.done).toBe(true);
		expect(add.error?.response?.status).toBe(502);
		expect(addsOf(TOKEN)).toHaveLength(1);
	});
});

describe('RD reads', () => {
	it('are still retried after a 429', async () => {
		answers.set(`get:${TOKEN}`, [tooManyRequests(), { status: 200, data: { id: 'X' } }]);
		const info = settle(getTorrentInfo(TOKEN, 'X'));

		await vi.advanceTimersByTimeAsync(10_000);

		expect(info).toMatchObject({ done: true, value: { id: 'X' } });
	});
});

describe('paced RD adds', () => {
	it('start one at a time per account, inside the add budget', async () => {
		const adds = accepted
			.slice(0, 4)
			.map(({ hash }) => settle(addHashAsMagnet(TOKEN, hash, false, { paced: true })));

		await vi.advanceTimersByTimeAsync(10 * 60_000);

		expect(adds.every((add) => add.done && !add.error)).toBe(true);
		const at = addsOf(TOKEN).map((s) => s.at);
		expect(at).toHaveLength(4);
		expect(at[0]).toBeLessThan(clock + 1_000);
		for (let i = 1; i < at.length; i++) {
			expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(RD_ADD_MIN_SPACING_MS);
			expect(at[i] - at[i - 1]).toBeLessThan(RD_BULK_ADD_SPACING_MS);
		}
	});

	it("do not slow another account's adds or an unpaced add", async () => {
		const paced = accepted
			.slice(0, 3)
			.map(({ hash }) => settle(addHashAsMagnet(TOKEN, hash, false, { paced: true })));
		const other = accepted
			.slice(0, 3)
			.map(({ hash }) => settle(addHashAsMagnet(OTHER_TOKEN, hash)));

		await vi.advanceTimersByTimeAsync(3_000);

		expect(other.every((add) => add.done && !add.error)).toBe(true);
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(paced.every((add) => add.done && !add.error)).toBe(true);
	});

	it('leave a gap after a 429 instead of all going together', async () => {
		answerAdds(TOKEN, tooManyRequests(), created('A'), created('B'), created('C'));
		const adds = accepted
			.slice(0, 3)
			.map(({ hash }) => settle(addHashAsMagnet(TOKEN, hash, false, { paced: true })));

		await vi.advanceTimersByTimeAsync(10 * 60_000);

		expect(adds.every((add) => add.done && !add.error)).toBe(true);
		const at = addsOf(TOKEN).map((s) => s.at);
		expect(at).toHaveLength(4);
		for (let i = 1; i < at.length; i++) {
			expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(RD_ADD_MIN_SPACING_MS);
		}
	});
});

it('spaces paced adds when a background tab resumes past every timer', async () => {
	const requests = accepted
		.slice(0, 4)
		.map(({ hash }) => settle(addHashAsMagnet(TOKEN, hash, false, { paced: true })));
	await vi.advanceTimersByTimeAsync(500);
	// Wake all expired timers together, before running the promise continuations.
	vi.advanceTimersByTime(60_000);
	await vi.advanceTimersByTimeAsync(1_000);
	await vi.advanceTimersByTimeAsync(60_000);
	expect(requests.every((a) => a.done && !a.error)).toBe(true);
	const starts = addsOf(TOKEN).map((a) => a.at);
	expect(starts).toHaveLength(4);
	for (let i = 1; i < starts.length; i++) {
		expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(RD_ADD_MIN_SPACING_MS);
	}
});

it('accounts for waiting behind unrelated reads when spacing actual add requests', async () => {
	const reads = Array.from({ length: 40 }, (_, i) =>
		settle(getTorrentInfo(OTHER_TOKEN, String(i)))
	);
	const requests = accepted
		.slice(0, 3)
		.map(({ hash }) => settle(addHashAsMagnet(TOKEN, hash, false, { paced: true })));
	await vi.advanceTimersByTimeAsync(1_000);
	await vi.advanceTimersByTimeAsync(60_000);
	expect([...reads, ...requests].every((a) => a.done && !a.error)).toBe(true);
	const starts = addsOf(TOKEN).map((a) => a.at);
	expect(starts).toHaveLength(3);
	for (let i = 1; i < starts.length; i++) {
		expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(RD_ADD_MIN_SPACING_MS);
	}
});

it('paces a recorded burst of refusals and still completes accepted replacements', async () => {
	// First 14 addMagnet response statuses in a two-minute proxy sample.
	// The log does not identify individual transfers. Replay the sequence
	// against seven queued adds, each allowed at most one retry.
	answerAdds(
		TOKEN,
		...burst.map((status, i) => (status === 201 ? created(String(i)) : { status, data: '' }))
	);
	const adds = accepted
		.slice(0, 7)
		.map(({ hash }) => settle(addHashAsMagnet(TOKEN, hash, false, { paced: true })));
	await vi.advanceTimersByTimeAsync(15 * 60_000);

	const attempts = addsOf(TOKEN);
	expect(attempts).toHaveLength(burst.length);
	for (let i = 1; i < attempts.length; i++) {
		const gap = attempts[i].at - attempts[i - 1].at;
		expect(gap).toBeGreaterThanOrEqual(burst[i - 1] === 429 ? 30_000 : 4_000);
	}
	expect(adds.every((add) => add.done)).toBe(true);
	expect(adds.map((add) => add.error?.response.status ?? add.value)).toEqual([
		429,
		'3',
		429,
		429,
		429,
		429,
		'13',
	]);
});
