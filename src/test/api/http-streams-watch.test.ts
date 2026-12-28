import handler from '@/pages/api/http-streams/watch';
import { unlockLink } from '@/services/allDebrid';
import { CannotOpen } from '@/services/httpStreams/resolver';
import { directDownloadPremiumize } from '@/services/premiumize';
import { resetBlocklistForTests, setBlocklistForTests } from '@/services/takedown/blocklist';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { AD_CONFIRM_SIGN_IN_ERROR } from '@/utils/intent';
import { normalizeReleaseName } from '@/utils/takedownParse';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const resolver = vi.hoisted(() => ({ openable: vi.fn(), openFile: vi.fn() }));
vi.mock('@/services/httpStreams/resolver', async (original) => ({
	...(await original<typeof import('@/services/httpStreams/resolver')>()),
	...resolver,
}));
vi.mock('@/services/repository');
vi.mock('@/services/allDebrid', async (original) => ({
	...(await original<typeof import('@/services/allDebrid')>()),
	unlockLink: vi.fn(),
}));
vi.mock('@/services/premiumize', async (original) => ({
	...(await original<typeof import('@/services/premiumize')>()),
	directDownloadPremiumize: vi.fn(),
}));

const FILM = 'https://rapidgator.net/file/7b3f/A.Film.2026.1080p.WEB-GRP.mkv';
const NAMELESS = 'https://1fichier.com/?871itc9df20jo9xj940d';
const PAGE = 'https://files.example/file/ab12';
const ad = vi.mocked(unlockLink);
const pm = vi.mocked(directDownloadPremiumize);

const post = async (body: object, over = {}) => {
	const res = createMockResponse();
	await handler(
		createMockRequest({
			method: 'POST',
			body: { player: 'windows/potplayer', ...body },
			headers: { 'sec-fetch-site': 'same-origin' },
			...over,
		} as any),
		res as any
	);
	return [res._getStatusCode(), res._getData() as { intent?: string; error?: string }] as const;
};
const unlocked = (filename: string, link = 'https://a1.debrid.it/dl?file=5hmq') =>
	ad.mockResolvedValue({ filename, link } as any);

describe('POST /api/http-streams/watch', () => {
	beforeEach(() => {
		delete process.env.REDIS_URL;
		setBlocklistForTests([]);
		ad.mockReset();
		pm.mockReset();
		resolver.openable.mockReset().mockResolvedValue((url: string) => url === PAGE);
		resolver.openFile.mockReset();
	});
	afterEach(resetBlocklistForTests);

	it('hands a video address to the player as it is', async () => {
		const url = 'https://media.example/download/a/Film.mp4';
		expect(await post({ url })).toEqual([200, { intent: `potplayer://${url}` }]);
		expect((await post({ url, player: 'ios3/senplayer' }))[1]).toEqual({
			intent: `senplayer://x-callback-url/play?url=${encodeURIComponent(url)}`,
		});
		expect(ad).not.toHaveBeenCalled();
	});

	it("unlocks a file host's link with the viewer's own key", async () => {
		// The film's own title has the word "trailer" in it
		unlocked('Trailer.Park.S01E01.mkv');
		expect(await post({ url: FILM, service: 'ad', token: 'k' })).toEqual([
			200,
			{ intent: 'potplayer://https://a1.debrid.it/dl?file=5hmq' },
		]);
		expect(ad).toHaveBeenCalledWith('k', FILM);

		pm.mockResolvedValue([
			{ path: 'x/A.Film.nfo', size: 1, link: 'https://c.example/nfo', stream_link: null },
			{ path: 'x/A.Film.mp4', size: 9, link: 'https://c.example/mp4', stream_link: null },
		]);
		expect(await post({ url: NAMELESS, service: 'pm', token: 'k' })).toEqual([
			200,
			{ intent: 'potplayer://https://c.example/mp4' },
		]);
	});

	it("opens a file host's page through the resolver, with no account", async () => {
		const page = { url: PAGE, service: 'open' };
		const link = 'https://cdn.example/bucket/ab12?X-Sig=1&name=A.Film.mkv';
		resolver.openFile.mockResolvedValue({ link, name: 'A.Film.2026.1080p.WEB-GRP.mkv' });
		expect(await post(page)).toEqual([200, { intent: `potplayer://${link}` }]);
		expect(resolver.openFile).toHaveBeenCalledWith(PAGE);

		// The page did not name the file; the takedown list does
		setBlocklistForTests([], [normalizeReleaseName('A.Film.2026.1080p.WEB-GRP')]);
		expect((await post(page))[0]).toBe(410);
		setBlocklistForTests([], [], { links: [], sites: ['cdn.example'] });
		expect((await post(page))[0]).toBe(410);
		resolver.openFile.mockResolvedValue({
			link: `${link}&f=Other.Film.2025-GRP.mkv`,
			name: '',
		});
		setBlocklistForTests([], [normalizeReleaseName('Other.Film.2025-GRP')]);
		expect((await post(page))[0]).toBe(410);
		setBlocklistForTests([]);

		resolver.openFile.mockRejectedValue(new CannotOpen('This file is no longer there.'));
		expect(await post(page)).toEqual([422, { error: 'This file is no longer there.' }]);
	});

	it('asks the resolver only about pages it opens, and not for a browser', async () => {
		expect((await post({ url: 'https://evil.example/', service: 'open' }))[0]).toBe(400);
		expect((await post({ url: PAGE, service: 'open', player: 'web/rd' }))[0]).toBe(422);
		expect(resolver.openFile).not.toHaveBeenCalled();
	});

	it('says why a file does not play', async () => {
		unlocked('BS119120.rar');
		const nameless = { url: NAMELESS, service: 'ad', token: 'k' };
		expect(await post(nameless)).toEqual([
			422,
			{ error: 'BS119120.rar is not a video file, so a player cannot open it.' },
		]);
		unlocked('Film.mkv', '');
		expect((await post(nameless))[1].error).toMatch(/still fetching/);
		ad.mockRejectedValue(Object.assign(new Error('An <b>email'), { code: 'AUTH_BLOCKED' }));
		expect((await post(nameless))[1].error).toBe(AD_CONFIRM_SIGN_IN_ERROR);
		ad.mockRejectedValue(Object.assign(new Error('Link is dead'), { code: 'LINK_DOWN' }));
		expect(await post(nameless)).toEqual([422, { error: 'AllDebrid: Link is dead' }]);
	});

	it('asks for an app when the player is the default web page', async () => {
		const player = 'web/rd';
		const url = 'https://media.example/Film.mp4';
		expect(await post({ url, player })).toEqual([200, { intent: url }]);
		for (const body of [
			{ url: 'https://media.example/Film.mkv' },
			{ url: FILM, service: 'ad', token: 'k' },
		]) {
			const [status, data] = await post({ ...body, player });
			expect([status, data.error]).toEqual([422, expect.stringMatching(/DMM Settings/)]);
		}
		expect(ad).not.toHaveBeenCalled();
	});

	it('refuses web players, other hosts, missing keys and odd players', async () => {
		for (const body of [
			{ url: 'https://player.example/e/1' },
			{ url: 'http://127.0.0.1/a.mp4' },
			{ url: FILM },
			{ url: FILM, service: 'ad' },
			{ url: FILM, service: 'pm', token: 'k' },
			{ url: FILM, service: 'constructor', token: 'k' },
			{ url: 'https://host.example/f/1', service: 'ad', token: 'k' },
			{ url: 'https://media.example/a.mp4', player: 'windows' },
			{ url: ['https://media.example/a.mp4'] },
		]) {
			expect((await post(body))[0]).toBe(400);
		}
		expect((await post({ url: FILM }, { method: 'GET' }))[0]).toBe(405);
		const outside = { headers: { 'sec-fetch-site': 'cross-site' } };
		expect((await post({ url: FILM }, outside))[0]).toBe(403);
		expect(ad).not.toHaveBeenCalled();
	});

	it('refuses what a copyright notice names, by its address or its unlocked name', async () => {
		const name = 'A.Film.2026.1080p.WEB-GRP';
		setBlocklistForTests([], [normalizeReleaseName(name)!]);
		unlocked(`${name}.mkv`);
		expect((await post({ url: FILM, service: 'ad', token: 'k' }))[0]).toBe(410);
		expect(ad).not.toHaveBeenCalled();
		expect((await post({ url: NAMELESS, service: 'ad', token: 'k' }))[0]).toBe(410);
	});
});
