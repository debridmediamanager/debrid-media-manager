import { isExecutableRelease } from '@/utils/executableRelease';
import { MAX_SIZE_MB } from '@/utils/releaseSize';
import { seasonPage, type SeasonPaging } from '@/utils/seasonPaging';
import { Prisma } from '@prisma/client';
import {
	ScrapeSearchResult,
	decodeTitle,
	flattenAndRemoveDuplicates,
	isUsableHash,
	sortByFileSize,
} from '../mediasearch';
import { DatabaseClient } from './client';
import { EXECUTABLE_NOTICE_ID } from './takedown';

/** Rows of each table the recently updated page lists, and rows read to find them. */
const RECENT_ROWS_PER_TABLE = 100;
const RECENT_ROWS_READ = 300;

/**
 * A stored size the library cannot mean, read as unknown. Scrapers have written
 * sizes in the wrong unit, and the uindex spider read a "29 TB" banner ad as the
 * size of thousands of releases, so `Boo A Madea Halloween 2016 1080p AMZN
 * WEB-DL DDP5 1 H 264-GPRS` (really 7.36 GB) was stored as 29,000,000 MB. The
 * pages sort biggest-first, so a row like that took the top of every page it was
 * on. Zero is what the page already treats as "size not known": the debrid
 * availability check fills it in from the real file list.
 */
// A function rather than a constant: building SQL at module load crashes every
// page in the browser bundle (see prisma-module-load.test.ts).
const plausibleFileSize = () =>
	Prisma.sql`CASE WHEN jt.fileSize > ${MAX_SIZE_MB} THEN 0 ELSE jt.fileSize END`;

/**
 * Drops releases whose name starts with a Cyrillic letter.
 *
 * It was added for the untrusted `Scraped` table (d813320e), where scrapers filed
 * unrelated Russian releases on other titles' pages, and it still holds there. On
 * 2026-10-07 15% of that table's movie entries and 28% of its TV entries were
 * Cyrillic-led, the verdict pass had already moved 786,881 of them off movie pages
 * as other works, and of 300 sampled movie entries about one in five named the
 * page's film. Most of the rest were Russian series, football and games of the
 * page's year.
 *
 * In `ScrapedTrue` the same names are the page's own releases under their Russian
 * title ("Дораэмон ... / Doraemon Nobita's Great Battle of the Mermaid King ...
 * [2010"). 385 of 400 sampled movie entries named the page's film, and its year
 * where they gave one. The verdict pass kept 109,258 and trashed 4,287, and on
 * 4,097 movie and 1,054 season pages they were the only trusted releases. The
 * title pages show them, and whatever picks a release for the viewer skips them
 * (`isCyrillicLed`).
 */
const cyrillicLedDropped = () => Prisma.sql`AND jt.title NOT REGEXP '^[А-Яа-яЁё]'`;

/** One release on a library page, where it is; see `getScrapedTrueEntriesHolding`. */
export interface ScrapedTrueEntry {
	key: string;
	updatedAt: Date;
	/** 1-based, in page order. */
	position: number;
	/** The entry's hash in lower case, which is what it was found by. */
	hash: string;
	/** The entry exactly as the page stores it, for the reader a search uses. */
	result: ScrapeSearchResult;
}

export type ScrapedTrueReadOptions = {
	/** Keep Cyrillic-led releases. The title pages do, zurg's search does not. */
	showCyrillicLed?: boolean;
	/** Page a season by episode, as the season page asks (see `seasonPaging`). */
	season?: SeasonPaging;
	/** Only these releases (lowercase), all of them rather than a page. */
	hashes?: string[];
};

export type ScrapedReadOptions = Pick<ScrapedTrueReadOptions, 'season' | 'hashes'>;

/**
 * The paging clause of a library read. A season read by episode pages in
 * `seasonPage` instead, over every row the SQL keeps.
 */
const pageClause = (
	offset: number,
	season: SeasonPaging | undefined,
	hashes: string[] | undefined
) => (season || hashes ? Prisma.empty : Prisma.sql`LIMIT 50 OFFSET ${offset}`);

const hashesClause = (hashes: string[] | undefined) =>
	hashes ? Prisma.sql`AND LOWER(jt.hash) IN (${Prisma.join(hashes)})` : Prisma.empty;

const pagedBy = <T>(value: T | undefined, season: SeasonPaging | undefined, page: number) =>
	season ? (seasonPage((value ?? []) as any[], season, page) as T) : value;

/**
 * The append branch below launders results through flattenAndRemoveDuplicates,
 * but the replace and create branches write what they are handed. Both save
 * paths sanitise up front so no branch can be the one that lets a bad hash or an
 * entity-encoded title in.
 */
const usableResults = (value: ScrapeSearchResult[]): ScrapeSearchResult[] =>
	value
		.filter((r) => isUsableHash(r?.hash) && !isExecutableRelease(r))
		.map((r) => {
			const title = decodeTitle(r.title);
			return title === r.title ? r : { ...r, title };
		});

/**
 * A hash spread across more distinct titles than this is matcher failure, not a
 * collection.
 *
 * The unit is titles, not page keys. TV keys carry a season (`tv:ttX:12`), so a
 * complete-series pack legitimately appears on every season page of its show -
 * counting page keys reported a 38-season run as 38-fold fan-out and a cleanup
 * built on that would have emptied hundreds of populated season pages.
 *
 * Measured over the whole corpus on the collapsed unit: 99.1% of hashes touch 5
 * titles or fewer and 99.7% touch 10 or fewer, while the worst reaches 14,503.
 * 25 leaves ordinary packs, double features and long-running shows well clear.
 */
export const FAN_OUT_PAGE_LIMIT = 25;

type PageTable = 'ScrapedTrue' | 'Scraped';

/**
 * Errors that mean another writer got to the page first, so the save runs
 * again and reads what that writer left. Raw queries report MySQL's code in
 * `meta` under P2010: a deadlock (1213), a lock wait timeout (1205), and the
 * duplicate key (1062) when two writers create the same new page. Prisma's own
 * operations call the first and last P2034 and P2002.
 */
const RETRIED_MYSQL_ERRORS = new Set(['1213', '1205', '1062']);
export const PAGE_SAVE_ATTEMPTS = 5;

export function isPageWriteConflict(error: unknown): boolean {
	if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
	if (error.code === 'P2034' || error.code === 'P2002') return true;
	const mysqlCode = (error.meta as { code?: unknown } | undefined)?.code;
	return error.code === 'P2010' && RETRIED_MYSQL_ERRORS.has(String(mysqlCode));
}

/**
 * This process's saves to one page, one after another.
 *
 * The row lock is what keeps two writers from losing each other's releases;
 * this only stops one replica parking a pooled connection per release on that
 * lock. A Transfers poll files every completed row of a page at once, which on
 * 2026-09-07 was 25 episodes of one season.
 */
const pageQueues = new Map<string, Promise<void>>();
function onePageAtATime<T>(page: string, task: () => Promise<T>): Promise<T> {
	const run = (pageQueues.get(page) ?? Promise.resolve()).then(task);
	const settled = run.then(
		() => undefined,
		() => undefined
	);
	pageQueues.set(page, settled);
	void settled.then(() => {
		if (pageQueues.get(page) === settled) pageQueues.delete(page);
	});
	return run;
}

export class ScrapedService extends DatabaseClient {
	/**
	 * Drops results whose hash is already spread across more pages than any real
	 * torrent could belong to. The counts come from HashPageCount, refreshed
	 * periodically rather than maintained per write - a hash drifting past the
	 * limit is caught on the next refresh, and a missing row simply means the
	 * hash is new and allowed.
	 */
	private async withoutFannedOutHashes(
		value: ScrapeSearchResult[]
	): Promise<ScrapeSearchResult[]> {
		if (value.length === 0) return value;

		const counts = await this.prisma.hashPageCount.findMany({
			where: { hash: { in: value.map((r) => r.hash) } },
			select: { hash: true, pageCount: true },
		});

		// The hash column collates case-insensitively, so what comes back can
		// differ in case from what went in.
		const overLimit = new Set(
			counts.filter((c) => c.pageCount > FAN_OUT_PAGE_LIMIT).map((c) => c.hash.toLowerCase())
		);
		if (overLimit.size === 0) return value;

		const kept = value.filter((r) => !overLimit.has(r.hash.toLowerCase()));
		console.log(`🚧 Dropped ${value.length - kept.length} over-shared results`);
		return kept;
	}

	/**
	 * The whole stored array for a page key, in one read. `getScrapedTrueResults`
	 * pages 50 at a time through a JSON_TABLE scan, which is the right shape for
	 * the site's lazy lists but costs one full-array scan per page; callers that
	 * want the entire release list for a title (the Stremio addons' cached-trove
	 * source) want the row once and the slicing in JS.
	 */
	public async getAllScrapedTrueResults(key: string): Promise<ScrapeSearchResult[] | null> {
		if (!key || typeof key !== 'string') {
			throw new Error('Invalid key provided.');
		}
		const row = await this.prisma.scrapedTrue.findUnique({ where: { key } });
		return (row?.value as ScrapeSearchResult[] | undefined) ?? null;
	}
	/**
	 * One library page together with the row's own timestamp.
	 *
	 * The Torznab feed needs both. Nothing in a stored result records when the
	 * release was posted — the rows are `{hash, title, fileSize}` and nothing
	 * more — so the row's `updatedAt`, meaning "when DMM last refreshed this
	 * title's release list", is the only real date available, and an RSS parser
	 * refuses a feed whose items carry no date at all.
	 */
	public async getScrapedTrueRow(
		key: string
	): Promise<{ results: ScrapeSearchResult[]; updatedAt: Date } | null> {
		if (!key || typeof key !== 'string') {
			throw new Error('Invalid key provided.');
		}
		const row = await this.prisma.scrapedTrue.findUnique({ where: { key } });
		if (!row) return null;
		return {
			results: (row.value as ScrapeSearchResult[] | undefined) ?? [],
			updatedAt: row.updatedAt,
		};
	}

	/**
	 * The season pages that exist for one show, most recently refreshed first.
	 *
	 * Keys only — the values are never touched, so this stays cheap for a show
	 * with forty seasons. A TV search that names no season has to pick a subset
	 * of them, and **recency is the ordering that picks the real ones**: a
	 * mis-parsed release invents a season page and never touches it again, while
	 * a real season is refreshed on every scrape. Measured on 2026-09-06,
	 * `tt0903747` had season pages up to 72 — its five real seasons were the five
	 * most recently updated, holding 629–1710 releases each, while `:72`, `:71`
	 * and `:0` held three to fifteen and had not moved in nine months. Ordering
	 * by season number instead would have answered a search with page 72.
	 */
	public async getScrapedTrueSeasonKeys(imdbId: string): Promise<string[]> {
		const rows = await this.prisma.scrapedTrue.findMany({
			where: { key: { startsWith: `tv:${imdbId}:` } },
			orderBy: { updatedAt: 'desc' },
			select: { key: true },
		});
		return rows.map((row) => row.key).filter((key) => /^tv:[^:]+:\d+$/.test(key));
	}

	/**
	 * The most recently refreshed library pages, for an *arr's RSS sync.
	 *
	 * Metadata only, and bounded by the caller: an RSS sync runs on a timer
	 * against every indexer a client has, so it must cost a fixed number of reads
	 * no matter how large the library grows. The timestamps come back with the
	 * keys because the caller needs them for `pubDate` and would otherwise have to
	 * read whole rows to get them.
	 */
	public async getRecentScrapedTrueKeys(
		limit: number
	): Promise<Array<{ key: string; updatedAt: Date }>> {
		return this.prisma.scrapedTrue.findMany({
			where: { OR: [{ key: { startsWith: 'movie:tt' } }, { key: { startsWith: 'tv:tt' } }] },
			orderBy: { updatedAt: 'desc' },
			take: limit,
			select: { key: true, updatedAt: true },
		});
	}

	/**
	 * The library entries of these hashes on their own title's pages, for the
	 * Torznab RSS sync: each entry as the page stores it, with its page, the
	 * page's `updatedAt` and its position there, most recently refreshed page
	 * first and page order within it. Only the wanted entries leave the
	 * database, so a hash is found without transferring the pages that hold it.
	 *
	 * The database only finds them. Each entry comes back as the stored JSON
	 * object, unconverted, so the reader a search uses decides what it is: a
	 * column type here would read a hash, a title or a size differently from
	 * the way a search serves the same page.
	 *
	 * A constant-prefix `LIKE` rather than a key range: `key` collates
	 * `utf8mb4_unicode_ci`, where `;` sorts before `:`, so `>= 'tv:tt1:' AND
	 * < 'tv:tt1;'` matches nothing. Hashes are matched in lower case because
	 * pages and cache rows disagree on case. A hash wanted for one title can
	 * come back from another title's page asked about in the same call; the
	 * caller matches page and title. Capped at 15 s: the table is large, and a
	 * bad plan must fail its caller rather than hold the database.
	 */
	public async getScrapedTrueEntriesHolding(
		wanted: Array<{ imdbId: string; hash: string }>
	): Promise<ScrapedTrueEntry[]> {
		// The id check is also what keeps the LIKE pattern free of wildcards.
		const usable = wanted.filter(({ imdbId }) => /^tt\d+$/.test(imdbId));
		if (usable.length === 0) return [];
		const titles = [...new Set(usable.map(({ imdbId }) => imdbId))];
		const keys = Prisma.join(
			titles.map((id) => Prisma.sql`s.key = ${`movie:${id}`} OR s.key LIKE ${`tv:${id}:%`}`),
			' OR '
		);
		const hashes = Prisma.join([...new Set(usable.map(({ hash }) => hash.toLowerCase()))]);
		const rows = await this.prisma.$queryRaw<
			Array<{
				pageKey: string;
				updatedAt: Date;
				position: number | bigint;
				hash: string;
				entry: unknown;
			}>
		>(Prisma.sql`
			SELECT /*+ MAX_EXECUTION_TIME(15000) */
				s.key AS pageKey, s.updatedAt, jt.position, LOWER(jt.hash) AS hash, jt.entry
			FROM ScrapedTrue s
			JOIN JSON_TABLE(s.value, '$[*]' COLUMNS (
				position FOR ORDINALITY,
				hash VARCHAR(255) PATH '$.hash',
				entry JSON PATH '$'
			)) AS jt
			WHERE (${keys}) AND LOWER(jt.hash) IN (${hashes})
			ORDER BY s.updatedAt DESC, s.key, jt.position`);
		return rows.map((row) => ({
			key: row.pageKey,
			updatedAt: row.updatedAt,
			position: Number(row.position),
			hash: row.hash,
			// The driver hands a JSON column back parsed; a string is parsed here
			// so either way the caller gets the stored object.
			result: (typeof row.entry === 'string'
				? JSON.parse(row.entry)
				: row.entry) as ScrapeSearchResult,
		}));
	}

	public async getScrapedTrueResults<T>(
		key: string,
		maxSizeGB?: number,
		page: number = 0,
		{ showCyrillicLed = false, season, hashes }: ScrapedTrueReadOptions = {}
	): Promise<T | undefined> {
		// `IN ()` is no SQL
		if (hashes?.length === 0) return undefined;
		// Input Validation
		if (!key || typeof key !== 'string') {
			throw new Error('Invalid key provided.');
		}

		const maxSizeMB = maxSizeGB && maxSizeGB > 0 ? maxSizeGB * 1024 : null;
		const offset = page * 50;

		let query = Prisma.sql`
      SELECT
        JSON_ARRAYAGG(
          JSON_OBJECT(
            'hash', jt.hash,
            'title', jt.title,
            'fileSize', jt.fileSize
          )
        ) AS value
      FROM (
        SELECT
          jt.hash,
          jt.title,
          ${plausibleFileSize()} AS fileSize
        FROM
          ScrapedTrue s
        JOIN
          JSON_TABLE(
            s.value,
            '$[*]'
            COLUMNS (
              hash VARCHAR(255) PATH '$.hash',
              title VARCHAR(255) PATH '$.title',
              fileSize DECIMAL(10,2) PATH '$.fileSize'
            )
          ) AS jt
        WHERE
          s.key = ${key}
        ${maxSizeMB ? Prisma.sql`AND ${plausibleFileSize()} <= ${maxSizeMB}` : Prisma.empty}
        ${showCyrillicLed ? Prisma.empty : cyrillicLedDropped()}
        ${hashesClause(hashes)}
        ORDER BY ${plausibleFileSize()} DESC
        ${pageClause(offset, season, hashes)}
      ) AS jt`;

		try {
			const result = await this.prisma.$queryRaw<{ value: T }[]>(query);
			return pagedBy(result.length > 0 ? result[0].value : undefined, season, page);
		} catch (error) {
			console.error(
				'Database query failed:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			throw new Error('Failed to retrieve scrapedtrue results.');
		}
	}

	public async getScrapedResults<T>(
		key: string,
		maxSizeGB?: number,
		page: number = 0,
		{ season, hashes }: ScrapedReadOptions = {}
	): Promise<T | undefined> {
		if (hashes?.length === 0) return undefined;
		// Input Validation
		if (!key || typeof key !== 'string') {
			throw new Error('Invalid key provided.');
		}
		if (maxSizeGB !== undefined && (typeof maxSizeGB !== 'number' || maxSizeGB < 0)) {
			throw new Error('maxSizeGB must be a positive number.');
		}

		const maxSizeMB = maxSizeGB ? maxSizeGB * 1024 : null;
		const offset = page * 50;

		let query = Prisma.sql`
      SELECT
        JSON_ARRAYAGG(
          JSON_OBJECT(
            'hash', jt.hash,
            'title', jt.title,
            'fileSize', jt.fileSize
          )
        ) AS value
      FROM (
        SELECT
          jt.hash,
          jt.title,
          ${plausibleFileSize()} AS fileSize
        FROM
          Scraped s
        JOIN
          JSON_TABLE(
            s.value,
            '$[*]'
            COLUMNS (
              hash VARCHAR(255) PATH '$.hash',
              title VARCHAR(255) PATH '$.title',
              fileSize DECIMAL(10,2) PATH '$.fileSize'
            )
          ) AS jt
        WHERE
          s.key = ${key}
        ${maxSizeMB ? Prisma.sql`AND ${plausibleFileSize()} <= ${maxSizeMB}` : Prisma.empty}
        ${cyrillicLedDropped()}
        ${hashesClause(hashes)}
        ORDER BY ${plausibleFileSize()} DESC
        ${pageClause(offset, season, hashes)}
      ) AS jt`;

		try {
			const result = await this.prisma.$queryRaw<{ value: T }[]>(query);
			return pagedBy(result.length > 0 ? result[0].value : undefined, season, page);
		} catch (error) {
			console.error(
				'Database query failed:',
				error instanceof Error ? error.message : 'Unknown error'
			);
			throw new Error('Failed to retrieve scraped results.');
		}
	}

	public async saveScrapedTrueResults(
		key: string,
		value: ScrapeSearchResult[],
		updateUpdatedAt: boolean = true,
		replaceOldScrape: boolean = false
	) {
		await this.savePage('ScrapedTrue', key, value, updateUpdatedAt, replaceOldScrape);
	}

	/**
	 * Adds results to a `ScrapedTrue` page and runs `alongside` in the same
	 * transaction, so the page keeps them only if `alongside` succeeds too.
	 *
	 * For a write that must not happen without the page's: filing a finished
	 * transfer saved the page entry and then the `Available` row as two
	 * transactions, and a failed second one left the release on the page and out
	 * of `Available`, which every later run took for a false-positive eviction.
	 * `alongside` runs again if the page save is retried after a conflict.
	 */
	public async saveScrapedTrueResultsWith(
		key: string,
		value: ScrapeSearchResult[],
		alongside: (tx: Prisma.TransactionClient) => Promise<unknown>
	) {
		await this.savePage('ScrapedTrue', key, value, true, false, alongside);
	}

	public async saveScrapedResults(
		key: string,
		value: ScrapeSearchResult[],
		updateUpdatedAt: boolean = true,
		replaceOldScrape: boolean = false
	) {
		await this.savePage('Scraped', key, value, updateUpdatedAt, replaceOldScrape);
	}

	/**
	 * Adds results to a page, or replaces them, as one transaction holding the
	 * page's row lock.
	 *
	 * A page is one JSON array in one row, so adding a release means reading the
	 * array and writing it back with the release in it. Done as a plain read and
	 * a later write, two writers on one page each wrote an array without the
	 * other's release: measured 2026-10-04, 1,167 of 4,835 filed nzb2rd releases
	 * and 31 of 838 debrid02 ones were in `Available` and on no page of their
	 * title, so search never showed them. Viva Pinata's first season lost 21 of
	 * 25 episodes to one Transfers poll that filed them all at once.
	 *
	 * `SELECT … FOR UPDATE` reads the latest committed array, not the
	 * transaction's snapshot, and makes every other locking writer wait until
	 * this one commits. scraps' `locked_merge` and the verdict job's trash and
	 * restore lock the same row the same way. A page with no row yet has nothing
	 * to lock, so two first writers can both insert: one then fails on the
	 * duplicate key or as a deadlock victim, and runs again to find the row.
	 */
	private async savePage(
		table: PageTable,
		key: string,
		value: ScrapeSearchResult[],
		updateUpdatedAt: boolean,
		replaceOldScrape: boolean,
		alongside?: (tx: Prisma.TransactionClient) => Promise<unknown>
	) {
		await this.blockExecutables(value);
		value = await this.withoutFannedOutHashes(usableResults(value));
		await onePageAtATime(`${table}|${key}`, async () => {
			for (let attempt = 1; ; attempt++) {
				try {
					return await this.mergeIntoPage(
						table,
						key,
						value,
						updateUpdatedAt,
						replaceOldScrape,
						alongside
					);
				} catch (error) {
					if (attempt >= PAGE_SAVE_ATTEMPTS || !isPageWriteConflict(error)) throw error;
				}
			}
		});
	}

	/**
	 * Puts an executable's hash on the blocklist. The same hash is filed under
	 * clean names too (`The Odyssey 2160p HD (2026) ENG WEB  EZTV`), on pages this
	 * write never sees and by writers that bypass it; the blocklist hides it on all.
	 */
	private async blockExecutables(value: ScrapeSearchResult[]) {
		const hashes = value
			.filter((r) => isUsableHash(r?.hash) && isExecutableRelease(r))
			.map((r) => r.hash.toLowerCase());
		if (hashes.length === 0) return;
		try {
			await this.prisma.blockedHash.createMany({
				data: [...new Set(hashes)].map((hash) => ({
					hash,
					noticeId: EXECUTABLE_NOTICE_ID,
				})),
				skipDuplicates: true,
			});
		} catch (error) {
			console.warn(
				'Blocking executable hashes failed:',
				error instanceof Error ? error.message : 'Unknown error'
			);
		}
	}

	private mergeIntoPage(
		table: PageTable,
		key: string,
		value: ScrapeSearchResult[],
		updateUpdatedAt: boolean,
		replaceOldScrape: boolean,
		alongside?: (tx: Prisma.TransactionClient) => Promise<unknown>
	) {
		const page = Prisma.raw(`\`${table}\``);
		return this.prisma.$transaction(
			async (tx) => {
				const [row] = await tx.$queryRaw<{ value: Prisma.JsonValue; updatedAt: Date }[]>(
					Prisma.sql`SELECT value, updatedAt FROM ${page} WHERE \`key\` = ${key} FOR UPDATE`
				);
				if (!row) {
					await tx.$executeRaw(
						Prisma.sql`INSERT INTO ${page} (\`key\`, value, updatedAt) VALUES (${key}, ${JSON.stringify(value)}, ${new Date()})`
					);
					await alongside?.(tx);
					return;
				}

				let next = value;
				if (!replaceOldScrape) {
					const stored = Array.isArray(row.value)
						? (row.value as unknown as ScrapeSearchResult[])
						: [];
					next = sortByFileSize(flattenAndRemoveDuplicates([stored, value]));
					// Log update count without exposing the key
					console.log(`📝 Updated: +${next.length - stored.length} results`);
				}
				const updatedAt = updateUpdatedAt ? new Date() : row.updatedAt;
				await tx.$executeRaw(
					Prisma.sql`UPDATE ${page} SET value = ${JSON.stringify(next)}, updatedAt = ${updatedAt} WHERE \`key\` = ${key}`
				);
				await alongside?.(tx);
			},
			// Waiting on another writer's lock counts against the timeout. A
			// connection may take as long as the pool's own 10s to come free.
			{ maxWait: 10_000, timeout: 30_000 }
		);
	}

	public async keyExists(key: string): Promise<boolean> {
		const cacheEntry = await this.prisma.scraped.findFirst({
			where: { key },
			select: { key: true },
		});
		return cacheEntry !== null;
	}

	public async isOlderThan(imdbId: string, daysAgo: number): Promise<boolean> {
		const cacheEntry = await this.prisma.scraped.findFirst({
			where: {
				OR: [
					{ key: { startsWith: `movie:${imdbId}` } },
					{ key: { startsWith: `tv:${imdbId}` } },
				],
			},
			select: { updatedAt: true },
		});
		if (!cacheEntry || !cacheEntry.updatedAt) {
			return true; // If it doesn't exist, assume it's old
		}
		const updatedAt = cacheEntry.updatedAt;
		const currentTime = Date.now();
		const millisAgo = daysAgo * 24 * 60 * 60 * 1000;
		const dateXdaysAgo = new Date(currentTime - millisAgo);
		return updatedAt <= dateXdaysAgo;
	}

	public async getOldestRequest(
		olderThan: Date | null = null
	): Promise<{ key: string; updatedAt: Date } | null> {
		const whereCondition: any = {
			key: { startsWith: 'requested:tt' },
		};

		if (olderThan !== null) {
			whereCondition.updatedAt = { gt: olderThan };
		}

		const requestedItem = await this.prisma.scraped.findFirst({
			where: whereCondition,
			orderBy: { updatedAt: 'asc' },
			select: { key: true, updatedAt: true },
		});

		if (requestedItem !== null) {
			return {
				key: requestedItem.key.split(':')[1],
				updatedAt: requestedItem.updatedAt,
			};
		}

		return null;
	}

	public async processingMoreThanAnHour(): Promise<string | null> {
		const oneHourAgo = new Date();
		oneHourAgo.setHours(oneHourAgo.getHours() - 1);

		const requestedItem = await this.prisma.scraped.findFirst({
			where: {
				key: { startsWith: 'processing:tt' },
				updatedAt: { lte: oneHourAgo },
			},
			orderBy: { updatedAt: 'asc' },
			select: { key: true },
		});

		if (requestedItem !== null) {
			await this.prisma.scraped.update({
				where: { key: requestedItem.key },
				data: { updatedAt: new Date() },
			});

			return requestedItem.key.split(':')[1];
		}

		return null;
	}

	public async getOldestScrapedMedia(
		mediaType: 'tv' | 'movie',
		quantity = 3
	): Promise<string[] | null> {
		const scrapedItems = await this.prisma.scraped.findMany({
			where: {
				key: { startsWith: `${mediaType}:tt` },
			},
			orderBy: { updatedAt: 'asc' },
			take: quantity,
			select: { key: true },
		});

		if (scrapedItems.length > 0) {
			return scrapedItems.map((item) => item.key.split(':')[1]);
		}

		return null;
	}

	public async getAllImdbIds(mediaType: 'tv' | 'movie'): Promise<string[] | null> {
		const scrapedItems = await this.prisma.scraped.findMany({
			where: {
				key: { startsWith: `${mediaType}:tt` },
			},
			orderBy: { updatedAt: 'asc' },
			select: { key: true },
		});

		if (scrapedItems.length > 0) {
			// ensure unique imdbIds
			return Array.from(new Set(scrapedItems.map((item) => item.key.split(':')[1])));
		}

		return null;
	}

	public async markAsDone(imdbId: string): Promise<void> {
		const keys = [`requested:${imdbId}`, `processing:${imdbId}`];

		for (const key of keys) {
			await this.prisma.scraped.deleteMany({
				where: { key },
			});
		}
	}

	/**
	 * The title pages that most recently changed, newest first, without anything
	 * IMDb calls adult. About one page in eleven was porn on 2026-12-23, so each
	 * table is read past the 100 rows it contributes and cut after the filter.
	 */
	public async getRecentlyUpdatedContent(): Promise<string[]> {
		const query = {
			take: RECENT_ROWS_READ,
			orderBy: { updatedAt: 'desc' as const },
			where: {
				OR: [{ key: { startsWith: 'movie:tt' } }, { key: { startsWith: 'tv:tt' } }],
			},
			select: { key: true, updatedAt: true },
		};
		const tables = await Promise.all([
			this.prisma.scraped.findMany(query),
			this.prisma.scrapedTrue.findMany(query),
		]);

		const idOf = (key: string) => key.split(':')[1];
		const allowed = await this.idsImdbDoesNotCallAdult([
			...new Set(tables.flat().map((row) => idOf(row.key))),
		]);

		return tables
			.flatMap((rows) =>
				rows.filter((row) => allowed.has(idOf(row.key))).slice(0, RECENT_ROWS_PER_TABLE)
			)
			.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
			.map((row) => row.key.split(':').slice(0, 2).join(':'));
	}

	/**
	 * The ids IMDb knows and calls neither adult nor of the genre Adult, which it
	 * gives some films without setting the flag. An id it does not know is left out,
	 * since nothing says what it is, unless it knows none of them: that is a
	 * self-hosted copy without the IMDb import. A failed read throws, so the list is
	 * never served unchecked.
	 */
	private async idsImdbDoesNotCallAdult(ids: string[]): Promise<Set<string>> {
		if (ids.length === 0) return new Set();
		const [basics, adultGenre] = await Promise.all([
			this.prisma.imdbTitleBasics.findMany({
				where: { tconst: { in: ids } },
				select: { tconst: true, isAdult: true },
			}),
			this.prisma.imdbGenres.findUnique({ where: { name: 'Adult' }, select: { id: true } }),
		]);
		if (basics.length === 0) return new Set(ids);

		const ofAdultGenre = adultGenre
			? await this.prisma.imdbTitleGenres.findMany({
					where: { titleId: { in: ids }, genreId: adultGenre.id },
					select: { titleId: true },
				})
			: [];
		const adult = new Set(ofAdultGenre.map((row) => row.titleId));
		return new Set(
			basics
				.filter((row) => row.isAdult !== true && !adult.has(row.tconst))
				.map((row) => row.tconst)
		);
	}

	public async getContentSize(): Promise<number> {
		const result = await this.prisma.$queryRaw<[{ contentSize: number }]>`
      SELECT count(*) as contentSize
      FROM Scraped
      WHERE Scraped.key LIKE 'movie:%' OR Scraped.key LIKE 'tv:%';
    `;
		return parseInt(result[0].contentSize.toString());
	}

	public async getProcessingCount(): Promise<number> {
		const result = await this.prisma.$queryRaw<[{ processing: number }]>`
      SELECT count(*) as processing
      FROM Scraped
      WHERE Scraped.key LIKE 'processing:%';
    `;
		return parseInt(result[0].processing.toString());
	}

	public async getRequestedCount(): Promise<number> {
		const result = await this.prisma.$queryRaw<[{ requested: number }]>`
      SELECT count(*) as requested
      FROM Scraped
      WHERE Scraped.key LIKE 'requested:%';
    `;
		return parseInt(result[0].requested.toString());
	}
}
