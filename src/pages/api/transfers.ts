import { resolveJobServer } from '@/services/debridUploaderServers';
import { getNzb2rdUrl, nzb2rdJobOutcome } from '@/services/nzb2rd';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import {
	decodeCursor,
	keyOf,
	listTransfers,
	nzb2rdRowOf,
	RD_KEY_HEADER,
	type TransferCursor,
	withMeta,
} from '@/services/transferList';
import {
	registerCompletedDebridJob,
	registerCompletedNzb2rdJob,
} from '@/services/transferRegistration';
import { sealReleaseId } from '@/services/usenetReleaseIds';
import { transferContextFromPath } from '@/utils/transferContext';
import type { TransferRow, TransfersResponse } from '@/utils/transfers';
import type { NextApiRequest, NextApiResponse } from 'next';

// Every transfer on the caller's Real-Debrid account, a page per request.
//
// This replaces a list read from `localStorage` plus one status request per
// tracked job per 5s tick. Keying on the RD account instead of the browser is
// what makes a transfer started on one device visible on another — and it also
// surfaces transfers DMM never submitted, which is deliberate: an *arr pushing
// into nzb2rd's SABnzbd API lands on the same account and is the same person's
// transfer.
//
// The RD key arrives as a header and is forwarded as one. It must never become
// a query param: nginx in front of DMM logs query strings, and this route is
// polled every 5 seconds, so a key in the URL is a key written to disk hundreds
// of times a day.
//
// A page is the newest `limit` rows, or with `?cursor=` the rows after the page
// whose response carried it as `next`. The cursor is a read position in each
// service's list (see `TransferCursor`), never a key or an account id.

const DEFAULT_LIMIT = 100;
// Each service is asked for one more than this, and both cap a request at 500.
const MAX_LIMIT = 200;

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
	if (typeof raw !== 'string' || raw.trim() === '') return fallback;
	const value = Number(raw);
	if (!Number.isFinite(value)) return fallback;
	return Math.min(Math.max(Math.trunc(value), min), max);
}

/**
 * Stop a failed Usenet job from blocking its release forever.
 *
 * The `nzbrd:<releaseId>` marker is what the Usenet section reads to decide
 * whether a release is already being fetched, and it only ever moved
 * `pending` → `completed`. Nothing wrote a failure, so a failed job left the
 * marker at `pending` — and because the marker is keyed on the indexer release
 * id it is shared, so one person's failure rendered a disabled "Running" button
 * for *everyone* looking at that title. Measured 2026-08-28: 2356 releases were
 * blocked this way.
 *
 * Recording the failure also drops the waiter list, which is right: those
 * accounts queued behind a job that will never deliver, and their stored
 * credentials should not outlive it.
 *
 * The marker is kept rather than deleted, carrying nzb2rd's reason, so the row
 * can offer an informed Retry instead of a bare Send that says nothing about
 * the attempt that already failed. Either way the resubmit is unblocked: the
 * dedup check re-reads a non-`completed` marker's job from nzb2rd and lets a
 * failed one through.
 */
async function markMarkerFailed(row: TransferRow): Promise<void> {
	if (row.source !== 'nzb2rd' || row.status !== 'failed' || !row.releaseId) return;
	await db.recordNzb2rdTransferFailed(
		row.releaseId,
		row.id,
		row.imdbId ?? '',
		row.error ?? undefined,
		row.title
	);
}

/**
 * File a newly-completed transfer into DMM's search index.
 *
 * The registration needs the movie-vs-show context the transfer was started
 * from, which is exactly what `returnPath` encodes — so a row with no stored
 * context (an *arr job, or one submitted before DMM began recording it) is
 * skipped rather than filed under a guess. `imdb_id` alone cannot stand in for
 * it: nothing in it says whether the release is a film or one season of a show.
 *
 * Best-effort and idempotent. The registration functions short-circuit on an
 * already-available hash, so re-running on every poll of a completed row costs
 * one availability lookup.
 */
async function registerIfCompleted(row: TransferRow, job: any): Promise<void> {
	if (row.status !== 'completed' || !job) return;
	const context = transferContextFromPath(row.returnPath);

	if (row.source === 'nzb2rd') {
		// Deliberately not gated on `context`. Filing the release into the search
		// index needs to know film-vs-season, but the two things that happen
		// first — recording the `nzbrd:` marker as completed, and handing the
		// finished torrent to every account that queued behind this job — need no
		// context at all. Returning early on a missing `returnPath` skipped both,
		// which is why only 189 markers ever reached `completed` against 4210
		// completed jobs, and why the release then showed a disabled "Running"
		// instead of the instant "In RD" add it had earned.
		await registerCompletedNzb2rdJob(
			job,
			context?.mediaType,
			context?.seasonNum,
			row.releaseId
		);
		return;
	}
	if (!context) return;
	// Only the host that created a debrid job can serve the file list the
	// registration is built from.
	const server = await resolveJobServer(row.id, (j) => db.getDebridJobServer(j));
	if (!server) return;
	await registerCompletedDebridJob(job, context.mediaType, context.seasonNum, server);
}

/** Waiter lists read per poll. A handful exist at any time (3 on 2026-10-07). */
const MAX_JOINED_LISTS = 100;

/**
 * Someone else's Usenet jobs this account joined with "Get it too".
 *
 * nzb2rd's own listing has only the jobs the account submitted; a join is
 * recorded in DMM's waiter list instead, so without this the joiner had to go
 * back to the title page to see how the job was doing (Reddit 1xq6okb).
 * Unreadable jobs are left out rather than failing the page.
 */
async function joinedNzb2rdTransfers(rdKey: string): Promise<{ row: TransferRow; job: any }[]> {
	// ponytail: matches the key stored at the join, as `yours` does, so an OAuth
	// login whose token has refreshed since no longer sees the row (delivery still lands).
	const lists = await db.listNzb2rdWaiterLists(MAX_JOINED_LISTS);
	const found = await Promise.all(
		lists
			.filter((list) => list.waiters.some((w) => w.rdKey === rdKey))
			.map(async ({ releaseId }) => {
				try {
					const marker = await db.getNzb2rdTransfer(releaseId);
					if (!marker || marker.status === 'failed') return null;
					const response = await fetch(
						`${getNzb2rdUrl()}/jobs/${encodeURIComponent(marker.jobId)}`,
						{
							headers: { Accept: 'application/json' },
							signal: AbortSignal.timeout(5000),
						}
					);
					if (!response.ok) return null;
					const job = await response.json();
					if (!job?.id || !job?.status || nzb2rdJobOutcome(job) === 'gone') return null;
					const row: TransferRow = { ...nzb2rdRowOf(job), releaseId, joined: true };
					return { row, job };
				} catch (error) {
					console.error(`Reading joined Usenet transfer ${releaseId} failed:`, error);
					return null;
				}
			})
	);
	return found.filter((f): f is { row: TransferRow; job: any } => f !== null);
}

async function handler(
	req: NextApiRequest,
	res: NextApiResponse<TransfersResponse | { error: string }>
) {
	if (req.method !== 'GET') {
		return res.status(405).json({ error: 'Method not allowed' });
	}

	const rdKey = req.headers[RD_KEY_HEADER];
	if (typeof rdKey !== 'string' || !rdKey) {
		return res.status(401).json({ error: `${RD_KEY_HEADER} required` });
	}

	const limit = clampInt(req.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);

	// Refused rather than read as the first page. Only a response of this route
	// mints a cursor, so one that does not parse is a damaged link, and quietly
	// answering with the newest page would show it under an older page's range.
	let cursor: TransferCursor | undefined;
	if (req.query.cursor !== undefined && req.query.cursor !== '') {
		const decoded =
			typeof req.query.cursor === 'string' ? decodeCursor(req.query.cursor) : null;
		if (!decoded) return res.status(400).json({ error: 'Invalid cursor' });
		cursor = decoded;
	}

	try {
		const [listed, joined] = await Promise.all([
			listTransfers(rdKey, limit, cursor),
			// First page only: joins are few and recent, and a cursor counts
			// positions in the services' own lists, which these are not part of.
			cursor
				? []
				: joinedNzb2rdTransfers(rdKey).catch((error) => {
						console.error('Listing joined Usenet transfers failed:', error);
						return [];
					}),
		]);
		const { raw, degraded, next } = listed;
		const seen = new Set(listed.transfers.map(keyOf));
		const extra = joined.filter(({ row }) => !seen.has(keyOf(row)));
		for (const { row, job } of extra) raw.set(keyOf(row), job);
		const transfers = [...listed.transfers, ...extra.map(({ row }) => row)].sort(
			(a, b) => b.createdAt - a.createdAt
		);

		// One query for the whole page, not one per row: this is polled every 5
		// seconds and a page holds up to 200 rows.
		const meta = await db
			.getTransferMeta(transfers.map((t) => ({ source: t.source, jobId: t.id })))
			.catch((error) => {
				console.error(
					'Reading transfer context failed (rows keep their raw names):',
					error
				);
				return new Map();
			});
		const enriched = transfers.map((row) => withMeta(row, meta.get(keyOf(row))));

		// Not awaited, and deliberately: filing a finished transfer into DMM's
		// index is for everyone else's benefit, so it must never delay — or fail —
		// the list this user is waiting on.
		for (const row of enriched) {
			registerIfCompleted(row, raw.get(keyOf(row))).catch((error) =>
				console.error(`Registering completed transfer ${row.id} failed:`, error)
			);
			markMarkerFailed(row).catch((error) =>
				console.error(`Clearing the marker for failed transfer ${row.id} failed:`, error)
			);
		}

		return res.status(200).json({
			transfers: enriched.map((row) =>
				row.releaseId ? { ...row, releaseId: sealReleaseId(row.releaseId) } : row
			),
			degraded,
			next,
		});
	} catch (error) {
		console.error('Listing transfers failed:', error);
		return res.status(502).json({ error: 'Could not reach the transfer services' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
