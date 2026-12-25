import { directDownloadPremiumize } from '@/services/premiumize';
import {
	createTorrent,
	deleteTorrent,
	getTorrentList,
	requestDownloadLink,
	TorBoxRateLimitError,
} from '@/services/torbox';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchiveError } from './archive';
import { BookRecord } from './catalog';
import { bookFilename, resolveBook } from './resolve';

vi.mock('@/services/torbox', async (importOriginal) => ({
	TorBoxRateLimitError: (await importOriginal<typeof import('@/services/torbox')>())
		.TorBoxRateLimitError,
	createTorrent: vi.fn(),
	deleteTorrent: vi.fn(),
	getTorrentList: vi.fn(),
	requestDownloadLink: vi.fn(),
}));
vi.mock('@/services/premiumize', () => ({ directDownloadPremiumize: vi.fn() }));

describe('bookFilename', () => {
	it('names a book after its title and author', () => {
		expect(
			bookFilename(
				{ title: 'Herz im Schneegestöber (German Edition)', author: 'Fischer, Anna' },
				'epub'
			)
		).toBe('Herz im Schneegestöber (German Edition) - Fischer, Anna.epub');
	});

	it('leaves the author off when the title already names them', () => {
		// A real Z-Library title, which the browser pass saved as "… - Frank Herbert - Frank Herbert.pdf".
		const title =
			"Dune collection: Dune, Le messie de Dune, Les enfants de Dune, L'empereur dieu de Dune, Les hérétiques de Dune, La maison des mères, - Frank Herbert";
		expect(bookFilename({ title, author: 'Frank Herbert' }, 'pdf')).toBe(
			"Dune collection Dune, Le messie de Dune, Les enfants de Dune, L'empereur dieu de Dune, Les hérétiques de Dune, La maison des mères, - Frank Herbert.pdf"
		);
	});

	it('names a Sci-Hub paper by its DOI without path separators', () => {
		expect(bookFilename({ title: '10.1177/0734371x20985105', author: '' }, 'pdf')).toBe(
			'10.1177 0734371x20985105.pdf'
		);
	});
});

describe('resolveBook when TorBox fails', () => {
	// The failures of 2026-12-24 22:00 to 02:00 UTC, as the log and a replay of their torrents gave them.
	const answered = (status: number, data?: unknown) =>
		Object.assign(new Error(`Request failed with status code ${status}`), {
			response: { status, data },
		});
	const timedOut = () =>
		Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' });
	const unknownError = () =>
		answered(500, { success: false, error: 'UNKNOWN_ERROR', detail: 'An error occurred' });
	const notListed = () =>
		answered(404, {
			success: true,
			error: 'ITEM_NOT_FOUND',
			detail: 'No torrents found for this user.',
			data: {},
		});

	const book: BookRecord = {
		id: 7,
		md5: null,
		btih: 'a08a30d0'.padEnd(40, '0'),
		path: 'books/one.epub',
		member: null,
		memberOffset: null,
		size: 1000,
		title: 'One',
		author: '',
		ext: 'epub',
		providers: ['tb', 'pm'],
	};
	const read = vi.fn();
	let listedSize: number;
	const settle = async (provider: 'tb' | 'pm' = 'tb', b = book) => {
		const pending = resolveBook(b, provider, 'key', read).then(
			(value) => ({ value, error: undefined }),
			(error) => ({ value: undefined, error })
		);
		await vi.runAllTimersAsync();
		return pending;
	};

	beforeEach(() => {
		vi.resetAllMocks();
		listedSize = 1000;
		vi.useFakeTimers();
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		vi.mocked(createTorrent).mockResolvedValue({
			success: true,
			data: { torrent_id: 5 },
		} as never);
		vi.mocked(getTorrentList).mockImplementation(
			async (_key, params) =>
				({
					success: true,
					data: {
						id: params?.id,
						created_at: new Date().toISOString(),
						files: [{ id: 0, name: 'books/one.epub', size: listedSize }],
					},
				}) as never
		);
		vi.mocked(requestDownloadLink).mockResolvedValue({
			success: true,
			data: 'https://tb.example/one',
		} as never);
		vi.mocked(deleteTorrent).mockResolvedValue({ success: true } as never);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it.each([
		['does not answer in time', timedOut],
		['answers 500', unknownError],
	])('adds again when the add %s', async (_name, failure) => {
		vi.mocked(createTorrent).mockRejectedValueOnce(failure());
		const { value } = await settle();
		expect(value?.filename).toBe('One.epub');
		expect(createTorrent).toHaveBeenCalledTimes(2);
		expect(deleteTorrent).toHaveBeenCalledOnce();
	});

	it('waits out a slow spell the second time', async () => {
		// Live on 2026-12-25 TorBox took 27 to 30 s over an add; asked 11 s in, it has under 20 left.
		const spellEnds = Date.now() + 30_000;
		vi.mocked(createTorrent).mockImplementation(async (_key, _params, options) => {
			const patience = options?.timeout ?? 10_000;
			const left = Math.max(0, spellEnds - Date.now());
			await new Promise((resolve) => setTimeout(resolve, Math.min(left, patience)));
			if (left > patience) throw timedOut();
			return { success: true, data: { torrent_id: 5 } } as never;
		});
		const { value } = await settle();
		expect(value?.filename).toBe('One.epub');
		expect(createTorrent).toHaveBeenCalledTimes(2);
	});

	it('adds again when TorBox never lists the torrent it accepted', async () => {
		vi.mocked(createTorrent)
			.mockResolvedValueOnce({ success: true, data: { torrent_id: 4 } } as never)
			.mockResolvedValueOnce({ success: true, data: { torrent_id: 5 } } as never);
		const listed = vi.mocked(getTorrentList).getMockImplementation()!;
		vi.mocked(getTorrentList).mockImplementation(async (key, params) => {
			if (params?.id === 4) throw notListed();
			return listed(key, params);
		});
		const { value } = await settle();
		expect(value?.filename).toBe('One.epub');
		expect(deleteTorrent).toHaveBeenCalledExactlyOnceWith('key', 5);
	});

	it('takes a new link when the CDN refuses a range read', async () => {
		// A tar member is read before it is served, so the refusal shows here.
		listedSize = 10_000;
		const tar = { ...book, member: 'tar' as const, memberOffset: 512 };
		read.mockRejectedValue(new Error('The service answered 400 to a range read'));
		const { error } = await settle('tb', tar);
		expect(error.message).toContain('400');
		expect(requestDownloadLink).toHaveBeenCalledTimes(2);
		expect(deleteTorrent).toHaveBeenCalledTimes(2);
	});

	it('gives up after the second failure', async () => {
		vi.mocked(createTorrent)
			.mockReset()
			.mockImplementation(async () => {
				throw unknownError();
			});
		const { error } = await settle();
		expect(error.message).toContain('500');
		expect(createTorrent).toHaveBeenCalledTimes(2);
	});

	it('does not start over once the first try took most of the time there is', async () => {
		vi.mocked(createTorrent)
			.mockReset()
			.mockImplementation(async () => {
				await new Promise((resolve) => setTimeout(resolve, 16_000));
				throw timedOut();
			});
		const { error } = await settle();
		expect(error.message).toContain('timeout');
		expect(createTorrent).toHaveBeenCalledOnce();
	});

	it.each([
		['not cached', () => answered(404, { success: false, error: 'DOWNLOAD_NOT_CACHED' })],
		['a refused login', () => answered(403, { success: false, error: 'BAD_TOKEN' })],
		['a refused request', () => answered(400, { success: false, error: 'INVALID_OPTION' })],
		['a rate limit', () => new TorBoxRateLimitError()],
	])('takes %s for an answer', async (_name, failure) => {
		vi.mocked(createTorrent).mockReset().mockRejectedValue(failure());
		const { error } = await settle();
		expect(error).toBeInstanceOf(Error);
		expect(createTorrent).toHaveBeenCalledOnce();
	});

	it('takes a torrent without the book, or an archive it cannot read, for an answer', async () => {
		listedSize = 10_000;
		await settle('tb', { ...book, path: 'books/other.epub' });
		expect(createTorrent).toHaveBeenCalledOnce();
		read.mockRejectedValue(new ArchiveError('no such member'));
		const { error } = await settle('tb', { ...book, member: 'tar', memberOffset: 512 });
		expect(error).toBeInstanceOf(ArchiveError);
		expect(createTorrent).toHaveBeenCalledTimes(2);
	});

	it('asks Premiumize once', async () => {
		vi.mocked(directDownloadPremiumize).mockRejectedValue(timedOut());
		await settle('pm');
		expect(directDownloadPremiumize).toHaveBeenCalledOnce();
	});
});
