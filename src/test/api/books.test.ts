import downloadHandler from '@/pages/api/books/download';
import searchHandler from '@/pages/api/books/search';
import { getBook, searchBooks } from '@/services/books/catalog';
import { NotCachedError } from '@/services/books/providers';
import { resolveBook, streamSpan } from '@/services/books/resolve';
import { checkRateLimitFor } from '@/services/rateLimit/withRateLimit';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { activeSponsor } from '@/test/utils/sponsor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/rateLimit/withRateLimit', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/rateLimit/withRateLimit')>()),
	checkRateLimitFor: vi.fn(),
}));
vi.mock('@/services/books/catalog', () => ({ searchBooks: vi.fn(), getBook: vi.fn() }));
vi.mock('@/services/books/resolve', () => ({ resolveBook: vi.fn(), streamSpan: vi.fn() }));

const BOOK = {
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
		expect(searchBooks).toHaveBeenCalledWith('dune', 40);
	});
});

describe('POST /api/books/download', () => {
	it('stops a sponsorship past its download budget', async () => {
		vi.mocked(checkRateLimitFor).mockResolvedValue(false);
		const { res } = await download(
			{ id: 7, provider: 'pm' },
			{ 'x-dmm-sponsor': activeSponsor(), authorization: 'Bearer pm-key' }
		);
		expect(res._getStatusCode()).toBe(429);
		expect(getBook).not.toHaveBeenCalled();
	});

	const sponsor = () => ({ 'x-dmm-sponsor': activeSponsor(), authorization: 'Bearer pm-key' });

	it('is for sponsors only', async () => {
		const { res } = await download(
			{ id: 7, provider: 'pm' },
			{ authorization: 'Bearer pm-key' }
		);
		expect(res._getStatusCode()).toBe(401);
	});

	it("needs the user's own key for the service", async () => {
		const { res } = await download(
			{ id: 7, provider: 'pm' },
			{ 'x-dmm-sponsor': activeSponsor() }
		);
		expect(res._getStatusCode()).toBe(400);
		expect(resolveBook).not.toHaveBeenCalled();
	});

	it('refuses a service the book was not seen cached on', async () => {
		vi.mocked(getBook).mockResolvedValue(BOOK);
		const { res } = await download({ id: 7, provider: 'tb' }, sponsor());
		expect(res._getStatusCode()).toBe(409);
	});

	it('says so when the service no longer has it cached', async () => {
		vi.mocked(getBook).mockResolvedValue(BOOK);
		vi.mocked(resolveBook).mockRejectedValue(new NotCachedError('gone'));
		const { res } = await download({ id: 7, provider: 'pm' }, sponsor());
		expect(res._getStatusCode()).toBe(410);
		expect(res._getData()).toEqual({ error: 'Premiumize no longer has this book cached' });
	});

	it('hands a whole file over as the service link', async () => {
		vi.mocked(getBook).mockResolvedValue(BOOK);
		vi.mocked(resolveBook).mockResolvedValue({
			kind: 'direct',
			url: 'https://cdn.example/b.pdf',
			filename: 'A.pdf',
		});
		const { res } = await download({ id: 7, provider: 'pm' }, sponsor());
		expect(res._getData()).toEqual({
			kind: 'direct',
			url: 'https://cdn.example/b.pdf',
			filename: 'A.pdf',
		});
	});

	it('hands a slice over as the ranges the browser reads from the service, across parts', async () => {
		vi.mocked(getBook).mockResolvedValue(BOOK);
		vi.mocked(resolveBook).mockResolvedValue({
			kind: 'span',
			span: SPAN,
			filename: 'A Book - Someone.pdf',
		});
		const { res, chunks } = await download({ id: 7, provider: 'pm' }, sponsor());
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
			kind: 'span',
			span: SPAN,
			filename: 'Café – A.pdf',
		});
		vi.mocked(streamSpan).mockImplementation(async function* () {
			yield new Uint8Array([1, 2]);
			yield new Uint8Array([3]);
		});
		const { res, chunks } = await download({ id: 7, provider: 'pm', stream: true }, sponsor());
		expect(chunks).toEqual([new Uint8Array([1, 2]), new Uint8Array([3])]);
		expect(res.setHeader).toHaveBeenCalledWith('Content-Length', '11021201');
		expect(res.setHeader).toHaveBeenCalledWith(
			'Content-Disposition',
			`attachment; filename="Caf_ _ A.pdf"; filename*=UTF-8''Caf%C3%A9%20%E2%80%93%20A.pdf`
		);
	});
});
