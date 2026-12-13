import { repository } from '@/services/repository';
import { fakeRedis } from '@/test/utils/fakeIoredis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLLED_FLUSH_SECONDS, touchWantedPolled, wantedPolled } from './wantedPolled';

vi.mock('ioredis', async () => ({
	default: (await import('@/test/utils/fakeIoredis')).FakeIoredis,
}));
vi.mock('@/services/repository', () => ({
	repository: { saveWantedPolled: vi.fn(), wantedPolledRecord: vi.fn() },
}));
vi.stubEnv('REDIS_URL', 'redis://fake:6379');

const db = vi.mocked(repository);

// 2026-12-13: every zurg poll stamped lastPolledAt on each row of the list, 684k of
// the ~700k row events in a 1 GB binlog, 55 GB of binlog a day, and dmm's disk
// reached 89%. A read now goes to Redis, and to MySQL once an hour per sponsor.
describe('wanted-list reads', () => {
	beforeEach(() => {
		fakeRedis.reset();
		vi.mocked(db.saveWantedPolled).mockReset();
		vi.mocked(db.wantedPolledRecord).mockReset();
	});
	afterEach(() => vi.useRealTimers());

	it('writes MySQL once however often the list is read in the hour', async () => {
		for (let i = 0; i < 60; i++) await touchWantedPolled('YLG0', ['nzb', 'torrent']);
		expect(db.saveWantedPolled).toHaveBeenCalledTimes(1);
		expect(db.saveWantedPolled).toHaveBeenCalledWith('YLG0', {
			at: expect.any(String),
			takes: ['nzb', 'torrent'],
		});
	});

	it('answers the latest read from Redis without asking MySQL', async () => {
		await touchWantedPolled('YLG0', ['nzb']);
		await touchWantedPolled('YLG0', ['nzb']);
		const stored = JSON.parse(fakeRedis.values.get('wanted:polled:v1:YLG0')!.value);
		await expect(wantedPolled('YLG0')).resolves.toEqual({
			at: new Date(stored.at),
			takes: ['nzb'],
		});
		expect(db.wantedPolledRecord).not.toHaveBeenCalled();
	});

	it('writes MySQL at once when what the zurg takes changes', async () => {
		await touchWantedPolled('YLG0', ['torrent']);
		await touchWantedPolled('YLG0', ['torrent']);
		await touchWantedPolled('YLG0', ['nzb', 'torrent']);
		expect(db.saveWantedPolled).toHaveBeenCalledTimes(2);
		expect(vi.mocked(db.saveWantedPolled).mock.calls[1][1].takes).toEqual(['nzb', 'torrent']);
	});

	it('writes MySQL again once the hour is up', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		await touchWantedPolled('YLG0');
		vi.setSystemTime(Date.now() + (POLLED_FLUSH_SECONDS - 1) * 1000);
		await touchWantedPolled('YLG0');
		expect(db.saveWantedPolled).toHaveBeenCalledTimes(1);
		vi.setSystemTime(Date.now() + 2000);
		await touchWantedPolled('YLG0');
		expect(db.saveWantedPolled).toHaveBeenCalledTimes(2);
	});

	// allkeys-lru on dmm-01's Redis can evict a read; MySQL still has it.
	it('falls back to MySQL when Redis has no read', async () => {
		const record = { at: new Date('2026-12-13T14:00:00.000Z'), takes: ['torrent' as const] };
		vi.mocked(db.wantedPolledRecord).mockResolvedValue(record);
		await expect(wantedPolled('J6VN')).resolves.toEqual(record);
	});

	it('still records reads in memory while Redis is down', async () => {
		fakeRedis.down = true;
		await touchWantedPolled('JLK9', ['torrent']);
		await touchWantedPolled('JLK9', ['torrent']);
		expect(db.saveWantedPolled).toHaveBeenCalledTimes(1);
		await expect(wantedPolled('JLK9')).resolves.toMatchObject({ takes: ['torrent'] });
	});
});
