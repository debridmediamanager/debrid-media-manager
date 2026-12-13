import nameRetest from '@/test/fixtures/realdebrid/rd-add-name-retest-2026-10-13.json';
import recordedInfo from '@/test/fixtures/realdebrid/torrent-info-subset-of-cached-downloading-2026-10-22.json';
import libraryList from '@/test/fixtures/realdebrid/torrents-list-testacct123-2026-11-06.json';
import { UserTorrentStatus, type UserTorrent } from '@/torrent/userTorrent';
import { AxiosError, AxiosHeaders } from 'axios';
import toast from 'react-hot-toast';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Library reinsertion replayed against Real-Debrid answers from the recorded
// test accounts. Only the HTTP layer is stubbed: the add, its account holds,
// file selection and deletion all run as they do in the browser.

vi.mock('next/config', () => ({
	default: () => ({
		publicRuntimeConfig: {
			proxy: '',
			authProxy: '',
			realDebridHostname: 'https://app.real-debrid.com',
			realDebridClientId: 'CLIENT_ID',
		},
	}),
}));
vi.mock('@/lib/observability/rdOperationalStats', () => ({ recordRdOperationEvent: vi.fn() }));
vi.mock('react-hot-toast', () => {
	const fn: any = vi.fn();
	fn.success = vi.fn();
	fn.error = vi.fn();
	fn.loading = vi.fn();
	fn.dismiss = vi.fn();
	return { default: fn };
});

import {
	__testing,
	RD_ADD_MIN_SPACING_MS,
	rdAddPauseRemainingMs,
	resetRdThrottleTracking,
} from '@/services/realDebrid';
import { handleReinsertTorrentinRd } from './addMagnet';
import { runConcurrentFunctions } from './batch';
import { isRdBlockedName } from './deInfringe';
import { RD_ADD_PAUSE_MS, RdAddPausedError, RdNameRefusedError } from './rdAddPause';

const TOKEN = 'rd-token-of-the-test-account';

const row = (
	{ hash, filename }: { hash: string; filename: string },
	index: number
): UserTorrent => ({
	id: `rd:OLD${index}`,
	hash,
	filename,
	title: filename,
	bytes: recordedInfo.bytes,
	progress: 100,
	status: UserTorrentStatus.finished,
	serviceStatus: 'downloaded',
	added: new Date(libraryList.torrents.length - index),
	mediaType: 'movie',
	links: [],
	selectedFiles: [],
	seeders: 0,
	speed: 0,
});

const cleanRows = libraryList.torrents
	.filter((t) => t.status === 'downloaded' && !isRdBlockedName(t.filename))
	.slice(0, 4)
	.map(row);

const blockedRelease = nameRetest.adds.find(
	(a) => a.pass === 1 && a.status === 451 && isRdBlockedName(a.title)
)!;

const refusal = () =>
	new AxiosError('Request failed with status code 451', 'ERR_BAD_REQUEST', undefined, undefined, {
		status: nameRetest.refusal.status,
		statusText: '',
		data: nameRetest.refusal.body,
		headers: {},
		config: { headers: new AxiosHeaders() },
	});

const serverError = () =>
	new AxiosError(
		'Request failed with status code 503',
		'ERR_BAD_RESPONSE',
		undefined,
		undefined,
		{
			status: 503,
			statusText: '',
			data: { error: 'service_unavailable' },
			headers: {},
			config: { headers: new AxiosHeaders() },
		}
	);

/** Every add, selection and deletion the code sent RD, in order. */
let adds: { hash: string; at: number }[];
let deleted: string[];
let addAnswer: () => 'created' | 'refused';
let originalSelected: boolean;
let selectionFails: boolean;
let deleteFails: (id: string) => boolean;

const realAxios = __testing.realDebridAxios as any;

const info = (id: string) => ({
	...recordedInfo,
	id,
	status: 'downloaded',
	progress: 100,
	files: recordedInfo.files.map((f) => ({
		...f,
		selected: id.startsWith('OLD') && originalSelected ? f.selected : 0,
	})),
});

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.parse('2026-11-06T12:00:00Z'));
	vi.clearAllMocks();
	resetRdThrottleTracking();
	adds = [];
	deleted = [];
	addAnswer = () => 'created';
	originalSelected = true;
	selectionFails = false;
	deleteFails = () => false;
	realAxios.post = vi.fn(async (url: string, body: string) => {
		if (url.endsWith('/torrents/addMagnet')) {
			const hash = /btih%3A([0-9a-f]{40})/i.exec(body)![1].toLowerCase();
			adds.push({ hash, at: Date.now() });
			if (addAnswer() === 'refused') throw refusal();
			return { status: 201, data: { id: `NEW${adds.length}` } };
		}
		if (url.includes('/torrents/selectFiles/') && selectionFails) throw serverError();
		return { status: 204, data: {} };
	});
	realAxios.get = vi.fn(async (url: string) => ({
		status: 200,
		data: info(url.split('/').pop()!),
	}));
	realAxios.delete = vi.fn(async (url: string) => {
		const id = url.split('/').pop()!;
		if (deleteFails(id)) throw serverError();
		deleted.push(id);
		return { status: 204, data: {} };
	});
});

afterEach(() => {
	vi.useRealTimers();
});

/** Runs to the end, letting fake time pass for every hold and gap. */
async function drive<T>(run: () => Promise<T>) {
	const started = Date.now();
	let outcome: { value?: T; error?: any } = {};
	let settledAt = -1;
	const done = run().then(
		(value) => {
			outcome = { value };
		},
		(error) => {
			outcome = { error };
		}
	);
	void done.finally(() => {
		settledAt = Date.now();
	});
	await vi.advanceTimersByTimeAsync(60 * 60_000);
	await done;
	return { ...outcome, tookMs: settledAt - started };
}

describe('Reinsert List on Real-Debrid', () => {
	it('spaces the adds of four reinsertions started together', async () => {
		expect(cleanRows).toHaveLength(4);

		const { value } = await drive(() =>
			runConcurrentFunctions(
				cleanRows.map(
					(t) => () =>
						handleReinsertTorrentinRd(TOKEN, t, true, undefined, { bulk: true })
				),
				4,
				0
			)
		);

		const [results, errors] = value!;
		expect(errors).toEqual([]);
		expect(results).toHaveLength(4);
		expect(adds.map((a) => a.hash).sort()).toEqual(cleanRows.map((t) => t.hash).sort());
		for (let i = 1; i < adds.length; i++) {
			expect(adds[i].at - adds[i - 1].at).toBeGreaterThanOrEqual(RD_ADD_MIN_SPACING_MS);
		}
		expect(deleted.filter((id) => id.startsWith('OLD')).sort()).toEqual(
			cleanRows.map((t) => t.id.slice(3)).sort()
		);
	});

	it('tries a refused add once more after the hold, keeps the original and moves on', async () => {
		addAnswer = () => 'refused';

		const result = await drive(() =>
			handleReinsertTorrentinRd(TOKEN, cleanRows[0], true, undefined, { bulk: true })
		);

		expect(result.error).toBeInstanceOf(RdAddPausedError);
		expect(adds).toHaveLength(2);
		expect(adds[1].at - adds[0].at).toBeGreaterThanOrEqual(RD_ADD_PAUSE_MS);
		expect(result.tookMs).toBeLessThan(3 * RD_ADD_PAUSE_MS);
		expect(deleted).toEqual([]);
	});

	it('does not hold the account for a release RD refuses by name', async () => {
		addAnswer = () => 'refused';
		const t = { ...cleanRows[0], hash: blockedRelease.hash, filename: blockedRelease.title };

		const result = await drive(() =>
			handleReinsertTorrentinRd(TOKEN, t, true, undefined, { bulk: true })
		);

		expect(result.error).toBeInstanceOf(RdNameRefusedError);
		expect(adds).toHaveLength(1);
		expect(rdAddPauseRemainingMs(TOKEN)).toBe(0);
		expect(deleted).toEqual([]);
	});
});

describe('Reinserting one Real-Debrid torrent', () => {
	it('still waits through the longer holds a user watching it is owed', async () => {
		addAnswer = () => 'refused';

		const result = await drive(() => handleReinsertTorrentinRd(TOKEN, cleanRows[0], true));

		expect(result.error).toBeInstanceOf(RdAddPausedError);
		expect(adds).toHaveLength(4);
		expect(deleted).toEqual([]);
	});

	it('keeps the original when the replacement files cannot be selected', async () => {
		originalSelected = false;
		selectionFails = true;

		const result = await drive(() => handleReinsertTorrentinRd(TOKEN, cleanRows[0], true));

		expect(result.error).toBeDefined();
		expect(adds).toHaveLength(1);
		expect(deleted).not.toContain(cleanRows[0].id.slice(3));
		expect(deleted).toEqual(['NEW1']);
		expect(toast.success).not.toHaveBeenCalled();
	});

	it('reports a failure when the original could not be removed', async () => {
		deleteFails = (id) => id.startsWith('OLD');

		const result = await drive(() => handleReinsertTorrentinRd(TOKEN, cleanRows[0], true));

		expect(result.error).toBeDefined();
		expect(adds).toHaveLength(1);
		expect(deleted).toEqual([]);
		expect(toast.success).not.toHaveBeenCalledWith(
			expect.stringContaining('Torrent reinserted'),
			expect.anything()
		);
	});
});
