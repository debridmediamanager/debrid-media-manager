/**
 * The magnet the Books page adds for an audiobook. The trackers matter for a
 * torrent no service has cached yet. Kept apart from audiobooks.ts, which
 * imports the database client, so the page can bundle it.
 */
export function audioBookMagnet(book: { btih: string; title: string; trackers: string[] }) {
	const params = new URLSearchParams({ dn: book.title });
	for (const tr of book.trackers) params.append('tr', tr);
	return `magnet:?xt=urn:btih:${book.btih}&${params.toString()}`;
}
