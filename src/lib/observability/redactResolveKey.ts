/** Torrentio's resolve URLs carry the Real-Debrid key they play with. Check results are public. */
export const redactResolveKey = (text: string): string =>
	text.replace(/(\/resolve\/realdebrid\/)[^/\s]+/g, '$1***');

/** A check's result with the key out of its URLs and its errors. */
export function redactCheck<
	T extends { error: string | null; urls: { url: string; error: string | null }[] },
>(check: T): T {
	return {
		...check,
		error: check.error && redactResolveKey(check.error),
		urls: check.urls.map((u) => ({
			...u,
			url: redactResolveKey(u.url),
			error: u.error && redactResolveKey(u.error),
		})),
	};
}
