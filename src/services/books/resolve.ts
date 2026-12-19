import { BookRecord } from './catalog';
import { locateFile, RangeReader, rangesAcross, Span, tarMember, zipMember } from './locate';
import { BookProvider, listTorrentFiles } from './providers';

/**
 * What the download endpoint hands back for a book on one service.
 *
 * `direct`: the book is a whole file on the service, so the browser downloads it
 * from the service's own link and DMM carries none of its bytes. `span`: the book
 * is a slice of a tar or zip (Anna's Archive's own, or the zip a service packed
 * the torrent into), which DMM reads by range from the user's link and streams.
 */
export type ResolvedBook =
	| { kind: 'direct'; url: string; filename: string }
	| { kind: 'span'; span: Span; filename: string };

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
	const files = await listTorrentFiles(provider, key, book.btih);
	const located = await locateFile(files, book.path, read);
	if (book.member === 'tar' && book.memberOffset !== null) {
		const { span, name } = await tarMember(located, book.memberOffset, book.size, read);
		return { kind: 'span', span, filename: bookFilename(book, book.ext || extOf(name)) };
	}
	if (book.member === 'zip' && book.memberOffset !== null) {
		const span = await zipMember(located, book.memberOffset, book.size, read);
		return { kind: 'span', span, filename: bookFilename(book, book.ext) };
	}
	const filename = bookFilename(book, book.ext || extOf(book.path));
	if (
		located.parts.length === 1 &&
		located.start === 0 &&
		located.length === located.parts[0].size
	) {
		return { kind: 'direct', url: located.parts[0].url, filename };
	}
	return { kind: 'span', span: { ...located, length: book.size || located.length }, filename };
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
