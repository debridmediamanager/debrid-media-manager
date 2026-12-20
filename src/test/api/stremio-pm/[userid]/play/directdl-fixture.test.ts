// @vitest-environment node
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

const json = (body: unknown) =>
	new Response(JSON.stringify(body), {
		status: 200,
		headers: { 'content-type': 'application/json' },
	});

/** Premiumize answering `directdl` with `body`, and `cache/check` with `cacheCheck`. */
const answer = (body: unknown, cacheCheck: unknown = { status: 'error', code: 'unexpected' }) =>
	vi.fn(async (url: string | URL) =>
		json(String(url).endsWith('/cache/check') ? cacheCheck : body)
	);

const cachedCheck = { ...fixture.uncached.cache_check, response: [true], filesize: ['1'] };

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

	// Premiumize answers a magnet it does not hold with `service_unsupported`.
	// Retrying cannot help, so the player is told to pick another stream
	// instead of a 503 it would repeat.
	it('sends a release that is no longer cached to "file not available"', async () => {
		const fetch = answer(fixture.uncached.body, fixture.uncached.cache_check);
		vi.stubGlobal('fetch', fetch);

		const res = await play(fixture.uncached.hash);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
		expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
		// The server path: Premiumize itself, the viewer's key, the magnet.
		const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('https://www.premiumize.me/api/transfer/directdl');
		expect((init.headers as Record<string, string>).Authorization).toBe('Bearer viewer-key');
		expect(String(init.body)).toContain(`btih%3A${fixture.uncached.hash}`);
	});

	// The same miss also comes back as `transient_error` (src/services/premiumize.ts);
	// this envelope is the recorded one with that code swapped in.
	it('reads a transient_error as a miss when cache/check says the release is gone', async () => {
		const body = { ...fixture.uncached.body, code: 'transient_error' };
		vi.stubGlobal('fetch', answer(body, fixture.uncached.cache_check));

		const res = await play(fixture.uncached.hash);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	it('answers 503 for a failure on a release Premiumize still has cached', async () => {
		const body = { ...fixture.uncached.body, code: 'transient_error' };
		vi.stubGlobal('fetch', answer(body, cachedCheck));

		const res = await play(fixture.uncached.hash);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});

	it('answers 503 when cache/check cannot settle it either', async () => {
		vi.stubGlobal('fetch', answer(fixture.uncached.body));

		const res = await play(fixture.uncached.hash);

		expect(res.status).toHaveBeenCalledWith(503);
	});

	// Premiumize calls time out at 30 s and the proxy cuts the play at 60 s, so
	// a directdl that used up the budget answers at once, without cache/check.
	it('skips cache/check when directdl used up the play budget', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const fetch = vi.fn(async (url: string | URL) => {
			if (String(url).endsWith('/cache/check')) return json(fixture.uncached.cache_check);
			vi.setSystemTime(Date.now() + 30_000);
			throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
		});
		vi.stubGlobal('fetch', fetch);

		const res = await play(fixture.uncached.hash);
		vi.useRealTimers();

		expect(res.status).toHaveBeenCalledWith(503);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	// The proxy's 60 s counts from the request, so a slow profile lookup spends
	// the same budget.
	it('skips cache/check when the profile lookup used up the play budget', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		mockRepository.getPremiumizeCastProfile = vi.fn(async () => {
			vi.setSystemTime(Date.now() + 37_000);
			return { apiKey: 'viewer-key', movieMaxSize: 0, episodeMaxSize: 0 };
		});
		const fetch = answer(fixture.uncached.body, fixture.uncached.cache_check);
		vi.stubGlobal('fetch', fetch);

		const res = await play(fixture.uncached.hash);
		vi.useRealTimers();

		expect(res.status).toHaveBeenCalledWith(503);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('answers 503 rather than throwing when a file carries no usable link', async () => {
		const body = structuredClone(fixture.playable.body) as any;
		const sintel = body.content.find((f: any) => f.path === 'Sintel/Sintel.mp4');
		sintel.stream_link = true;
		vi.stubGlobal('fetch', answer(body));

		const res = await play(fixture.playable.hash, 'Sintel/Sintel.mp4');

		expect(res.status).toHaveBeenCalledWith(503);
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
