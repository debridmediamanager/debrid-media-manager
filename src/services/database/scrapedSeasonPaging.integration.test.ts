// @vitest-environment node
/**
 * Which releases the first page of a season read holds, on a real MySQL with
 * the season's recorded rows.
 *
 * Reported in Discord on 2026-12-13: Tracker S04E09's CAKES, AMZN Kitsune and
 * DSNP NTb / playWEB releases were not on the season page. They were stored,
 * cached on TorBox and Premiumize, and served, but on pages 1 to 3 of a read
 * that paged the whole season by size, and the episode chip only filtered what
 * was loaded. The rows are recorded from production on 2026-12-14
 * (`fixtures/scraped/tracker-s4-pages-2026-12-14.json`).
 *
 * Needs Docker. Skipped without it, like the other integration tests.
 */
import recorded from '@/test/fixtures/scraped/tracker-s4-pages-2026-12-14.json';
import { SEASON_PAGE_SIZE, type SeasonPaging } from '@/utils/seasonPaging';
import { parseTvEpisode, type TvEpisodeContext } from '@/utils/tvEpisodes';
import { Prisma, PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import path from 'path';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ScrapedService } from './scraped';

let dockerAvailable = false;
try {
	const { getContainerRuntimeClient } = await import('testcontainers');
	await getContainerRuntimeClient();
	dockerAvailable = true;
} catch {
	dockerAvailable = false;
}

const DDL = readFileSync(
	path.resolve(__dirname, '../../test/fixtures/mysql/scraped-tables.sql'),
	'utf8'
)
	.split(/^;$/m)
	.map((statement) =>
		statement
			.split('\n')
			.filter((line) => !line.startsWith('--'))
			.join('\n')
			.trim()
	)
	.filter(Boolean);

type Served = { hash: string; title: string; fileSize: number };

class ScrapedServiceOn extends ScrapedService {
	constructor(client: PrismaClient) {
		super();
		this.prisma = client;
	}
}

const KEY = 'tv:tt13875494:4';
const ctx: TvEpisodeContext = {
	season: 4,
	episodeCounts: Object.fromEntries(
		Object.entries(recorded.show.season_episode_counts).map(([s, n]) => [Number(s), n])
	),
	seasonCount: recorded.show.season_count,
	anime: false,
};

/** The releases the report named, as the trusted table stores them. */
const REPORTED = {
	d71f366cd307a59b25bea8ad9bf3cdd2133c86e6: 'Tracker.2024.S04E09.1080p.WEB.H264-CAKES',
	'5cf3bf7fe18f7d2753707901a6340b1cac420978': 'Tracker 2024 S04E09 1080p WEB H264-CAKES',
	'974e07bfbafdbf312af5c00fc993217f96b69f88': 'AMZN Kitsune',
	aa46ef01801b9cc6c52dae843e6918e4f1e18051: 'DSNP NTb',
	'87c6987cb5e2d7d84d0aa8ac30dd6191e3c73a9b': 'DSNP playWEB',
	dda3d17fd81fda6d3fdd665799983e369b454509: 'DSNP playWEB EZTV',
};

const episodesOf = (title: string) => {
	const match = parseTvEpisode(title, ctx);
	return match.kind === 'episodes' ? match.episodes : [];
};

describe.skipIf(!dockerAvailable)('Season paging on MySQL 8.0.36 (Integration)', () => {
	let container: StartedTestContainer;
	let client: PrismaClient;
	let service: ScrapedService;

	beforeAll(async () => {
		container = await new GenericContainer('mysql:8.0.36')
			.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
			.withExposedPorts(3306)
			.withTmpFs({ '/var/lib/mysql': 'rw' })
			.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
			.withStartupTimeout(180_000)
			.start();
		client = new PrismaClient({
			datasourceUrl: `mysql://root:test@${container.getHost()}:${container.getMappedPort(3306)}/dmm_test`,
		});
		for (const statement of DDL) await client.$executeRawUnsafe(statement);
		for (const page of recorded.pages) {
			await client.$executeRaw`INSERT INTO ${Prisma.raw(`\`${page.table}\``)}
				(\`key\`, value, updatedAt) VALUES (${page.key}, ${JSON.stringify(page.value)}, NOW(3))`;
		}
		service = new ScrapedServiceOn(client);
	}, 240_000);

	afterAll(async () => {
		await client?.$disconnect();
		await container?.stop();
	});

	const trusted = (season: SeasonPaging, page = 0) =>
		service.getScrapedTrueResults<Served[]>(KEY, 0, page, {
			showCyrillicLed: true,
			season,
		});

	it("puts the reported S04E09 releases on episode 9's first page", async () => {
		const served = (await trusted({ ctx, filter: 9 })) ?? [];

		expect(served.map((r) => r.hash)).toEqual(expect.arrayContaining(Object.keys(REPORTED)));
		// Only episode 9, largest first.
		for (const row of served) expect(episodesOf(row.title)).toContain(9);
		const sizes = served.map((r) => Number(r.fileSize));
		expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
	});

	it("pages through every one of episode 9's releases exactly once", async () => {
		const stored = recorded.pages.find((p) => p.table === 'ScrapedTrue')!.value as Served[];
		const expected = new Set(
			stored.filter((r) => episodesOf(r.title).includes(9)).map((r) => r.hash)
		);
		const seen: string[] = [];
		for (let page = 0; ; page++) {
			const served = (await trusted({ ctx, filter: 9 }, page)) ?? [];
			seen.push(...served.map((r) => r.hash));
			if (served.length < SEASON_PAGE_SIZE) break;
		}
		expect(seen).toHaveLength(new Set(seen).size);
		expect(new Set(seen)).toEqual(expected);
	});

	it('gives every aired episode its largest releases on the unfiltered first page', async () => {
		const served = (await trusted({ ctx, filter: null })) ?? [];

		expect(served).toHaveLength(SEASON_PAGE_SIZE);
		// Episodes 1 to 9 had aired; each holds at least four of the fifty rows.
		for (let episode = 1; episode <= 9; episode++) {
			const rows = served.filter((r) => episodesOf(r.title)[0] === episode);
			expect(rows.length, `episode ${episode}`).toBeGreaterThanOrEqual(4);
		}
		expect(served.map((r) => r.hash)).toContain('d71f366cd307a59b25bea8ad9bf3cdd2133c86e6');
	});

	it('keeps the size-ordered paging for a read without episode context', async () => {
		const served = (await service.getScrapedTrueResults<Served[]>(KEY, 0, 0, {
			showCyrillicLed: true,
		}))!;
		const sizes = served.map((r) => Number(r.fileSize));
		expect(served).toHaveLength(SEASON_PAGE_SIZE);
		expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
	});

	it("applies the chip to the untrusted table's read too", async () => {
		const served =
			(await service.getScrapedResults<Served[]>(KEY, 0, 0, {
				season: { ctx, filter: 9 },
			})) ?? [];
		expect(served.length).toBeGreaterThan(0);
		for (const row of served) expect(episodesOf(row.title)).toContain(9);
	});
});
