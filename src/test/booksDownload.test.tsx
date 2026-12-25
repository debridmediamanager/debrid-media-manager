import BooksPage from '@/pages/books';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Blob as NodeBlob } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toast } from 'react-hot-toast';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/components/BookCounts', () => ({ default: () => null }));
vi.mock('@/components/IndexerSetup', () => ({
	SponsorStrip: () => null,
}));
vi.mock('@/hooks/auth', () => ({
	usePremiumizeCredential: () => 'test',
	useRealDebridAccessToken: () => ['rd-test', false, false],
	useAllDebridApiKey: () => 'ad-test',
	useTorBoxAccessToken: () => null,
}));
vi.mock('@/hooks/useSponsor', () => ({
	useSponsor: () => ({ isSponsor: true }),
	sponsorHeaders: () => ({}),
}));
vi.mock('react-hot-toast', () => ({ toast: { error: vi.fn() }, Toaster: () => null }));

// Reuse a recorded provider response as a binary payload, including a split
// inside the response. A same-length bit flip passes all HTTP length checks.
const bytes = readFileSync(
	join(__dirname, '../services/books/__fixtures__/pm-r_752000.zip.centraldir.bin')
);
const md5 = createHash('md5').update(bytes).digest('hex');
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});
it.each([
	[false, true],
	[true, true],
	[false, false],
	[true, false],
])('stream fallback %s, corrupt %s', async (fallback, corrupt) => {
	const save = vi.fn().mockReturnValue('blob:test');
	vi.stubGlobal('Blob', NodeBlob);
	vi.stubGlobal(
		'URL',
		class extends URL {
			static createObjectURL = save;
			static revokeObjectURL = vi.fn();
		}
	);
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
	const book = {
		id: 1,
		title: 'Example',
		size: bytes.length,
		md5,
		providers: ['pm'],
		ext: 'pdf',
	};
	const data = Buffer.from(bytes);
	if (corrupt) data[99] ^= 1;
	const fetch = vi
		.fn()
		.mockResolvedValueOnce(Response.json({ results: [book], hasMore: false }))
		.mockResolvedValueOnce(
			Response.json({
				ranges: [
					{ url: 'part1', start: 0, end: 53 },
					{ url: 'part2', start: 0, end: data.length - 55 },
				],
				length: data.length,
				filename: 'test.pdf',
			})
		);
	if (fallback)
		fetch.mockRejectedValueOnce(new Error('CORS')).mockResolvedValueOnce(new Response(data));
	else
		fetch
			.mockResolvedValueOnce(new Response(data.subarray(0, 54), { status: 206 }))
			.mockResolvedValueOnce(new Response(data.subarray(54), { status: 206 }));
	vi.stubGlobal('fetch', fetch);
	render(<BooksPage />);
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: 'Example' } });
	fireEvent.click(screen.getByRole('button', { name: 'Search' }));
	fireEvent.click(await screen.findByRole('button', { name: 'Premiumize' }));
	await waitFor(() =>
		expect(save.mock.calls.length + vi.mocked(toast.error).mock.calls.length).toBe(1)
	);
	if (corrupt) {
		expect(save).not.toHaveBeenCalled();
		expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/match/i));
	} else expect(save).toHaveBeenCalledOnce();
	expect(fetch).toHaveBeenCalledTimes(4);
	expect(JSON.parse(fetch.mock.calls[1][1].body).md5).toBe(md5);
	if (fallback) expect(JSON.parse(fetch.mock.calls[3][1].body).md5).toBe(md5);
});

it('groups identical bytes across result pages without losing either provider path', async () => {
	const { default: copies } = await import('./fixtures/books/repeated-file.json');
	vi.stubGlobal(
		'fetch',
		vi
			.fn()
			.mockResolvedValueOnce(Response.json({ results: [copies[0]], hasMore: true }))
			.mockResolvedValueOnce(Response.json({ results: [copies[1]], hasMore: false }))
	);
	render(<BooksPage />);
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: copies[0].title } });
	fireEvent.click(screen.getByRole('button', { name: 'Search' }));
	fireEvent.click(await screen.findByRole('button', { name: 'More' }));
	await waitFor(() => expect(screen.queryByRole('button', { name: 'More' })).toBeNull());
	expect(screen.getAllByRole('listitem')).toHaveLength(1);
	for (const button of screen.getAllByRole('button', { name: /TorBox/ })) {
		expect(button).toHaveClass('border-[#4f46e5]');
	}
	expect(screen.getByTestId('books-results').querySelectorAll('button')).toHaveLength(2);
});

it.each([
	['ad', 'AllDebrid'],
	['rd', 'Real-Debrid'],
])(
	'preflights %s without sending the service key and explains missing extension',
	async (provider, label) => {
		const book = {
			id: 1,
			title: 'Example',
			size: bytes.length,
			md5,
			providers: [provider],
			ext: 'pdf',
		};
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ results: [book], hasMore: false }))
			.mockResolvedValueOnce(Response.json({ kind: 'local', book }));
		vi.stubGlobal('fetch', fetch);
		const post = vi.spyOn(window, 'postMessage').mockImplementation((req, origin) => {
			window.dispatchEvent(
				new MessageEvent('message', {
					source: window,
					origin: String(origin),
					data: { type: 'dmm-books-response', id: req.id, ok: false },
				})
			);
		});
		render(<BooksPage />);
		fireEvent.change(screen.getByTestId('books-query'), { target: { value: 'Example' } });
		fireEvent.click(screen.getByRole('button', { name: 'Search' }));
		fireEvent.click(await screen.findByRole('button', { name: label }));
		expect((await screen.findByRole('alert')).textContent).toMatch(/Install or update/);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(fetch.mock.calls[1][1].headers).not.toHaveProperty('Authorization');
		expect(post).toHaveBeenCalledWith(
			expect.objectContaining({ op: 'ping', provider }),
			location.origin
		);
		expect(JSON.stringify(post.mock.calls)).not.toContain(provider + '-test');
	}
);
