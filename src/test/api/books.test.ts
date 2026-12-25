import downloadHandler from '@/pages/api/books/download';
import searchHandler from '@/pages/api/books/search';
import { BlocklistUnavailableError, searchAudioBooks } from '@/services/books/audiobooks';
import { getBook, searchBooks } from '@/services/books/catalog';
import { NotCachedError } from '@/services/books/providers';
import { resolveBook, streamSpan } from '@/services/books/resolve';
import { PremiumizeError } from '@/services/premiumize';
import { checkRateLimitFor } from '@/services/rateLimit/withRateLimit';
import planRestricted from '@/test/fixtures/torbox/createtorrent-plan-restricted-2026-09-23.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { activeSponsor } from '@/test/utils/sponsor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/rateLimit/withRateLimit', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/rateLimit/withRateLimit')>()),
	checkRateLimitFor: vi.fn(),
}));
vi.mock('@/services/books/catalog', () => ({
	searchBooks: vi.fn(),
	getBook: vi.fn(),
	MAX_SEARCH_PAGE: 9,
}));
vi.mock('@/services/books/audiobooks', async (importOriginal) => ({
	BlocklistUnavailableError: (
		await importOriginal<typeof import('@/services/books/audiobooks')>()
	).BlocklistUnavailableError,
	searchAudioBooks: vi.fn(),
}));
vi.mock('@/services/books/resolve', () => ({ resolveBook: vi.fn(), streamSpan: vi.fn() }));

const BOOK = {
	md5: '797d00501d4bc4032f39dd6dd02933ce',
	id: 7,
	btih: '0110649ba72712e0cfe6355963c28a9c5b1b8a1d',
	path: '752000/797d00501d4bc4032f39dd6dd02933ce',
	member: null,
	memberOffset: null,
	size: 11021201,
	title: 'A Book',
	author: 'Someone',
	ext: 'pdf',
	providers: ['pm' as const],
};

// The real split-zip layout of r_752000 on Premiumize: this member crosses .z01 into .zip.
const Z01 = 10737418240;
const SPAN = {
	parts: [
		{ url: 'https://cdn.example/z01', size: Z01 },
		{ url: 'https://cdn.example/zip', size: 3510851815 },
	],
	start: 10733781010,
	length: 11021201,
};

beforeEach(() => {
	process.env.DMM_SPONSOR_SECRET = 'test-sponsor-secret';
	vi.clearAllMocks();
	vi.mocked(checkRateLimitFor).mockResolvedValue(true);
});
afterEach(() => {
	delete process.env.DMM_SPONSOR_SECRET;
});

async function search(query: Record<string, string>, headers: Record<string, string> = {}) {
	const res = createMockResponse();
	await searchHandler(
		createMockRequest({ method: 'GET', query, headers }) as never,
		res as never
	);
	return res;
}

async function download(body: Record<string, unknown>, headers: Record<string, string> = {}) {
	const res = createMockResponse();
	const chunks: Uint8Array[] = [];
	res.write = vi.fn((c: Uint8Array) => (chunks.push(c), true)) as never;
	await downloadHandler(
		createMockRequest({ method: 'POST', body, headers }) as never,
		res as never
	);
	return { res, chunks };
}

describe('GET /api/books/search', () => {
	it('is for sponsors only', async () => {
		const res = await search({ q: 'dune' });
		expect(res._getStatusCode()).toBe(401);
		expect(searchBooks).not.toHaveBeenCalled();
	});

	it('refuses a query the fulltext index cannot use', async () => {
		vi.mocked(searchBooks).mockResolvedValue(null);
		const res = await search({ q: 'ab' }, { 'x-dmm-sponsor': activeSponsor() });
		expect(res._getStatusCode()).toBe(400);
	});

	it('answers a page of results, with the page number clamped', async () => {
		vi.mocked(searchBooks).mockResolvedValue({ results: [], hasMore: false });
		const res = await search(
			{ q: ' dune ', page: '999' },
			{ 'x-dmm-sponsor': activeSponsor() }
		);
		expect(res._getStatusCode()).toBe(200);
		expect(searchBooks).toHaveBeenCalledWith('dune', 9);
	});

	it('searches the audiobooks when asked for kind=audio', async () => {
		vi.mocked(searchAudioBooks).mockResolvedValue({ results: [], hasMore: false });
		const res = await search(
			{ q: 'Travis Baldree', page: '1', kind: 'audio' },
			{ 'x-dmm-sponsor': activeSponsor() }
		);
		expect(res._getStatusCode()).toBe(200);
		expect(searchAudioBooks).toHaveBeenCalledWith('Travis Baldree', 1);
		expect(searchBooks).not.toHaveBeenCalled();
	});

	it('answers 503 instead of an unfiltered audiobook list', async () => {
		vi.mocked(searchAudioBooks).mockRejectedValue(new BlocklistUnavailableError('cold'));
		const res = await search(
			{ q: 'Dune', kind: 'audio' },
			{ 'x-dmm-sponsor': activeSponsor() }
		);
		expect(res._getStatusCode()).toBe(503);
	});

	it('keeps the complete DOI while retaining the fulltext query limit', async () => {
		vi.mocked(searchBooks).mockResolvedValue({ results: [], hasMore: false });
		const headers = { 'x-dmm-sponsor': activeSponsor() };
		const suffix = 'a'.repeat(220);
		const doi = `https://doi.org/10.1177/${suffix}`;
		await search({ q: doi }, headers);
		expect(searchBooks).toHaveBeenLastCalledWith(doi, 0);
		await search({ q: suffix }, headers);
		expect(searchBooks).toHaveBeenLastCalledWith(suffix.slice(0, 200), 0);
	});
});

describe('POST /api/books/download', () => {
	it('stops a sponsorship past its download budget', async () => {
		vi.mocked(checkRateLimitFor).mockResolvedValue(false);
		const { res } = await download(
			{ id: 7, md5: BOOK.md5, provider: 'pm' },
			{ 'x-dmm-sponsor': activeSponsor(), authorization: 'Bearer pm-key' }
		);
		expect(res._getStatusCode()).toBe(429);
		expect(getBook).not.toHaveBeenCalled();
	});

	const sponsor = () => ({ 'x-dmm-sponsor': activeSponsor(), authorization: 'Bearer pm-key' });

	it('is for sponsors only', async () => {
		const { res } = await download(
			{ id: 7, md5: BOOK.md5, provider: 'pm' },
			{ authorization: 'Bearer pm-key' }
		);
		expect(res._getStatusCode()).toBe(401);
	});

	it("needs the user's own key for the service", async () => {
		const { res } = await download(
			{ id: 7, md5: BOOK.md5, provider: 'pm' },
			{ 'x-dmm-sponsor': activeSponsor() }
		);
		expect(res._getStatusCode()).toBe(400);
		expect(resolveBook).not.toHaveBeenCalled();
	});

	it('refuses a service the book was not seen cached on', async () => {
		vi.mocked(getBook).mockResolvedValue(BOOK);
		const { res } = await download({ id: 7, md5: BOOK.md5, provider: 'tb' }, sponsor());
		expect(res._getStatusCode()).toBe(409);
	});

	it.each([undefined, '1f4199a1eaaa33a3d79ba8c7f8315111'])(
		'rejects a stale selection (%s) before accessing the provider',
		async (md5) => {
			vi.mocked(getBook).mockResolvedValue(BOOK);
			vi.mocked(resolveBook).mockRejectedValue(new NotCachedError('must not resolve'));
			const { res } = await download({ id: 7, provider: 'pm', md5 }, sponsor());
			expect(res._getStatusCode()).toBe(409);
			expect(resolveBook).not.toHaveBeenCalled();
		}
	);
	it.each([
		// Premiumize answers a bad key inside a 200, so its client's error carries only the code.
		[
			'pm',
			new PremiumizeError('Not logged in', 'authentication_failed'),
			'Premiumize refused your login. Log in again.',
		],
		[
			'tb',
			Object.assign(new Error('Request failed with status code 403'), {
				response: { status: planRestricted.status, data: planRestricted.body },
			}),
			'TorBox does not allow this on your account. Check your plan there.',
		],
	] as const)('marks an account %s refused', async (provider, failure, error) => {
		vi.mocked(getBook).mockResolvedValue({ ...BOOK, providers: [provider] });
		vi.mocked(resolveBook).mockRejectedValue(failure);
		const { res } = await download({ id: 7, md5: BOOK.md5, provider }, sponsor());
		expect(res._getStatusCode()).toBe(401);
		expect(res._getData()).toEqual({ error, accountRefused: true });
	});

	it('says so when the service no longer has it cached', async () => {
		vi.mocked(getBook).mockResolvedValue(BOOK);
		vi.mocked(resolveBook).mockRejectedValue(new NotCachedError('gone'));
		const { res } = await download({ id: 7, md5: BOOK.md5, provider: 'pm' }, sponsor());
		expect(res._getStatusCode()).toBe(410);
		expect(res._getData()).toEqual({ error: 'Premiumize no longer has this book cached' });
	});

	it.each(['ad', 'rd'] as const)(
		'checks the selection before preparing %s locally',
		async (provider) => {
			vi.mocked(getBook).mockResolvedValue({ ...BOOK, providers: [provider] });
			const headers = { 'x-dmm-sponsor': activeSponsor() };
			const { res } = await download({ id: 7, md5: BOOK.md5, provider }, headers);
			expect(res._getStatusCode()).toBe(200);
			expect(res._getData()).toMatchObject({
				kind: 'local',
				book: { btih: BOOK.btih, path: BOOK.path, md5: BOOK.md5 },
			});
			const stale = await download({ id: 7, md5: '0'.repeat(32), provider }, headers);
			expect(stale.res._getStatusCode()).toBe(409);
			expect(resolveBook).not.toHaveBeenCalled();
		}
	);

	it('hands a slice over as the ranges the browser reads from the service, across parts', async () => {
		vi.mocked(getBook).mockResolvedValue(BOOK);
		vi.mocked(resolveBook).mockResolvedValue({
			span: SPAN,
			filename: 'A Book - Someone.pdf',
		});
		const { res, chunks } = await download({ id: 7, md5: BOOK.md5, provider: 'pm' }, sponsor());
		expect(res._getData()).toEqual({
			kind: 'ranges',
			ranges: [
				{ url: 'https://cdn.example/z01', start: 10733781010, end: Z01 - 1 },
				{ url: 'https://cdn.example/zip', start: 0, end: 10733781010 + 11021201 - Z01 - 1 },
			],
			length: 11021201,
			filename: 'A Book - Someone.pdf',
		});
		expect(chunks).toEqual([]);
		expect(streamSpan).not.toHaveBeenCalled();
	});

	it('streams the slice itself when the browser asks it to', async () => {
		vi.mocked(getBook).mockResolvedValue(BOOK);
		vi.mocked(resolveBook).mockResolvedValue({
			span: SPAN,
			filename: 'Café – A.pdf',
		});
		vi.mocked(streamSpan).mockImplementation(async function* () {
			yield new Uint8Array([1, 2]);
			yield new Uint8Array([3]);
		});
		const { res, chunks } = await download(
			{ id: 7, md5: BOOK.md5, provider: 'pm', stream: true },
			sponsor()
		);
		expect(chunks).toEqual([new Uint8Array([1, 2]), new Uint8Array([3])]);
		expect(res.setHeader).toHaveBeenCalledWith('Content-Length', '11021201');
		expect(res.setHeader).toHaveBeenCalledWith(
			'Content-Disposition',
			`attachment; filename="Caf_ _ A.pdf"; filename*=UTF-8''Caf%C3%A9%20%E2%80%93%20A.pdf`
		);
	});
});
