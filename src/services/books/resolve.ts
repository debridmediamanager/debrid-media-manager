import { BookRecord } from './catalog';
import { locateFile, RangeReader, rangesAcross, Span, tarMember, zipMember } from './locate';
import { BookProvider, listTorrentFiles } from './providers';

/**
 * Where a book's bytes are on one service: a span of the user's own links (the
 * whole file, a member of a tar or zip, or of the zip a service packed the
 * torrent into), and the name to save it under. A whole file is a span too, so the
 * browser always saves it under that name rather than the service's md5 name.
 */
export type ResolvedBook = { span: Span; filename: string };

const unsafe = /[\\/:*?"<>|\u0000-\u001f]+/g;

/**
 * "Title - Author.ext", trimmed to a length every filesystem takes. The author is
 * left off when the title already names them, as many Z-Library titles do
 * ("Dune collection: … - Frank Herbert").
 */
export function bookFilename(book: Pick<BookRecord, 'title' | 'author'>, ext: string): string {
	const fold = (s: string) =>
		s
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, ' ')
			.trim();
	const author = book.author && !fold(book.title).includes(fold(book.author)) ? book.author : '';
	const base = [book.title, author]
		.filter(Boolean)
		.join(' - ')
		.replace(unsafe, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	const clipped = base.slice(0, 180).trim() || 'book';
	return ext ? `${clipped}.${ext.replace(/^\./, '')}` : clipped;
}

const extOf = (name: string) => {
	const leaf = name.slice(name.lastIndexOf('/') + 1);
	const dot = leaf.lastIndexOf('.');
	return dot > 0 ? leaf.slice(dot + 1).toLowerCase() : '';
};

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
	provider: BookProvider,
	key: string,
	read: RangeReader = fetchRange
): Promise<ResolvedBook> {
	const torrent = await listTorrentFiles(provider, key, book.btih);
	try {
		const located = await locateFile(torrent.files, book.path, read);
		if (book.member === 'tar' && book.memberOffset !== null) {
			const { span, name } = await tarMember(located, book.memberOffset, book.size, read);
			return { span, filename: bookFilename(book, book.ext || extOf(name)) };
		}
		if (book.member === 'zip' && book.memberOffset !== null) {
			const span = await zipMember(located, book.memberOffset, book.size, read);
			return { span, filename: bookFilename(book, book.ext) };
		}
		return {
			span: { ...located, length: book.size || located.length },
			filename: bookFilename(book, book.ext || extOf(book.path)),
		};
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
