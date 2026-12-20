/**
 * The Premiumize play route against real `transfer/directdl` answers.
 *
 * Only `fetch` is faked, so the real Premiumize client parses each body. The
 * releases in the fixture were all offered as streams by DMM Cast for
 * Premiumize on 2026-12-20, and before this fix the play links of the disc
 * image, split zip and RAR set answered a bare 500 the player shows as a
 * generic error, with nothing to tell the member to pick another stream.
 */
import handler from '@/pages/api/stremio-pm/[userid]/play/[hash]';
import { repository } from '@/services/repository';
import fixture from '@/test/fixtures/premiumizePlay/directdl-2026-12-20.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');

const mockRepository = vi.mocked(repository);

const answer = (body: unknown) =>
	vi.fn().mockResolvedValue(
		new Response(JSON.stringify(body), {
			status: 200,
			headers: { 'content-type': 'application/json' },
		})
	);

const play = async (hash: string, file?: string) => {
	const res = createMockResponse();
	await handler(
		createMockRequest({ query: { userid: 'u', hash, ...(file ? { file } : {}) } }),
		res
	);
	return res;
};

const videoUrl = (name: string) =>
	expect.stringMatching(new RegExp(`/noprecache/cast-play/${name}\\.mp4$`));

describe('/api/stremio-pm/[userid]/play/[hash] with real directdl answers', () => {
	beforeEach(() => {
		mockRepository.getPremiumizeCastProfile = vi
			.fn()
			.mockResolvedValue({ apiKey: 'viewer-key' });
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it.each([
		['disc image', fixture.disc_image],
		['split zip', fixture.split_zip],
		['RAR set with only a sample', fixture.rar_set],
	])('sends a %s to the "file not available" video', async (_, release) => {
		vi.stubGlobal('fetch', answer(release.body));

		const res = await play(release.hash);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
		expect(res.status).not.toHaveBeenCalledWith(500);
	});

	it('sends a key Premiumize refuses to the "sign in again" video', async () => {
		vi.stubGlobal('fetch', answer(fixture.bad_key.body));

		const res = await play(fixture.playable.hash);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('sign-in-again-pm'));
	});

	it('sends a requested file that is not in the release to "file not available"', async () => {
		vi.stubGlobal('fetch', answer(fixture.playable.body));

		const res = await play(fixture.playable.hash, 'Sintel/Not.In.This.Release.mkv');

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	it('sends an install without a profile to the "set up again" video', async () => {
		mockRepository.getPremiumizeCastProfile = vi.fn().mockResolvedValue(null);

		const res = await play(fixture.playable.hash);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('set-up-again-pm'));
	});

	it('answers 503 when the profile lookup itself fails', async () => {
		mockRepository.getPremiumizeCastProfile = vi.fn().mockRejectedValue(new Error('db down'));

		const res = await play(fixture.playable.hash);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});

	it('still redirects a playable release straight to its video', async () => {
		vi.stubGlobal('fetch', answer(fixture.playable.body));

		const res = await play(fixture.playable.hash, 'Sintel/Sintel.mp4');

		expect(res.redirect).toHaveBeenCalledWith(
			'https://3-cdn2-ovh-fra.energycdn.com/redacted/Sintel.mp4'
		);
	});
});
