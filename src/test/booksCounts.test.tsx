import BooksPage from '@/pages/books';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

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

// Production on 2026-12-23.
const counts = {
	ebook: { total: 4092509, cached: { tb: 3139166, pm: 799558, ad: 204509, rd: 240350 } },
	audio: { total: 175769, cached: { tb: 13865, pm: 13691 } },
};
const serve = (answer: () => Response) =>
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) =>
			String(url).startsWith('/api/books/counts')
				? answer()
				: Response.json({ results: [], hasMore: false })
		)
	);
afterEach(() => vi.unstubAllGlobals());

it('shows what each service holds until something is searched', async () => {
	serve(() => Response.json(counts));
	render(<BooksPage />);
	const box = within(await screen.findByTestId('books-counts'));
	expect(box.getByText(/4,092,509 books and papers/)).toBeInTheDocument();
	expect(box.getAllByRole('listitem').map((li) => li.textContent?.trim())).toEqual([
		'3,139,166 TorBox',
		'799,558 Premiumize & Offcloud',
		'240,350 Real-Debrid',
		'204,509 AllDebrid',
	]);
	const [tb, shared, rd, ad] = box.getAllByRole('listitem');
	expect(tb).toHaveClass('border-[#4f46e5]');
	expect(rd).toHaveClass('border-[#b5d496]');
	expect(ad).toHaveClass('border-[#fbc730]');
	expect(shared).toHaveClass('border-gray-600');
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: 'Example' } });
	expect(screen.getByTestId('books-counts')).toBeInTheDocument();
	fireEvent.click(screen.getByRole('button', { name: 'Search' }));
	await screen.findByText(/Nothing found/);
	expect(screen.queryByTestId('books-counts')).toBeNull();
});

it('shows the audiobook numbers on the Audiobooks side', async () => {
	serve(() => Response.json(counts));
	render(<BooksPage />);
	await screen.findByTestId('books-counts');
	fireEvent.click(screen.getByTestId('books-kind-audio'));
	const box = within(await screen.findByTestId('books-counts'));
	expect(box.getByText(/175,769 audiobooks/)).toBeInTheDocument();
	expect(box.getAllByRole('listitem')).toHaveLength(2);
});

it('shows nothing when the counts are unavailable', async () => {
	serve(() => Response.json({ error: 'x' }, { status: 503 }));
	render(<BooksPage />);
	await waitFor(() => expect(fetch).toHaveBeenCalled());
	// Let the answer arrive before looking, and before the test environment goes away.
	await act(async () => new Promise((done) => setTimeout(done, 20)));
	expect(screen.queryByTestId('books-counts')).toBeNull();
});
