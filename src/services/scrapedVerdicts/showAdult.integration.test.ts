// @vitest-environment node
/**
 * The show pages' adult check against a real MySQL: Peep Show's first season as
 * it stood on 2026-12-15 (`__fixtures__/show-adult-2026-12-15.json`), with
 * content-identifier and the model answering as they did that day, on dmmdb's
 * own DDL. A pair holds one verdict row, so the model's answers are written into
 * rows content-identifier already filled; this checks that MySQL takes them and
 * that a later view reads them back and asks the model nothing. Needs Docker.
 * Skipped without it, like the other integration tests.
 */
import { forgetIdentifications } from '@/services/contentIdentifier';
import { ScrapedVerdictService, titleKeyOf } from '@/services/database/scrapedVerdict';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import path from 'path';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/show-adult-2026-12-15.json';
import { judgeShowPage, SHOW_ENGINE } from './job';
import { classifyFilenames, type ModelAnswer } from './model';

vi.mock('./model', async (importOriginal) => ({
	...(await importOriginal<typeof import('./model')>()),
	classifyFilenames: vi.fn(),
}));
vi.mock('@/services/siteSettings', () => ({ getSiteSetting: async () => '' }));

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

type Page = {
	key: string;
	imdbId: string;
	show: { name: string; titles: string[]; year: number; adult: boolean };
	seasons: number[];
	stored: { hash: string; titleKey: string; verdict: string; rule: string }[];
	results: { source: string; hash: string; title: string; fileSize: number | null }[];
	identifier: Record<string, unknown>;
	model: Record<string, ModelAnswer | null>;
};
const page = (fixture.pages as unknown as Page[]).find((p) => p.imdbId === 'tt0387764')!;

/** The service under test, on the test database; IMDb's episode table is not in the DDL. */
class ScrapedVerdictServiceOn extends ScrapedVerdictService {
	constructor(client: PrismaClient) {
		super();
		this.prisma = client;
	}
	async getShowSeasons() {
		return new Set(page.seasons);
	}
}

describe.skipIf(!dockerAvailable)('Show adult check on MySQL 8.0.36 (Integration)', () => {
	let container: StartedTestContainer;
	let db: PrismaClient;
	let service: ScrapedVerdictService;

	beforeAll(async () => {
		container = await new GenericContainer('mysql:8.0.36')
			.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
			.withExposedPorts(3306)
			.withTmpFs({ '/var/lib/mysql': 'rw' })
			.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
			.withStartupTimeout(180_000)
			.start();
		const url = `mysql://root:test@${container.getHost()}:${container.getMappedPort(3306)}/dmm_test`;
		db = new PrismaClient({ datasourceUrl: url });
		const akas = statementsIn('imdb-search-tables.sql').filter((s) =>
			s.includes('CREATE TABLE `imdb_title_akas`')
		);
		for (const statement of [
			...statementsIn('scraped-tables.sql'),
			...statementsIn('verdict-tables.sql'),
			...akas,
		]) {
			await db.$executeRawUnsafe(statement);
		}
		service = new ScrapedVerdictServiceOn(db);

		await db.$executeRaw`INSERT INTO imdb_title_basics (tconst, title_type, primary_title, original_title, is_adult, start_year)
			VALUES (${page.imdbId}, 'tvSeries', ${page.show.name}, ${page.show.name}, 0, ${page.show.year})`;
		let ordering = 0;
		for (const title of page.show.titles) {
			await db.$executeRaw`INSERT INTO imdb_title_akas (title_id, ordering, title)
				VALUES (${page.imdbId}, ${++ordering}, ${title})`;
		}
		for (const source of ['Scraped', 'ScrapedTrue'] as const) {
			const entries = page.results
				.filter((r) => r.source === source)
				.map(({ hash, title, fileSize }) => ({ hash, title, fileSize }));
			await db.$executeRawUnsafe(
				`INSERT INTO \`${source}\` (\`key\`, value, updatedAt) VALUES (?, ?, ?)`,
				page.key,
				JSON.stringify(entries),
				new Date('2026-12-15T00:00:00Z')
			);
		}
		const titleOf = new Map(page.results.map((r) => [titleKeyOf(r.title), r.title]));
		for (const v of page.stored) {
			await db.$executeRaw`INSERT INTO ScrapedVerdict (imdbId, hash, titleKey, title, verdict, rule, engine)
				VALUES (${page.imdbId}, ${v.hash}, ${v.titleKey}, ${titleOf.get(v.titleKey)!}, ${v.verdict}, ${v.rule}, 'show-v1+identified')`;
		}
	}, 240_000);

	afterAll(async () => {
		await db?.$disconnect();
		await container?.stop();
	});

	it('removes the porn, records every answer once and asks nothing on the next view', async () => {
		vi.stubEnv('CONTENT_IDENTIFIER_URL', 'http://identifier.test');
		vi.stubEnv('OPENAI_VERDICTS_KEY', 'test-key');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		forgetIdentifications();
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				const { filenames } = JSON.parse(init.body as string) as { filenames: string[] };
				return new Response(
					JSON.stringify({ results: filenames.map((n) => page.identifier[n]) })
				);
			})
		);
		vi.mocked(classifyFilenames).mockImplementation(async (_key, _show, names) => ({
			answers: names.map((n) => page.model[n] ?? null),
			model: fixture.model,
			tokens: names.length * 50,
		}));

		const asked: string[] = [];
		for (let view = 0; view < 5; view++) {
			vi.mocked(classifyFilenames).mockClear();
			await judgeShowPage(page.imdbId, 1, service);
			asked.push(...vi.mocked(classifyFilenames).mock.calls.flatMap(([, , names]) => names));
		}
		expect(asked.length).toBe(new Set(asked).size);
		expect(asked.length).toBeGreaterThan(200);

		const checkpoint = await db.cache.findUnique({
			where: { key: `verdicts:checked:${page.key}` },
		});
		expect((checkpoint!.value as { engine: string }).engine).toBe(SHOW_ENGINE);

		const left = new Set<string>();
		for (const table of ['Scraped', 'ScrapedTrue'] as const) {
			const row = await (
				db[table === 'Scraped' ? 'scraped' : 'scrapedTrue'] as any
			).findUnique({
				where: { key: page.key },
			});
			for (const e of row.value as { title: string }[]) left.add(e.title);
		}
		const gone = [
			'POVROriginals 23 01 18 Angel Gostosa Kay Lovely XXX VR180 3600p MP4 VACCiNE XC',
			'Ellie Eilish Girl From That Viral PAINAL Scene Teen Natalie Po',
			'XXX Peep Show - 2003 Pitbull.scr',
			'Peep Show #3, Scene 1',
		];
		expect(gone.filter((t) => left.has(t))).toEqual([]);
		const adult = Object.keys(page.model).filter((n) => page.model[n]?.media === 'ADULT');
		expect(adult.filter((t) => left.has(t))).toEqual([]);
		expect(left.has('Peep show.mkv')).toBe(true);
		const trash = await db.scrapedTrash.findMany({ where: { imdbId: page.imdbId } });
		expect(gone.filter((t) => !trash.some((r) => r.title === t))).toEqual([]);

		// the stored keeps, written into by the XXX tag and by the model
		const rowOf = (title: string) =>
			db.scrapedVerdict.findMany({
				where: { imdbId: page.imdbId, titleKey: titleKeyOf(title) },
				select: { verdict: true, rule: true, media: true },
			});
		expect(await rowOf('XXX Peep Show - 2003 Pitbull.scr')).toEqual([
			{ verdict: 'trash', rule: 'rules', media: null },
		]);
		expect(await rowOf('Peep Show #3, Scene 1')).toEqual([
			{ verdict: 'trash', rule: 'jev', media: 'ADULT' },
		]);
		const answered = await db.scrapedVerdict.count({
			where: { imdbId: page.imdbId, media: { not: null } },
		});
		expect(answered).toBeGreaterThanOrEqual(new Set(asked).size);

		const day = new Date().toISOString().slice(0, 10);
		const spent = await db.cache.findMany({
			where: { key: { in: [`verdicts:tokens:${day}`, `verdicts:tokens:shows:${day}`] } },
		});
		expect(spent.map((r) => (r.value as { tokens: number }).tokens)).toEqual([
			asked.length * 50,
			asked.length * 50,
		]);

		// the page changed: a later view reads every answer back and asks nothing
		await db.$executeRaw`UPDATE Scraped SET updatedAt = NOW(3) WHERE \`key\` = ${page.key}`;
		forgetIdentifications();
		vi.mocked(classifyFilenames).mockClear();
		await judgeShowPage(page.imdbId, 1, service);
		expect(classifyFilenames).not.toHaveBeenCalled();
	}, 120_000);
});
