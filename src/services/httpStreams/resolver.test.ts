import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	CannotOpen,
	checkFiles,
	findPlays,
	forgetHostsForTests,
	openable,
	openFile,
	playerHosts,
} from './resolver';

const fetchMock = vi.fn();
const answer = (body: object, status = 200) =>
	fetchMock.mockResolvedValueOnce(Response.json(body, { status }));

describe('HTTP stream resolver', () => {
	beforeEach(() => {
		forgetHostsForTests();
		fetchMock.mockReset();
		vi.stubGlobal('fetch', fetchMock);
		vi.stubEnv('HTTP_STREAM_RESOLVER_URL', 'http://resolver.example/key/');
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('knows the pages it opens, by host and path over https, and asks once', async () => {
		answer({ hosts: ['^files\\.example/file/\\w+$'] });
		const opens = (await openable())!;
		expect(opens('https://files.example/file/ab1?x=1')).toBe(true);
		expect(opens('https://www.files.example/file/ab1')).toBe(true);
		for (const url of [
			'http://files.example/file/ab1',
			'https://files.example/search',
			'https://evil.example/files.example/file/ab1',
			'https://files.example.evil.example/file/ab1',
			'nonsense',
		]) {
			expect(opens(url)).toBe(false);
		}
		await openable();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0][0]).toBe('http://resolver.example/key/live/hosts');
	});

	it('names the files known not to play, and none when it does not answer', async () => {
		const urls = ['https://files.example/file/ab1'];
		answer({ dead: urls, waiting: 2 });
		expect(await checkFiles(urls, true)).toEqual({ dead: urls, waiting: 2 });
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('http://resolver.example/key/live/files');
		expect(init).toMatchObject({
			method: 'POST',
			body: JSON.stringify({ urls, look: true }),
		});

		answer({}, 404);
		expect(await checkFiles(urls, false)).toEqual({ dead: [], waiting: 0 });
		fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
		expect(await checkFiles(urls, false)).toEqual({ dead: [], waiting: 0 });
		expect(await checkFiles([], true)).toEqual({ dead: [], waiting: 0 });
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it('keeps the player hosts while the resolver is down', async () => {
		answer({ hosts: [], players: ['^player\\.example$'] });
		await openable();
		fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
		await expect(openFile('https://files.example/a')).rejects.toBeInstanceOf(CannotOpen);
		expect(await openable()).toBeNull();
		expect(playerHosts()).toEqual(['^player\\.example$']);
	});

	it('opens nothing without a resolver, or while it is down, and asks again later', async () => {
		vi.useFakeTimers();
		fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
		expect(await openable()).toBeNull();
		expect(await openable()).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(31_000);
		answer({ hosts: [] });
		// Read again behind the page's back, so an outage never holds one up twice
		expect(await openable()).toBeNull();
		await vi.waitFor(async () => expect(await openable()).not.toBeNull());

		forgetHostsForTests();
		vi.stubEnv('HTTP_STREAM_RESOLVER_URL', '');
		expect(await openable()).toBeNull();
		expect(await findPlays(550)).toEqual([]);
		await expect(openFile('https://files.example/file/a')).rejects.toBeInstanceOf(CannotOpen);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('stops offering Watch once an opening finds the resolver gone, not when it is slow', async () => {
		answer({ hosts: ['.'] });
		await openable();
		fetchMock.mockRejectedValueOnce(new DOMException('too slow', 'TimeoutError'));
		await expect(openFile('https://files.example/a')).rejects.toBeInstanceOf(CannotOpen);
		expect(await openable()).not.toBeNull();
		fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
		await expect(openFile('https://files.example/a')).rejects.toBeInstanceOf(CannotOpen);
		expect(await openable()).toBeNull();
	});

	it('asks for a film and for an episode', async () => {
		const streams = [{ url: 'https://cdn.example/a.mp4', source: 'Player' }];
		answer({ streams });
		expect(await findPlays(550)).toEqual(streams);
		answer({ streams: [] });
		await findPlays(1396, [1, 2]);
		expect(fetchMock.mock.calls.map(([url]) => url.split('/live/')[1])).toEqual([
			'movie/550',
			'tv/1396/1/2',
		]);
		answer({ error: 'busy' }, 503);
		await expect(findPlays(550)).rejects.toThrow('HTTP 503');
	});

	it("gives a file's address and name, the resolver's own reason, or a plain one", async () => {
		answer({ url: 'https://cdn.example/x?sig=1', name: 'A.Film.mkv' });
		expect(await openFile('https://files.example/?id=a&b')).toEqual({
			link: 'https://cdn.example/x?sig=1',
			name: 'A.Film.mkv',
		});
		expect(fetchMock.mock.calls[0][0]).toContain(
			'file?url=https%3A%2F%2Ffiles.example%2F%3Fid%3Da%26b'
		);
		answer({ error: 'This file is no longer there.' }, 422);
		await expect(openFile('https://files.example/a')).rejects.toThrow('no longer there');
		answer({ error: 'source failed' }, 502);
		await expect(openFile('https://files.example/a')).rejects.toThrow('did not answer');
		fetchMock.mockRejectedValueOnce(new Error('timeout'));
		await expect(openFile('https://files.example/a')).rejects.toBeInstanceOf(CannotOpen);
	});
});
