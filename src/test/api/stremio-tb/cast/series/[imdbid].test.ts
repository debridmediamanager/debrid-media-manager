import handler from '@/pages/api/stremio-tb/cast/series/[imdbid]';
import { repository } from '@/services/repository';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { getTorBoxStreamUrlKeepTorrent, readyTorBoxTorrent } from '@/utils/getTorBoxStreamUrl';
import { generateTorBoxUserId } from '@/utils/torboxCastApiHelpers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/utils/getTorBoxStreamUrl');
vi.mock('@/utils/torboxCastApiHelpers');

const mockRepository = vi.mocked(repository);
const mockStreamUrl = vi.mocked(getTorBoxStreamUrlKeepTorrent);

describe('/api/stremio-tb/cast/series/[imdbid]', () => {
	let res: ReturnType<typeof createMockResponse>;

	beforeEach(() => {
		vi.clearAllMocks();
		res = createMockResponse();
		vi.mocked(generateTorBoxUserId).mockResolvedValue('user1');
		mockRepository.saveTorBoxCast = vi.fn().mockResolvedValue(undefined);
	});

	it('saves an episode under its own season:episode key', async () => {
		mockStreamUrl.mockResolvedValue([
			'https://tb/dl',
			1,
			2,
			700,
			42,
			7,
			'Show.S01E02.mkv',
		] as any);

		const req = createMockRequest({
			query: { imdbid: 'tt999', apiKey: 'key', hash: 'hash', fileIds: '7' },
		});
		await handler(req, res);

		expect(mockRepository.saveTorBoxCast).toHaveBeenCalledWith(
			'tt999:1:2',
			'user1',
			'hash',
			'Show.S01E02.mkv',
			'https://tb/dl',
			700,
			42,
			7
		);
		expect((res._getData() as any).errorEpisodes).toEqual([]);
	});

	// The bare imdb id is the *movie* key and TorBoxCast is unique on
	// (imdbId, userId, hash), so an episode written there overwrites whatever
	// this torrent already cast - one file at a time, leaving a single row.
	it('records an error instead of writing an unparsed episode to the bare id', async () => {
		mockStreamUrl.mockResolvedValue([
			'https://tb/dl',
			-1,
			-1,
			700,
			42,
			7,
			'Unnamed.mkv',
		] as any);

		const req = createMockRequest({
			query: { imdbid: 'tt999', apiKey: 'key', hash: 'hash', fileIds: '7' },
		});
		await handler(req, res);

		expect(mockRepository.saveTorBoxCast).not.toHaveBeenCalled();
		const payload = res._getData() as any;
		expect(payload.status).toBe('partial');
		expect(payload.errorEpisodes).toEqual(['File 7 (no episode number in filename)']);
	});

	// a season was cast file by file, each checking, listing and waiting for the same torrent
	// again: 8 s at the median, up to a minute
	it('looks the torrent up once and saves the files in the order asked', async () => {
		const torrent = Promise.resolve({ id: 42 } as any);
		vi.mocked(readyTorBoxTorrent).mockReturnValue(torrent);
		let running = 0;
		let most = 0;
		mockStreamUrl.mockImplementation(async (_key, _hash, fileId) => {
			most = Math.max(most, ++running);
			await new Promise((resolve) => setTimeout(resolve, fileId === 1 ? 20 : 1));
			running--;
			return [`https://tb/${fileId}`, 1, fileId, 700, 42, fileId, `S01E0${fileId}.mkv`];
		});

		const req = createMockRequest({
			query: {
				imdbid: 'tt999',
				apiKey: 'key',
				hash: 'hash',
				fileIds: ['1', '2', '3', 'x', '5'],
			},
		});
		await handler(req, res);

		expect(readyTorBoxTorrent).toHaveBeenCalledTimes(1);
		expect(mockStreamUrl).toHaveBeenCalledWith('key', 'hash', 2, 'series', torrent);
		expect(most).toBeGreaterThan(1);
		expect(
			vi.mocked(mockRepository.saveTorBoxCast).mock.calls.map(([castKey]) => castKey)
		).toEqual(['tt999:1:1', 'tt999:1:2', 'tt999:1:3', 'tt999:1:5']);
		expect((res._getData() as any).errorEpisodes).toEqual(['Invalid fileId: x']);
	});

	it('asks for the torrent once more when the first lookup fails', async () => {
		const found = { id: 42 } as any;
		vi.mocked(readyTorBoxTorrent)
			.mockReset()
			.mockRejectedValueOnce(new Error('502'))
			.mockResolvedValue(found);
		mockStreamUrl.mockImplementation(async (_key, _hash, fileId, _type, torrent) => {
			expect(await torrent).toBe(found);
			return [`https://tb/${fileId}`, 1, fileId, 700, 42, fileId, `S01E0${fileId}.mkv`];
		});
		const query = { imdbid: 'tt999', apiKey: 'key', hash: 'hash', fileIds: ['1', '2'] };
		await handler(createMockRequest({ query }), res);
		expect(readyTorBoxTorrent).toHaveBeenCalledTimes(2);
		expect((res._getData() as any).errorEpisodes).toEqual([]);
	});

	it('keeps a long pack under the 80 links a minute DMM allows itself', async () => {
		vi.useFakeTimers();
		try {
			vi.mocked(readyTorBoxTorrent).mockResolvedValue({ id: 42 } as any);
			const asked: number[] = [];
			mockStreamUrl.mockImplementation(async (_key, _hash, fileId) => {
				asked.push(Date.now());
				return [`https://tb/${fileId}`, 1, fileId, 700, 42, fileId, `${fileId}.mkv`];
			});
			const fileIds = Array.from({ length: 120 }, (_, i) => String(i + 1));
			const query = { imdbid: 'tt999', apiKey: 'key', hash: 'hash', fileIds };
			const done = handler(createMockRequest({ query }), res);
			await vi.advanceTimersByTimeAsync(120_000);
			await done;
			expect(asked).toHaveLength(120);
			const inOneMinute = asked.map(
				(from) => asked.filter((at) => at >= from && at < from + 60_000).length
			);
			expect(Math.max(...inOneMinute)).toBeLessThanOrEqual(80);
		} finally {
			vi.useRealTimers();
		}
	});
});
