/**
 * The Premiumize library play route against recorded Premiumize answers.
 *
 * Only `fetch` is faked, so the real Premiumize client parses each body. A
 * player never shows the body of a failed play, so before this fix every one of
 * these answered a bare 500 the member saw as a generic playback error.
 */
import handler from '@/pages/api/stremio-pm/[userid]/play/item/[id]';
import { repository } from '@/services/repository';
import recorded from '@/test/fixtures/castAddonFailures/provider-failures-2026-10-04.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');

const mockRepository = vi.mocked(repository);

type Recording = { status: number; contentType: string; body: unknown };

/** A fresh Response per call: a body can be read only once. */
const answer = (recording: Recording) =>
	vi.fn(
		async () =>
			new Response(JSON.stringify(recording.body), {
				status: recording.status,
				headers: { 'content-type': recording.contentType },
			})
	);

const play = async (id = 'AAAAAAAAAAAAAAAAAAAAAA') => {
	const res = createMockResponse();
	await handler(createMockRequest({ query: { userid: 'u', id } }), res);
	return res;
};

/** The base name, with or without the per-service suffix another change adds. */
const videoUrl = (name: string) =>
	expect.stringMatching(new RegExp(`/noprecache/cast-play/${name}(-[a-z]+)?\\.mp4$`));

describe('/api/stremio-pm/[userid]/play/item/[id] with recorded Premiumize answers', () => {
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

	// `item/details` for a file id this account does not hold.
	it('sends a file the account no longer holds to the "file not available" video', async () => {
		vi.stubGlobal('fetch', answer(recorded.responses['pm-item-details-id-not-in-account']));

		const res = await play();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
		expect(res.status).not.toHaveBeenCalledWith(500);
	});

	// Recorded on `folder/list`; Premiumize answers every endpoint's bad key alike.
	it('sends a key Premiumize refuses to the "sign in again" video', async () => {
		vi.stubGlobal('fetch', answer(recorded.responses['pm-folder-list-bad-key']));

		const res = await play();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('sign-in-again'));
	});

	it('sends an item without any link to the "file not available" video', async () => {
		vi.stubGlobal(
			'fetch',
			answer({
				status: 200,
				contentType: 'application/json',
				body: { status: 'success', id: 'v1', name: 'Sample.txt', link: null },
			})
		);

		const res = await play();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	it('sends an install without a profile to the "set up again" video', async () => {
		mockRepository.getPremiumizeCastProfile = vi.fn().mockResolvedValue(null);

		const res = await play();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('set-up-again'));
	});

	it('answers 503 when the profile lookup itself fails', async () => {
		mockRepository.getPremiumizeCastProfile = vi.fn().mockRejectedValue(new Error('db down'));

		const res = await play();

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});

	it('answers 503 when Premiumize drops the connection', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw Object.assign(new TypeError('fetch failed'), {
					cause: { code: 'ECONNRESET' },
				});
			})
		);

		const res = await play();

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});
});
