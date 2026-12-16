import {
	newznabApiKey,
	newznabAuthMessage,
	newznabBudgetId,
	resolveNewznabSponsor,
} from '@/services/newznab/auth';
import {
	failedUntil,
	isMissing,
	markFailed,
	markMissing,
	replacementFor,
} from '@/services/newznab/grabRecovery';
import { loadUpstreamIndexers, type UpstreamIndexer } from '@/services/newznab/indexers';
import { decryptReleaseId, hasTokenSecret } from '@/services/newznab/opaqueId';
import { isSearchType, runSearch } from '@/services/newznab/search';
import { getStoredNzb, putStoredNzb } from '@/services/newznab/store';
import { getUpstreamLimiter } from '@/services/newznab/upstreamLimiter';
import { capsXml, newznabErrorXml, searchRssXml } from '@/services/newznab/xml';
import {
	fetchNzbFrom,
	MissingNzbError,
	nativeReleaseId,
	qualifyReleaseId,
} from '@/services/nzb2rd';
import { getClientIp } from '@/services/rateLimit/middlewareRateLimiter';
import {
	checkRateLimitFor,
	RATE_LIMIT_CONFIGS,
	refuseIfSpent,
	spendRateLimitFor,
} from '@/services/rateLimit/withRateLimit';
import { SPOT_PREFIX, spotIndexer } from '@/services/spotnet/search';
import { isNzbBlocked } from '@/services/takedown/blocklist';
import { asTokens, orderCopies } from '@/services/usenetCopies';
import { nzbAttachment, safeNzbName } from '@/utils/nzbName';
import {
	isIndexerToken,
	nzbHeadName,
	NzbSanitizeError,
	sanitizeNzbAsync,
	withAlternatesMeta,
	withNameMeta,
} from '@/utils/nzbSanitize';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * DMM as a Newznab indexer, for sponsors' own Prowlarr / Sonarr / Radarr.
 *
 * The route is `/api/newznab/api` because an *arr appends its own `/api` to the
 * indexer URL a user types — so the URL on the setup page is `/api/newznab`.
 *
 * What this endpoint is FOR is worth stating, because it shapes every decision
 * below: it fans one search out to the whole upstream indexer fleet and answers
 * as a single indexer, without ever telling the client which servers those are.
 * An upstream `link` carries the operator's API key in its `&r=` parameter, and
 * even a bare qualified id (`ds:abc123`) names the accounts DMM pays for — so
 * ids are encrypted, enclosures point back here, and no upstream field is
 * copied through. Nothing may be added to the feed that undoes that.
 *
 * Errors are Newznab `<error/>` documents with **HTTP 200**, not JSON and not a
 * 4xx. Several clients treat a non-200 as an unreachable indexer without ever
 * reading the reason, and SABnzbd shows the description when a grab fails — a
 * 502 with a JSON body reads to it as a corrupt download instead.
 */

const XML_CONTENT_TYPE = 'application/xml; charset=utf-8';

function sendError(res: NextApiResponse, status: number, code: number, description: string) {
	res.setHeader('Content-Type', XML_CONTENT_TYPE);
	return res.status(status).send(newznabErrorXml(code, description));
}

function firstValue(value: string | string[] | undefined): string {
	const raw = Array.isArray(value) ? value[0] : value;
	return typeof raw === 'string' ? raw.trim() : '';
}

/** What the grab link said: the release's token, its title and the caller's key. */
interface GrabLink {
	token: string;
	title: string;
	apiKey: string;
}

/**
 * The link's title as a name to write into the NZB, or none.
 *
 * DMM's own feed put the title in the link, but a client can edit a link, so it
 * only ever labels: the takedown check and the store never see it, and the
 * posting stays identified by `x-dmm-id`. Nothing else a link might carry goes
 * in with it: a URL, the caller's key or the token, an indexer's per-download
 * token, or a long unbroken run of letters and digits, the shape of a key.
 */
function linkTitleAsName({ token, title, apiKey }: GrabLink): string | undefined {
	if (!title || isIndexerToken(title)) return undefined;
	if (title.includes('://')) return undefined;
	const lower = title.toLowerCase();
	if (lower.includes(token.toLowerCase())) return undefined;
	if (apiKey && lower.includes(apiKey.toLowerCase())) return undefined;
	if (/[A-Za-z0-9]{32,}/.test(title)) return undefined;
	return title;
}

async function sendNzb(
	res: NextApiResponse,
	link: GrabLink,
	xml: string,
	removed: string,
	alternates: string[],
	served: string
): Promise<boolean> {
	// A grab token names no release, so a takedown is judged on the file itself.
	// "No such item" is what an *arr reads as gone, and it moves on. The title
	// below comes from the link, so it names the file and judges nothing.
	if (await isNzbBlocked(xml)) {
		sendError(res, 200, 300, 'No such item');
		return false;
	}
	// The title the feed listed the release under, when the link carries one,
	// else the NZB's own name: a file named by the token is what a watch folder
	// then calls the release. The token only when there is neither.
	const name = safeNzbName(link.title || nzbHeadName(xml) || link.token);
	// And the same title inside, for an NZB whose head names nothing (DrunkenSlug
	// writes only its tag): a downloader that reads the head has nothing else.
	// On this response only; what was stored stays as it was cleaned.
	const title = linkTitleAsName(link);
	const named = title ? withNameMeta(xml, title) : xml;
	res.setHeader('X-Nzb-Removed', removed.replace(/[^\x20-\x7e]/g, '') || '-');
	res.setHeader('Content-Type', 'application/x-nzb; charset=utf-8');
	res.setHeader('Content-Disposition', nzbAttachment(name));
	res.status(200).send(withAlternatesMeta(named, alternates, served));
	return true;
}

/** HTTP 429 with a body a Newznab client can actually read. */
function sendRateLimited(res: NextApiResponse) {
	return sendError(res, 429, 500, 'Request limit reached');
}

async function handleSearch(req: NextApiRequest, res: NextApiResponse, t: string) {
	const auth = await resolveNewznabSponsor(req, 'newznab');
	if ('errorCode' in auth) {
		return sendError(
			res,
			200,
			auth.errorCode,
			auth.message ?? newznabAuthMessage(auth.errorCode, 'newznab')
		);
	}

	const identifier = newznabBudgetId(auth.sponsor.shortId);
	if (!(await checkRateLimitFor(identifier, RATE_LIMIT_CONFIGS.newznabSearch, res))) {
		return sendRateLimited(res);
	}

	// The caller's own key goes into every enclosure URL, so the grab that
	// follows one arrives authenticated even for a client that authenticated by
	// header. A client that reads the query string sees only its own key.
	const { items, offset, total } = await runSearch(t, {
		...req.query,
		apikey: newznabApiKey(req),
	});

	res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
	return res.status(200).send(searchRssXml(items, offset, total));
}

async function handleGrab(req: NextApiRequest, res: NextApiResponse) {
	const auth = await resolveNewznabSponsor(req, 'newznab');
	if ('errorCode' in auth) {
		return sendError(
			res,
			200,
			auth.errorCode,
			auth.message ?? newznabAuthMessage(auth.errorCode, 'newznab')
		);
	}

	// The burst limit counts every ask, so a client hammering the endpoint is
	// slowed whatever it gets back. The day budgets are only read here and charged
	// once the outcome is known, below.
	const identifier = newznabBudgetId(auth.sponsor.shortId);
	if (!(await checkRateLimitFor(identifier, RATE_LIMIT_CONFIGS.newznabGrab, res))) {
		res.setHeader('X-DMM-Grab', 'burst');
		return sendRateLimited(res);
	}

	const token = firstValue(req.query.id);
	const link: GrabLink = {
		token,
		title: firstValue(req.query.title),
		apiKey: newznabApiKey(req),
	};
	const release = decryptReleaseId(token);
	// Forged, truncated, or minted under a rotated secret. All of them are "no
	// such item" to the client; which one it was is not its business.
	if (!release) return sendError(res, 200, 300, 'No such item');
	// Tokens an *arr already holds may carry NZBgeek's old `geekseek.php?guid=<id>`.
	release.nativeId = nativeReleaseId(release.nativeId);

	// A posting an nzb2rd job already found without its articles is swapped for
	// the first copy not known dead that this endpoint can serve, and goes out
	// under the requested token. Everything below (store, grab cap, sanitizing)
	// then applies to the copy as if it had been asked for.
	const requested = qualifyReleaseId(release.prefix, release.nativeId);
	const copies = await orderCopies(requested);
	const indexers = await loadUpstreamIndexers();
	const upstreams = new Set(indexers.map((indexer) => indexer.prefix));
	const postings = [copies.id, ...copies.alternates];
	const served =
		postings.find(
			(posting) =>
				posting === requested || upstreams.has(posting.slice(0, posting.indexOf(':')))
		) ?? requested;
	if (served !== requested) console.log('Newznab grab: serving a copy of a known dead posting');

	// A release that just failed fails again for a while, so a retry is answered
	// from memory: no upstream call, nothing charged, and a Retry-After saying when
	// asking again is worth it. A client that tries another release moves on.
	const until = await failedUntil(identifier, requested);
	if (until) {
		res.setHeader('X-DMM-Grab', 'failed-recently');
		res.setHeader('Retry-After', String(Math.max(1, Math.ceil((until - Date.now()) / 1000))));
		return sendError(res, 200, 300, 'That release could not be downloaded');
	}

	// Read, not spent: the day's grabs count NZBs delivered, and failed grabs that
	// still reached an upstream count against their own, smaller budget. The day's
	// budget is read last, so its X-RateLimit-* headers are the ones a grab carries.
	if (!(await refuseIfSpent(identifier, RATE_LIMIT_CONFIGS.newznabGrabFailedDay, res))) {
		res.setHeader('X-DMM-Grab', 'failed-daily');
		return sendRateLimited(res);
	}
	if (!(await refuseIfSpent(identifier, RATE_LIMIT_CONFIGS.newznabGrabDay, res))) {
		res.setHeader('X-DMM-Grab', 'daily');
		return sendRateLimited(res);
	}

	const trip: GrabTrip = { reachedUpstream: false, transient: false };
	if (await servePosting(res, link, served, postings, indexers, true, trip)) {
		await spendRateLimitFor(identifier, RATE_LIMIT_CONFIGS.newznabGrabDay);
		return;
	}
	await markFailed(identifier, requested, trip.transient);
	if (trip.reachedUpstream) {
		await spendRateLimitFor(identifier, RATE_LIMIT_CONFIGS.newznabGrabFailedDay);
	}
}

/** What one grab did on its way to an answer, across a retry on another copy. */
interface GrabTrip {
	reachedUpstream: boolean;
	/** The last failure may clear on its own: an upstream error or a spent upstream cap. */
	transient: boolean;
}

// Retry at most once, without recharging the sponsor. The replacement still
// uses its own stored NZB, upstream allowance, sanitation and takedown checks.
async function servePosting(
	res: NextApiResponse,
	link: GrabLink,
	served: string,
	postings: string[],
	indexers: UpstreamIndexer[],
	canRetry: boolean,
	trip: GrabTrip
): Promise<boolean> {
	const split = served.indexOf(':');
	const release = { prefix: served.slice(0, split), nativeId: served.slice(split + 1) };
	async function unavailable(capped: boolean): Promise<boolean> {
		if (canRetry) {
			const other = await replacementFor(
				served,
				new Set(indexers.map((i) => i.prefix)),
				capped
			);
			if (other) {
				console.log(
					'Newznab grab: trying an exact copy after',
					capped ? 'upstream limit' : 'missing posting'
				);
				return servePosting(
					res,
					link,
					other,
					postings.filter((id) => id !== served && id !== other),
					indexers,
					false,
					trip
				);
			}
		}
		trip.transient = capped;
		res.setHeader('X-DMM-Grab', capped ? 'upstream-limit' : 'upstream-failed');
		sendError(res, 200, 300, 'That release could not be downloaded');
		return false;
	}
	// The posting served and the other postings, dead ones last, ride out in the
	// NZB for nzb2rd's SABnzbd addfile to report and fall back to. Never in what is
	// stored.
	const [servedToken, ...alternates] = asTokens([
		served,
		...postings.filter((posting) => posting !== served),
	]);

	// The store is where a re-grab of the same release costs nothing: an NZB is
	// immutable once posted, so only the first fetch spends an upstream call.
	//
	// A stored copy was cleaned by whatever rules were current the day it was
	// written, and those rules change: the per-download stamp fix landed after
	// more than half the objects in the store had been written, and every one of
	// those still carries the upstream newsgroup list this endpoint now replaces
	// with a fixed one. So a stored copy is cleaned again on the way out. The
	// pass is idempotent on a copy that is already current, which is the common
	// case, and it is cheap next to the B2 read it follows: measured over 100 of
	// the live objects, 4 ms at the median 295 KB and 169 ms on an 11 MB outlier.
	// A copy today's rules cannot clean at all counts as a miss, so the upstream
	// fetch below replaces it.
	const stored = await getStoredNzb(release.prefix, release.nativeId);
	if (stored) {
		let recleaned;
		try {
			recleaned = await sanitizeNzbAsync(stored);
		} catch (error) {
			// Worth a line: the store only ever held cleaned documents, so a copy
			// that today's rules reject is either corrupt at rest or a rule that
			// went too far.
			console.error('Stored NZB could not be re-cleaned, refetching:', error);
			recleaned = null;
		}
		if (recleaned) {
			// Only when the rules actually took something off, so a popular
			// release does not rewrite identical bytes on every grab.
			if (recleaned.xml !== stored) {
				void putStoredNzb(release.prefix, release.nativeId, recleaned.xml).catch(
					(error) => {
						console.error('Newznab NZB store refresh failed:', error);
					}
				);
			}
			res.setHeader('X-DMM-Grab', 'stored');
			return sendNzb(
				res,
				link,
				recleaned.xml,
				recleaned.removed.join('; '),
				alternates,
				servedToken
			);
		}
	}

	// `sp:` is DMM's own Spotnet spots: no indexer row, the spot reader on sorrel
	// answers `t=get` for them (see services/spotnet/search).
	const indexer =
		indexers.find((candidate) => candidate.prefix === release.prefix) ??
		(release.prefix === SPOT_PREFIX ? spotIndexer() : null);
	// A token minted before an indexer was removed from the config. Nothing can
	// serve it any more, which is exactly what 300 means.
	if (!indexer) {
		sendError(res, 200, 300, 'No such item');
		return false;
	}

	if (await isMissing(served)) return unavailable(false);

	// The indexer's shared download allowance, spent here and nowhere earlier:
	// a store hit above never reached it. Over the cap is a 300, not a 429. A
	// `Request limit reached` benches all of DMM in an *arr for up to a day,
	// when only this one upstream is out; a failed release sends it on to the
	// next one. A refusal takes no slot, so the cap reopens as grabs age out.
	if (indexer.grabLimit) {
		const { success } = await getUpstreamLimiter().check(`upstream:${indexer.prefix}`, {
			name: `upstream-grab-${indexer.prefix}`,
			rateLimit: indexer.grabLimit.rateLimit,
			windowSeconds: indexer.grabLimit.windowSeconds,
			countRefused: false,
		});
		if (!success) {
			console.warn(`Newznab: refusing a grab from ${indexer.name}, over its grab limit`);
			return unavailable(true);
		}
	}

	let raw: string;
	trip.reachedUpstream = true;
	try {
		raw = await fetchNzbFrom(indexer, release.nativeId);
	} catch (error) {
		// Logged with the indexer's name; answered without it. `fetchNzbFrom`
		// names the server in its message, and that name is the one thing this
		// endpoint exists to keep out of a client's hands.
		console.error('Newznab grab failed upstream:', error);
		if (error instanceof MissingNzbError) {
			await markMissing(served);
			return unavailable(false);
		}
		trip.transient = true;
		res.setHeader('X-DMM-Grab', 'upstream-failed');
		sendError(res, 200, 300, 'That release could not be downloaded');
		return false;
	}

	let cleaned;
	try {
		cleaned = await sanitizeNzbAsync(raw);
	} catch (error) {
		if (error instanceof NzbSanitizeError) {
			// Describes the NZB, never the server it came from — safe to pass on,
			// and SABnzbd shows it.
			sendError(res, 200, 300, error.message);
			return false;
		}
		throw error;
	}

	// Fire and forget: a write that did not land only means the next grab of this
	// release pays for another upstream call, and B2 write timeouts run to 15s.
	void putStoredNzb(release.prefix, release.nativeId, cleaned.xml).catch((error) => {
		console.error('Newznab NZB store write failed:', error);
	});

	res.setHeader('X-DMM-Grab', 'fetched');
	return sendNzb(res, link, cleaned.xml, cleaned.removed.join('; '), alternates, servedToken);
}

/** The same header fold `withRateLimit` applies, for the same proxy chain. */
function clientIp(req: NextApiRequest): string {
	return getClientIp(
		(req.headers['cf-connecting-ip'] as string) || null,
		(req.headers['x-real-ip'] as string) || null,
		(req.headers['x-forwarded-for'] as string) || null
	);
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'GET') {
		return sendError(res, 405, 202, 'No such function');
	}

	// The cheap pre-auth reject, per IP, before any DB lookup. In the protocol,
	// not `withIpRateLimit`: that wrapper answers a 429 with a JSON body, which
	// an *arr logs as a broken indexer instead of backing off — and its
	// `default` config trips at 5/s, under a Sonarr interactive search burst.
	if (!(await checkRateLimitFor(clientIp(req), RATE_LIMIT_CONFIGS.newznabIp, res))) {
		return sendError(res, 429, 500, 'Request limit reached');
	}

	const t = firstValue(req.query.t).toLowerCase();

	// Unauthenticated on purpose: Prowlarr fetches caps before it has been given
	// a key, and reports the indexer as broken if that fetch does not answer.
	// It is a static document naming no upstream, so there is nothing to gate.
	if (t === 'caps') {
		res.setHeader('Cache-Control', 'public, s-maxage=3600');
		res.setHeader('Content-Type', XML_CONTENT_TYPE);
		return res.status(200).send(capsXml());
	}

	// Fail closed on a deploy that forgot NEWZNAB_TOKEN_SECRET: without it no
	// guid can be minted and no grab can be read back, so the endpoint is
	// genuinely disabled rather than quietly serving ungrabbable items.
	if (!hasTokenSecret()) {
		return sendError(res, 200, 910, 'This function is not available');
	}

	try {
		if (isSearchType(t)) return await handleSearch(req, res, t);
		if (t === 'get') return await handleGrab(req, res);
		return sendError(res, 200, 202, 'No such function');
	} catch (error) {
		// A Next.js 500 is an HTML page, which an *arr logs as an unreachable
		// indexer. Say it in the protocol instead.
		console.error('Newznab endpoint failed:', error);
		return sendError(res, 200, 900, 'Unknown error');
	}
}

export default handler;
