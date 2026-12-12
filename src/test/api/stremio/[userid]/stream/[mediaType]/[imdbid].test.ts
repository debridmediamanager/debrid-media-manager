import { languageEmojis } from '@/components/showInfo/languages';
import handler from '@/pages/api/stremio/[userid]/stream/[mediaType]/[imdbid]';
import { recordCastUse } from '@/services/castTelemetry';
import { repository } from '@/services/repository';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { matrixSnapshotRow } from '@/test/utils/snapshotFixtures';
import { activeCastGrant } from '@/test/utils/sponsor';
import { isLegacyToken } from '@/utils/castApiHelpers';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/castTelemetry');
vi.mock('@/utils/castApiHelpers', () => ({
	isLegacyToken: vi.fn(),
}));

const mockRepository = vi.mocked(repository);
const mockIsLegacyToken = vi.mocked(isLegacyToken);

describe('/api/stremio/[userid]/stream/[mediaType]/[imdbid]', () => {
	const originalOrigin = process.env.DMM_ORIGIN;

	beforeEach(() => {
		process.env.DMM_ORIGIN = 'https://dmm.test';
		vi.clearAllMocks();
		mockRepository.getCastProfile = vi.fn();
		mockRepository.getCastURLs = vi.fn();
		mockRepository.getUserCastStreams = vi.fn();
		mockRepository.getOtherStreams = vi.fn();
		mockRepository.getSnapshotsByHashes = vi.fn();
		mockIsLegacyToken.mockReturnValue(false);
	});

	afterAll(() => {
		process.env.DMM_ORIGIN = originalOrigin;
	});

	it('validates query parameters', async () => {
		const req = createMockRequest({ query: { userid: 'user', mediaType: 'movie' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith({
			status: 'error',
			errorMessage: 'Invalid "userid", "imdbid" or "mediaType" query parameter',
		});
	});

	it('sets CORS headers on all responses', async () => {
		const testCases = [
			{
				name: 'invalid params',
				query: { userid: 'user', mediaType: 'movie' },
			},
			{
				name: 'OPTIONS',
				method: 'OPTIONS',
				query: { userid: 'user', mediaType: 'movie', imdbid: 'tt123' },
			},
			{
				name: 'legacy token',
				setup: () => mockIsLegacyToken.mockReturnValue(true),
				query: { userid: 'short', mediaType: 'movie', imdbid: 'tt123' },
			},
			{
				name: 'missing profile',
				setup: () => mockRepository.getCastProfile.mockResolvedValue(null),
				query: { userid: 'user', mediaType: 'movie', imdbid: 'tt123' },
			},
		];

		for (const testCase of testCases) {
			vi.clearAllMocks();
			mockIsLegacyToken.mockReturnValue(false);
			mockRepository.getCastProfile = vi.fn();
			mockRepository.getCastURLs = vi.fn();

			testCase.setup?.();

			const req = createMockRequest({
				query: testCase.query,
				method: testCase.method || 'GET',
			});
			const res = createMockResponse();

			await handler(req, res);

			expect(res.setHeader).toHaveBeenCalledWith('access-control-allow-origin', '*');
		}
	});

	it('supports OPTIONS preflight', async () => {
		const req = createMockRequest({
			method: 'OPTIONS',
			query: { userid: 'user', mediaType: 'movie', imdbid: 'tt123' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('prompts update when legacy tokens are used', async () => {
		mockIsLegacyToken.mockReturnValue(true);
		const req = createMockRequest({
			query: { userid: 'short', mediaType: 'movie', imdbid: 'tt123' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith(
			expect.objectContaining({
				streams: expect.arrayContaining([
					expect.objectContaining({
						name: '⚠️ Update Required',
					}),
				]),
			})
		);
	});

	it('answers a missing profile with one stream that opens the setup page', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue(null);
		const req = createMockRequest({
			query: { userid: 'user123', mediaType: 'movie', imdbid: 'tt123' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect((res._getData() as any).streams).toEqual([
			expect.objectContaining({ externalUrl: expect.stringMatching(/\/stremio$/) }),
		]);
	});

	it('counts the install with the client it was used from', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue({ otherStreamsLimit: 5 });
		mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
		mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);
		mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([]);
		const req = createMockRequest({
			query: { userid: 'user123', mediaType: 'movie', imdbid: 'tt123.json' },
			headers: { 'user-agent': 'DMM-Kodi/1.1.2' },
		});

		await handler(req, createMockResponse());

		expect(recordCastUse).toHaveBeenCalledWith('rd', 'user123', 'DMM-Kodi/1.1.2');
	});

	it('counts no install for a cast id without a profile', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue(null);
		const req = createMockRequest({
			query: { userid: 'user123', mediaType: 'movie', imdbid: 'tt123' },
		});

		await handler(req, createMockResponse());

		expect(recordCastUse).not.toHaveBeenCalled();
	});

	it('serves cast streams for shows', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue({
			clientId: 'id',
			clientSecret: 'secret',
			refreshToken: 'refresh',
			movieMaxSize: 10,
			episodeMaxSize: 3,
			otherStreamsLimit: 5,
		});
		mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/My%20Show%20S01E01.mkv',
				link: 'https://real-debrid.com/d/ABCDEFGHIJKLMNOP',
				size: 2048,
				filename: 'My Show S01E01.mkv',
				hash: 'abc123',
			},
		]);
		mockRepository.getOtherStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/Other.mkv',
				link: 'https://real-debrid.com/d/QRSTUVWXYZ123456',
				size: 512,
				filename: 'Other.mkv',
				hash: 'def456',
			},
		]);
		mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([]);

		const req = createMockRequest({
			query: {
				userid: 'user123',
				mediaType: 'show',
				imdbid: 'tt7654321:2:3.json',
			},
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		const payload = (res.json as Mock).mock.calls[0][0] as {
			streams: Array<{ name: string; title: string; url?: string; externalUrl?: string }>;
		};
		expect(payload.streams).toHaveLength(3);
		const userStream = payload.streams.find((s) => s.title.includes('🎬 DMM Cast RD (Yours)'));
		expect(userStream).toBeDefined();
		expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
			'tt7654321:2:3',
			'user123',
			5,
			3,
			undefined
		);
	});

	it('sends a probed release’s audio languages as behaviorHints.audioLanguages', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue({
			clientId: 'id',
			clientSecret: 'secret',
			refreshToken: 'refresh',
			movieMaxSize: 10,
			episodeMaxSize: 3,
			otherStreamsLimit: 5,
		});
		mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/Matrix.mkv',
				link: 'https://real-debrid.com/d/ABCDEFGHIJKLMNOP',
				size: 20480,
				filename: 'Matrix.mkv',
				hash: matrixSnapshotRow.hash,
			},
		]);
		mockRepository.getOtherStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/Other.mkv',
				link: 'https://real-debrid.com/d/QRSTUVWXYZ123456',
				size: 512,
				filename: 'Other.mkv',
				hash: 'def456',
			},
		]);
		mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([matrixSnapshotRow]);
		const res = createMockResponse();

		await handler(
			createMockRequest({
				query: { userid: 'user123', mediaType: 'movie', imdbid: 'tt0133093' },
			}),
			res
		);

		// What the client receives: JSON leaves the key out where no language is known.
		const { streams } = JSON.parse(JSON.stringify(res._getData()));
		const hints = (name: string) =>
			streams.find((s: any) => s.title?.includes(name)).behaviorHints;
		expect(hints('Matrix.mkv').audioLanguages).toEqual(['eng']);
		expect(hints('Other.mkv')).not.toHaveProperty('audioLanguages');
	});

	it('answers a cast lookup failure with a 503, not a 500', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue({
			clientId: 'id',
			clientSecret: 'secret',
			refreshToken: 'refresh',
			movieMaxSize: 10,
			episodeMaxSize: 3,
			otherStreamsLimit: 5,
		});
		mockRepository.getUserCastStreams = vi.fn().mockRejectedValue(new Error('db'));

		const req = createMockRequest({
			query: {
				userid: 'user123',
				mediaType: 'movie',
				imdbid: 'tt7654321',
			},
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.json).toHaveBeenCalledWith({ streams: [], error: 'Temporarily unavailable' });
	});

	it('generates stream names based on resolution, codec and size', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue({
			clientId: 'id',
			clientSecret: 'secret',
			refreshToken: 'refresh',
			movieMaxSize: 10,
			episodeMaxSize: 3,
			otherStreamsLimit: 5,
		});
		mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/Movie.2024.2160p.mkv',
				link: 'https://real-debrid.com/d/ABCDEFGHIJKLMNOP',
				size: 20480,
				filename: 'Movie.2024.2160p.mkv',
				hash: 'abcdef1234567890abcdef1234567890abcdef12',
			},
		]);
		mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);
		mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([
			{
				id: 'abcdef1234567890abcdef1234567890abcdef12:2024-01-01',
				hash: 'abcdef1234567890abcdef1234567890abcdef12',
				addedDate: new Date('2024-01-01'),
				payload: {
					MediaInfo: {
						streams: [
							{
								codec_type: 'video',
								codec_name: 'hevc',
								width: 3840,
								height: 2160,
							},
						],
					},
				},
				createdAt: new Date(),
				updatedAt: new Date(),
			},
		]);

		const req = createMockRequest({
			query: {
				userid: 'user123',
				mediaType: 'movie',
				imdbid: 'tt123456',
			},
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		const payload = (res.json as Mock).mock.calls[0][0] as {
			streams: Array<{ name: string; title: string }>;
		};

		const stream = payload.streams.find((s) => s.title.includes('Movie.2024.2160p.mkv'));
		expect(stream).toBeDefined();
		expect(stream?.name).toBe('4K • HEVC • 20.00 GB');
	});

	it('enriches streams with metadata from snapshots', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue({
			clientId: 'id',
			clientSecret: 'secret',
			refreshToken: 'refresh',
			movieMaxSize: 10,
			episodeMaxSize: 3,
			otherStreamsLimit: 5,
		});
		mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/Movie.2024.2160p.mkv',
				link: 'https://real-debrid.com/d/ABCDEFGHIJKLMNOP',
				size: 20480,
				filename: 'Movie.2024.2160p.mkv',
				hash: 'abcdef1234567890abcdef1234567890abcdef12',
			},
		]);
		mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);
		mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([
			{
				id: 'abcdef1234567890abcdef1234567890abcdef12:2024-01-01',
				hash: 'abcdef1234567890abcdef1234567890abcdef12',
				addedDate: new Date('2024-01-01'),
				payload: {
					MediaInfo: {
						streams: [
							{
								codec_type: 'video',
								codec_name: 'hevc',
								width: 3840,
								height: 2160,
								side_data_list: [{ dv_profile: 5 }],
							},
							{
								codec_type: 'audio',
								codec_name: 'eac3',
								channels: 6,
								tags: { language: 'eng' },
							},
							{
								codec_type: 'audio',
								codec_name: 'aac',
								channels: 2,
								tags: { language: 'jpn' },
							},
						],
					},
				},
				createdAt: new Date(),
				updatedAt: new Date(),
			},
		]);

		const req = createMockRequest({
			query: {
				userid: 'user123',
				mediaType: 'movie',
				imdbid: 'tt123456',
			},
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		const payload = (res.json as Mock).mock.calls[0][0] as {
			streams: Array<{ title: string }>;
		};

		const stream = payload.streams.find((s) => s.title.includes('Movie.2024.2160p.mkv'));
		expect(stream).toBeDefined();
		expect(stream?.title).toContain('DD+');
		expect(stream?.title).toContain(languageEmojis.eng);
		expect(stream?.title).toContain(languageEmojis.jpn);
		expect(stream?.title).toContain('🎬 DMM Cast RD (Yours)');
	});

	it('handles missing snapshots gracefully', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue({
			clientId: 'id',
			clientSecret: 'secret',
			refreshToken: 'refresh',
			movieMaxSize: 10,
			episodeMaxSize: 3,
			otherStreamsLimit: 5,
		});
		mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/Movie.mkv',
				link: 'https://real-debrid.com/d/ABCDEFGHIJKLMNOP',
				size: 2048,
				filename: 'Movie.mkv',
				hash: 'unknownhash1234567890unknownhash12345678',
			},
		]);
		mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);
		mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([]);

		const req = createMockRequest({
			query: {
				userid: 'user123',
				mediaType: 'movie',
				imdbid: 'tt123456',
			},
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		const payload = (res.json as Mock).mock.calls[0][0] as {
			streams: Array<{ title: string }>;
		};

		const stream = payload.streams.find((s) => s.title.includes('Movie.mkv'));
		expect(stream).toBeDefined();
		expect(stream?.title).toContain('🎬 DMM Cast RD (Yours)');
	});

	describe('settings behavior', () => {
		const setupProfile = (overrides: Record<string, unknown> = {}) => {
			mockRepository.getCastProfile = vi.fn().mockResolvedValue({
				clientId: 'id',
				clientSecret: 'secret',
				refreshToken: 'refresh',
				movieMaxSize: 0,
				episodeMaxSize: 0,
				otherStreamsLimit: 5,
				hideCastOption: false,
				...overrides,
			});
		};

		const userStream = {
			url: 'https://files.dmm.test/MyMovie.mkv',
			link: 'https://real-debrid.com/d/ABCDEFGHIJKLM',
			size: 5120,
			filename: 'MyMovie.mkv',
			hash: 'userhash1234',
		};

		const otherStream = {
			url: 'https://files.dmm.test/OtherMovie.mkv',
			link: 'https://real-debrid.com/d/ZYXWVUTSRQPON',
			size: 3072,
			filename: 'OtherMovie.mkv',
			hash: 'otherhash5678',
		};

		beforeEach(() => {
			mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([]);
		});

		it('otherStreamsLimit does not affect user cast streams', async () => {
			setupProfile({ otherStreamsLimit: 0 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([userStream]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			// getUserCastStreams always called with limit 5
			expect(mockRepository.getUserCastStreams).toHaveBeenCalledWith('tt111', 'user1', 5);
			// otherStreamsLimit 0 passed to getOtherStreams
			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				0,
				undefined,
				undefined
			);

			const payload = (res.json as Mock).mock.calls[0][0];
			// cast option + 1 user stream = 2 (no other streams)
			const nonCastStreams = payload.streams.filter((s: any) => !s.externalUrl);
			expect(nonCastStreams).toHaveLength(1);
			expect(nonCastStreams[0].title).toContain('MyMovie.mkv');
		});

		// A sponsor's profile can hold up to 10. Stremio calls this endpoint with
		// nothing but the userid, so the stored value is the only authority here -
		// clamping it back to 5 would silently undo what the sponsor was allowed
		// to save.
		it('honours a sponsor profile set above the standard limit', async () => {
			setupProfile({ otherStreamsLimit: 10 });
			activeCastGrant();
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			await handler(req, createMockResponse());

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				10,
				undefined,
				undefined
			);
		});

		it('passes otherStreamsLimit to getOtherStreams query', async () => {
			setupProfile({ otherStreamsLimit: 3 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				3,
				undefined,
				undefined
			);
		});

		it.each([0, 1, 2, 3, 4, 5])('respects otherStreamsLimit=%i', async (limit) => {
			setupProfile({ otherStreamsLimit: limit });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				limit,
				undefined,
				undefined
			);
		});

		it('clamps an active sponsor’s otherStreamsLimit to 10', async () => {
			setupProfile({ otherStreamsLimit: 99 });
			activeCastGrant();
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				10,
				undefined,
				undefined
			);
		});

		it('clamps negative otherStreamsLimit to 0', async () => {
			setupProfile({ otherStreamsLimit: -3 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				0,
				undefined,
				undefined
			);
		});

		it('defaults otherStreamsLimit to 5 when null/undefined', async () => {
			setupProfile({ otherStreamsLimit: null });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				5,
				undefined,
				undefined
			);
		});

		it('uses movieMaxSize for movies', async () => {
			setupProfile({ movieMaxSize: 15, episodeMaxSize: 3 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				5,
				15,
				undefined
			);
		});

		it('uses episodeMaxSize for shows', async () => {
			setupProfile({ movieMaxSize: 15, episodeMaxSize: 3 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'series', imdbid: 'tt111:1:2.json' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111:1:2',
				'user1',
				5,
				3,
				undefined
			);
		});

		it('passes undefined maxSize when movieMaxSize is 0 (biggest available)', async () => {
			setupProfile({ movieMaxSize: 0 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				5,
				undefined,
				undefined
			);
		});

		it('passes undefined maxSize when episodeMaxSize is 0 (biggest available)', async () => {
			setupProfile({ episodeMaxSize: 0 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'series', imdbid: 'tt111:1:1.json' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111:1:1',
				'user1',
				5,
				undefined,
				undefined
			);
		});

		it('hideCastOption hides the cast stream entry', async () => {
			setupProfile({ hideCastOption: true });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([userStream]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			const payload = (res.json as Mock).mock.calls[0][0];
			const castOptionStream = payload.streams.find(
				(s: { externalUrl?: string }) => s.externalUrl
			);
			expect(castOptionStream).toBeUndefined();
			// user stream still present
			expect(payload.streams).toHaveLength(1);
		});

		it('shows cast option when hideCastOption is false', async () => {
			setupProfile({ hideCastOption: false });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			const payload = (res.json as Mock).mock.calls[0][0];
			const castOptionStream = payload.streams.find(
				(s: { externalUrl?: string }) => s.externalUrl
			);
			expect(castOptionStream).toBeDefined();
			// A member filter written against the stream name stops matching if it changes.
			expect(castOptionStream.name).toBe('DMM Cast RD ✨');
		});

		it('user streams are always returned regardless of maxSize settings', async () => {
			// movieMaxSize=1 but user stream is 5GB — should still appear
			setupProfile({ movieMaxSize: 1 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([userStream]); // 5120 MB
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			// getUserCastStreams called with hardcoded 5, no maxSize param
			expect(mockRepository.getUserCastStreams).toHaveBeenCalledWith('tt111', 'user1', 5);
			const payload = (res.json as Mock).mock.calls[0][0];
			const nonCastStreams = payload.streams.filter((s: any) => !s.externalUrl);
			expect(nonCastStreams).toHaveLength(1);
		});

		it('combines user and other streams correctly', async () => {
			setupProfile({ otherStreamsLimit: 2, movieMaxSize: 30 });
			mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([userStream]);
			mockRepository.getOtherStreams = vi.fn().mockResolvedValue([otherStream]);

			const req = createMockRequest({
				query: { userid: 'user1', mediaType: 'movie', imdbid: 'tt111' },
			});
			const res = createMockResponse();
			await handler(req, res);

			expect(mockRepository.getUserCastStreams).toHaveBeenCalledWith('tt111', 'user1', 5);
			expect(mockRepository.getOtherStreams).toHaveBeenCalledWith(
				'tt111',
				'user1',
				2,
				30,
				undefined
			);

			const payload = (res.json as Mock).mock.calls[0][0];
			// cast option + 1 user + 1 other = 3
			expect(payload.streams).toHaveLength(3);

			const yourStream = payload.streams.find((s: any) =>
				s.title?.includes('DMM Cast RD (Yours)')
			);
			const otherResultStream = payload.streams.find((s: any) =>
				s.url?.endsWith('/play/ZYXWVUTSRQPON')
			);
			expect(yourStream).toBeDefined();
			expect(otherResultStream).toBeDefined();
			// Each names its release, so Stremio can continue it into the next episode.
			expect(yourStream.behaviorHints.bingeGroup).toBe('dmm:userhash1234');
			expect(otherResultStream.behaviorHints.bingeGroup).toBe('dmm:otherhash5678');
		});
	});

	it('fetches snapshots for unique hashes only', async () => {
		mockRepository.getCastProfile = vi.fn().mockResolvedValue({
			clientId: 'id',
			clientSecret: 'secret',
			refreshToken: 'refresh',
			movieMaxSize: 10,
			episodeMaxSize: 3,
			otherStreamsLimit: 5,
		});
		mockRepository.getUserCastStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/File1.mkv',
				link: 'https://real-debrid.com/d/LINK000000001',
				size: 1024,
				filename: 'File1.mkv',
				hash: 'samehash12345678901234567890samehash1234',
			},
			{
				url: 'https://files.dmm.test/File2.mkv',
				link: 'https://real-debrid.com/d/LINK000000002',
				size: 1024,
				filename: 'File2.mkv',
				hash: 'samehash12345678901234567890samehash1234',
			},
		]);
		mockRepository.getOtherStreams = vi.fn().mockResolvedValue([
			{
				url: 'https://files.dmm.test/File3.mkv',
				link: 'https://real-debrid.com/d/LINK000000003',
				size: 1024,
				filename: 'File3.mkv',
				hash: 'differenthash90123456789differenthash901',
			},
		]);
		mockRepository.getSnapshotsByHashes = vi.fn().mockResolvedValue([]);

		const req = createMockRequest({
			query: {
				userid: 'user123',
				mediaType: 'movie',
				imdbid: 'tt123456',
			},
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockRepository.getSnapshotsByHashes).toHaveBeenCalledWith([
			'samehash12345678901234567890samehash1234',
			'differenthash90123456789differenthash901',
		]);
	});
});
