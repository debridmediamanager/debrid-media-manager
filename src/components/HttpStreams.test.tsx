import type { HttpStream } from '@/utils/httpStreams';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HttpStreams from './HttpStreams';

const stream = (id: number, over: Partial<HttpStream> = {}): HttpStream => ({
	id,
	title: 'A Show',
	kind: 'embed',
	url: `https://player.example/e/${id}`,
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
		fetchMock.mockReset();
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('links out in a new tab without telling the site where from', async () => {
		serve([stream(1, { season: null, episode: null, quality: '1080p' })]);
		render(<HttpStreams imdbId="tt1234567" />);

		const link = await screen.findByRole('link', { name: 'player.example · 1080p' });
		expect(link).toHaveAttribute('href', 'https://player.example/e/1');
		expect(link).toHaveAttribute('target', '_blank');
		expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
		expect(fetchMock.mock.calls[0][0]).toBe('/api/http-streams?imdbId=tt1234567');
		// A film has no season to be missing
		expect(screen.queryByText(/Season not stated/)).not.toBeInTheDocument();
	});

	it('counts the chips, filters by the one picked and by kind', async () => {
		serve([
			stream(1),
			stream(2, { episode: 2, kind: 'file' }),
			stream(3, { episode: null }),
			stream(4, { season: null, episode: null }),
		]);
		const onEpisode = vi.fn();
		const props = { imdbId: 'tt1234567', seasonNum: 1, episodeCount: 3, onEpisode };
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
		fireEvent.click(screen.getByRole('button', { name: 'Download (1)' }));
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
		render(<HttpStreams imdbId="tt1234567" seasonNum={1} />);

		fireEvent.click(await screen.findByRole('button', { name: '62 more' }));
		expect(screen.getAllByRole('link')).toHaveLength(56);
		fireEvent.click(screen.getByRole('button', { name: '14 more' }));
		expect(screen.getAllByRole('link')).toHaveLength(70);
		fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
		expect(screen.getAllByRole('link')).toHaveLength(8);
	});

	it('opens the parts of a split file from one button', async () => {
		serve(
			[1, 2].map((n) =>
				stream(n, { kind: 'file', url: `https://host.example/${n}/A.part0${n}.rar` })
			)
		);
		render(<HttpStreams imdbId="tt1234567" seasonNum={1} />);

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

	it("never shows one season's links on another", async () => {
		serve([stream(1, { title: 'First season' })]);
		const { rerender } = render(<HttpStreams imdbId="tt1234567" seasonNum={1} />);
		await screen.findByText('First season');
		fetchMock.mockReturnValue(new Promise(() => {}));
		rerender(<HttpStreams imdbId="tt1234567" seasonNum={2} />);
		await waitFor(() => expect(screen.queryByText('First season')).not.toBeInTheDocument());
		expect(screen.getByText('Loading links...')).toBeInTheDocument();
	});
});
