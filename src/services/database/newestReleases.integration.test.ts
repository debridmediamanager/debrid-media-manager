// @vitest-environment node
/**
 * The newest releases of a movie, small enough to sit on a later page of the
 * biggest-first read, found by hash on a real MySQL. dmmdb's tables do not share
 * one collation, which a mocked client cannot show. Needs Docker. Skipped
 * without it, like the other integration tests.
 */
import { releaseDates } from '@/utils/firstSeen';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import path from 'path';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ScrapedService } from './scraped';
import { ScrapedVerdictService } from './scrapedVerdict';

let dockerAvailable = false;
try {
	const { getContainerRuntimeClient } = await import('testcontainers');
	await getContainerRuntimeClient();
	dockerAvailable = true;
} catch {
	dockerAvailable = false;
}

const statementsIn = (file: string) =>
	readFileSync(path.resolve(__dirname, '../../test/fixtures/mysql', file), 'utf8')
		.split(/^;$/m)
		.map((statement) =>
			statement
				.split('\n')
				.filter((line) => !line.startsWith('--'))
				.join('\n')
				.trim()
		)
		.filter(Boolean);

class ScrapedOn extends ScrapedService {
	constructor(client: PrismaClient) {
		super();
		this.prisma = client;
	}
}
class VerdictsOn extends ScrapedVerdictService {
	constructor(client: PrismaClient) {
		super();
		this.prisma = client;
	}
}

const IMDB_ID = 'tt0000001';
const hashOf = (n: number) => n.toString(16).padStart(40, 'a');
// 80 releases, biggest first; the two smallest are the newest, one stored in capitals
const releases = Array.from({ length: 80 }, (_, n) => ({
	hash: n === 79 ? hashOf(n).toUpperCase() : hashOf(n),
	title: `First Movie 2026 release ${n}`,
	fileSize: 9000 - n * 100,
}));
const seenAt = (n: number) => new Date(Date.UTC(2026, 11, n < 40 ? 1 : 2, 0, n < 40 ? 0 : n));

describe.skipIf(!dockerAvailable)('Newest releases on MySQL 8.0.36 (Integration)', () => {
	let container: StartedTestContainer;
	let db: PrismaClient;

	beforeAll(async () => {
		container = await new GenericContainer('mysql:8.0.36')
			.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
			.withExposedPorts(3306)
			.withTmpFs({ '/var/lib/mysql': 'rw' })
			.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
			.withStartupTimeout(180_000)
			.start();
		db = new PrismaClient({
			datasourceUrl: `mysql://root:test@${container.getHost()}:${container.getMappedPort(3306)}/dmm_test`,
		});
		for (const statement of [
			...statementsIn('scraped-tables.sql'),
			...statementsIn('verdict-tables.sql'),
		])
			await db.$executeRawUnsafe(statement);
		for (const table of ['Scraped', 'ScrapedTrue'])
			await db.$executeRawUnsafe(
				`INSERT INTO \`${table}\` (\`key\`, value, updatedAt) VALUES (?, ?, NOW(3))`,
				`movie:${IMDB_ID}`,
				JSON.stringify(releases)
			);
		await db.scrapedVerdict.createMany({
			data: releases.flatMap(({ hash, title }, n) => {
				const row = {
					imdbId: IMDB_ID,
					hash: hash.toLowerCase(),
					title,
					verdict: 'keep',
					rule: 'rules',
					engine: 'test',
				};
				return [
					{ ...row, titleKey: 'a'.repeat(40), createdAt: seenAt(n) },
					// Judged again under another file name: the first time counts
					{ ...row, titleKey: 'b'.repeat(40), createdAt: new Date() },
				];
			}),
		});
	}, 240_000);

	afterAll(async () => {
		await db?.$disconnect();
		await container?.stop();
	});

	it('are found by hash in both tables, though the first page lacks them', async () => {
		const dates = releaseDates(await new VerdictsOn(db).getFirstSeen(IMDB_ID));
		expect(dates.size).toBe(40);
		expect(dates.get(hashOf(79))).toEqual(seenAt(79));

		const newest = [hashOf(79), hashOf(78)];
		const scraped = new ScrapedOn(db);
		for (const read of ['getScrapedTrueResults', 'getScrapedResults'] as const) {
			const page = await scraped[read]<{ hash: string }[]>(`movie:${IMDB_ID}`, 0, 0);
			expect(page).toHaveLength(50);
			expect(page!.some((r) => newest.includes(r.hash.toLowerCase()))).toBe(false);

			const found = await scraped[read]<{ hash: string }[]>(`movie:${IMDB_ID}`, 0, 0, {
				hashes: newest,
			});
			expect(found!.map((r) => r.hash.toLowerCase()).sort()).toEqual([...newest].sort());
		}
	});
});
