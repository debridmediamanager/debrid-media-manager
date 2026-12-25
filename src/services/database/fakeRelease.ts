import { Prisma } from '@prisma/client';
import { DatabaseClient } from './client';
import type { PageChange } from './scrapedVerdict';
import { EXECUTABLE_NOTICE_ID } from './takedown';

const CURSOR_KEY = 'fakes:sweep:ScrapedTrue';

/** Reads the pages the fake-release sweep checks, and blocks what it finds. */
export class FakeReleaseService extends DatabaseClient {
	/** Movie and season pages changed after the cursor, oldest first. Keys only: the index answers it. */
	public async getChangedPages(
		after: PageChange,
		settledBefore: Date,
		limit: number
	): Promise<PageChange[]> {
		const rows = await this.prisma.$queryRaw<{ key: string; updatedAt: Date }[]>(Prisma.sql`
			SELECT \`key\`, updatedAt FROM ScrapedTrue
			WHERE (\`key\` LIKE 'movie:tt%' OR \`key\` LIKE 'tv:tt%')
			  AND (updatedAt > ${after.at} OR (updatedAt = ${after.at} AND \`key\` > ${after.key}))
			  AND updatedAt <= ${settledBefore}
			ORDER BY updatedAt, \`key\`
			LIMIT ${limit}`);
		return rows.map((row) => ({ key: row.key, at: row.updatedAt }));
	}

	public async getPageRows(key: string): Promise<unknown[]> {
		const page = await this.prisma.scrapedTrue.findUnique({
			where: { key },
			select: { value: true },
		});
		return Array.isArray(page?.value) ? page.value : [];
	}

	public async getCursor(): Promise<PageChange | null> {
		const row = await this.prisma.cache.findUnique({ where: { key: CURSOR_KEY } });
		const value = row?.value as { key?: unknown; at?: unknown } | undefined;
		if (typeof value?.key !== 'string' || typeof value.at !== 'string') return null;
		return { key: value.key, at: new Date(value.at) };
	}

	public async setCursor(cursor: PageChange): Promise<void> {
		const value = { key: cursor.key, at: cursor.at.toISOString() };
		await this.prisma.cache.upsert({
			where: { key: CURSOR_KEY },
			update: { value },
			create: { key: CURSOR_KEY, value },
		});
	}

	/** Hides the hashes everywhere, as `blockExecutables` does by title. Returns how many were new. */
	public async block(hashes: string[]): Promise<number> {
		if (hashes.length === 0) return 0;
		const { count } = await this.prisma.blockedHash.createMany({
			data: hashes.map((hash) => ({
				hash: hash.toLowerCase(),
				noticeId: EXECUTABLE_NOTICE_ID,
			})),
			skipDuplicates: true,
		});
		return count;
	}
}
