import BooksPage from '@/pages/books';
import work from '@/services/books/__fixtures__/openalex-joss-00024.json';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/BookCounts', () => ({ default: () => null }));
vi.mock('@/components/IndexerSetup', () => ({
	SponsorStrip: () => null,
}));
vi.mock('@/hooks/auth', () => ({
	useRealDebridAccessToken: () => [null, false, false],
	useAllDebridApiKey: () => null,
	useTorBoxAccessToken: () => null,
	usePremiumizeCredential: () => null,
}));
vi.mock('@/hooks/useSponsor', () => ({
	useSponsor: () => ({ isSponsor: true }),
	sponsorHeaders: () => ({ 'x-dmm-sponsor': 'fixture' }),
}));

afterEach(() => vi.unstubAllGlobals());

describe('OpenAlex on Books', () => {
	it('only sends the DOI on request and offers a PDF link even without a DMM match', async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ results: [], hasMore: false }))
			.mockResolvedValueOnce(Response.json(work))
			.mockResolvedValueOnce(Response.json({ results: [], hasMore: false }));
		vi.stubGlobal('fetch', fetch);
		render(<BooksPage />);
		const input = screen.getByTestId('books-query');
		const search = screen.getByRole('button', { name: 'Search' });
		fireEvent.change(input, { target: { value: work.doi } });
		expect(fetch).not.toHaveBeenCalled();
		fireEvent.click(search);
		await screen.findByText(/Nothing found/);
		expect(fetch).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole('button', { name: /Find open PDF via OpenAlex/ }));
		const pdf = await screen.findByRole('link', { name: /Open PDF/ });
		expect(pdf).toHaveAttribute('href', work.best_oa_location.pdf_url);
		expect(pdf).toHaveAttribute('rel', 'noopener noreferrer');
		expect(fetch).toHaveBeenCalledTimes(2);
		const [url, options] = fetch.mock.calls[1];
		expect(url).toBe(
			'https://api.openalex.org/works/doi:10.21105%2Fjoss.00024?select=doi,best_oa_location,locations'
		);
		expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
		expect(options.headers).toBeUndefined();
		fireEvent.change(input, { target: { value: 'Dune' } });
		expect(screen.queryByText(/OpenAlex|Open PDF/)).toBeNull();
		fireEvent.click(search);
		await screen.findByText(/Nothing found.*Dune/);
		expect(screen.queryByText(/OpenAlex|Open PDF/)).toBeNull();
	});

	it('allows retry after an outage, then reports a missing paper without offering a link', async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ results: [], hasMore: false }))
			.mockResolvedValueOnce(new Response(null, { status: 503 }))
			.mockResolvedValueOnce(new Response(null, { status: 404 }));
		vi.stubGlobal('fetch', fetch);
		render(<BooksPage />);
		fireEvent.change(screen.getByTestId('books-query'), { target: { value: work.doi } });
		fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		fireEvent.click(await screen.findByRole('button', { name: /Find open PDF via OpenAlex/ }));
		fireEvent.click(await screen.findByRole('button', { name: /Try again/ }));
		await screen.findByText(/no open PDF/);
		// The navigation link is the only link left when the lookup fails.
		expect(screen.getByRole('link')).toHaveAttribute('href', '/');
	});
});
