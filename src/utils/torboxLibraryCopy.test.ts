import { repository as db } from '@/services/repository';
import { getTorrentList, getUsenetList, getWebDownloadList } from '@/services/torbox';
import { fakeRedis } from '@/test/utils/fakeIoredis';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fixture from './fixtures/torbox-held-torrent.json';
import { getTorBoxDMMLibrary, PAGE_SIZE } from './torboxCastCatalogHelper';

// What a member sees while TorBox is slow or refusing, over the Redis all
// replicas share. Each test uses an account of its own.
process.env.REDIS_URL = 'redis://fake';

vi.mock('ioredis', async () => ({
	default: (await import('@/test/utils/fakeIoredis')).FakeIoredis,
}));
vi.mock('@/services/repository', () => ({
	repository: {
		getTorBoxCastProfile: vi.fn(),
		identifyLibraryHashes: vi.fn(async () => new Map()),
	},
}));
vi.mock('@/services/torbox', () => ({
	getTorrentList: vi.fn(),
	getWebDownloadList: vi.fn(),
	getUsenetList: vi.fn(),
}));

// A row TorBox really sent, renumbered.
const held = fixture.tb_mylist_entry_same_hash.body.data[0];
const rows = (...ids: number[]) => ids.map((id) => ({ ...held, id }));
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
const ok = (data: unknown) => ({ success: true, error: null, detail: '', data }) as any;
const never = () => new Promise<never>(() => {});
const refusal = (status: number, error: string) =>
	Object.assign(new Error(`status ${status}`), { response: { status, data: { error } } });

const torrents = vi.mocked(getTorrentList);
const web = vi.mocked(getWebDownloadList);
const usenet = vi.mocked(getUsenetList);

let account = 0;
const connect = (apiKey: string) =>
	vi.mocked(db.getTorBoxCastProfile).mockResolvedValue({ apiKey } as any);

const ids = async (page = 1) => {
	const result = await getTorBoxDMMLibrary('user', page);
	if ('error' in result) throw new Error(result.error);
	return result.data!.metas.map((meta) => meta.id);
};
/** Past the window in which a copy is not refreshed again. */
const later = () => vi.setSystemTime(Date.now() + 60_000);
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
	vi.resetAllMocks();
	vi.mocked(db.identifyLibraryHashes).mockResolvedValue(new Map());
	fakeRedis.reset();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	connect(`account-${++account}`);
	web.mockResolvedValue(ok([]));
	usenet.mockResolvedValue(ok([]));
});
afterEach(() => {
	vi.useRealTimers();
});

it('answers a returning member while TorBox is still thinking', async () => {
	torrents.mockResolvedValue(ok(rows(1, 2)));
	expect(await ids()).toEqual(['dmm-tb:1', 'dmm-tb:2']);

	later();
	torrents.mockImplementation(never);
	web.mockImplementation(never);
	usenet.mockImplementation(never);
	const answer = Promise.race([
		ids(),
		new Promise((resolve) => setTimeout(() => resolve('still waiting for TorBox'), 1000)),
	]);
	await vi.advanceTimersByTimeAsync(1000);
	expect(await answer).toEqual(['dmm-tb:1', 'dmm-tb:2']);
});

it('shows a new download on the load after the one that refreshed', async () => {
	torrents.mockResolvedValue(ok(rows(1)));
	await ids();
	later();
	torrents.mockResolvedValue(ok(rows(2, 1)));
	expect(await ids()).toEqual(['dmm-tb:1']);
	await settle();
	expect(await ids()).toEqual(['dmm-tb:2', 'dmm-tb:1']);
});

it('refreshes once for a burst of loads, and not at all right after a read', async () => {
	torrents.mockResolvedValue(ok(rows(1)));
	await ids();
	await ids();
	await settle();
	expect(torrents).toHaveBeenCalledTimes(1);

	later();
	await Promise.all([ids(), ids(), ids(2)]);
	await settle();
	expect(torrents).toHaveBeenCalledTimes(2);
});

it('serves the next pages from the same copy', async () => {
	torrents.mockResolvedValue(ok(rows(...range(1, 30))));
	await ids();
	expect(await ids(2)).toEqual(range(13, PAGE_SIZE).map((id) => `dmm-tb:${id}`));
	expect(await ids(3)).toHaveLength(6);
	expect(await ids(4)).toEqual([]);
	expect(torrents).toHaveBeenCalledTimes(1);
});

it('reads on past the end of a copy that stopped short of the account', async () => {
	torrents.mockImplementation(async (_key, params) =>
		ok(params?.offset ? rows(5000, 5001) : rows(...range(1, 1000)))
	);
	await ids();
	expect(torrents).toHaveBeenCalledTimes(1);

	// 1,000 / 12 = 83 pages and 4 entries over.
	expect(await ids(84)).toEqual([...range(997, 4), 5000, 5001].map((id) => `dmm-tb:${id}`));
	expect(torrents).toHaveBeenCalledTimes(3);
});

it.each([
	['a lapsed plan', 403, 'PLAN_RESTRICTED_FEATURE'],
	['a revoked key', 403, 'BAD_TOKEN'],
])('stops serving the copy after %s, so the member is told', async (_name, status, code) => {
	torrents.mockResolvedValue(ok(rows(1)));
	await ids();
	later();
	torrents.mockRejectedValue(refusal(status, code));
	await ids();
	await settle();
	await expect(ids()).rejects.toMatchObject({ response: { data: { error: code } } });
});

it.each([
	['an outage', () => torrents.mockRejectedValue(refusal(502, 'bad gateway'))],
	['an unsuccessful answer', () => torrents.mockResolvedValue({ success: false } as any)],
])('keeps the copy through %s', async (_name, breakTorBox) => {
	torrents.mockResolvedValue(ok(rows(1)));
	await ids();
	later();
	breakTorBox();
	await ids();
	await settle();
	expect(await ids()).toEqual(['dmm-tb:1']);
});

it('keeps the web downloads it knew when only their list fails', async () => {
	torrents.mockResolvedValue(ok(rows(1)));
	web.mockResolvedValue(ok(rows(7)));
	await ids();
	later();
	torrents.mockResolvedValue(ok(rows(2, 1)));
	web.mockRejectedValue(new Error('timeout'));
	await ids();
	await settle();
	expect(await ids()).toEqual(['dmm-tb:w7', 'dmm-tb:2', 'dmm-tb:1']);
});

it('never shows one account the library of another, nor stores its key', async () => {
	torrents.mockResolvedValue(ok(rows(1)));
	await ids();
	connect('another-account');
	torrents.mockResolvedValue(ok(rows(9)));
	expect(await ids()).toEqual(['dmm-tb:9']);
	expect(JSON.stringify([...fakeRedis.values])).not.toContain('another-account');
});

it('drops usenet downloads once the plan no longer has usenet', async () => {
	torrents.mockResolvedValue(ok(rows(1)));
	usenet.mockResolvedValue(ok(rows(7)));
	expect(await ids()).toEqual(['dmm-tb:u7', 'dmm-tb:1']);
	later();
	usenet.mockRejectedValue(refusal(403, 'PLAN_RESTRICTED_FEATURE'));
	await ids();
	await settle();
	expect(await ids()).toEqual(['dmm-tb:1']);
});

it('tells the member on page one after a deeper page met the refusal', async () => {
	torrents.mockResolvedValue(ok(rows(...range(1, 1000))));
	await ids();
	torrents.mockRejectedValue(refusal(403, 'PLAN_RESTRICTED_FEATURE'));
	await expect(ids(84)).rejects.toThrow();
	await expect(ids()).rejects.toThrow();
});

it.each([
	['a refusal', () => torrents.mockRejectedValue(refusal(403, 'BAD_TOKEN')), null],
	['a newer list', () => torrents.mockResolvedValue(ok(rows(3, 1))), ['dmm-tb:3', 'dmm-tb:1']],
])('lets %s stand when an older, slower refresh ends after it', async (_name, answer, shown) => {
	torrents.mockResolvedValue(ok(rows(1)));
	await ids();
	later();
	let finishSlow = (_: unknown) => {};
	torrents.mockImplementationOnce(() => new Promise<any>((resolve) => (finishSlow = resolve)));
	await ids();
	await settle();
	later();
	answer();
	await ids();
	await settle();
	finishSlow(ok(rows(2, 1)));
	await settle();
	if (shown) expect(await ids()).toEqual(shown);
	else await expect(ids()).rejects.toThrow();
});

it.each([
	['are out', () => torrents.mockRejectedValueOnce(refusal(502, 'bad gateway'))],
	['are refused', () => torrents.mockResolvedValueOnce({ success: false } as any)],
])(
	'shows a page of web downloads to a new member while torrents %s',
	async (_name, breakTorBox) => {
		web.mockResolvedValue(ok(rows(...range(1, PAGE_SIZE))));
		breakTorBox();
		expect(await ids()).toHaveLength(PAGE_SIZE);
		torrents.mockResolvedValue(ok(rows(99)));
		expect(await ids(2)).toEqual(['dmm-tb:99']);
	}
);

it('does not keep a failed first read', async () => {
	torrents.mockResolvedValueOnce({ success: false } as any);
	expect(await getTorBoxDMMLibrary('user', 1)).toMatchObject({ status: 500 });
	torrents.mockResolvedValue(ok(rows(1)));
	expect(await ids()).toEqual(['dmm-tb:1']);
});

it('still answers with Redis down', async () => {
	fakeRedis.down = true;
	torrents.mockResolvedValue(ok(rows(1)));
	expect(await ids()).toEqual(['dmm-tb:1']);
	expect(await ids()).toEqual(['dmm-tb:1']);
});
