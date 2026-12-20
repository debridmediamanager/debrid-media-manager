// @vitest-environment node
/**
 * The audiobook search's SQL against a real MySQL 8.0.36, the server dmmdb runs:
 * the fulltext index over title, authors and narrators, and the takedown filter.
 *
 * The table comes from the migration itself; the rows are real AudiobookBay posts
 * as abb-scraper's sync writes them (src/test/fixtures/books/audiobooks-2026-12-20.tsv),
 * with the cache flags TorBox and Premiumize answered for them on 2026-12-20.
 *
 * Needs Docker. Skipped without it, like the other integration tests.
 */
import { setBlocklistForTests } from '@/services/takedown/blocklist';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import path from 'path';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let dockerAvailable = false;
try {
	const { getContainerRuntimeClient } = await import('testcontainers');
	await getContainerRuntimeClient();
	dockerAvailable = true;
} catch {
	dockerAvailable = false;
}

const DDL = readFileSync(
	path.resolve(__dirname, '../../../prisma/migrations/20261220_audiobooks/migration.sql'),
	'utf8'
)
	.split(';')
	.map((s) =>
		s
			.split('\n')
			.filter((line) => !line.startsWith('--'))
			.join('\n')
			.trim()
	)
	.filter(Boolean);

const rows = () => {
	const [head, ...lines] = readFileSync(
		path.resolve(__dirname, '../../test/fixtures/books/audiobooks-2026-12-20.tsv'),
		'utf8'
	)
		.trimEnd()
		.split('\n')
		.map((l) => l.split('\t'));
	return lines.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};

describe.skipIf(!dockerAvailable)('Audiobook search on MySQL 8.0.36 (Integration)', () => {
	let container: StartedTestContainer;
	let db: PrismaClient;
	let audiobooks: typeof import('./audiobooks');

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
		for (const statement of DDL) await db.$executeRawUnsafe(statement);
		await db.audioBook.createMany({
			data: rows().map((r) => ({
				id: Number(r.id),
				btih: r.btih,
				title: r.title,
				authors: r.authors,
				narrators: r.narrators,
				format: r.format,
				bitrate: r.bitrate,
				language: r.language,
				published: r.published,
				size: BigInt(r.size),
				fileCount: Number(r.fileCount),
				isbn13: r.isbn13 || null,
				trackers: r.trackers.replaceAll('\\n', '\n'),
				cachedTb: r.cachedTb === '1',
				cachedPm: r.cachedPm === '1',
			})),
		});
		process.env.DATABASE_URL = url;
		audiobooks = await import('./audiobooks');
	}, 240_000);

	afterAll(async () => {
		setBlocklistForTests([]);
		await db?.$disconnect();
		await container?.stop();
	});

	it('lists every match, cached or not, the title made of the asked words first', async () => {
		setBlocklistForTests([]);
		const found = (await audiobooks.searchAudioBooks('Dune'))!.results;
		expect(found.map((b) => b.title)).toHaveLength(6);
		expect(found[0]).toMatchObject({ id: 2942, title: 'Dune', cached: [], fileCount: 78 });
		expect(found.find((b) => b.title === 'Dune Messiah')?.cached).toEqual(['tb', 'pm']);
		expect(found.find((b) => b.id === 3678)?.cached).toEqual(['pm']);
		expect(found[0].trackers[0]).toBe('http://denis.stalker.h3q.com:6969/announce');
	});

	it('finds a book by its narrator and its author', async () => {
		setBlocklistForTests([]);
		for (const q of ['Travis Baldree', 'Primal Hunter Zogarth']) {
			const found = (await audiobooks.searchAudioBooks(q))!.results;
			expect(found.map((b) => b.id)).toEqual([207202]);
			expect(found[0]).toMatchObject({ format: 'M4B', narrators: 'Travis Baldree' });
		}
	});

	it('leaves out torrents taken down', async () => {
		setBlocklistForTests(['91f10f71a878d435679b21943c8ad3c31cfb170d']);
		const ids = (await audiobooks.searchAudioBooks('Dune'))!.results.map((b) => b.id);
		expect(ids).not.toContain(2942);
		expect(ids).toHaveLength(5);
		setBlocklistForTests([]);
	});

	it('refuses a query the index holds no word of', async () => {
		expect(await audiobooks.searchAudioBooks('ab')).toBeNull();
	});
});
