/**
 * A release title as a filename, for the NZB that carries it.
 *
 * Strips the characters Windows rejects plus the path separators, because both
 * ends need it: nzb2rd writes this straight to disk as the job's NZB filename,
 * and a browser save from the download button lands it in someone's Downloads
 * folder.
 */
export function safeNzbName(title: string): string {
	const cleaned = title.replace(/[/\\?%*:|"<>\x00-\x1f]/g, '').trim();
	// 200 UTF-16 units, as it always was, less a high surrogate the cut left
	// without its pair: a lone one makes `encodeURIComponent` throw.
	const base = (cleaned || 'release').slice(0, 200).replace(/[\uD800-\uDBFF]$/, '');
	return base.toLowerCase().endsWith('.nzb') ? base : `${base}.nzb`;
}

/**
 * `Content-Disposition` for a saved NZB. The quoted `filename` is the fallback for
 * clients that ignore `filename*`: quotes and backslashes would end it early and a
 * non-ASCII byte is undefined behaviour there, so both are folded away.
 * `filename*` must be RFC 8187 attr-chars, which exclude the `'()*` that
 * `encodeURIComponent` leaves raw, so those are percent-encoded too.
 */
export function nzbAttachment(name: string): string {
	const ascii = name.replace(/[\\"]/g, '').replace(/[^\x20-\x7e]/g, '_');
	const encoded = encodeURIComponent(name).replace(
		/['()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
