/**
 * The Offcloud play routes against recorded Offcloud answers.
 *
 * Only `fetch` is faked, so the real Offcloud client parses each body. A player
 * never shows the body of a failed play, so before this fix every one of these
 * answered a bare 500 the member saw as a generic playback error.
 */
import playHash from '@/pages/api/stremio-oc/[userid]/play/[hash]';
import playItem from '@/pages/api/stremio-oc/[userid]/play/item/[id]';
import { repository } from '@/services/repository';
import recorded from '@/test/fixtures/castAddonFailures/provider-failures-2026-10-04.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');

const mockRepository = vi.mocked(repository);

type Recording = { status: number; contentType: string; body: unknown };
type Route = [method: string, match: RegExp, recording: Recording];

const ok = (body: unknown): Recording => ({ status: 200, contentType: 'application/json', body });

const BAD_KEY = recorded.responses['oc-cloud-history-bad-key'];
const NOT_IN_ACCOUNT = recorded.responses['oc-cloud-explore-id-not-in-account'];

const HASH = 'dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c';
const CDN = 'https://1-cdn2-ovh-fra.energycdn.com/cdn3sto/n-sto/obj/100000001/1788380601/tok/sig';

/** Answers each call from the first matching route, with a fresh Response. */
const serve = (routes: Route[]) => {
	const calls: string[] = [];
	const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
		const method = init?.method ?? 'GET';
		const href = String(url);
		calls.push(`${method} ${href}`);
		const route = routes.find(([m, match]) => m === method && match.test(href));
		if (!route) throw new Error(`No recorded answer for ${method} ${href}`);
		const [, , recording] = route;
		return new Response(JSON.stringify(recording.body), {
			status: recording.status,
			headers: { 'content-type': recording.contentType },
		});
	});
	vi.stubGlobal('fetch', fetchMock);
	return calls;
};

/** The base name, with or without the per-service suffix another change adds. */
const videoUrl = (name: string) =>
	expect.stringMatching(new RegExp(`/noprecache/cast-play/${name}(-[a-z]+)?\\.mp4$`));

/** Lets the fire-and-forget cleanup in the hash route's `finally` run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const runHash = async (query: Record<string, string> = {}) => {
	const res = createMockResponse();
	await playHash(createMockRequest({ query: { userid: 'u', hash: HASH, ...query } }), res);
	await flush();
	return res;
};

const runItem = async (query: Record<string, string> = {}) => {
	const res = createMockResponse();
	await playItem(
		createMockRequest({ query: { userid: 'u', id: '000000000000000000000000', ...query } }),
		res
	);
	return res;
};

beforeEach(() => {
	mockRepository.getOffcloudCastProfile = vi.fn().mockResolvedValue({ apiKey: 'viewer-key' });
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe.each([
	['play/[hash]', runHash],
	['play/item/[id]', runItem],
])('/api/stremio-oc/[userid]/%s without a usable profile', (_, run) => {
	it('sends an install without a profile to the "set up again" video', async () => {
		mockRepository.getOffcloudCastProfile = vi.fn().mockResolvedValue(null);

		const res = await run();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('set-up-again'));
	});

	it('answers 503 when the profile lookup itself fails', async () => {
		mockRepository.getOffcloudCastProfile = vi.fn().mockRejectedValue(new Error('db down'));

		const res = await run();

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});
});

describe('/api/stremio-oc/[userid]/play/item/[id] with recorded Offcloud answers', () => {
	// `cloud/explore` for a request id this account does not hold.
	it('sends an item the account no longer holds to the "file not available" video', async () => {
		serve([['GET', /\/api\/cloud\/explore\//, NOT_IN_ACCOUNT]]);

		const res = await runItem();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
		expect(res.status).not.toHaveBeenCalledWith(500);
	});

	// Recorded on `cloud/history`; Offcloud answers every endpoint's bad key alike.
	it('sends a key Offcloud refuses to the "sign in again" video', async () => {
		serve([['GET', /\/api\/cloud\/explore\//, BAD_KEY]]);

		const res = await runItem();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('sign-in-again'));
	});

	it('sends an item that holds no video to the "file not available" video', async () => {
		serve([['GET', /\/api\/cloud\/explore\//, ok([`${CDN}/readme.txt`])]]);

		const res = await runItem();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	it('sends a file the item does not hold to the "file not available" video', async () => {
		serve([['GET', /\/api\/cloud\/explore\//, ok([`${CDN}/Show.S01E01.mkv`])]]);

		const res = await runItem({ file: 'Show.S01E09.mkv' });

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	it('still redirects a held file straight to its link', async () => {
		serve([['GET', /\/api\/cloud\/explore\//, ok([`${CDN}/Show.S01E01.mkv`])]]);

		const res = await runItem({ file: 'Show.S01E01.mkv' });

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Show.S01E01.mkv`);
	});
});

describe('/api/stremio-oc/[userid]/play/[hash] with recorded Offcloud answers', () => {
	const added = ok({
		requestId: 'req1',
		fileName: 'Release',
		status: 'downloaded',
		originalLink: `magnet:?xt=urn:btih:${HASH}`,
	});

	// The history probe's refusal is the recorded one. The add that follows is
	// refused the same way; Offcloud answers every endpoint's bad key alike.
	it('sends a key Offcloud refuses to the "sign in again" video, and removes nothing', async () => {
		const calls = serve([
			['GET', /\/api\/cloud\/history/, BAD_KEY],
			['POST', /\/api\/cloud$/, BAD_KEY],
		]);

		const res = await runHash();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('sign-in-again'));
		expect(calls.some((call) => call.includes('/cloud/remove/'))).toBe(false);
	});

	// An item can be removed between the add and the explore - by the viewer, or
	// by a parallel play's cleanup. Either way the next try adds it again and
	// plays, so this is temporary. The item this play added is still removed.
	it('answers 503 when the item vanished mid-play, and still cleans up', async () => {
		const calls = serve([
			['GET', /\/api\/cloud\/history/, ok([])],
			['POST', /\/api\/cloud$/, added],
			['GET', /\/api\/cloud\/explore\//, NOT_IN_ACCOUNT],
			['POST', /\/api\/cache\/info/, ok([])],
			['GET', /\/api\/cloud\/remove\//, ok({ success: true })],
		]);

		const res = await runHash();

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
		expect(calls).toContain('GET https://offcloud.com/api/cloud/remove/req1');
	});

	// The same release as a base32 exact topic. History lists it in hex; matched
	// raw, the member's own item was missed, re-added and then removed.
	it("never removes the member's own item when the cast carries a base32 hash", async () => {
		const calls = serve([
			[
				'GET',
				/\/api\/cloud\/history/,
				ok([
					{
						requestId: 'theirs',
						fileName: 'Release',
						status: 'downloaded',
						originalLink: `magnet:?xt=urn:btih:${HASH}`,
					},
				]),
			],
			['POST', /\/api\/cloud$/, ok({ ...(added.body as object), requestId: 'theirs' })],
			['GET', /\/api\/cloud\/explore\//, ok([`${CDN}/Release.mkv`])],
			['POST', /\/api\/cache\/info/, ok([])],
			['GET', /\/api\/cloud\/remove\//, ok({ success: true })],
		]);

		const res = await runHash({ hash: '3WBFL3G4PSSV7MF37AJSHWDQMLNR63I4' });

		expect(res.redirect).toHaveBeenCalledWith(`${CDN}/Release.mkv`);
		expect(calls.some((call) => call.includes('/cloud/remove/'))).toBe(false);
	});

	it('sends a release with no video to "file not available", and still cleans up', async () => {
		const calls = serve([
			['GET', /\/api\/cloud\/history/, ok([])],
			['POST', /\/api\/cloud$/, added],
			['GET', /\/api\/cloud\/explore\//, ok([`${CDN}/readme.txt`])],
			['POST', /\/api\/cache\/info/, ok([])],
			['GET', /\/api\/cloud\/remove\//, ok({ success: true })],
		]);

		const res = await runHash();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
		expect(calls).toContain('GET https://offcloud.com/api/cloud/remove/req1');
	});

	it('answers 503 when Offcloud fails with a 5xx', async () => {
		serve([
			['GET', /\/api\/cloud\/history/, ok([])],
			['POST', /\/api\/cloud$/, { status: 502, contentType: 'application/json', body: {} }],
		]);

		const res = await runHash();

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});
});
