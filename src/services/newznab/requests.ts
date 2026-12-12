// NZB Finder rejects o=json with HTTP 400 / Newznab error 201. Ask for RSS
// directly so one search still consumes one slot in the upstream budget.
export function searchOutput(url: string): 'xml' | 'json' {
	return url === 'https://nzbfinder.ws/api' ? 'xml' : 'json';
}

export function upstreamHeaders(url: string): Record<string, string> {
	// Identify the calling application on capabilities, searches and downloads.
	if (url === 'https://nzbfinder.ws/api' || url === 'https://digitalcarnage.info/api') {
		return { 'User-Agent': 'DebridMediaManager/1.0 (Newznab)' };
	}
	return {};
}
