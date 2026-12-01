import handler from '@/pages/api/stremio-pm/cast/series/[imdbid]';
import { directDownloadPremiumize } from '@/services/premiumize';
import { repository } from '@/services/repository';
import myLoveEunDong from '@/test/fixtures/torbox/my-love-eun-dong-checkcached.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import {
	OUTER_LIMITS,
	outerLimitsVideosBiggestFirst,
	survivingCastRows,
} from '@/test/utils/internetArchiveFixtures';
import { generatePremiumizeUserId } from '@/utils/premiumizeCastApiHelpers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/premiumize');
vi.mock('@/services/repository');
vi.mock('@/utils/premiumizeCastApiHelpers');

const mockRepository = vi.mocked(repository);
const mockDirectDl = vi.mocked(directDownloadPremiumize);

const HASH = 'fbadffe5476df0674dbec75e81426895e40b6427';
const episode = (name: string, size = 100) => ({
	path: `Show.S01/${name}`,
	size,
	link: `https://cdn/${name}`,
	stream_link: null,
});

const post = (body: Record<string, unknown>) =>
	createMockRequest({
		method: 'POST',
		query: { imdbid: 'tt999' },
		headers: { authorization: 'Bearer pm-key' },
		body,
	});

describe('/api/stremio-pm/cast/series/[imdbid]', () => {
	let res: ReturnType<typeof createMockResponse>;

	beforeEach(() => {
		vi.clearAllMocks();
		res = createMockResponse();
		vi.mocked(generatePremiumizeUserId).mockResolvedValue('pm-user-1');
		mockRepository.savePremiumizeCast = vi.fn().mockResolvedValue(undefined);
	});

	// Regression: `[BigBoss]My Love Eun Dong 6 серия.mp4` names an episode and
	// no season, and was skipped as an extra: the whole release cast nothing.
	it('casts every episode of a release that names no season as season 1', async () => {
		mockDirectDl.mockResolvedValue(
			myLoveEunDong.torrent.files.map((f) => ({
				path: f.name,
				size: f.size,
				link: `https://cdn/${f.id}`,
				stream_link: null,
			})) as any
		);

		await handler(post({ hash: HASH }), res);

		const keys = vi.mocked(mockRepository.savePremiumizeCast).mock.calls.map((c) => c[0]);
		expect(new Set(keys)).toEqual(
			new Set(Array.from({ length: 16 }, (_, i) => `tt999:1:${i + 1}`))
		);
		expect(keys).toHaveLength(16);
	});

	it('rejects a GET', async () => {
		const req = createMockRequest({ method: 'GET', query: { imdbid: 'tt999' } });
		await handler(req, res);
		expect(res.status).toHaveBeenCalledWith(405);
	});

	// Episodes are addressed by filename, not by index: a positional index is
	// exactly what makes the other providers cast the wrong episode.
	it('resolves the release once and files each episode under its own key', async () => {
		mockDirectDl.mockResolvedValue([
			episode('Show.S01E01.mkv'),
			episode('Show.S01E02.mkv'),
			episode('Show.S01E03.mkv'),
		] as any);

		await handler(post({ hash: HASH, filenames: ['Show.S01E03.mkv', 'Show.S01E01.mkv'] }), res);

		expect(mockDirectDl).toHaveBeenCalledTimes(1);
		expect(mockRepository.savePremiumizeCast).toHaveBeenNthCalledWith(
			1,
			'tt999:1:3',
			'pm-user-1',
			HASH,
			'Show.S01E03.mkv',
			expect.any(Number),
			'Show.S01/Show.S01E03.mkv'
		);
		expect(mockRepository.savePremiumizeCast).toHaveBeenNthCalledWith(
			2,
			'tt999:1:1',
			'pm-user-1',
			HASH,
			'Show.S01E01.mkv',
			expect.any(Number),
			'Show.S01/Show.S01E01.mkv'
		);
		expect((res._getData() as any).errorEpisodes).toEqual([]);
	});

	// The bare imdb id is the *movie* key, and the table is unique on
	// (imdbId, userId, hash) - an episode written there overwrites whatever
	// else this release already cast.
	it('refuses an episode whose filename carries no episode number', async () => {
		mockDirectDl.mockResolvedValue([episode('Unnamed.mkv')] as any);

		await handler(post({ hash: HASH, filenames: ['Unnamed.mkv'] }), res);

		expect(mockRepository.savePremiumizeCast).not.toHaveBeenCalled();
		expect((res._getData() as any).errorEpisodes).toEqual([
			'Unnamed.mkv (no episode number in filename)',
		]);
	});

	it('reports a file that is not in the release instead of casting a neighbour', async () => {
		mockDirectDl.mockResolvedValue([episode('Show.S01E01.mkv')] as any);

		await handler(post({ hash: HASH, filenames: ['Show.S09E99.mkv'] }), res);

		expect(mockRepository.savePremiumizeCast).not.toHaveBeenCalled();
		expect((res._getData() as any).status).toBe('partial');
	});

	// `cache/check` reports no file listing, so a browser holding only a
	// Premiumize key cannot name the episodes it wants. The `directdl` above is
	// the listing, so an absent `filenames` means "every episode in here".
	it('casts every episode in the release when the client names none', async () => {
		mockDirectDl.mockResolvedValue([
			episode('Show.S01E01.mkv'),
			episode('Show.S01E02.mkv'),
		] as any);

		await handler(post({ hash: HASH }), res);

		expect(mockDirectDl).toHaveBeenCalledTimes(1);
		expect(mockRepository.savePremiumizeCast).toHaveBeenCalledTimes(2);
		expect(mockRepository.savePremiumizeCast).toHaveBeenCalledWith(
			'tt999:1:1',
			'pm-user-1',
			HASH,
			'Show.S01E01.mkv',
			expect.any(Number),
			'Show.S01/Show.S01E01.mkv'
		);
		expect(res._getData() as any).toMatchObject({ status: 'success', casted: 2 });
	});

	// Extras and samples are not failures when we picked the files ourselves -
	// reporting them would turn every successful season cast into a red toast.
	it('passes over a non-episode file without calling it an error', async () => {
		mockDirectDl.mockResolvedValue([
			episode('Show.S01E01.mkv'),
			episode('Show.Behind.The.Scenes.mkv'),
		] as any);

		await handler(post({ hash: HASH }), res);

		expect(mockRepository.savePremiumizeCast).toHaveBeenCalledTimes(1);
		expect(res._getData() as any).toMatchObject({
			status: 'success',
			casted: 1,
			errorEpisodes: [],
		});
	});

	it('reports a release that holds no episodes at all', async () => {
		mockDirectDl.mockResolvedValue([episode('Some.Movie.2024.mkv')] as any);

		await handler(post({ hash: HASH }), res);

		expect(mockRepository.savePremiumizeCast).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(404);
	});

	// Regression: an Internet Archive torrent holds every episode twice, the
	// uploaded .mkv and the compressed .mp4 the Archive derives from it. The file
	// list comes back largest first, so the derivative was saved second and
	// replaced the source on the episode's row. The listing is the real torrent.
	it('casts the source of each episode, not the Archive copy derived from it', async () => {
		const outlimits = outerLimitsVideosBiggestFirst();
		mockDirectDl.mockResolvedValue(
			outlimits.map((f) => ({
				path: `${OUTER_LIMITS.name}/${f.path}`,
				size: f.bytes,
				link: `https://cdn/${f.path}`,
				stream_link: null,
			})) as any
		);

		await handler(post({ hash: OUTER_LIMITS.hash }), res);

		const rows = survivingCastRows(vi.mocked(mockRepository.savePremiumizeCast).mock.calls);
		expect(rows.size).toBe(17);
		for (const filename of rows.values()) expect(filename).toMatch(/\.mkv$/);
		expect(mockRepository.savePremiumizeCast).toHaveBeenCalledTimes(17);
	});

	it('validates the request body', async () => {
		await handler(post({}), res);
		expect(res.status).toHaveBeenCalledWith(400);
	});
});
