import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const queryRaw = vi.hoisted(() => vi.fn());
vi.mock('@/utils/prisma', () => ({ prisma: { $queryRaw: queryRaw } }));

// As Prisma returns them: COUNT is a bigint, SUM a Decimal, and SUM over no rows null.
const answer = (total: bigint) =>
	queryRaw
		.mockResolvedValueOnce([{ total, tb: '3139166', pm: '799558', ad: '204509', rd: '240350' }])
		.mockResolvedValueOnce([
			{ total: BigInt(175769), tb: '13865', pm: null, ad: BigInt(0), rd: BigInt(0) },
		]);

let setBlocklistForTests: typeof import('@/services/takedown/blocklist').setBlocklistForTests;
let bookCounts: typeof import('./counts').bookCounts;
beforeEach(async () => {
	vi.resetModules();
	vi.useFakeTimers();
	queryRaw.mockReset();
	({ setBlocklistForTests } = await import('@/services/takedown/blocklist'));
	setBlocklistForTests([]);
	({ bookCounts } = await import('./counts'));
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

it('counts once for everyone who asks at the same time, then keeps the answer for an hour', async () => {
	answer(BigInt(4092509));
	const [a, b] = await Promise.all([bookCounts(), bookCounts()]);
	expect(a).toEqual({
		ebook: { total: 4092509, cached: { tb: 3139166, pm: 799558, ad: 204509, rd: 240350 } },
		audio: { total: 175769, cached: { tb: 13865, pm: 0 } },
	});
	expect(b).toBe(a);
	vi.advanceTimersByTime(59 * 60_000);
	await bookCounts();
	expect(queryRaw).toHaveBeenCalledTimes(2);

	// Past the hour the old counts are served while new ones load.
	vi.advanceTimersByTime(2 * 60_000);
	answer(BigInt(5000000));
	expect((await bookCounts())?.ebook.total).toBe(4092509);
	await vi.waitFor(async () => expect((await bookCounts())?.ebook.total).toBe(5000000));
	expect(queryRaw).toHaveBeenCalledTimes(4);
});

it('answers null after a failed first count and tries again a minute later', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	queryRaw.mockRejectedValueOnce(new Error('down'));
	expect(await bookCounts()).toBeNull();
	expect(await bookCounts()).toBeNull();
	expect(queryRaw).toHaveBeenCalledTimes(1);
	vi.advanceTimersByTime(61_000);
	answer(BigInt(1));
	expect((await bookCounts())?.ebook.total).toBe(1);
});

it('leaves torrents taken down out of both counts', async () => {
	setBlocklistForTests(['a'.repeat(40)]);
	answer(BigInt(1));
	await bookCounts();
	for (const [sql] of queryRaw.mock.calls) expect(sql.values).toEqual(['a'.repeat(40)]);
});
