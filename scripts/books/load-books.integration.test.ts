// @vitest-environment node
/**
 * scripts/books/load-books.sh against a real MySQL 8.0.36 (dmmdb's server), run twice
 * with the checked-in catalog rows (src/test/fixtures/books), as a catalog refresh would.
 *
 * A reload must swap in fresh tables rather than DELETE the live ones: on dmmdb a
 * DELETE of 1.5M rows logs every old row to the binlog (binlogs filled dmm's disk on
 * 2026-12-13) and rebuilds the fulltext index inside one long commit. So the second
 * load must leave no Delete_rows event in the binlog, keep exactly the file's rows,
 * leave no staging tables behind, and still answer fulltext searches.
 *
 * Needs Docker. Skipped without it, like the other integration tests.
 */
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

const ROOT = path.resolve(__dirname, '../..');
const FIXTURES = path.join(ROOT, 'src/test/fixtures/books');
const rowsIn = (name: string) =>
	readFileSync(path.join(FIXTURES, name), 'utf8').trimEnd().split('\n').length - 1;

describe.skipIf(!dockerAvailable)('load-books.sh on MySQL 8.0.36 (Integration)', () => {
	let container: StartedTestContainer;

	const sql = async (query: string) => {
		const r = await container.exec([
			'mysql',
			'-uroot',
			'-ptest',
			'-N',
			'-B',
			'dmm_test',
			'-e',
			query,
		]);
		if (r.exitCode !== 0) throw new Error(r.stderr || r.output);
		return r.stdout.trim();
	};
	const load = async () => {
		const r = await container.exec([
			'bash',
			'/tmp/load-books.sh',
			'/tmp/catalog',
			'-uroot',
			'-ptest',
			'dmm_test',
		]);
		if (r.exitCode !== 0) throw new Error(r.stderr || r.output);
	};

	beforeAll(async () => {
		container = await new GenericContainer('mysql:8.0.36')
			.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
			.withCommand(['--local-infile=1'])
			.withTmpFs({ '/var/lib/mysql': 'rw' })
			.withCopyFilesToContainer([
				{
					source: path.join(ROOT, 'scripts/books/load-books.sh'),
					target: '/tmp/load-books.sh',
				},
				{
					source: path.join(ROOT, 'prisma/migrations/20261219_books/migration.sql'),
					target: '/tmp/migration.sql',
				},
				{
					source: path.join(
						ROOT,
						'prisma/migrations/20261223_books_realdebrid/migration.sql'
					),
					target: '/tmp/migration-rd.sql',
				},
				{
					source: path.join(FIXTURES, 'book-torrents-2026-12-19.tsv'),
					target: '/tmp/catalog/torrents.tsv',
				},
				{
					source: path.join(FIXTURES, 'books-2026-12-19.tsv'),
					target: '/tmp/catalog/books.tsv',
				},
			])
			.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
			.withStartupTimeout(180_000)
			.start();
		const r = await container.exec([
			'bash',
			'-c',
			'cat /tmp/migration.sql /tmp/migration-rd.sql | mysql -uroot -ptest dmm_test',
		]);
		if (r.exitCode !== 0) throw new Error(r.stderr || r.output);
	}, 240_000);

	afterAll(async () => {
		await container?.stop();
	});

	it('reloads by swapping tables, never deleting the live rows', async () => {
		await load();
		expect(
			await sql(
				"SELECT SUB_PART FROM information_schema.statistics WHERE table_schema = 'dmm_test' AND table_name = 'Book' AND index_name = 'Book_title_idx'"
			)
		).toBe('160');
		const [file, pos] = (await sql('SHOW MASTER STATUS')).split('\t');
		await load();

		expect(await sql('SELECT COUNT(*) FROM Book')).toBe(String(rowsIn('books-2026-12-19.tsv')));
		expect(await sql('SELECT COUNT(*) FROM BookTorrent')).toBe(
			String(rowsIn('book-torrents-2026-12-19.tsv'))
		);
		const events = await sql(`SHOW BINLOG EVENTS IN '${file}' FROM ${pos}`);
		expect(events).not.toMatch(/Delete_rows/);
		expect(
			await sql(
				"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'dmm_test' AND table_name REGEXP '_(load|old)$'"
			)
		).toBe('0');
		expect(
			await sql(
				"SELECT title FROM Book WHERE MATCH(title, author) AGAINST ('+dune* +herbert*' IN BOOLEAN MODE) ORDER BY CHAR_LENGTH(title), id LIMIT 1"
			)
		).toBe('Dune');
	}, 120_000);

	it('keeps the Real-Debrid flags, which the catalog file does not carry', async () => {
		await load();
		const btih = await sql('SELECT MIN(btih) FROM BookTorrent');
		await sql(`UPDATE BookTorrent SET cachedRd = 1 WHERE btih = '${btih}'`);
		await load();
		expect(await sql('SELECT btih FROM BookTorrent WHERE cachedRd = 1')).toBe(btih);
	}, 120_000);

	it('keeps the previous catalog when a refresh lacks an expected digest', async () => {
		await load();
		const before = await sql('SELECT COUNT(*) FROM Book');
		// The original SciMag export had a blank MD5 for every paper.
		const result = await container.exec([
			'bash',
			'-c',
			"sed -i 's/8c02d3ed80a6c137745ecb85a5f8e5fc//g' /tmp/catalog/books.tsv",
		]);
		expect(result.exitCode).toBe(0);
		await expect(load()).rejects.toThrow();
		expect(await sql('SELECT COUNT(*) FROM Book WHERE md5 IS NOT NULL')).toBe(before);
	}, 120000);
});
