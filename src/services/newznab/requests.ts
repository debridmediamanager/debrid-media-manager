// How to ask the servers that differ from the rest, by host, from the environment:
// which servers DMM uses is the operator's business, not this repository's.

function hostListed(url: string, list: string | undefined): boolean {
	if (!list || !URL.canParse(url)) return false;
	const { hostname } = new URL(url);
	return list.split(',').some((host) => host.trim().toLowerCase() === hostname);
}

/**
 * NEWZNAB_XML_HOSTS: servers that refuse `o=json` with HTTP 400 / Newznab error 201.
 * Asked for RSS directly, one search still costs one request of their budget.
 */
export function searchOutput(url: string): 'xml' | 'json' {
	return hostListed(url, process.env.NEWZNAB_XML_HOSTS) ? 'xml' : 'json';
}

/** NEWZNAB_IDENTIFY_HOSTS: servers that want the calling application named. */
export function upstreamHeaders(url: string): Record<string, string> {
	return hostListed(url, process.env.NEWZNAB_IDENTIFY_HOSTS)
		? { 'User-Agent': 'DebridMediaManager/1.0 (Newznab)' }
		: {};
}
