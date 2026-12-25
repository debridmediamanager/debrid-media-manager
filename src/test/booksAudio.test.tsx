import BooksPage from '@/pages/books';
import { handleAddAsMagnetInPm, handleAddAsMagnetInTb } from '@/utils/addMagnet';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/components/BookCounts', () => ({ default: () => null }));
vi.mock('@/components/IndexerSetup', () => ({
	SponsorStrip: () => null,
}));
vi.mock('@/hooks/auth', () => ({
	usePremiumizeCredential: () => null,
	useRealDebridAccessToken: () => [null, false, false],
	useAllDebridApiKey: () => null,
	useTorBoxAccessToken: () => 'tb-key',
}));
vi.mock('@/hooks/useSponsor', () => ({
	useSponsor: () => ({ isSponsor: true }),
	sponsorHeaders: () => ({}),
}));
vi.mock('@/utils/addMagnet', () => ({
	handleAddAsMagnetInTb: vi.fn().mockResolvedValue(undefined),
	handleAddAsMagnetInPm: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('react-hot-toast', () => ({ toast: { error: vi.fn() }, Toaster: () => null }));

// Two real AudiobookBay posts (fixture audiobooks-2026-12-20.tsv): Dune Messiah was
// cached on TorBox and Premiumize on 2026-12-20, Dune on neither.
const audiobook = (id: number, title: string, btih: string, cached: string[]) => ({
	id,
	btih,
	title,
	authors: '',
	narrators: '',
	format: '',
	bitrate: '',
	language: 'English',
	published: '2011-02-03',
	size: 355446292,
	fileCount: 78,
	cached,
	checked: true,
	trackers: ['udp://tracker.opentrackr.org:1337/announce'],
});
const MESSIAH = audiobook(2943, 'Dune Messiah', 'dc939d52665d91614d2ca80ce7000e855885dcb0', [
	'tb',
	'pm',
]);
const DUNE = audiobook(2942, 'Dune', '91f10f71a878d435679b21943c8ad3c31cfb170d', []);

afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	localStorage.clear();
});

const search = (q: string) => {
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: q } });
	fireEvent.submit(screen.getByTestId('books-query').closest('form')!);
};

it('searches audiobooks, marks the uncached one and adds either to TorBox as a magnet', async () => {
	const fetch = vi
		.fn()
		.mockResolvedValue(Response.json({ results: [DUNE, MESSIAH], hasMore: false }));
	vi.stubGlobal('fetch', fetch);
	render(<BooksPage />);
	fireEvent.click(screen.getByTestId('books-kind-audio'));
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: 'Dune' } });
	fireEvent.submit(screen.getByTestId('books-query').closest('form')!);
	const list = await screen.findByTestId('audiobooks-results');
	expect(fetch.mock.calls[0][0]).toBe('/api/books/search?q=Dune&page=0&kind=audio');

	const [dune, messiah] = within(list).getAllByRole('listitem');
	expect(within(dune).getByText('Not cached')).toBeTruthy();
	expect(within(messiah).queryByText('Not cached')).toBeNull();
	expect(
		within(messiah)
			.getByRole('button', { name: /TorBox/ })
			.getAttribute('title')
	).toMatch(/^Cached on TorBox/);
	expect(within(messiah).getByRole('button', { name: /TorBox/ })).toHaveClass('border-[#4f46e5]');
	expect(within(messiah).getByRole('button', { name: /Premiumize/ })).toHaveClass(
		'border-[#aa0000]'
	);
	expect(within(dune).getByRole('button', { name: /TorBox/ })).toHaveClass('border-gray-600');
	// Premiumize is not logged in, so its button waits for that.
	expect(within(messiah).getByRole('button', { name: /Premiumize/ })).toHaveProperty(
		'disabled',
		true
	);

	fireEvent.click(within(dune).getByRole('button', { name: /TorBox/ }));
	await waitFor(() => expect(handleAddAsMagnetInTb).toHaveBeenCalledTimes(1));
	const magnet = vi.mocked(handleAddAsMagnetInTb).mock.calls[0][1];
	expect(vi.mocked(handleAddAsMagnetInTb).mock.calls[0][0]).toBe('tb-key');
	expect(magnet).toMatch(
		/^magnet:\?xt=urn:btih:91f10f71a878d435679b21943c8ad3c31cfb170d&dn=Dune&tr=/
	);
	expect(handleAddAsMagnetInPm).not.toHaveBeenCalled();
	expect(vi.mocked(handleAddAsMagnetInTb).mock.calls[0][4]).toEqual({ cacheOnly: false });
});

it('keeps TorBox adds cache-only when Settings asks for it', async () => {
	localStorage.setItem('settings:tbCacheOnly', 'true');
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue(Response.json({ results: [DUNE], hasMore: false }))
	);
	render(<BooksPage />);
	fireEvent.click(screen.getByTestId('books-kind-audio'));
	search('Dune');
	const list = await screen.findByTestId('audiobooks-results');
	// The button must not promise a download that the cache-only add will refuse.
	expect(
		within(list)
			.getByRole('button', { name: /TorBox/ })
			.getAttribute('title')
	).toBe(
		'Not seen cached on TorBox: your Settings add only cached releases, so TorBox may refuse it'
	);
	fireEvent.click(within(list).getByRole('button', { name: /TorBox/ }));
	await waitFor(() => expect(handleAddAsMagnetInTb).toHaveBeenCalledTimes(1));
	expect(vi.mocked(handleAddAsMagnetInTb).mock.calls[0][4]).toEqual({ cacheOnly: true });
});

it('says a never-checked audiobook was not checked, also under cache-only', async () => {
	localStorage.setItem('settings:tbCacheOnly', 'true');
	vi.stubGlobal(
		'fetch',
		vi
			.fn()
			.mockResolvedValue(
				Response.json({ results: [{ ...DUNE, checked: false }], hasMore: false })
			)
	);
	render(<BooksPage />);
	fireEvent.click(screen.getByTestId('books-kind-audio'));
	search('Dune');
	const list = await screen.findByTestId('audiobooks-results');
	expect(
		within(list)
			.getByRole('button', { name: /TorBox/ })
			.getAttribute('title')
	).toMatch(/^Not checked on TorBox: your Settings add only cached releases/);
});

it('does not call a never-checked audiobook uncached', async () => {
	vi.stubGlobal(
		'fetch',
		vi
			.fn()
			.mockResolvedValue(
				Response.json({ results: [{ ...DUNE, checked: false }], hasMore: false })
			)
	);
	render(<BooksPage />);
	fireEvent.click(screen.getByTestId('books-kind-audio'));
	search('Dune');
	const list = await screen.findByTestId('audiobooks-results');
	expect(within(list).queryByText('Not cached')).toBeNull();
	expect(
		within(list)
			.getByRole('button', { name: /TorBox/ })
			.getAttribute('title')
	).toMatch(/^Not checked on TorBox yet/);
});

it('drops an ebook answer that arrives after switching to audiobooks', async () => {
	let answerEbooks!: (r: Response) => void;
	const fetch = vi.fn((url: string) =>
		url.includes('kind=audio')
			? Promise.resolve(Response.json({ results: [MESSIAH], hasMore: true }))
			: new Promise<Response>((resolve) => (answerEbooks = resolve))
	);
	vi.stubGlobal('fetch', fetch);
	render(<BooksPage />);
	search('Dune');
	fireEvent.click(screen.getByTestId('books-kind-audio'));
	await screen.findByTestId('audiobooks-results');
	answerEbooks(
		Response.json({
			results: [
				{ id: 1, md5: null, title: 'Dune ebook', size: 1, providers: ['tb'], ext: 'epub' },
			],
			hasMore: false,
		})
	);
	await new Promise((r) => setTimeout(r, 20));
	expect(screen.queryByText('Dune ebook')).toBeNull();
	expect(screen.getByText('Dune Messiah')).toBeTruthy();
	fireEvent.click(screen.getByRole('button', { name: 'More' }));
	await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
	expect(fetch.mock.calls[2][0]).toBe('/api/books/search?q=Dune&page=1&kind=audio');
});

it('marks an ebook no service holds and gives it no download button', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue(
			Response.json({
				results: [
					{
						id: 9,
						md5: '797d00501d4bc4032f39dd6dd02933ce',
						title: 'Herz im Schneegestöber (German Edition)',
						author: '',
						year: '',
						ext: 'epub',
						language: '',
						size: 1000,
						collection: 'zlib',
						providers: [],
					},
				],
				hasMore: false,
			})
		)
	);
	render(<BooksPage />);
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: 'Schneegestöber' } });
	fireEvent.submit(screen.getByTestId('books-query').closest('form')!);
	const list = await screen.findByTestId('books-results');
	await waitFor(() => expect(within(list).getByText('Not cached')).toBeTruthy());
	expect(within(list).queryAllByRole('button')).toHaveLength(0);
});
