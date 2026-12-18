import handler from '@/pages/api/sponsor/identify';
import { identifyFilenames } from '@/services/contentIdentifier';
import { cachedSources, namedPlacesFewer } from '@/services/placement';
import { repository } from '@/services/repository';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/contentIdentifier');
vi.mock('@/services/placement', () => ({
	namedPlacesFewer: vi.fn(),
	cachedSources: { find: vi.fn() },
}));

const mockRepository = vi.mocked(repository);
const mockIdentify = vi.mocked(identifyFilenames);

const sponsorKey = 'c'.repeat(64);
const ACTIVE = {
	isSponsor: true,
	sources: ['github' as const],
	shortId: 'ZP1M',
	githubUsername: 'someone',
	keyVersion: 1,
};
const MATRIX = 'The.Matrix.1999.1080p.BluRay.x264';

function post(body: unknown, headers: Record<string, string> = { 'x-api-key': sponsorKey }) {
	return createMockRequest({ method: 'POST', headers, body });
}

describe('/api/sponsor/identify', () => {
	beforeEach(() => {
		mockRepository.getSponsorByDmmApiKey = vi.fn().mockResolvedValue(ACTIVE);
		mockRepository.getFilenameIdentifications = vi.fn().mockResolvedValue([]);
		mockRepository.getHashTitleIds = vi.fn().mockResolvedValue(new Map());
		mockRepository.saveFilenameIdentifications = vi.fn().mockResolvedValue(undefined);
		mockIdentify.mockResolvedValue([
			{
				kind: 'movie',
				confident: true,
				probability: 0.99,
				parsedYear: 1999,
				parsedTitle: 'The Matrix',
				matches: [{ imdbId: 'tt0133093', title: 'The Matrix', year: 1999, score: 9 }],
			},
		] as never);
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	it("answers a sponsor's filenames like the library page", async () => {
		const res = createMockResponse();
		await handler(post({ items: [{ filename: MATRIX }] }), res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			results: [{ imdbId: 'tt0133093', title: 'The Matrix', year: 1999, kind: 'movie' }],
			complete: true,
		});
	});

	it('requires a DMM API key', async () => {
		const res = createMockResponse();
		await handler(post({ items: [{ filename: MATRIX }] }, {}), res);

		expect(res.status).toHaveBeenCalledWith(401);
		expect(mockIdentify).not.toHaveBeenCalled();
	});

	it("refuses a lapsed sponsor's key", async () => {
		mockRepository.getSponsorByDmmApiKey = vi
			.fn()
			.mockResolvedValue({ ...ACTIVE, isSponsor: false, sources: [] });
		const res = createMockResponse();
		await handler(post({ items: [{ filename: MATRIX }] }), res);

		expect(res.status).toHaveBeenCalledWith(401);
		expect(mockIdentify).not.toHaveBeenCalled();
	});

	describe('an item sending the id and files it holds', () => {
		// zurg's acquisition guard, 2026-12-18: `Die.schweizer.Familie.Robinson.S01.GERMAN.DUBBED`
		// names the 1975 Swiss Family Robinson, where all 50 of its files are Flone's
		const ROBINSON =
			'Die.schweizer.Familie.Robinson.S01.GERMAN.DUBBED.FS.DVDRip.Xvid-pandasflo';
		const held = {
			filename: ROBINSON,
			imdbId: 'tt0168341',
			files: [{ path: 'Die schweizer Familie Robinson - S01E01 - Der Brief.avi' }],
		};
		beforeEach(() => {
			mockIdentify.mockResolvedValue([
				{
					kind: 'tv',
					confident: true,
					probability: 0.97,
					parsedTitle: 'Die schweizer Familie Robinson',
					matches: [
						{
							imdbId: 'tt0072573',
							title: 'The Swiss Family Robinson',
							year: 1975,
							score: 9,
						},
					],
				},
			] as never);
			vi.mocked(cachedSources.find).mockResolvedValue({
				tv_results: [
					{
						id: 37799,
						name: 'The Swiss Family Robinson: Flone of the Mysterious Island',
						first_air_date: '1981-01-04',
					},
				],
			} as never);
		});

		it("answers the id it holds where the name's show places fewer of its files", async () => {
			vi.mocked(namedPlacesFewer).mockResolvedValue(true);
			const res = createMockResponse();
			await handler(post({ items: [held] }), res);
			expect(namedPlacesFewer).toHaveBeenCalledWith(
				expect.objectContaining({ name: ROBINSON, imdbId: 'tt0168341' }),
				'tt0072573',
				cachedSources,
				expect.any(Number)
			);
			expect(res.json).toHaveBeenCalledWith({
				results: [
					expect.objectContaining({
						imdbId: 'tt0168341',
						kind: 'tv',
						title: 'The Swiss Family Robinson: Flone of the Mysterious Island',
						year: 1981,
					}),
				],
				complete: true,
			});
		});

		it("answers the name's show where it places as many", async () => {
			vi.mocked(namedPlacesFewer).mockResolvedValue(false);
			const res = createMockResponse();
			await handler(post({ items: [held] }), res);
			expect(res.json).toHaveBeenCalledWith({
				results: [expect.objectContaining({ imdbId: 'tt0072573' })],
				complete: true,
			});
		});

		it('answers by name alone without the id and files', async () => {
			const res = createMockResponse();
			await handler(post({ items: [{ filename: ROBINSON }] }), res);
			expect(namedPlacesFewer).not.toHaveBeenCalled();
			expect(res.json).toHaveBeenCalledWith({
				results: [expect.objectContaining({ imdbId: 'tt0072573' })],
				complete: true,
			});
		});
	});
});
