import type { Nzb2rdTransferRecord } from '@/services/database/nzb2rdMap';
import { ownNzb2rdJobIds } from '@/services/nzb2rd';
import { settleNzb2rdMarker } from '@/services/nzb2rdMarkers';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import { openReleaseId } from '@/services/usenetReleaseIds';
import type { ProgressFields } from '@/utils/transferPhase';
import type { NextApiRequest, NextApiResponse } from 'next';

type TransferSummary = {
	releaseId: string;
	status: 'pending' | 'completed' | 'failed';
	infoHash: string | null;
	jobId: string;
	/** Why a `failed` job failed, so the row's Retry can say what went wrong. */
	error?: string | null;
	/**
	 * Where the job actually is, when this request re-checked it.
	 *
	 * The marker itself only ever says `pending` or `completed`, and `pending`
	 * covers two states a user cares about telling apart: waiting in line, and
	 * being fetched. Measured against the live queue on 2026-08-29, 670 of the
	 * 683 unfinished jobs had **not started** — no `started_at`, not one progress
	 * byte — against 13 actually working, with the oldest having waited 8 days.
	 * So the row's old "Running" was wrong for 98% of the releases wearing it.
	 *
	 * Reconciling already fetched the job to heal the marker; these are the
	 * fields it was throwing away. Absent when the job was not re-checked (past
	 * `MAX_RECONCILE`, or nzb2rd unreachable), and the row stays vague rather
	 * than guessing.
	 */
	progress?: ProgressFields;
	/**
	 * Unfinished jobs only, and only when the caller sent their RD key: true when
	 * this caller gets the release when it lands anyway (they submitted it, or
	 * already joined it), false when they would have to join. Absent when that
	 * could not be told, and the row then stays locked as it always was.
	 */
	yours?: boolean;
};

const summaryOf = (r: Nzb2rdTransferRecord): TransferSummary => ({
	releaseId: r.releaseId,
	status: r.status,
	infoHash: r.infoHash ?? null,
	jobId: r.jobId,
	error: r.error ?? null,
});

/** Only the fields `describeTransfer` reads — never the whole job record, which
 * carries the submitter's RD account id and the internal webseed URL. */
const progressOf = (job: any): ProgressFields => ({
	status: typeof job?.status === 'string' ? job.status : undefined,
	status_message: typeof job?.status_message === 'string' ? job.status_message : null,
	total_bytes: typeof job?.total_bytes === 'number' ? job.total_bytes : null,
	done_bytes: typeof job?.done_bytes === 'number' ? job.done_bytes : null,
	queue:
		job?.queue &&
		typeof job.queue.position === 'number' &&
		typeof job.queue.waiting === 'number'
			? { position: job.queue.position, waiting: job.queue.waiting }
			: null,
	copy:
		Number.isFinite(job?.copy?.index) && Number.isFinite(job?.copy?.total)
			? { index: job.copy.index, total: job.copy.total }
			: undefined,
});

/**
 * How many `pending` markers one request re-checks against nzb2rd.
 *
 * Bounded because this runs on a page load. In practice almost nothing needs
 * re-checking — 3977 markers existed across the entire catalogue when this was
 * written, against tens of results per page — so the cap only ever bites the
 * pathological case, and whatever it skips is re-checked on the next view.
 */
const MAX_RECONCILE = 8;
const RECONCILE_TIMEOUT_MS = 4000;

/**
 * Ask nzb2rd what actually became of a job whose marker still says `pending`.
 *
 * The marker only ever moved `pending` → `completed`, and only when a browser
 * happened to be polling that job *with its release id*. Jobs take days and the
 * client stops polling after 30 minutes, so the flip usually never happened and
 * nothing at all wrote a failure. Measured 2026-08-28: of 3977 `pending`
 * markers, 2356 belonged to failed jobs and 905 to completed ones — 84% stale,
 * every one of them rendering a disabled "Running" button for every user.
 *
 * Both stale cases are worth fixing here rather than only at the source, and
 * the completed one is worth more than the failed one: it turns a release that
 * cannot be sent into one that is added to the caller's account instantly from
 * RD's cache. The cron settles the same markers through the same function
 * (`reconcileNzb2rdMarkers`), for releases nobody opens a page of.
 *
 * **Fails open.** Anything short of nzb2rd giving a definite answer leaves the
 * marker exactly as it was — a blocked release is bad, but dropping a marker
 * for a job that is genuinely running would let a second Usenet fetch start,
 * which is the cost this whole mechanism exists to avoid.
 */
async function reconcile(record: Nzb2rdTransferRecord): Promise<TransferSummary | null> {
	const settled = await settleNzb2rdMarker(record, RECONCILE_TIMEOUT_MS);
	switch (settled.outcome) {
		case 'removed':
			return null;
		case 'failed':
			// Kept, not dropped: the row shows an enabled Retry carrying the reason
			// rather than a bare Send, and a `failed` marker vetoes nothing — the
			// dedup check re-reads the job and lets a resubmit through.
			return { ...summaryOf(record), status: 'failed', error: settled.error ?? null };
		case 'completed': {
			const { job } = settled;
			const infoHash = typeof job.info_hash === 'string' ? job.info_hash.toLowerCase() : null;
			return { ...summaryOf(record), status: 'completed', infoHash };
		}
		case 'live':
			// Still running: hand back where it actually is, so the row can say
			// "Queued, 479th of 670 in line" instead of a flat "Running".
			return { ...summaryOf(record), progress: progressOf(settled.job) };
		default:
			return summaryOf(record);
	}
}

/** Sets `yours` on every unfinished transfer, from one nzb2rd lookup. */
async function markYours(transfers: TransferSummary[], rdKey: string): Promise<void> {
	const pending = transfers.filter((t) => t.status === 'pending');
	if (pending.length === 0) return;
	const own = await ownNzb2rdJobIds(rdKey);
	if (!own) return;
	await Promise.all(
		pending.map(async (t) => {
			if (own.has(t.jobId)) {
				t.yours = true;
				return;
			}
			const waiters = await db.getNzb2rdWaiters(t.releaseId).catch(() => null);
			if (waiters) t.yours = waiters.some((w) => w.rdKey === rdKey);
		})
	);
}

// Given the release ids shown in the Usenet section of a movie/show page, report
// which already have a transfer — completed (the content is in RD under the
// returned info hash) or still running. Lets the section show "In RD" / "Sending"
// instead of a Send button that would only be rejected as a duplicate, and makes
// one user's fetch visible to everyone else looking at the same title.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'POST') {
		return res.status(405).json({ error: 'Method not allowed' });
	}

	const { ids } = req.body ?? {};
	if (!Array.isArray(ids) || ids.length === 0) {
		return res.status(400).json({ error: 'ids must be a non-empty array' });
	}
	if (ids.length > 200) {
		return res.status(400).json({ error: 'too many ids (max 200)' });
	}

	// Stored id, in the case markers are keyed by, to the ids the caller sent: the answer
	// names each release the way it was asked for, never by the indexer's own id.
	const sent = new Map<string, Set<string>>();
	const valid: string[] = [];
	for (const raw of ids) {
		const id = openReleaseId(raw);
		if (!id) continue;
		valid.push(id);
		const key = id.toLowerCase();
		sent.set(key, (sent.get(key) ?? new Set()).add(raw));
	}
	if (valid.length === 0) {
		return res.status(200).json({ transfers: [] });
	}

	try {
		const records = await db.getNzb2rdTransfers(valid);
		const stale = records.filter((r) => r.status === 'pending').slice(0, MAX_RECONCILE);
		const staleIds = new Set(stale.map((r) => r.releaseId));
		const settled = await Promise.all(
			stale.map((r) =>
				reconcile(r).catch((error) => {
					console.error('Reconciling an nzb2rd transfer marker failed:', error);
					return summaryOf(r);
				})
			)
		);
		const transfers: TransferSummary[] = [
			...records.filter((r) => !staleIds.has(r.releaseId)).map(summaryOf),
			...settled.filter((s): s is TransferSummary => s !== null),
		];
		const rdKey = req.headers['x-rd-api-key'];
		if (typeof rdKey === 'string' && rdKey) await markYours(transfers, rdKey);
		return res.status(200).json({
			transfers: transfers.flatMap((t) =>
				[...(sent.get(t.releaseId.toLowerCase()) ?? [])].map((releaseId) => ({
					...t,
					releaseId,
				}))
			),
		});
	} catch (error) {
		console.error('nzb2rd transfer lookup failed:', error);
		return res.status(500).json({ error: 'lookup failed' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
