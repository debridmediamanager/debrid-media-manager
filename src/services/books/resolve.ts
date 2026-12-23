import { resolveBookSpan } from './bookSpan';
import { BookRecord } from './catalog';
import { locateFile, RangeReader, rangesAcross, Span } from './locate';
import { listTorrentFiles, ServerBookProvider } from './providers';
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

export async function resolveBook(
	book: BookRecord,
	provider: ServerBookProvider,
	key: string,
	read: RangeReader = fetchRange
): Promise<ResolvedBook> {
	const torrent = await listTorrentFiles(provider, key, book.btih);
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
