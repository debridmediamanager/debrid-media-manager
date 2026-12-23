import type { BookRecord } from './catalog';
import { type RangeReader, type Span, tarMember, zipMember } from './locate';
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

export async function resolveBookSpan(book: BookRecord, located: Span, read: RangeReader) {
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
}
