import type { HttpStream } from '@/utils/httpStreams';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HttpStreams from './HttpStreams';

const auth = vi.hoisted(() => ({ ad: null as string | null, pm: null as string | null }));
vi.mock('@/hooks/auth', () => ({
	useAllDebridApiKey: () => auth.ad,
	usePremiumizeCredential: () => auth.pm,
}));

const stream = (id: number, over: Partial<HttpStream> = {}): HttpStream => ({
	id,
	title: 'A Show',
	kind: 'file',
	url: `https://host.example/f/${id}`,
	season: 1,
	episode: 1,
	episodeEnd: null,
	...over,
});
const fetchMock = vi.fn();
const serve = (streams: HttpStream[]) =>
	fetchMock.mockResolvedValue({ ok: true, json: async () => ({ streams }) });
const count = () => screen.getByLabelText('Matching / all links').textContent;

describe('HttpStreams', () => {
	beforeEach(() => {
		localStorage.clear();
		auth.ad = auth.pm = null;
		fetchMock.mockReset();
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('links out in a new tab without telling the site where from', async () => {
		serve([stream(1, { season: null, episode: null, quality: '1080p' })]);
		render(<HttpStreams lockers imdbId="tt1234567" />);

		const link = await screen.findByRole('link', { name: 'host.example · 1080p' });
		expect(link).toHaveAttribute('href', 'https://host.example/f/1');
		expect(link).toHaveAttribute('target', '_blank');
		expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
		expect(fetchMock.mock.calls[0][0]).toBe('/api/http-streams?imdbId=tt1234567&lockers=1');
		// A film has no season to be missing
		expect(screen.queryByText(/Season not stated/)).not.toBeInTheDocument();
	});

	it('counts the chips, filters by the one picked and by what plays', async () => {
		serve([
			stream(1),
			stream(2, { episode: 2, opens: true }),
			stream(3, { episode: null }),
			stream(4, { season: null, episode: null }),
		]);
		const onEpisode = vi.fn();
		const props = {
			imdbId: 'tt1234567',
			seasonNum: 1,
			episodeCount: 3,
			onEpisode,
			lockers: true,
		};
		const { rerender } = render(<HttpStreams {...props} />);

		const nav = await screen.findByTestId('http-episode-nav');
		expect(within(nav).getByRole('button', { name: /^03/ })).toBeDisabled();
		expect(within(nav).getByRole('button', { name: /Not stated/ })).toHaveTextContent('(1)');
		expect(screen.getAllByTestId('http-stream-card')).toHaveLength(4);
		fireEvent.click(within(nav).getByRole('button', { name: /^02/ }));
		expect(onEpisode).toHaveBeenCalledWith(2);

		rerender(<HttpStreams {...props} episode={2} />);
		expect(screen.getAllByTestId('http-stream-card')).toHaveLength(1);
		expect(count()).toBe('1/4');

		rerender(<HttpStreams {...props} episode={null} />);
		fireEvent.click(screen.getByRole('button', { name: 'Watch (1)' }));
		expect(count()).toBe('1/4');
		fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
		expect(count()).toBe('4/4');
	});

	it('gives every episode of a run its chip when the season has no count yet', async () => {
		serve([stream(1, { episode: 3, episodeEnd: 5 })]);
		render(<HttpStreams imdbId="tt1234567" seasonNum={1} onEpisode={vi.fn()} />);
		const nav = within(await screen.findByTestId('http-episode-nav'));
		for (const n of ['03', '04', '05']) {
			expect(nav.getByRole('button', { name: new RegExp(`^${n}`) })).toBeEnabled();
		}
	});

	it('opens a long card in steps', async () => {
		serve(Array.from({ length: 70 }, (_, i) => stream(i + 1)));
		render(<HttpStreams lockers imdbId="tt1234567" seasonNum={1} />);

		fireEvent.click(await screen.findByRole('button', { name: '62 more' }));
		expect(screen.getAllByRole('link')).toHaveLength(56);
		fireEvent.click(screen.getByRole('button', { name: '14 more' }));
		expect(screen.getAllByRole('link')).toHaveLength(70);
		fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
		expect(screen.getAllByRole('link')).toHaveLength(8);
	});

	describe('Watch', () => {
		const film = stream(1, {
			kind: 'file',
			url: 'https://rapidgator.net/file/7b3f/A.Film.2026.1080p.mkv',
		});
		const tab = { closed: false, location: { href: '' }, document };
		const answer = (ok: boolean, body: object) =>
			fetchMock.mockResolvedValueOnce({ ok, status: ok ? 200 : 422, json: async () => body });
		beforeEach(() => {
			tab.location.href = '';
			vi.spyOn(window, 'open').mockReturnValue({
				...tab,
				location: tab.location,
				document: document.implementation.createHTMLDocument(),
			} as unknown as Window);
			localStorage.setItem('settings:player', 'windows/potplayer');
		});
		afterEach(() => vi.restoreAllMocks());

		it('has DMM open a page the resolver knows, and keeps the link to the page', async () => {
			const page = stream(1, { url: 'https://files.example/file/a', opens: true });
			serve([page, stream(2, { ...page, id: 2, label: 'Season 1.zip' })]);
			render(<HttpStreams lockers imdbId="tt1234567" />);
			const button = await screen.findByRole('button', { name: 'files.example' });
			expect(screen.getByRole('button', { name: 'Watch (1)' })).toBeEnabled();
			expect(
				screen.getByRole('link', { name: "Open the file's page: files.example" })
			).toHaveAttribute('href', page.url);
			answer(true, { intent: 'potplayer://https://cdn.example/a' });
			fireEvent.click(button);
			await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
			expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
				url: page.url,
				player: 'windows/potplayer',
				service: 'open',
			});
		});

		it("plays a file in the chosen player through the viewer's AllDebrid", async () => {
			auth.ad = 'ad-key';
			serve([film, stream(2)]);
			render(<HttpStreams lockers imdbId="tt1234567" />);
			const button = await screen.findByRole('button', { name: 'rapidgator.net' });
			expect(screen.getByRole('button', { name: 'Watch (1)' })).toBeEnabled();
			expect(
				screen.getByRole('link', { name: "Open the file's page: rapidgator.net" })
			).toHaveAttribute('href', film.url);

			answer(true, { intent: 'potplayer://https://cdn.example/A.Film.mkv' });
			fireEvent.click(button);
			await waitFor(() =>
				expect(tab.location.href).toBe('potplayer://https://cdn.example/A.Film.mkv')
			);
			const [url, init] = fetchMock.mock.calls[1];
			expect(url).toBe('/api/http-streams/watch');
			expect(JSON.parse(init.body)).toEqual({
				url: film.url,
				player: 'windows/potplayer',
				service: 'ad',
				token: 'ad-key',
			});
		});

		it('sends a video address without any key', async () => {
			serve([stream(1, { kind: 'embed', url: 'https://media.example/Film.mp4' })]);
			render(<HttpStreams imdbId="tt1234567" />);
			answer(true, { intent: 'potplayer://https://media.example/Film.mp4' });
			fireEvent.click(await screen.findByRole('button', { name: 'media.example · A Show' }));
			await waitFor(() => expect(tab.location.href).toMatch(/^potplayer:/));
			expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
				url: 'https://media.example/Film.mp4',
				player: 'windows/potplayer',
			});
		});

		it('stays out of the player when the link does not play', async () => {
			auth.ad = 'ad-key';
			serve([film]);
			render(<HttpStreams lockers imdbId="tt1234567" />);
			answer(false, { error: 'A.Film.rar is not a video file' });
			fireEvent.click(await screen.findByRole('button', { name: 'rapidgator.net' }));
			await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
			await new Promise((done) => setTimeout(done, 20));
			expect(tab.location.href).toBe('');
		});

		it('links to the file and says what would play it when there is no key', async () => {
			serve([film]);
			render(<HttpStreams lockers imdbId="tt1234567" />);
			expect(await screen.findByRole('link', { name: 'rapidgator.net' })).toHaveAttribute(
				'href',
				film.url
			);
			expect(screen.getByRole('button', { name: 'Watch (0)' })).toBeDisabled();
			expect(screen.getByText(/Sign in to AllDebrid to watch 1 more/)).toBeInTheDocument();
		});
	});

	describe('files that may not play', () => {
		/** Answers the list, then one check after the other; the last answer stays. */
		const respond = (streams: HttpStream[], ...checks: object[]) =>
			fetchMock.mockImplementation(async (url: string) => {
				if (!url.endsWith('/check')) return { ok: true, json: async () => ({ streams }) };
				const answer = checks.length > 1 ? checks.shift() : checks[0];
				return { ok: true, json: async () => answer };
			});
		const checks = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/check'));
		const names = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'));

		it('lose their Watch button once found, and keep their place', async () => {
			vi.useFakeTimers({ shouldAdvanceTime: true });
			const [a, b] = [1, 2].map((id) => stream(id, { opens: true, quality: '720p' }));
			respond([a, b, stream(3)], { dead: [], waiting: 2 }, { dead: [a.url], waiting: 0 });
			render(<HttpStreams lockers imdbId="tt1234567" seasonNum={1} />);

			expect(await screen.findByRole('button', { name: 'Watch (2)' })).toBeEnabled();
			expect(await screen.findByText(/Checking which files still play/)).toBeInTheDocument();
			const before = names();
			await vi.advanceTimersByTimeAsync(5000);
			expect(await screen.findByRole('button', { name: 'Watch (1)' })).toBeEnabled();
			expect(names()).toEqual(before);
			expect(screen.queryByText(/Checking which files/)).not.toBeInTheDocument();

			await vi.advanceTimersByTimeAsync(20_000);
			expect(checks()).toHaveLength(2);
			expect(JSON.parse(checks()[0][1].body)).toEqual({ urls: [a.url, b.url] });
			vi.useRealTimers();
		});

		it('are gone altogether from the HTTP Streams tab', async () => {
			const [a, b] = [1, 2].map((id) => stream(id, { kind: 'stream', opens: true }));
			respond([a, b], { dead: [a.url], waiting: 0 });
			render(<HttpStreams imdbId="tt1234567" seasonNum={1} />);
			await waitFor(() => expect(screen.getAllByTestId('http-stream-tile')).toHaveLength(1));
		});

		it('are asked about only while on screen, and keep Watch when nobody answers', async () => {
			const many = Array.from({ length: 70 }, (_, i) =>
				stream(i + 1, { title: `Show ${i}`, opens: true })
			);
			fetchMock.mockImplementation(async (url: string) =>
				url.endsWith('/check')
					? { ok: false }
					: { ok: true, json: async () => ({ streams: many }) }
			);
			render(<HttpStreams lockers imdbId="tt1234567" seasonNum={1} />);
			await waitFor(() => expect(checks()).toHaveLength(1));
			expect(JSON.parse(checks()[0][1].body).urls).toHaveLength(60);
			expect(screen.getByRole('button', { name: 'Watch (70)' })).toBeEnabled();
		});

		it('are asked about in turns when there are many, those a card opens up too', async () => {
			const urls = () => checks().map(([, init]) => JSON.parse(init.body).urls.length);
			const card = Array.from({ length: 70 }, (_, i) => stream(i + 1, { opens: true }));
			respond(card, { dead: [], waiting: 0 });
			render(<HttpStreams lockers imdbId="tt1234567" seasonNum={1} />);
			await waitFor(() => expect(urls()).toEqual([8]));
			fireEvent.click(screen.getByRole('button', { name: '62 more' }));
			await waitFor(() => expect(urls()).toEqual([8, 56]));
			fireEvent.click(screen.getByRole('button', { name: '14 more' }));
			await waitFor(() => expect(urls()).toEqual([8, 56, 60, 10]));
		});

		it('are left alone while their tile is not shown', async () => {
			const tiles = Array.from({ length: 61 }, (_, i) =>
				stream(i + 1, {
					kind: 'stream',
					url: `https://v.example/${i}.mp4`,
					opens: i === 60,
				})
			);
			respond(tiles, { dead: [], waiting: 0 });
			render(<HttpStreams imdbId="tt1234567" seasonNum={1} />);
			expect(await screen.findAllByTestId('http-stream-tile')).toHaveLength(60);
			const more = screen.getByRole('button', { name: 'Show More Results' });
			expect(checks()).toHaveLength(0);
			fireEvent.click(more);
			await waitFor(() => expect(checks()).toHaveLength(1));
		});

		it('are not asked about when no link depends on the resolver', async () => {
			respond([stream(1)], { dead: [], waiting: 0 });
			render(<HttpStreams lockers imdbId="tt1234567" seasonNum={1} />);
			await screen.findByTestId('http-stream-card');
			expect(checks()).toHaveLength(0);
		});
	});

	it('opens the parts of a split file from one button', async () => {
		serve(
			[1, 2].map((n) =>
				stream(n, { kind: 'file', url: `https://host.example/${n}/A.part0${n}.rar` })
			)
		);
		render(<HttpStreams lockers imdbId="tt1234567" seasonNum={1} />);

		const parts = await screen.findByRole('button', { name: 'host.example · 2 parts' });
		expect(screen.queryAllByRole('link')).toHaveLength(0);
		fireEvent.click(parts);
		expect(parts).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByRole('link', { name: 'part 2' })).toHaveAttribute(
			'href',
			'https://host.example/2/A.part02.rar'
		);
	});

	it('says when there is nothing, and offers another try after a failure', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
		render(<HttpStreams imdbId="tt1234567" />);
		const again = await screen.findByRole('button', { name: 'Try again' });
		serve([]);
		fireEvent.click(again);
		expect(await screen.findByText('No HTTP streams found.')).toBeInTheDocument();
	});

	describe('stream tiles', () => {
		const film = { season: null, episode: null };
		const tiles = () =>
			screen.getAllByTestId('http-stream-tile').map((t) => t.getAttribute('aria-label'));

		it('shows each stream as a tile, the best picture first', async () => {
			serve([
				stream(-3, { ...film, kind: 'stream', source: 'Vee', quality: '480p' }),
				stream(-2, { ...film, kind: 'stream', source: 'Vee', quality: '480p' }),
				stream(-1, {
					...film,
					kind: 'stream',
					source: 'Tee',
					quality: '2160p',
					language: 'English',
				}),
			]);
			render(<HttpStreams imdbId="tt1234567" />);
			await screen.findAllByTestId('http-stream-tile');
			expect(tiles()).toEqual([
				'Tee · 2160p · English',
				'Vee · 480p · #1',
				'Vee · 480p · #2',
			]);
			expect(screen.queryByTestId('http-stream-card')).not.toBeInTheDocument();
			// Everything here plays, so there is nothing to narrow to
			expect(screen.queryByRole('button', { name: /^Watch/ })).not.toBeInTheDocument();
		});

		it('names the episode only while several are shown', async () => {
			serve([
				stream(1, { kind: 'stream', episode: 2, label: 'Two' }),
				stream(2, { kind: 'stream', episode: 1, label: 'One' }),
			]);
			const props = { imdbId: 'tt1234567', seasonNum: 1, onEpisode: vi.fn() };
			const { rerender } = render(<HttpStreams {...props} />);
			await screen.findAllByTestId('http-stream-tile');
			expect(tiles()).toEqual(['S01E01 · host.example · One', 'S01E02 · host.example · Two']);
			rerender(<HttpStreams {...props} episode={2} />);
			expect(tiles()).toEqual(['host.example · Two']);
		});
	});

	it('never asks the players on the File Lockers tab', async () => {
		fetchMock.mockResolvedValue({ ok: true, json: async () => ({ streams: [] }) });
		render(<HttpStreams lockers imdbId="tt1234567" />);
		expect(await screen.findByText('No file locker links found.')).toBeInTheDocument();
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	describe('live streams', () => {
		const live = (id: number, over: Partial<HttpStream> = {}) =>
			stream(id, {
				kind: 'stream',
				url: `https://cdn.example/${-id}.mp4`,
				source: 'Player One',
				...over,
			});
		const route = (saved: HttpStream[], found: () => Promise<object>) =>
			fetchMock.mockImplementation(async (url: string) =>
				url.includes('/live')
					? found()
					: { ok: true, json: async () => ({ streams: saved, live: true }) }
			);
		const asked = () => fetchMock.mock.calls.map(([url]) => url).filter((u) => /live/.test(u));

		it('joins a film without holding up its saved links', async () => {
			let found = (_: object) => {};
			route(
				[
					stream(1, {
						kind: 'stream',
						url: 'https://cdn.example/Film.mp4',
						season: null,
						episode: null,
					}),
				],
				() => new Promise((r) => (found = r))
			);
			render(<HttpStreams imdbId="tt1234567" />);
			await screen.findByRole('button', { name: 'cdn.example · A Show' });
			expect(asked()).toEqual(['/api/http-streams/live?imdbId=tt1234567']);
			const streams = [live(-1, { season: null, episode: null, quality: '1080p' })];
			found({ ok: true, json: async () => ({ streams }) });
			expect(
				await screen.findByRole('button', { name: 'Player One · 1080p' })
			).toBeInTheDocument();
			expect(count()).toBe('2/2');
		});

		it("asks for a show only once an episode is picked, and never shows another's", async () => {
			route([], async () => ({ ok: true, json: async () => ({ streams: [live(-1)] }) }));
			const props = {
				imdbId: 'tt1234567',
				seasonNum: 1,
				episodeCount: 2,
				onEpisode: vi.fn(),
			};
			const { rerender } = render(<HttpStreams {...props} />);
			await screen.findByText('No saved links. Pick an episode to look for live streams.');
			expect(asked()).toEqual([]);
			// Nothing is saved for either, so only a live lookup can tell
			const nav = within(screen.getByTestId('http-episode-nav'));
			expect(nav.getByRole('button', { name: /^02/ })).toBeEnabled();

			rerender(<HttpStreams {...props} episode={1} />);
			await screen.findByRole('button', { name: 'Player One' });
			expect(asked()).toEqual([
				'/api/http-streams/live?imdbId=tt1234567&seasonNum=1&episode=1',
			]);
			route([], () => new Promise(() => {}));
			rerender(<HttpStreams {...props} episode={2} />);
			expect(screen.queryByRole('button', { name: 'Player One' })).not.toBeInTheDocument();
			expect(screen.getByText('Looking for live streams...')).toBeInTheDocument();
		});

		it('asks again on coming back to an episode, showing nothing old meanwhile', async () => {
			route([], async () => ({ ok: true, json: async () => ({ streams: [live(-1)] }) }));
			const props = {
				imdbId: 'tt1234567',
				seasonNum: 1,
				episodeCount: 2,
				onEpisode: vi.fn(),
			};
			const { rerender } = render(<HttpStreams {...props} episode={1} />);
			await screen.findByRole('button', { name: 'Player One' });
			rerender(<HttpStreams {...props} episode={null} />);
			route([], () => new Promise(() => {}));
			rerender(<HttpStreams {...props} episode={1} />);
			expect(screen.queryByRole('button', { name: 'Player One' })).not.toBeInTheDocument();
			expect(screen.getByText('Looking for live streams...')).toBeInTheDocument();
		});

		it('does not send the viewer to pick an episode when there is none to pick', async () => {
			route([], async () => ({ ok: true, json: async () => ({ streams: [] }) }));
			render(<HttpStreams imdbId="tt1234567" seasonNum={1} onEpisode={vi.fn()} />);
			expect(await screen.findByText('No HTTP streams found.')).toBeInTheDocument();
			expect(screen.queryByText(/Pick an episode/)).not.toBeInTheDocument();
		});

		it('is quiet when the players do not answer', async () => {
			route([], async () => ({ ok: false }));
			render(<HttpStreams imdbId="tt1234567" />);
			expect(await screen.findByText('No HTTP streams found.')).toBeInTheDocument();
		});
	});

	it("never shows one season's links on another", async () => {
		serve([stream(1, { title: 'First season' })]);
		const { rerender } = render(<HttpStreams lockers imdbId="tt1234567" seasonNum={1} />);
		await screen.findByText('First season');
		fetchMock.mockReturnValue(new Promise(() => {}));
		rerender(<HttpStreams lockers imdbId="tt1234567" seasonNum={2} />);
		await waitFor(() => expect(screen.queryByText('First season')).not.toBeInTheDocument());
		expect(screen.getByText('Loading links...')).toBeInTheDocument();
	});
});
