import { TorBoxRateLimitError } from '@/services/torbox';
import { ArchiveError } from './archive';
import { resolveBookSpan } from './bookSpan';
import { BookRecord } from './catalog';
import { BookNotFoundError, locateFile, RangeReader, rangesAcross, Span } from './locate';
import { listTorrentFiles, NotCachedError, ServerBookProvider } from './providers';
export { bookFilename } from './bookSpan';

/**
 * Where a book's bytes are on one service: a span of the user's own links (the
 * whole file, a member of a tar or zip, or of the zip a service packed the
 * torrent into), and the name to save it under. A whole file is a span too, so the
 * browser always saves it under that name rather than the service's md5 name.
 */
export type ResolvedBook = { span: Span; filename: string };

/** Reads byte ranges with fetch; the services' CDNs answer 206. */
export const fetchRange: RangeReader = async (url, start, end) => {
	const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
	if (res.status !== 206 && !(res.status === 200 && start === 0)) {
		throw new Error(`The service answered ${res.status} to a range read`);
	}
	return new Uint8Array(await res.arrayBuffer());
};

const RETRY_AFTER_MS = 1000;
/** No second try after this long: the proxy in front of DMM hangs up at 60 s. */
const RETRY_WITHIN_MS = 15_000;
/**
 * How long the second add may take. TorBox's slow spells last about 30 s, so a second 10 s
 * wait ended inside the same one: 6 of 12 timed-out downloads failed twice (2026-12-25).
 */
const RETRY_ADD_TIMEOUT_MS = 25_000;

/** Whether asking again could help: the service said nothing final about the book, the login or the pace. */
function mayPass(error: unknown): boolean {
	if (
		error instanceof NotCachedError ||
		error instanceof BookNotFoundError ||
		error instanceof ArchiveError ||
		error instanceof TorBoxRateLimitError
	)
		return false;
	const status = (error as { response?: { status?: number } })?.response?.status;
	return status === undefined || status === 404 || status >= 500;
}

/**
 * TorBox is asked a second time when it fails, from the add on. Now and then its add answers
 * 500 or takes 27 to 30 s, it never lists the torrent it accepted, or its CDN refuses a new
 * link: 98 downloads in 4 hours (2026-12-24), of torrents that all resolved when replayed.
 * A repeated add returns the same torrent, or a new one if the first is gone.
 */
export async function resolveBook(
	book: BookRecord,
	provider: ServerBookProvider,
	key: string,
	read: RangeReader = fetchRange
): Promise<ResolvedBook> {
	const startedAt = Date.now();
	try {
		return await resolveOnce(book, provider, key, read);
	} catch (error) {
		if (provider !== 'tb' || !mayPass(error) || Date.now() - startedAt > RETRY_WITHIN_MS)
			throw error;
		console.warn('[books] asking TorBox again', {
			id: book.id,
			error: (error as Error)?.message,
		});
		await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
		return resolveOnce(book, provider, key, read, RETRY_ADD_TIMEOUT_MS);
	}
}

async function resolveOnce(
	book: BookRecord,
	provider: ServerBookProvider,
	key: string,
	read: RangeReader,
	addTimeout?: number
): Promise<ResolvedBook> {
	const torrent = await listTorrentFiles(provider, key, book.btih, addTimeout);
	try {
		const located = await locateFile(torrent.files, book.path, read);
		return await resolveBookSpan(book, located, read);
	} finally {
		await torrent.release();
	}
}

/** The span's bytes as they arrive, one range request per part it touches. */
export async function* streamSpan(span: Span): AsyncGenerator<Uint8Array> {
	for (const r of rangesAcross(span.parts, span.start, span.length)) {
		const res = await fetch(r.url, { headers: { Range: `bytes=${r.start}-${r.end}` } });
		if (res.status !== 206 || !res.body)
			throw new Error(`The service answered ${res.status} to a range read`);
		const reader = res.body.getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			yield value;
		}
	}
}
