/**
 * The Debrid-Link play routes against recorded Debrid-Link answers.
 *
 * Only `fetch` is faked, so the real Debrid-Link client parses each body. A
 * player never shows the body of a failed play, so before this fix every one
 * of these answered a bare 500 the member saw as a generic playback error.
 */
import playHash from '@/pages/api/stremio-dl/[userid]/play/[hash]';
import playItem from '@/pages/api/stremio-dl/[userid]/play/item/[id]';
import { repository } from '@/services/repository';
import recorded from '@/test/fixtures/castAddonFailures/provider-failures-2026-10-04.json';
import invalidGrant from '@/test/fixtures/debridlink/oauth-refresh-invalid-grant-2026-12-21.json';
import verity from '@/test/fixtures/debridlink/seedbox-add-verity-2026-11-04.json';
import listing from '@/test/fixtures/debridlink/seedbox-list-2026-09-06.json';
import idsFilter from '@/test/fixtures/debridlink/seedbox-list-ids-filter-2026-10-03.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');

const mockRepository = vi.mocked(repository);

type Recording = { status: number; contentType?: string; body: unknown };
type Route = [method: string, match: RegExp, recording: Recording];

/** Answers each call from the first matching route, with a fresh Response. */
const serve = (routes: Route[]) => {
	const calls: string[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string | URL, init?: RequestInit) => {
			const method = init?.method ?? 'GET';
			const href = String(url);
			calls.push(`${method} ${href}`);
			const route = routes.find(([m, match]) => m === method && match.test(href));
			if (!route) throw new Error(`No recorded answer for ${method} ${href}`);
			const [, , recording] = route;
			return new Response(JSON.stringify(recording.body), {
				status: recording.status,
				headers: { 'content-type': recording.contentType ?? 'application/json' },
			});
		})
	);
	return calls;
};

/** The base name, with or without the per-service suffix another change adds. */
const videoUrl = (name: string) =>
	expect.stringMatching(new RegExp(`/noprecache/cast-play/${name}(-[a-z]+)?\\.mp4$`));

const BAD_KEY = recorded.responses['dl-seedbox-list-bad-key'];
const LIST = /\/api\/v2\/seedbox\/list/;
const ADD = /\/api\/v2\/seedbox\/add/;

const rows = listing.pages.flatMap((page) => page.value);
const row = (id: string) => {
	const found = rows.find((torrent) => torrent.id === id);
	if (!found) throw new Error(`no row ${id} in the recorded listing`);
	return found;
};
/** A recorded row as the `ids=` filtered read answers it. */
const listed = (...torrents: unknown[]): Recording => ({
	status: 200,
	body: {
		success: true,
		value: torrents,
		pagination: { page: 0, pages: 1, next: -1, previous: -1 },
	},
});

/** A recorded research torrent holding one `payload.bin`: nothing a player opens. */
const NO_VIDEO = 'sa467ed40c92f077f64115ea';
/** Six recorded Game of Thrones remuxes. */
const SHOW = 's86ee5b544e2d8c1a1ac6414';

const removedIdRead = idsFilter.captures.find((c) => c.name === "a removed torrent's id alone")!;

const cachedAdd = verity.adds.find((add) => add.status === 200 && add.body.value?.status === 100)!;
const refusedAdd = verity.adds.find((add) => add.status === 422)!;
const unfinishedAdd = verity.adds.find(
	(add) => add.status === 200 && add.body.value?.status !== 100
)!;

const runItem = async (id: string, query: Record<string, string> = {}) => {
	const res = createMockResponse();
	await playItem(createMockRequest({ query: { userid: 'u', id, ...query } }), res);
	return res;
};

const runHash = async (hash: string, query: Record<string, string> = {}) => {
	const res = createMockResponse();
	await playHash(createMockRequest({ query: { userid: 'u', hash, ...query } }), res);
	return res;
};

beforeEach(() => {
	// A pasted API key: no refresh token, so a refused key is final.
	mockRepository.getDebridLinkCastProfile = vi.fn().mockResolvedValue({ apiKey: 'viewer-key' });
	mockRepository.getDebridLinkStoredDownloadUrl = vi.fn().mockResolvedValue(null);
	mockRepository.checkAvailabilityDl = vi.fn().mockResolvedValue([]);
	mockRepository.touchAvailabilityDl = vi.fn().mockResolvedValue(undefined);
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe.each([
	['play/[hash]', () => runHash(cachedAdd.hash)],
	['play/item/[id]', () => runItem(SHOW)],
])('/api/stremio-dl/[userid]/%s without a usable profile', (_, run) => {
	it('sends an install without a profile to the "set up again" video', async () => {
		mockRepository.getDebridLinkCastProfile = vi.fn().mockResolvedValue(null);

		const res = await run();

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('set-up-again'));
	});

	it('answers 503 when the profile lookup itself fails', async () => {
		mockRepository.getDebridLinkCastProfile = vi.fn().mockRejectedValue(new Error('db down'));

		const res = await run();

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});
});

describe('/api/stremio-dl/[userid]/play/item/[id] with recorded Debrid-Link answers', () => {
	it('sends a key Debrid-Link refuses to the "sign in again" video', async () => {
		serve([['GET', LIST, BAD_KEY]]);

		const res = await runItem(SHOW);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('sign-in-again'));
		expect(res.status).not.toHaveBeenCalledWith(500);
	});

	// A removed torrent's id answers an empty page rather than an error.
	it('sends a torrent the account removed to the "file not available" video', async () => {
		serve([['GET', LIST, { status: 200, body: { ...removedIdRead.response, value: [] } }]]);

		const res = await runItem(removedIdRead.requestedIds[0]);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	it('sends a torrent with nothing a player opens to "file not available"', async () => {
		serve([['GET', LIST, listed(row(NO_VIDEO))]]);

		const res = await runItem(NO_VIDEO);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	it('sends a file the torrent does not hold to "file not available"', async () => {
		serve([['GET', LIST, listed(row(SHOW))]]);

		const res = await runItem(SHOW, { file: 'Game.of.Thrones.S01E01.mkv' });

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	// A listed torrent being downloaded again: the recorded row with its status
	// set back to downloading and its links not there yet.
	it('answers 503 for a torrent that is downloading again', async () => {
		const torrent = row(SHOW);
		const downloading = {
			...torrent,
			status: 4,
			downloadPercent: 40,
			files: torrent.files.map((f: object) => ({ ...f, downloadUrl: '' })),
		};
		serve([['GET', LIST, listed(downloading)]]);

		const res = await runItem(SHOW, { file: torrent.files[1].name });

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});

	// Seeding is status 8, below "finished" (100), and still serves its files.
	// The recorded row with its status set to seeding.
	it('plays a file of a torrent that is seeding', async () => {
		const torrent = row(SHOW);
		serve([['GET', LIST, listed({ ...torrent, status: 8 })]]);

		const res = await runItem(SHOW, { file: torrent.files[1].name });

		expect(res.redirect).toHaveBeenCalledWith(torrent.files[1].downloadUrl);
	});

	it('still redirects a held file straight to its download URL', async () => {
		const torrent = row(SHOW);
		const file = torrent.files[1];
		serve([['GET', LIST, listed(torrent)]]);

		const res = await runItem(SHOW, { file: file.name });

		expect(res.redirect).toHaveBeenCalledWith(file.downloadUrl);
	});

	// Debrid-Link's recorded answer to a refresh token it no longer accepts.
	// Signing in again on DMM is the only way back, so the player says so.
	it('sends a refused OAuth token whose renewal is refused to the "sign in again" video', async () => {
		mockRepository.getDebridLinkCastProfile = vi
			.fn()
			.mockResolvedValue({ apiKey: 'viewer-key', refreshToken: 'dead-refresh' });
		serve([
			['GET', LIST, BAD_KEY],
			['POST', /oauth\/token/, invalidGrant],
		]);

		const res = await runItem(SHOW);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('sign-in-again'));
		expect(res.status).not.toHaveBeenCalledWith(503);
	});

	// A renewal that never reached Debrid-Link says nothing about the token.
	it('answers 503 when the OAuth renewal itself cannot reach Debrid-Link', async () => {
		mockRepository.getDebridLinkCastProfile = vi
			.fn()
			.mockResolvedValue({ apiKey: 'viewer-key', refreshToken: 'live-refresh' });
		serve([
			['GET', LIST, BAD_KEY],
			['POST', /oauth\/token/, { status: 502, contentType: 'text/html', body: '<html>' }],
		]);

		const res = await runItem(SHOW);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});
});

describe('/api/stremio-dl/[userid]/play/[hash] with recorded Debrid-Link answers', () => {
	// Recorded on `seedbox/list`; Debrid-Link answers every endpoint's bad key alike.
	it('sends a key Debrid-Link refuses to the "sign in again" video', async () => {
		serve([['POST', ADD, BAD_KEY]]);

		const res = await runHash(cachedAdd.hash);

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('sign-in-again'));
		expect(res.status).not.toHaveBeenCalledWith(500);
	});

	// 12 of the 25 Verity releases answered 422 notAddTorrent. Recorded on a
	// bare-hash add, where it means only "not cached"; nothing recorded shows a
	// magnet add refusing for good, so the player keeps its retries.
	it('answers 503 to a release Debrid-Link would not add', async () => {
		serve([['POST', ADD, refusedAdd]]);

		const res = await runHash(refusedAdd.hash);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});

	it('still serves the stored link when Debrid-Link will not take the release', async () => {
		mockRepository.getDebridLinkStoredDownloadUrl = vi
			.fn()
			.mockResolvedValue('https://redacted.debrid.link/stored');
		serve([['POST', ADD, refusedAdd]]);

		const res = await runHash(refusedAdd.hash);

		expect(res.redirect).toHaveBeenCalledWith('https://redacted.debrid.link/stored');
	});

	it('sends a file the release does not hold to "file not available"', async () => {
		serve([['POST', ADD, cachedAdd]]);

		const res = await runHash(cachedAdd.hash, { file: 'Some.Other.Film.mkv' });

		expect(res.redirect).toHaveBeenCalledWith(307, videoUrl('file-unavailable'));
	});

	// The stored link might have played; when our database cannot say, the
	// answer is "try again", not "pick another stream".
	it('answers 503 when the stored-link lookup fails for a file the release lacks', async () => {
		mockRepository.getDebridLinkStoredDownloadUrl = vi
			.fn()
			.mockRejectedValue(new Error('db down'));
		serve([['POST', ADD, cachedAdd]]);

		const res = await runHash(cachedAdd.hash, { file: 'Some.Other.Film.mkv' });

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});

	it('still redirects a cached release straight to its file', async () => {
		serve([['POST', ADD, cachedAdd]]);

		const res = await runHash(cachedAdd.hash);

		expect(res.redirect).toHaveBeenCalledWith(cachedAdd.body.value!.files[0].downloadUrl);
	});

	// Not a bare 500 and not part of this change: still reported as in progress.
	it('still reports an admitted but unfinished release as in progress', async () => {
		serve([['POST', ADD, unfinishedAdd]]);

		const res = await runHash(unfinishedAdd.hash);

		expect(res.status).toHaveBeenCalledWith(504);
	});
});
