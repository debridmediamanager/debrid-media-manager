// @vitest-environment node
/**
 * The books catalog's SQL against a real MySQL 8.0.36, the server dmmdb runs:
 * the fulltext index over title and author, the join to the cache flags and the
 * takedown filter, none of which a mocked client checks.
 *
 * Tables come from the migration itself; the rows are real catalog rows built on
 * 2026-12-19 (src/test/fixtures/books): three copies of a Z-Library book inside
 * a pilimi tar, LibGen and Z-Library editions of Frank Herbert, and Sci-Hub
 * papers named by their DOIs, including a pair differing by the final 'a'.
 *
 * Needs Docker. Skipped without it, like the other integration tests.
 */
import { setBlocklistForTests } from '@/services/takedown/blocklist';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import path from 'path';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let dockerAvailable = false;
try {
	const { getContainerRuntimeClient } = await import('testcontainers');
	await getContainerRuntimeClient();
	dockerAvailable = true;
} catch {
	dockerAvailable = false;
}

const DDL = ['20261219_books', '20261223_books_realdebrid', '20261223_books_rd_files']
	.map((name) =>
		readFileSync(
			path.resolve(__dirname, `../../../prisma/migrations/${name}/migration.sql`),
			'utf8'
		)
	)
	.join('\n')
	.split(';')
	.map((s) =>
		s
			.split('\n')
			.filter((line) => !line.startsWith('--'))
			.join('\n')
			.trim()
	)
	.filter(Boolean);

const tsv = (name: string) => {
	const [head, ...rows] = readFileSync(
		path.resolve(__dirname, '../../test/fixtures/books', name),
		'utf8'
	)
		.trimEnd()
		.split('\n')
		.map((l) => l.split('\t'));
	return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};

const ZLIB_TAR = '5bee70b427e3b35c6202e797d730569710031172';

describe.skipIf(!dockerAvailable)('Books catalog on MySQL 8.0.36 (Integration)', () => {
	let container: StartedTestContainer;
	let db: PrismaClient;
	let catalog: typeof import('./catalog');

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
		await db.bookTorrent.createMany({
			data: tsv('book-torrents-2026-12-19.tsv').map((t) => ({
				btih: t.btih,
				name: t.name,
				collection: t.collection,
				cachedTb: t.cachedTb === '1',
				cachedPm: t.cachedPm === '1',
				cachedAd: t.cachedAd === '1',
			})),
		});
		await db.book.createMany({
			data: tsv('books-2026-12-19.tsv').map((b) => ({
				btih: b.btih,
				path: b.path,
				member: b.member || null,
				memberOffset: b.memberOffset ? BigInt(b.memberOffset) : null,
				size: BigInt(b.size),
				title: b.title,
				author: b.author,
				year: b.year,
				ext: b.ext,
				language: b.language,
				md5: b.md5 || null,
				collection: b.collection,
			})),
		});
		// The app's Prisma client is built from DATABASE_URL on first import.
		process.env.DATABASE_URL = url;
		catalog = await import('./catalog');
	}, 240_000);

	afterAll(async () => {
		setBlocklistForTests([]);
		await db?.$disconnect();
		await container?.stop();
	});

	it('finds a book by title, with the services seen holding it', async () => {
		setBlocklistForTests([]);
		const found = await catalog.searchBooks('Schneegestöber');
		expect(found?.results).toHaveLength(3);
		expect(found?.results[0]).toMatchObject({
			title: 'Herz im Schneegestöber (German Edition)',
			collection: 'zlib',
			providers: ['pm'],
		});
	});

	it('matches author and title together, best match first', async () => {
		setBlocklistForTests([]);
		const titles = (await catalog.searchBooks('Dune Herbert'))!.results.map((r) => r.title);
		expect(titles).toHaveLength(6);
		expect(titles[0]).toBe('Dune');
		// The fulltext score counts repeats, so an omnibus that says "Dune" six times
		// outscores the novel itself (2026-12-19, full catalog): the books whose title
		// is mostly the words asked for come first.
		expect(titles.slice(-2).map((t) => t.slice(0, 20))).toEqual(
			expect.arrayContaining(['Dune collection: Dun', "Frank Herbert's Dune"])
		);
	});

	it('finds a Sci-Hub paper by its DOI', async () => {
		setBlocklistForTests([]);
		for (const query of ['0734371x20985105', '10.1177/0734371x20985105']) {
			const found = await catalog.searchBooks(query);
			expect(found?.results.map((r) => r.title)).toEqual(['10.1177/0734371x20985105']);
		}
	});

	it('matches the complete DOI even when another paper has the same prefix', async () => {
		const doi = '10.1177/0759106320978334';
		const titles = async (q: string) =>
			(await catalog.searchBooks(q))?.results.map((r) => r.title);
		expect(await titles(doi)).toEqual([doi]);
		expect(await titles(`https://doi.org/${doi}A`)).toEqual([`${doi}a`]);
		expect(await titles(doi.slice(0, -1))).toEqual([]);
		setBlocklistForTests(['18ce0f01903dfebeaaa83d19bf7e3ddd9b7e0a50']);
		expect(await titles(doi)).toEqual([]);
	});

	it('recognizes DOI labels, underscores and URL-escaped characters from SciMag filenames', async () => {
		const simple = await catalog.searchBooks('doi: 10.1207/S15327949PAC0404_1');
		expect(simple?.results.map((r) => r.title)).toEqual(['10.1207/s15327949pac0404_1']);
		for (const q of [
			'10.1093/nq/cxlix.aug01.82a',
			'https://dx.doi.org/10.1093/nq%2Fcxlix.aug01.82a',
		]) {
			const found = await catalog.searchBooks(q);
			expect(found?.results.map((r) => r.title)).toEqual(['10.1093/nq%2Fcxlix.aug01.82a']);
		}
	});

	it('leaves out torrents taken down, in search and by id', async () => {
		setBlocklistForTests([ZLIB_TAR]);
		expect((await catalog.searchBooks('Schneegestöber'))?.results).toEqual([]);
		const [row] = await db.book.findMany({ where: { btih: ZLIB_TAR }, take: 1 });
		expect(await catalog.getBook(row.id)).toBeNull();
		setBlocklistForTests([]);
		expect(await catalog.getBook(row.id)).toMatchObject({
			member: 'tar',
			memberOffset: expect.any(Number),
			path: 'pilimi-zlib2-17060000-17149999.tar',
		});
	});

	it('lists books no service was seen holding, with no services', async () => {
		setBlocklistForTests([]);
		await db.bookTorrent.update({ where: { btih: ZLIB_TAR }, data: { cachedPm: false } });
		try {
			const found = (await catalog.searchBooks('Schneegestöber'))!.results;
			expect(found).toHaveLength(3);
			expect(found.every((b) => b.providers.length === 0)).toBe(true);
			// A cache sighting alone cannot tell us where to read a Real-Debrid collection.
			await db.bookTorrent.update({
				where: { btih: ZLIB_TAR },
				data: { cachedAd: true, cachedRd: true },
			});
			const first = (await catalog.searchBooks('Schneegestöber'))!.results[0];
			expect(first.providers).toEqual(['ad']);
			const record = await catalog.getBook(first.id);
			await db.$executeRaw`INSERT INTO BookRdFile (btih,path) VALUES (${ZLIB_TAR},${record!.path})`;
			expect((await catalog.searchBooks('Schneegestöber'))!.results[0].providers).toEqual([
				'ad',
				'rd',
			]);
			expect((await catalog.getBook(first.id))!.providers).toEqual(['ad', 'rd']);
		} finally {
			await db.bookTorrent.update({
				where: { btih: ZLIB_TAR },
				data: { cachedPm: true, cachedAd: false, cachedRd: false },
			});
		}
	});

	it('refuses a query the index holds no word of', async () => {
		expect(await catalog.searchBooks('ab')).toBeNull();
	});

	// Keep this last: resetting modules leaves the shared setup clearing another copy of the blocklist.
	it('counts books per service, without torrents taken down', async () => {
		setBlocklistForTests([]);
		await db.$executeRawUnsafe(
			'CREATE TABLE AudioBook (btih CHAR(40), cachedTb BOOLEAN, cachedPm BOOLEAN)'
		);
		await db.bookTorrent.update({ where: { btih: ZLIB_TAR }, data: { cachedRd: true } });
		const inTar = await db.book.count({ where: { btih: ZLIB_TAR } });
		const { bookCounts } = await import('./counts');
		const counts = await bookCounts();
		expect(inTar).toBeGreaterThan(0);
		expect(counts?.ebook.total).toBe(await db.book.count());
		expect(counts?.ebook.cached.rd).toBe(inTar);
		expect(counts?.audio).toEqual({ total: 0, cached: { tb: 0, pm: 0 } });

		vi.resetModules();
		const fresh = await import('./counts');
		(await import('@/services/takedown/blocklist')).setBlocklistForTests([ZLIB_TAR]);
		expect((await fresh.bookCounts())?.ebook.cached.rd).toBe(0);
	});
});
