import BooksPage from '@/pages/books';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/components/BookCounts', () => ({ default: () => null }));
vi.mock('@/components/IndexerSetup', () => ({
	BackToDashboard: () => null,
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

it.each([
	['upload', "Anna's Archive uploads"],
	['duxiu', 'DuXiu'],
])('names the %s source', async (collection, label) => {
	const book = {
		id: 1,
		title: 'Example',
		author: '',
		year: '',
		ext: 'epub',
		language: '',
		size: 1000,
		md5: '0'.repeat(32),
		collection,
		providers: ['tb'],
	};
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue(Response.json({ results: [book], hasMore: false }))
	);
	render(<BooksPage />);
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: 'Example' } });
	fireEvent.click(screen.getByRole('button', { name: 'Search' }));
	expect(await screen.findByText(new RegExp(`${label}$`))).toBeInTheDocument();
});
