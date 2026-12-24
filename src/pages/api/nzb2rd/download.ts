import { decryptReleaseId, hasTokenSecret } from '@/services/newznab/opaqueId';
import { fetchNzb, qualifyReleaseId } from '@/services/nzb2rd';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { BLOCKED_MESSAGE, isNzbBlocked } from '@/services/takedown/blocklist';
import { asTokens, orderCopies } from '@/services/usenetCopies';
import { getClientIpFromRequest } from '@/utils/clientIp';
import { nzbAttachment, safeNzbName } from '@/utils/nzbName';
import {
	NzbSanitizeError,
	removedHeader,
	sanitizeNzbAsync,
	withAlternatesMeta,
} from '@/utils/nzbSanitize';
import { validateOwnPageRequest } from '@/utils/ownPageRequest';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * Hands back one Usenet release as a clean NZB the caller can feed to their own
 * SABnzbd or NZBGet.
 *
 * Downloaded here rather than in the browser for the same reason a send is: the
 * indexer API key is a secret, and it rides in every `link` a search returns —
 * see the note at the top of services/nzb2rd.
 *
 * What comes back is not the indexer's file. It is rebuilt from the articles it
 * points at, dropping the indexer's per-download watermark along with everything
 * else neither reader needs (see utils/nzbSanitize). The articles themselves are
 * untouched, so the download is the same download.
 */
/**
 * nzb2rd fetches a release's other postings back from here, server to server, so
 * its host gets in without a page. `NZB2RD_CALLER_IPS` lists that host's public IPs.
 */
function isNzb2rdHost(req: NextApiRequest): boolean {
	const ip = getClientIpFromRequest(req);
	return !!ip && (process.env.NZB2RD_CALLER_IPS ?? '').split(',').some((x) => x.trim() === ip);
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	// Each grab spends a download from DMM's indexer accounts. Tools use Newznab.
	if (!isNzb2rdHost(req) && !validateOwnPageRequest(req, res)) return;

	const { id, title } = req.query;

	// The colon separates the indexer prefix from the native id (`ds:abc123`).
	if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(id)) {
		return res.status(400).json({ error: 'id must be an indexer result id' });
	}

	// A Newznab grab names a release's other postings by token (see asTokens), and
	// nzb2rd fetches them back here.
	const token = id.includes(':') ? null : decryptReleaseId(id);
	const releaseId = token ? qualifyReleaseId(token.prefix, token.nativeId) : id;

	// A posting an earlier nzb2rd job found without its articles is swapped for a
	// copy not known dead. `id` stays the name the caller knows it by.
	const copies = await orderCopies(releaseId);
	if (copies.id !== releaseId) {
		console.log(`NZB download: ${releaseId} is known dead, serving its copy ${copies.id}`);
	}

	let raw: string;
	try {
		raw = await fetchNzb(copies.id);
	} catch (error) {
		console.error('NZB download failed:', error);
		return res.status(502).json({ error: 'Could not download the NZB from the indexer' });
	}

	let cleaned;
	try {
		cleaned = await sanitizeNzbAsync(raw);
	} catch (error) {
		// A release the indexer still lists but can no longer serve articles for
		// comes back as a document with nothing in it. Saying which of the two
		// happened is the difference between "try another release" and "retry".
		if (error instanceof NzbSanitizeError) {
			console.error('NZB cleanup rejected the indexer response:', error.message);
			return res.status(502).json({ error: error.message });
		}
		throw error;
	}

	if (await isNzbBlocked(cleaned.xml, typeof title === 'string' ? title : null)) {
		return res.status(451).json({ error: BLOCKED_MESSAGE });
	}

	// By token whatever it was asked for by: a qualified id names an upstream DMM
	// uses, and this file and its name may be handed on. nzb2rd takes either.
	const [served, ...alternates] = hasTokenSecret()
		? asTokens([copies.id, ...copies.alternates])
		: [];
	const name = safeNzbName(
		typeof title === 'string' && title.trim() ? title : (served ?? 'release')
	);

	// Readable by the fetch that asked for it, so the toast can say what came off
	// rather than claiming a clean-up that may have found nothing to do.
	res.setHeader('X-Nzb-Removed', removedHeader(cleaned.removed));
	res.setHeader('Content-Type', 'application/x-nzb; charset=utf-8');
	res.setHeader('Content-Disposition', nzbAttachment(name));
	// The cleaned file is byte-identical for every caller, and each miss spends an
	// indexer grab from one shared account, so the edge is welcome to serve it; for
	// ten minutes, so a swap for a copy or a changed meta is not an hour stale.
	res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=86400');
	// The posting served and the other postings, dead ones last, for nzb2rd to
	// fall back to.
	return res.status(200).send(withAlternatesMeta(cleaned.xml, alternates, served));
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.nzbDownload);
