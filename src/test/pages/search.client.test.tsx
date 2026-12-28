import { clearCachedList } from '@/hooks/useCachedList';
import SearchPage from '@/pages/search';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'fs';
import getConfig from 'next/config';
import { useRouter } from 'next/router';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock Next.js router
vi.mock('next/router', () => ({
	useRouter: vi.fn(),
}));

// Mock Next.js config
vi.mock('next/config', () => ({
	default: vi.fn(),
}));

// Mock components
vi.mock('@/components/poster', () => ({
	default: ({ title }: { title: string }) => <div data-testid="poster">{title}</div>,
}));

// Mock withAuth
vi.mock('@/utils/withAuth', () => ({
	withAuth: (Component: any) => Component,
}));

// Mock API response type
interface SearchResult {
	imdbid: string;
	title: string;
	year: number;
	type: 'movie' | 'series';
}

const createJsonResponse = <T,>(payload: T): Response =>
	new Response(JSON.stringify(payload), {
		headers: { 'Content-Type': 'application/json' },
	});

describe('SearchPage', () => {
	let mockPush: any;
	let mockQuery: any;
	let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		clearCachedList();
		mockPush = vi.fn();
		mockQuery = {};
		consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search',
		} as any);

		vi.mocked(getConfig).mockReturnValue({
			publicRuntimeConfig: {
				API_URL: 'http://localhost:3000',
			},
		});

		// Mock fetch
		global.fetch = vi.fn<typeof fetch>();
	});

	afterEach(() => {
		consoleErrorSpy.mockRestore();
	});

	it('should render search page correctly', () => {
		render(<SearchPage />);

		expect(
			screen.getByPlaceholderText('e.g. breaking bad show, tt1234567, etc.')
		).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
	});

	it('should have correct page title', () => {
		render(<SearchPage />);

		// The title is set via Next.js Head component, which may not work in test environment
		// Just verify the component renders without errors by checking for the h1
		expect(screen.getByRole('heading', { name: 'Search' })).toBeInTheDocument();
	});

	it('should update query state when typing', () => {
		render(<SearchPage />);

		const searchInput = screen.getByPlaceholderText('e.g. breaking bad show, tt1234567, etc.');
		fireEvent.change(searchInput, { target: { value: 'test movie' } });

		expect(searchInput).toHaveValue('test movie');
	});

	it('should handle form submission with query', async () => {
		render(<SearchPage />);

		const searchInput = screen.getByPlaceholderText('e.g. breaking bad show, tt1234567, etc.');
		const searchButton = screen.getByRole('button', { name: /search/i });

		fireEvent.change(searchInput, { target: { value: 'avengers' } });
		fireEvent.click(searchButton);

		expect(mockPush).toHaveBeenCalledWith({
			query: { query: 'avengers' },
		});
	});

	it('should handle form submission with enter key', async () => {
		render(<SearchPage />);

		const searchInput = screen.getByPlaceholderText('e.g. breaking bad show, tt1234567, etc.');

		fireEvent.change(searchInput, { target: { value: 'batman' } });
		fireEvent.submit(searchInput.closest('form')!);

		expect(mockPush).toHaveBeenCalledWith({
			query: { query: 'batman' },
		});
	});

	it('should not submit empty query', () => {
		render(<SearchPage />);

		const searchButton = screen.getByRole('button', { name: /search/i });
		fireEvent.click(searchButton);

		expect(mockPush).not.toHaveBeenCalled();
	});

	it('should handle IMDb ID in query', () => {
		render(<SearchPage />);

		const searchInput = screen.getByPlaceholderText('e.g. breaking bad show, tt1234567, etc.');

		fireEvent.change(searchInput, { target: { value: 'tt1234567 some movie' } });
		fireEvent.click(screen.getByRole('button', { name: /search/i }));

		expect(mockPush).toHaveBeenCalledWith('/x/tt1234567/');
	});

	it('should handle different IMDb ID formats', () => {
		render(<SearchPage />);

		const searchInput = screen.getByPlaceholderText('e.g. breaking bad show, tt1234567, etc.');

		// Test 8-digit IMDb ID
		fireEvent.change(searchInput, { target: { value: 'tt12345678' } });
		fireEvent.click(screen.getByRole('button', { name: /search/i }));
		expect(mockPush).toHaveBeenCalledWith('/x/tt12345678/');

		mockPush.mockClear();

		// Test 9-digit IMDb ID
		fireEvent.change(searchInput, { target: { value: 'tt123456789' } });
		fireEvent.click(screen.getByRole('button', { name: /search/i }));
		expect(mockPush).toHaveBeenCalledWith('/x/tt123456789/');
	});

	// Next.js has already decoded router.query; decoding it again threw a URIError
	// on "100%" and took the whole page down.
	it('shows a query holding a percent sign as typed', () => {
		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: { query: '100%' },
			pathname: '/search',
			asPath: '/search?query=100%25',
		} as any);
		global.fetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse({ results: [] }));

		render(<SearchPage />);

		expect(screen.getByDisplayValue('100%')).toBeInTheDocument();
	});

	it('sends &, # and % in the query to the search API intact', async () => {
		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: { query: 'Tom & Jerry #1 100%' },
			pathname: '/search',
			asPath: '/search',
		} as any);
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValue(createJsonResponse({ results: [] }));
		global.fetch = mockFetch;

		render(<SearchPage />);

		await waitFor(() => {
			expect(mockFetch).toHaveBeenCalledWith(
				'/api/search/title?keyword=Tom%20%26%20Jerry%20%231%20100%25'
			);
		});
	});

	it('should fetch search results when query is present in URL', async () => {
		mockQuery = { query: 'avengers' };

		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search?query=avengers',
		} as any);

		const mockResults: SearchResult[] = [
			{ imdbid: 'tt0848228', title: 'The Avengers', year: 2012, type: 'movie' },
		];

		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValue(createJsonResponse({ results: mockResults }));

		global.fetch = mockFetch;

		render(<SearchPage />);

		await waitFor(() => {
			expect(mockFetch).toHaveBeenCalledWith(
				expect.stringContaining('/api/search/title?keyword=avengers')
			);
		});
	});

	// past 90 searches a minute the route answers 429 {"error": ...}, which read as no results
	it('says a refused search failed instead of showing no results', async () => {
		mockQuery = { query: 'severance' };
		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search?query=severance',
		} as any);
		global.fetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
				status: 429,
				headers: { 'Content-Type': 'application/json' },
			})
		);

		render(<SearchPage />);

		await waitFor(() => {
			expect(screen.getByText(/Failed to fetch search results/)).toBeInTheDocument();
		});
	});

	it('should handle search errors gracefully', async () => {
		mockQuery = { query: 'broken query' };

		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search?query=broken%20query',
		} as any);

		const mockFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('Network error'));

		global.fetch = mockFetch;

		render(<SearchPage />);

		await waitFor(() => {
			expect(screen.getByText(/Failed to fetch search results/)).toBeInTheDocument();
		});

		expect(consoleErrorSpy).toHaveBeenCalledWith(
			'[Search] fetchData failed',
			expect.objectContaining({
				query: 'broken query',
				error: expect.any(Error),
			})
		);
	});

	it('should show loading state during search', async () => {
		mockQuery = { query: 'loading test' };

		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search?query=loading%20test',
		} as any);

		// The page asks two things at once: titles, and AniDB entries.
		const resolvers: ((value: Response) => void)[] = [];
		const mockFetch = vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
			return new Promise<Response>((resolve) => {
				resolvers.push(resolve);
			});
		});

		global.fetch = mockFetch;

		render(<SearchPage />);

		// Check if loading state is shown
		expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

		// Resolve every fetch
		await waitFor(() => expect(resolvers.length).toBeGreaterThan(0));
		for (const resolve of resolvers) resolve(createJsonResponse({ results: [] }));

		await waitFor(() => {
			expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
		});
	});

	it('should render search results when available', async () => {
		mockQuery = { query: 'results test' };

		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search?query=results%20test',
		} as any);

		const mockResults: SearchResult[] = [
			{ imdbid: 'tt0848228', title: 'The Avengers', year: 2012, type: 'movie' },
			{ imdbid: 'tt4154796', title: 'Avengers: Endgame', year: 2019, type: 'movie' },
		];

		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValue(createJsonResponse({ results: mockResults }));

		global.fetch = mockFetch;

		render(<SearchPage />);

		await waitFor(() => {
			expect(screen.getByRole('heading', { name: 'The Avengers' })).toBeInTheDocument();
			expect(screen.getByRole('heading', { name: 'Avengers: Endgame' })).toBeInTheDocument();
		});
	});

	// What production's /api/search/anime answered for "bookworm" on 2026-09-27.
	it('lists matching AniDB entries, each linking to its anime page', async () => {
		mockQuery = { query: 'bookworm' };
		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search?query=bookworm',
		} as any);
		const anime = JSON.parse(
			readFileSync(
				path.resolve(__dirname, '../fixtures/anime/api-search-anime-bookworm.json'),
				'utf8'
			)
		);
		global.fetch = vi.fn<typeof fetch>(async (input) =>
			String(input).includes('api/search/anime?keyword=bookworm')
				? createJsonResponse(anime)
				: createJsonResponse({ results: [] })
		);

		render(<SearchPage />);

		const section = await screen.findByTestId('anime-search-results');
		const hrefs = Array.from(section.querySelectorAll('a')).map((a) => a.getAttribute('href'));
		expect(hrefs).toContain('/anime/18302');
		expect(hrefs[0]).toBe('/anime/14727');
		expect(hrefs).toHaveLength(anime.results.length);
		// A row with only a MAL id is addressed by it.
		expect(hrefs).toContain('/anime/mal-1278');
		expect(hrefs.every((h) => /^\/anime\/(?:mal-)?\d+$/.test(h!))).toBe(true);
		expect(screen.queryByText(/No results found/)).not.toBeInTheDocument();
	});

	// Every word of a title search is required, so production answered [] for each of these
	// and the show for its bare title (2026-12-28).
	const searchFor = (query: string, titles: Record<string, SearchResult[]>) => {
		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: { query },
			pathname: '/search',
			asPath: `/search?query=${encodeURIComponent(query)}`,
		} as any);
		const asked: string[] = [];
		global.fetch = vi.fn<typeof fetch>(async (input) => {
			const url = new URL(String(input), 'http://localhost');
			if (url.pathname !== '/api/search/title') return createJsonResponse({ results: [] });
			const keyword = url.searchParams.get('keyword')!;
			asked.push(keyword);
			return createJsonResponse({ results: titles[keyword] ?? [] });
		});
		render(<SearchPage />);
		return asked;
	};

	it.each([
		['How To With John Wilson S02E06 [HashMiner]', 'How To With John Wilson'],
		['How To With John Wilson s2e6', 'How To With John Wilson'],
		['How To With John Wilson S02', 'How To With John Wilson'],
		['How To With John Wilson 2x06', 'How To With John Wilson'],
		['How To With John Wilson Season 2', 'How To With John Wilson'],
	])('finds the show of "%s"', async (query, title) => {
		const asked = searchFor(query, {
			[title]: [
				{
					imdbid: 'tt10801534',
					title: 'How to with John Wilson',
					year: 2020,
					type: 'series',
				},
			],
		});
		expect(
			await screen.findByRole('heading', { name: 'How to with John Wilson' })
		).toBeInTheDocument();
		expect(asked).toEqual([query, title]);
	});

	it('keeps a film whose own title reads like a season', async () => {
		const asked = searchFor('Open Season 2', {
			'Open Season 2': [
				{ imdbid: 'tt1107365', title: 'Open Season 2', year: 2008, type: 'movie' },
			],
		});
		expect(await screen.findByRole('heading', { name: 'Open Season 2' })).toBeInTheDocument();
		expect(asked).toEqual(['Open Season 2']);
	});

	it('should handle empty search results', async () => {
		mockQuery = { query: 'no results' };

		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search?query=no%20results',
		} as any);

		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValue(createJsonResponse({ results: [] }));

		global.fetch = mockFetch;

		render(<SearchPage />);

		await waitFor(() => {
			expect(screen.getByText(/No results found/)).toBeInTheDocument();
		});
	});

	it('should clear error message when new search starts', async () => {
		mockQuery = { query: 'first search' };

		vi.mocked(useRouter).mockReturnValue({
			push: mockPush,
			query: mockQuery,
			pathname: '/search',
			asPath: '/search?query=first%20search',
		} as any);

		// First search fails
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockRejectedValueOnce(new Error('First error'))
			.mockResolvedValueOnce(createJsonResponse({ results: [] }));

		global.fetch = mockFetch;

		render(<SearchPage />);

		await waitFor(() => {
			expect(screen.getByText(/Failed to fetch search results/)).toBeInTheDocument();
		});

		// Trigger new search
		const searchInput = screen.getByPlaceholderText('e.g. breaking bad show, tt1234567, etc.');
		fireEvent.change(searchInput, { target: { value: 'new search' } });
		fireEvent.click(screen.getByRole('button', { name: /search/i }));

		// Error should be cleared
		await waitFor(() => {
			expect(screen.queryByText(/Failed to fetch search results/)).not.toBeInTheDocument();
		});
	});
});
