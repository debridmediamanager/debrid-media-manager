/** Accept a DOI, its doi: label or a resolver URL. SciMag escapes punctuation in filenames. */
export function parseDoi(query: string): string | null {
	let raw = query.trim().replace(/^doi:\s*/i, '');
	const resolver = /^https?:\/\/(?:dx\.)?doi\.org\/([^?#]*)/i.exec(raw);
	if (resolver) raw = resolver[1];
	try {
		const doi = decodeURIComponent(raw).toLowerCase();
		return doi.length <= 1000 && /^10\.\d{4,9}\/[!-~]+$/.test(doi) ? doi : null;
	} catch {
		return null;
	}
}

/** Match both plain titles and the escaped suffix stored by SciMag, including nested slashes. */
export function doiTitles(doi: string): string[] {
	const at = doi.indexOf('/') + 1;
	const suffix = doi
		.slice(at)
		.replace(/[^a-z0-9._~-]/g, (c) => '%' + c.charCodeAt(0).toString(16));
	return [...new Set([doi, doi.slice(0, at) + suffix])];
}

type Location = { is_oa?: boolean; pdf_url?: string | null };
type Work = { doi?: string; best_oa_location?: Location | null; locations?: Location[] };

/** Only called by the explicit OpenAlex button. The browser never fetches the PDF here. */
export async function findOpenPdf(doi: string): Promise<URL | null> {
	const response = await fetch(
		`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=doi,best_oa_location,locations`,
		{ credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10_000) }
	);
	if (response.status === 404) return null;
	if (!response.ok) throw new Error('OpenAlex lookup failed');
	const work: Work = await response.json();
	if (!work.doi || parseDoi(work.doi) !== doi) return null;
	for (const location of [work.best_oa_location, ...(work.locations ?? [])]) {
		if (location?.is_oa !== true || !location.pdf_url) continue;
		try {
			const url = new URL(location.pdf_url);
			if (url.protocol === 'https:' && !url.username && !url.password) return url;
		} catch {
			// A malformed location does not rule out other open copies.
		}
	}
	return null;
}
