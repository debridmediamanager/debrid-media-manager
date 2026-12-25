// Finds malware posing as a film or episode by its file list, before anybody has
// to report it. The title checks cannot: most fakes carry a clean name. Until
// 2026-12-25 a malware report only waited at /admin/reports, and 109 reported
// releases were still on their pages; a third of them were a lone .exe.

import type { PageChange } from '@/services/database/scrapedVerdict';
import { ScrapedVerdictService } from '@/services/database/scrapedVerdict';
import { getSiteSetting } from '@/services/siteSettings';
import { getBlocklist, invalidateBlocklist } from '@/services/takedown/blocklist';
import { RedisWithMemory } from '@/services/torznab/redisWithMemory';
import { findProgram, type ListedFile } from '@/utils/programFiles';
import { FakeReleaseService } from './database/fakeRelease';
import { inspectRelease } from './inspectRelease';
import { repository } from './repository';

/** Pages read per tick. The cron fires every five minutes and about 50 pages change in that time. */
export const PAGES_PER_TICK = 150;
/**
 * Hashes asked about per tick, 100 to a request, one at a time; the last page may go
 * over. TorBox refused about 260 requests sent within 50 s on 2026-12-25; 50 take 18 s.
 * At 5,000 the sweep only kept pace, 55 minutes behind, over its first six ticks.
 */
export const HASHES_PER_TICK = 10_000;
const BATCH = 100;
/** Hashes gathered before they are asked about, so a refusal costs little. */
const STEP = 500;
const TIMEOUT_MS = 20_000;
/** No request starts later than this into a tick, well inside the lock's life. */
const TICK_MS = 3 * 60 * 1000;
/** As in the written-back trash sweep: a writer stamps a page before it commits it. */
const SETTLE_MS = 2 * 60 * 1000;
/** How far back the sweep reaches when it starts, or falls behind: what is new matters most. */
export const MAX_LAG_MS = 60 * 60 * 1000;
/**
 * How long a page's checked rows are passed over when it changes again. TorBox may
 * come to hold a release it did not have, so they are asked about again after this.
 */
const REMEMBER_SECONDS = 12 * 60 * 60;
const LOCK = 'fakes:sweep';
const LOCK_STALE_MS = 15 * 60 * 1000;
/** MB, as pages store sizes. Decoys included, the largest fake measured was 3 GB. */
const LARGEST_MB = 4200;

export const MALWARE_NOTE = 'Hidden automatically: the file list shows a program, not a video';

const HASH = /^[a-f0-9]{40}$/;

/**
 * The rows worth a look. Every fake found was a new release, so a film's row must
 * carry this year or the last, and a season's name an episode. Nothing larger than
 * a fake ever was.
 */
export function suspects(pageKey: string, rows: unknown[], now: Date): string[] {
	const year = now.getUTCFullYear();
	const recent = new RegExp(`(?<!\\d)(?:${year}|${year - 1})(?!\\d)`);
	const wanted = pageKey.startsWith('movie:') ? recent : /S\d{1,2}[ ._-]?E\d{1,3}/i;
	const hashes = new Set<string>();
	for (const row of rows) {
		const { hash, title, fileSize } = (row ?? {}) as Record<string, unknown>;
		if (typeof hash !== 'string' || typeof title !== 'string') continue;
		if (Number(fileSize) > LARGEST_MB || !wanted.test(title)) continue;
		if (HASH.test(hash.toLowerCase())) hashes.add(hash.toLowerCase());
	}
	return [...hashes];
}

/** File lists of the hashes TorBox holds. Adds nothing to the account. Throws when it is not answered. */
async function torBoxListings(key: string, hashes: string[]): Promise<Map<string, ListedFile[]>> {
	const response = await fetch(
		`https://api.torbox.app/v1/api/torrents/checkcached?format=list&list_files=true&hash=${hashes.join(',')}`,
		{ headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }
	);
	if (!response.ok) throw new Error(`TorBox answered ${response.status}`);
	const answer = (await response.json()) as {
		success?: boolean;
		data?: { hash: string; files?: { name: string; size?: number }[] }[] | null;
	};
	if (!answer.success) throw new Error('TorBox refused the check');
	return new Map(
		(answer.data ?? []).map((t) => [
			t.hash.toLowerCase(),
			(t.files ?? []).map((f) => ({ path: f.name, bytes: f.size })),
		])
	);
}

/** Enough of a hash to tell a page's rows apart; a page's memory is about a kilobyte. */
const short = (hash: string) => hash.slice(0, 8);
const pageKeyOf = (key: string) => `fakes:page:${key}`;
interface CheckedRows {
	until: number;
	rows: string;
}

let store: RedisWithMemory | null = null;
const sharedMemory = () => (store ??= new RedisWithMemory(process.env.REDIS_URL, 1000));

/** What was asked about on this page, and until when that counts. */
async function checkedRows(
	memory: Pick<RedisWithMemory, 'get'>,
	key: string,
	now: Date
): Promise<CheckedRows> {
	const [raw] = await memory.get([pageKeyOf(key)]);
	const fresh = { until: now.getTime() + REMEMBER_SECONDS * 1000, rows: '' };
	try {
		const held = JSON.parse(raw ?? 'null') as CheckedRows | null;
		return held && held.until > now.getTime() ? held : fresh;
	} catch {
		return fresh;
	}
}

export type FakeSweepResult =
	| { status: 'skipped'; reason: string }
	| {
			status: 'done';
			pages: number;
			checked: number;
			blocked: number;
			complete: boolean;
			lagMinutes: number;
	  };

/** One tick: checks what the pages changed since the last one hold, and blocks the fakes. */
export async function sweepFakeReleases(
	db: FakeReleaseService = new FakeReleaseService(),
	locks: Pick<ScrapedVerdictService, 'acquireLock' | 'releaseLock'> = new ScrapedVerdictService(),
	now: Date = new Date(),
	memory: Pick<RedisWithMemory, 'get' | 'set'> = sharedMemory()
): Promise<FakeSweepResult> {
	const key = await getSiteSetting('inspectTorBoxKey');
	if (!key) return { status: 'skipped', reason: 'no TorBox key' };
	if (!(await locks.acquireLock(LOCK, LOCK_STALE_MS))) {
		return { status: 'skipped', reason: 'another instance is on it' };
	}
	try {
		const oldest = new Date(now.getTime() - MAX_LAG_MS);
		const stored = await db.getCursor();
		const after: PageChange = stored && stored.at > oldest ? stored : { key: '', at: oldest };
		const pages = await db.getChangedPages(
			after,
			new Date(now.getTime() - SETTLE_MS),
			PAGES_PER_TICK
		);

		if (stored && stored.at < oldest)
			console.warn(`[fakes] fell behind, skipping changes since ${stored.at.toISOString()}`);
		const started = Date.now();
		const { hashes: known } = await getBlocklist();
		const seen = new Set(known);
		const total = { pages: 0, checked: 0, blocked: 0 };
		let waiting: string[] = [];
		let remember: Parameters<RedisWithMemory['set']>[0] = [];
		let reached = after.at;
		let read = 0;
		// Asks about what is waiting, then moves the cursor past the pages it came
		// from. False when TorBox did not answer: those pages are read again.
		const settle = async (last: PageChange) => {
			let fakes: string[];
			try {
				const batches: string[][] = [];
				for (let at = 0; at < waiting.length; at += BATCH)
					batches.push(waiting.slice(at, at + BATCH));
				fakes = [];
				for (const batch of batches) {
					if (Date.now() - started > TICK_MS) throw new Error('out of time');
					for (const [hash, files] of await torBoxListings(key, batch))
						if (findProgram(files)?.fake) fakes.push(hash);
				}
			} catch (error) {
				console.warn('[fakes] stopped:', error instanceof Error ? error.message : error);
				return false;
			}
			total.blocked += await db.block(fakes);
			total.checked += waiting.length;
			total.pages = read;
			waiting = [];
			await memory.set(remember);
			remember = [];
			await db.setCursor(last);
			reached = last.at;
			return true;
		};

		let complete = true;
		for (const [i, page] of pages.entries()) {
			const held = await checkedRows(memory, page.key, now);
			const asked = new Set(held.rows.split(' '));
			const fresh = suspects(page.key, await db.getPageRows(page.key), now).filter(
				(hash) => !asked.has(short(hash))
			);
			for (const hash of fresh) {
				if (seen.has(hash)) continue;
				seen.add(hash);
				waiting.push(hash);
			}
			if (fresh.length > 0) {
				remember.push([
					pageKeyOf(page.key),
					JSON.stringify({
						until: held.until,
						rows: [held.rows, ...fresh.map(short)].join(' ').trim(),
					}),
					Math.ceil((held.until - now.getTime()) / 1000),
				]);
			}
			read++;
			const full = total.checked + waiting.length >= HASHES_PER_TICK;
			if (waiting.length >= STEP || full || i === pages.length - 1) {
				complete = await settle(page);
				if (!complete || full) break;
			}
		}
		if (total.blocked > 0) {
			invalidateBlocklist();
			console.log(
				`[fakes] blocked ${total.blocked} of ${total.checked} on ${total.pages} changed pages`
			);
		}
		// Caught up when every changed page was read, else as far back as the cursor.
		const caughtUp = complete && read === pages.length && pages.length < PAGES_PER_TICK;
		const lagMinutes = caughtUp ? 0 : Math.round((now.getTime() - reached.getTime()) / 60_000);
		return { status: 'done', ...total, complete, lagMinutes };
	} finally {
		await locks.releaseLock(LOCK).catch(() => {});
	}
}

/**
 * Settles malware reports by the file list. A fake is blocked on every page; a real
 * release that merely holds a program, or one no provider lists, waits for an admin.
 */
export async function reviewMalwareReports(
	imdbId: string,
	hashes: string[],
	db: Pick<FakeReleaseService, 'block'> = new FakeReleaseService()
): Promise<string[]> {
	const fakes: string[] = [];
	for (const hash of hashes) {
		const release = await inspectRelease(hash, { readOnly: true });
		const files = (release?.files ?? []).map((f) => ({ path: f.path, bytes: f.size }));
		if (findProgram(files)?.fake) fakes.push(hash);
	}
	if (fakes.length === 0) return [];
	await db.block(fakes);
	invalidateBlocklist();
	await repository.approveUndecidedReports(
		fakes.map((hash) => ({ imdbId, hash })),
		MALWARE_NOTE
	);
	return fakes;
}
