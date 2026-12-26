import type { WantedListRow } from '@/services/database/wantedLists';
import { checkRateLimitFor, RATE_LIMIT_CONFIGS } from '@/services/rateLimit/withRateLimit';
import { repository as db } from '@/services/repository';
import { SimklError } from '@/services/simkl';
import { sessionId as simklSessionId } from '@/services/simklProxy';
import { adoptSimklTokens, endListSession } from '@/services/simklSession';
import {
	LIST_URL_HELP,
	ListUnreadable,
	parseListUrl,
	SimklAccountRefused,
	SimklSignInNeeded,
	syncWantedList,
	type ListSyncResult,
} from '@/services/wantedLists';
import { requireSponsor } from '@/utils/requireSponsor';
import type { NextApiRequest, NextApiResponse } from 'next';

export interface WantedListResponse {
	id: string;
	url: string;
	name: string;
	/** Titles on the list at the last read. */
	count: number;
	/** Titles it has put on the wanted list so far. */
	added: number;
	createdAt: string;
	syncedAt: string | null;
	error: string | null;
}

export interface FollowListResponse extends ListSyncResult {
	list: WantedListResponse;
}

const toResponse = (row: WantedListRow): WantedListResponse => ({
	id: row.id,
	url: row.url,
	name: row.name,
	count: row.seen.length,
	added: row.added,
	createdAt: row.createdAt.toISOString(),
	syncedAt: row.syncedAt?.toISOString() ?? null,
	error: row.error,
});

/** The newest Simkl sign-in the sponsor's lists are read with. */
function siblingSimklSession(lists: WantedListRow[]): string | null {
	return lists.filter((list) => list.simklSession && !list.error).at(-1)?.simklSession ?? null;
}

/** Ends a sign-in made for followed lists once none of the sponsor's is read with it any more. */
async function releaseSimklSession(shortId: string, session: string | null | undefined) {
	if (!session) return;
	const lists = await db.listWantedLists(shortId).catch(() => null);
	if (lists && !lists.some((list) => list.simklSession === session)) {
		await endListSession(session);
	}
}

/**
 * The Trakt, MDBList, TMDB and Simkl lists the signed-in sponsor follows: GET lists them,
 * POST `{url}` follows one and reads it at once, or reads again one already
 * followed, DELETE `?id=` unfollows (the titles it added stay wanted). A Simkl list
 * is read through the sponsor's DMM Simkl sign-in, taken from its cookie here. DMM Mobile
 * has no such cookie: it sends the tokens of a Simkl link approved for DMM as `simkl`, and
 * a refusal with `simklSignIn` tells it that one is needed. Later lists use the same sign-in.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	const payload = await requireSponsor(req, res);
	if (!payload) return;
	const limit =
		req.method === 'POST' ? RATE_LIMIT_CONFIGS.wantedLists : RATE_LIMIT_CONFIGS.wanted;
	if (!(await checkRateLimitFor(`${limit.name}:${payload.shortId}`, limit, res))) {
		return res.status(429).json({ error: 'Rate limit exceeded' });
	}

	try {
		if (req.method === 'GET') {
			const lists = await db.listWantedLists(payload.shortId);
			return res.status(200).json({ lists: lists.map(toResponse) });
		}

		if (req.method === 'POST') {
			const { url, simkl } = (req.body ?? {}) as Record<string, unknown>;
			const parsed = typeof url === 'string' && url.length <= 512 ? parseListUrl(url) : null;
			if (!parsed) return res.status(400).json({ error: LIST_URL_HELP });
			// Without a sign-in here, a Simkl list already followed is read with the one it keeps,
			// and a new one is refused by the read below and not kept.
			let simklSession: string | null = null;
			let adopted: string | null = null;
			let borrowed = false;
			let before: string | null = null;
			if (parsed.source === 'simkl') {
				const lists = await db.listWantedLists(payload.shortId);
				simklSession = simklSessionId(req.headers) ?? null;
				if (!simklSession && simkl !== undefined) {
					try {
						simklSession = adopted = await adoptSimklTokens(simkl);
					} catch (error) {
						if (!(error instanceof SimklError)) throw error;
						return res
							.status(error.status === 503 ? 503 : 400)
							.json({ error: 'Simkl did not accept that sign-in. Try again.' });
					}
				}
				const followed = lists.find((list) => list.url === parsed.url);
				before = followed?.simklSession ?? null;
				if (!simklSession && !followed) {
					simklSession = siblingSimklSession(lists);
					borrowed = simklSession !== null;
				}
			}
			let followed: Awaited<ReturnType<typeof db.followWantedList>>;
			try {
				followed = await db.followWantedList(
					payload.shortId,
					parsed.url,
					parsed.label,
					simklSession
				);
			} catch (error) {
				await releaseSimklSession(payload.shortId, adopted);
				throw error;
			}
			const { row, created } = followed;
			if (before !== simklSession && simklSession) {
				await releaseSimklSession(payload.shortId, before);
			}
			let result: ListSyncResult;
			try {
				result = await syncWantedList(row);
			} catch (error) {
				// A list that cannot be read is not followed; one already followed keeps its error.
				if (created) await db.unfollowWantedList(payload.shortId, row.id);
				if (created) await releaseSimklSession(payload.shortId, adopted);
				if (error instanceof ListUnreadable) {
					return res.status(created ? 400 : 502).json({
						error: error.message,
						// Read with the sign-in of another list: an account of its own may do.
						...(error instanceof SimklSignInNeeded ||
						(borrowed && error instanceof SimklAccountRefused)
							? { simklSignIn: true }
							: {}),
					});
				}
				throw error;
			}
			const list = (await db.listWantedLists(payload.shortId)).find((l) => l.id === row.id);
			const body: FollowListResponse = { ...result, list: toResponse(list ?? row) };
			return res.status(200).json(body);
		}

		if (req.method === 'DELETE') {
			const id = typeof req.query.id === 'string' ? req.query.id : '';
			if (!id) return res.status(400).json({ error: 'Expected ?id=' });
			const session = (await db.listWantedLists(payload.shortId)).find(
				(list) => list.id === id
			)?.simklSession;
			await db.unfollowWantedList(payload.shortId, id);
			await releaseSimklSession(payload.shortId, session);
			return res.status(200).json({ ok: true });
		}

		res.setHeader('Allow', 'GET, POST, DELETE');
		return res.status(405).json({ error: 'Method not allowed' });
	} catch (error) {
		console.error('[wanted/lists] failed', error);
		return res.status(500).json({ error: 'Could not update the lists you follow' });
	}
}
