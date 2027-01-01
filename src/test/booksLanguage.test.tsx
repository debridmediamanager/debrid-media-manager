import BooksPage from '@/pages/books';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/components/BookCounts', () => ({ default: () => null }));
vi.mock('@/components/IndexerSetup', () => ({
	SponsorStrip: () => null,
}));
vi.mock('@/hooks/auth', () => ({
	usePremiumizeCredential: () => null,
	useRealDebridAccessToken: () => [null, false, false],
	useAllDebridApiKey: () => null,
	useTorBoxAccessToken: () => 'test',
}));
vi.mock('@/hooks/useSponsor', () => ({
	useSponsor: () => ({ isSponsor: true }),
	sponsorHeaders: () => ({}),
}));
vi.mock('react-hot-toast', () => ({ toast: { error: vi.fn() }, Toaster: () => null }));

afterEach(() => vi.unstubAllGlobals());

const book = (id: number, md5: string, collection: string, language: string) => ({
	id,
	title: `Example ${id}`,
	author: 'Author',
	year: '2001',
	ext: 'epub',
	language,
	size: 1000,
	md5: md5.repeat(32),
	collection,
	providers: ['tb'],
});

it('shows the language of each ebook, from whichever copy has it', async () => {
	const results = [
		book(1, 'a', 'zlib3', 'Spanish'),
		// One file in two collections: LibGen has no language for it.
		book(2, 'b', 'libgen', ''),
		book(3, 'b', 'ia', 'German'),
		book(4, 'c', 'zlib', ''),
	];
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ results, hasMore: false })));
	render(<BooksPage />);
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: 'Example' } });
	fireEvent.click(screen.getByRole('button', { name: 'Search' }));
	const cards = within(await screen.findByTestId('books-results')).getAllByRole('listitem');
	expect(cards).toHaveLength(3);
	expect(cards[0]).toHaveTextContent('Author · 2001 · Spanish · EPUB · 1 KB · Z-Library 3');
	expect(cards[1]).toHaveTextContent('Author · 2001 · German · EPUB · 1 KB · LibGen');
	expect(cards[2]).toHaveTextContent('Author · 2001 · EPUB · 1 KB · Z-Library');
});
