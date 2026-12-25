import listings from '@/test/fixtures/programFiles/torbox-listings-2026-12-25.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakeReleaseService } from './database/fakeRelease';
import {
	MALWARE_NOTE,
	MAX_LAG_MS,
	reviewMalwareReports,
	suspects,
	sweepFakeReleases,
} from './fakeReleases';
import { resetBlocklistForTests, setBlocklistForTests } from './takedown/blocklist';

const mocks = vi.hoisted(() => ({
	settings: {} as Record<string, string | null>,
	approve: vi.fn(async () => 1),
}));
vi.mock('./siteSettings', () => ({
	getSiteSetting: async (key: string) => mocks.settings[key] ?? null,
}));
vi.mock('./repository', () => ({ repository: { approveUndecidedReports: mocks.approve } }));
vi.mock('./database/client', () => ({ DatabaseClient: class {} }));

const files: Record<string, { path: string; bytes: number }[]> = {
	...listings.fakes,
	...listings.real,
};
const fakes = Object.keys(listings.fakes);
const now = new Date('2026-12-25T12:00:00Z');
const page = (key: string, minutesAgo: number) => ({
	key,
	at: new Date(now.getTime() - minutesAgo * 60_000),
});
const rows = (hashes: string[]) =>
	hashes.map((hash) => ({ hash, title: 'Film 2026 1080p WEB', fileSize: 1200 }));

function fakeDb(pages: Record<string, unknown[]>, cursor: ReturnType<typeof page> | null = null) {
	return {
		getCursor: vi.fn(async () => cursor),
		getChangedPages: vi.fn(async () => Object.keys(pages).map((key, i) => page(key, 60 - i))),
		getPageRows: vi.fn(async (key: string) => pages[key]),
		setCursor: vi.fn(async (_cursor: unknown) => {}),
		block: vi.fn(async (hashes: string[]) => hashes.length),
	};
}
const asDb = (db: ReturnType<typeof fakeDb>) => db as unknown as FakeReleaseService;
const locks = { acquireLock: vi.fn(async () => true), releaseLock: vi.fn(async () => {}) };

const asked: string[][] = [];
function torBox(status = 200) {
	const fetchMock = vi.fn(async (url: string) => {
		const hashes = new URL(url).searchParams.get('hash')!.split(',');
		asked.push(hashes);
		const data = hashes
			.filter((h) => files[h])
			.map((hash) => ({
				hash,
				files: files[hash].map((f) => ({ name: f.path, size: f.bytes })),
			}));
		return new Response(JSON.stringify({ success: true, data }), { status });
	});
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

beforeEach(() => {
	mocks.settings = { inspectTorBoxKey: 'tb' };
	mocks.approve.mockClear();
	locks.acquireLock.mockClear();
	locks.releaseLock.mockClear();
	asked.length = 0;
	setBlocklistForTests([]);
});
afterEach(() => {
	vi.unstubAllGlobals();
	resetBlocklistForTests();
});

describe('suspects', () => {
	it('takes recent films and single episodes no larger than a fake', () => {
		const h = (n: number) => String(n).padStart(40, '0');
		const film = [
			{ hash: h(1), title: 'Clayface.2026.1080p.WEB', fileSize: 1000 },
			{ hash: h(2), title: 'The.Matrix.1999.1080p', fileSize: 1000 },
			{ hash: h(3), title: 'Clayface.2026.2160p.REMUX', fileSize: 60000 },
			{ hash: 'nope', title: 'Clayface.2026', fileSize: 1 },
			null,
		];
		expect(suspects('movie:tt1', film, now)).toEqual([h(1)]);
		const season = [
			{ hash: h(4), title: 'Scrubs 2026 S02E08 1080p', fileSize: 900 },
			{ hash: h(5), title: 'Scrubs 2026 S02 COMPLETE', fileSize: 900 },
		];
		expect(suspects('tv:tt1:2', season, now)).toEqual([h(4)]);
	});
});

describe('sweepFakeReleases', () => {
	it('blocks the recorded fakes, and only those', async () => {
		torBox();
		const db = fakeDb({ 'movie:tt1': rows(Object.keys(files)) });
		const result = await sweepFakeReleases(asDb(db), locks, now);
		expect(result).toMatchObject({ status: 'done', blocked: fakes.length });
		expect(db.block.mock.calls.flatMap(([h]) => h).sort()).toEqual([...fakes].sort());
		expect(db.setCursor).toHaveBeenCalledWith(page('movie:tt1', 60));
		expect(locks.releaseLock).toHaveBeenCalled();
	});

	it('does not ask about what is blocked already', async () => {
		torBox();
		setBlocklistForTests(fakes);
		await sweepFakeReleases(asDb(fakeDb({ 'movie:tt1': rows(fakes) })), locks, now);
		expect(asked).toEqual([]);
	});

	it('reads the same pages again after TorBox fails', async () => {
		torBox(500);
		const db = fakeDb({ 'movie:tt1': rows(fakes) });
		expect(await sweepFakeReleases(asDb(db), locks, now)).toMatchObject({
			complete: false,
			checked: 0,
		});
		expect(db.setCursor).not.toHaveBeenCalled();
		expect(locks.releaseLock).toHaveBeenCalled();
	});

	it('keeps what it finished before TorBox refused', async () => {
		const answer = torBox();
		const filler = rows(
			Array.from({ length: 600 }, (_, i) => i.toString(16).padStart(40, 'b'))
		);
		const db = fakeDb({
			'movie:tt1': [...rows(fakes), ...filler],
			'movie:tt2': rows(['c'.repeat(40)]),
		});
		const reply = answer.getMockImplementation()!;
		answer.mockImplementation(async (url) =>
			url.includes('c'.repeat(40)) ? new Response('', { status: 429 }) : reply(url)
		);
		expect(await sweepFakeReleases(asDb(db), locks, now)).toMatchObject({
			pages: 1,
			blocked: fakes.length,
			complete: false,
		});
		expect(db.setCursor.mock.calls).toEqual([[page('movie:tt1', 60)]]);
	});

	it('stops at the tick budget and carries on from there', async () => {
		torBox();
		const many = (from: number) =>
			rows(Array.from({ length: 3000 }, (_, i) => (from + i).toString(16).padStart(40, 'a')));
		const db = fakeDb({
			'movie:tt1': many(0),
			'movie:tt2': many(5000),
			'movie:tt3': many(9000),
		});
		await sweepFakeReleases(asDb(db), locks, now);
		expect(asked.every((batch) => batch.length <= 100)).toBe(true);
		expect(db.setCursor).toHaveBeenLastCalledWith(page('movie:tt2', 59));
	});

	it('jumps ahead when it has fallen behind', async () => {
		torBox();
		const db = fakeDb({}, page('movie:tt9', 3 * 24 * 60));
		await sweepFakeReleases(asDb(db), locks, now);
		const [after] = db.getChangedPages.mock.calls[0] as unknown as [{ at: Date }];
		expect(after.at.getTime()).toBe(now.getTime() - MAX_LAG_MS);
		expect(db.setCursor).not.toHaveBeenCalled();
	});

	it('does nothing without a key or while another replica sweeps', async () => {
		const fetchMock = torBox();
		mocks.settings = {};
		expect(await sweepFakeReleases(asDb(fakeDb({})), locks, now)).toMatchObject({
			status: 'skipped',
		});
		mocks.settings = { inspectTorBoxKey: 'tb' };
		locks.acquireLock.mockResolvedValueOnce(false);
		expect(await sweepFakeReleases(asDb(fakeDb({})), locks, now)).toMatchObject({
			status: 'skipped',
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('reviewMalwareReports', () => {
	it('blocks a reported fake and leaves a real release for an admin', async () => {
		torBox();
		const db = fakeDb({});
		const real = Object.keys(listings.real);
		expect(await reviewMalwareReports('tt1', [fakes[0], ...real], asDb(db))).toEqual([
			fakes[0],
		]);
		expect(db.block).toHaveBeenCalledWith([fakes[0]]);
		expect(mocks.approve).toHaveBeenCalledWith(
			[{ imdbId: 'tt1', hash: fakes[0] }],
			MALWARE_NOTE
		);
	});

	it('never asks Real-Debrid, whose list costs an add', async () => {
		const fetchMock = torBox();
		mocks.settings.inspectRealDebridKey = 'rd';
		await reviewMalwareReports('tt1', ['f'.repeat(40)], asDb(fakeDb({})));
		expect(fetchMock.mock.calls.every(([url]) => !url.includes('real-debrid'))).toBe(true);
	});
});
