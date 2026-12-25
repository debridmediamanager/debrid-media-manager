import BooksPage from '@/pages/books';
import { downloadLocalBook, ExtensionRequired } from '@/services/books/localDownload';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Blob as NodeBlob } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toast } from 'react-hot-toast';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import copies from './fixtures/books/repeated-file.json';

const keys = vi.hoisted(() => ({}) as Record<string, string | null>);
vi.mock('@/components/BookCounts', () => ({ default: () => null }));
vi.mock('@/components/IndexerSetup', () => ({
	BackToDashboard: () => null,
	SponsorStrip: () => null,
}));
vi.mock('@/hooks/auth', () => ({
	usePremiumizeCredential: () => keys.pm,
	useRealDebridAccessToken: () => [keys.rd, false, false],
	useAllDebridApiKey: () => keys.ad,
	useTorBoxAccessToken: () => keys.tb,
}));
vi.mock('@/hooks/useSponsor', () => ({
	useSponsor: () => ({ isSponsor: true }),
	sponsorHeaders: () => ({}),
}));
vi.mock('react-hot-toast', () => ({
	toast: Object.assign(vi.fn(), { error: vi.fn() }),
	Toaster: () => null,
}));
vi.mock('@/services/books/localDownload', async (importOriginal) => ({
	ExtensionRequired: (await importOriginal<typeof import('@/services/books/localDownload')>())
		.ExtensionRequired,
	downloadLocalBook: vi.fn(),
}));

const bytes = readFileSync(
	join(__dirname, '../services/books/__fixtures__/pm-r_752000.zip.centraldir.bin')
);
const md5 = createHash('md5').update(bytes).digest('hex');
// The two copies of one file the catalog really holds, given bytes this test can serve.
const copy = (index: number, providers: string[]) => ({
	...copies[index],
	md5,
	size: bytes.length,
	providers,
});

type Answer = () => Response;
const works: Answer = () =>
	Response.json({
		kind: 'ranges',
		ranges: [{ url: 'https://cdn.example/book', start: 0, end: bytes.length - 1 }],
		length: bytes.length,
		filename: 'book.fb2',
	});
const refuses =
	(status: number, body: object): Answer =>
	() =>
		Response.json(body, { status });
const down = refuses(502, { error: 'Could not reach TorBox. Try again.' });
const gone = refuses(410, { error: 'TorBox no longer has this book cached' });

const saved = vi.fn();
let asked: string[];
let cdn: Buffer | null;

/** Shows the copies and answers each `id:provider` download as told. */
async function search(results: object[], answers: Record<string, Answer>) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url.startsWith('/api/books/search'))
				return Response.json({ results, hasMore: false });
			if (url === 'https://cdn.example/book')
				return cdn
					? new Response(new Uint8Array(cdn), { status: 206 })
					: new Response(null, { status: 400 });
			const { id, provider } = JSON.parse(init!.body as string);
			asked.push(`${id}:${provider}`);
			return answers[`${id}:${provider}`]();
		})
	);
	render(<BooksPage />);
	fireEvent.change(screen.getByTestId('books-query'), { target: { value: copies[0].title } });
	fireEvent.click(screen.getByRole('button', { name: 'Search' }));
	await screen.findByTestId('books-results');
	await screen.findByRole('listitem');
}
const choose = async (name: string) => {
	fireEvent.click(screen.getByRole('button', { name }));
	await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
};
const [A, B] = copies.map((c) => c.id);

beforeEach(() => {
	Object.assign(keys, { tb: 'tb-key', pm: 'pm-key', ad: 'ad-key', rd: 'rd-key' });
	asked = [];
	cdn = bytes;
	saved.mockReturnValue('blob:test');
	vi.stubGlobal('Blob', NodeBlob);
	vi.stubGlobal(
		'URL',
		class extends URL {
			static createObjectURL = saved;
			static revokeObjectURL = vi.fn();
		}
	);
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it('stays with the chosen source when it works', async () => {
	await search([copy(0, ['tb', 'pm'])], { [`${A}:pm`]: works });
	await choose('Premiumize');
	expect(asked).toEqual([`${A}:pm`]);
	expect(saved).toHaveBeenCalledOnce();
	expect(toast).not.toHaveBeenCalled();
});

it('tries the other copy on the same service first, then the other service', async () => {
	await search([copy(0, ['pm', 'tb']), copy(1, ['tb'])], {
		[`${A}:tb`]: down,
		[`${B}:tb`]: gone,
		[`${A}:pm`]: works,
	});
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`, `${B}:tb`, `${A}:pm`]);
	expect(saved).toHaveBeenCalledOnce();
	expect(vi.mocked(toast).mock.calls.map(([text]) => text)).toEqual([
		'TorBox failed, trying TorBox 2',
		'TorBox 2 failed, trying Premiumize',
	]);
	expect(toast.error).not.toHaveBeenCalled();
});

it('leaves the services that need the extension for last, whatever the buttons show', async () => {
	await search([copy(0, ['rd', 'ad', 'pm', 'tb'])], {
		[`${A}:tb`]: down,
		[`${A}:pm`]: down,
		[`${A}:ad`]: () => Response.json({ kind: 'local', book: copy(0, ['ad']) }),
		[`${A}:rd`]: () => Response.json({ kind: 'local', book: copy(0, ['rd']) }),
	});
	vi.mocked(downloadLocalBook)
		.mockRejectedValueOnce(new ExtensionRequired())
		.mockResolvedValueOnce({ filename: 'book.fb2', blob: new Blob([bytes]) });
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`, `${A}:pm`, `${A}:ad`, `${A}:rd`]);
	expect(saved).toHaveBeenCalledOnce();
	// The book arrived, so nothing is left to ask of the reader.
	expect(screen.queryByRole('alert')).toBeNull();
});

it('passes over the other AllDebrid copy when the key is refused', async () => {
	keys.tb = keys.pm = keys.rd = null;
	await search([copy(0, ['ad']), copy(1, ['ad'])], {
		[`${A}:ad`]: () => Response.json({ kind: 'local', book: copy(0, ['ad']) }),
	});
	vi.mocked(downloadLocalBook).mockRejectedValueOnce(
		Object.assign(new Error('AllDebrid could not prepare this book.'), {
			code: 'AUTH_BAD_APIKEY',
		})
	);
	await choose('AllDebrid');
	expect(asked).toEqual([`${A}:ad`]);
	expect(toast.error).toHaveBeenCalledExactlyOnceWith(
		'AllDebrid refused your login. Log in again.'
	);
});

it("goes on when DMM's own stream of the file breaks", async () => {
	cdn = null;
	let tries = 0;
	await search([copy(0, ['tb', 'pm'])], {
		[`${A}:tb`]: () => {
			if (++tries === 1) return works();
			throw new TypeError('Failed to fetch');
		},
		[`${A}:pm`]: () => {
			cdn = bytes;
			return works();
		},
	});
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`, `${A}:tb`, `${A}:pm`]);
	expect(saved).toHaveBeenCalledOnce();
});

it('stops when DMM itself is out of reach', async () => {
	await search([copy(0, ['tb', 'pm'])], {
		[`${A}:tb`]: () => {
			throw new TypeError('Failed to fetch');
		},
	});
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`]);
	expect(toast.error).toHaveBeenCalledExactlyOnceWith('Failed to fetch');
});

it('never asks a service the reader is not logged in to', async () => {
	keys.pm = null;
	await search([copy(0, ['tb', 'pm'])], { [`${A}:tb`]: down });
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`]);
	expect(toast.error).toHaveBeenCalledExactlyOnceWith('Could not reach TorBox. Try again.');
});

it('says the login was refused, and passes over the other copies there', async () => {
	const message = 'TorBox refused your login. Log in again.';
	await search([copy(0, ['tb', 'pm']), copy(1, ['tb'])], {
		[`${A}:tb`]: refuses(401, { error: message, accountRefused: true }),
		[`${A}:pm`]: works,
	});
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`, `${A}:pm`]);
	expect(toast.error).toHaveBeenCalledExactlyOnceWith(message);
	expect(saved).toHaveBeenCalledOnce();
});

it.each([
	[401, 'Sponsorship is no longer active'],
	[429, 'Too many downloads, wait a minute'],
	[409, 'This book could not be verified. Reload the page and search again.'],
	[503, 'Could not verify sponsorship right now'],
])('stops at a %s from DMM itself', async (status, error) => {
	await search([copy(0, ['tb', 'pm'])], { [`${A}:tb`]: refuses(status, { error }) });
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`]);
	expect(toast.error).toHaveBeenCalledExactlyOnceWith(error);
});

it('takes another source when the file is not the book, and says why each failed', async () => {
	const corrupt = Buffer.from(bytes);
	corrupt[99] ^= 1;
	cdn = corrupt;
	await search([copy(0, ['tb', 'pm'])], { [`${A}:tb`]: works, [`${A}:pm`]: down });
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`, `${A}:pm`]);
	expect(saved).not.toHaveBeenCalled();
	const [text] = vi.mocked(toast.error).mock.calls[0];
	expect(text).toMatch(/^No source worked\.\nTorBox: .*does not match.*\nPremiumize: Could not/);
	// The same toast that said another source was being tried.
	const ids = [...vi.mocked(toast).mock.calls, ...vi.mocked(toast.error).mock.calls].map(
		([, options]) => options?.id
	);
	expect(ids).toEqual(['book-source', 'book-source']);
});

it('names each reason once', async () => {
	await search([copy(0, ['tb']), copy(1, ['tb'])], { [`${A}:tb`]: down, [`${B}:tb`]: down });
	await choose('TorBox');
	expect(asked).toEqual([`${A}:tb`, `${B}:tb`]);
	expect(vi.mocked(toast.error).mock.calls.map(([text]) => text)).toEqual([
		'No source worked.\nCould not reach TorBox. Try again.',
	]);
});
