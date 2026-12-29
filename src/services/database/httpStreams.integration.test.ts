// @vitest-environment node
/**
 * The HTTP Streams tab's reads against a real MySQL: no mocked Prisma can check that the ids
 * and sizes arrive as numbers, that a season reads its own links and the unstated ones, or
 * what a database without the scraper's tables answers.
 *
 * Needs Docker. Skipped without it, like the other integration tests.
 */
import { PrismaClient } from '@prisma/client';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HttpStreamService } from './httpStreams';

let dockerAvailable = false;
try {
	const { getContainerRuntimeClient } = await import('testcontainers');
	await getContainerRuntimeClient();
	dockerAvailable = true;
} catch {
	dockerAvailable = false;
}

// The columns DMM reads, typed as the scraper creates them.
const TABLES = [
	`CREATE TABLE ScrapeSite (id INT UNSIGNED PRIMARY KEY, url VARCHAR(512) NOT NULL,
		domains JSON NOT NULL)`,
	`CREATE TABLE ScrapeItem (id BIGINT UNSIGNED PRIMARY KEY, siteId INT UNSIGNED NOT NULL,
		kind VARCHAR(16) NOT NULL, title VARCHAR(1000) NOT NULL, path TEXT NULL, year SMALLINT NULL,
		season INT NULL, episode INT NULL, episodeEnd INT NULL, imdbId VARCHAR(16) NULL,
		tmdbId INT UNSIGNED NULL, correctedId VARCHAR(16) NULL) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
	`CREATE TABLE ScrapeLink (id BIGINT UNSIGNED PRIMARY KEY, itemId BIGINT UNSIGNED NOT NULL,
		kind VARCHAR(16) NOT NULL, url TEXT NOT NULL, label VARCHAR(512) NULL,
		quality VARCHAR(32) NULL, language VARCHAR(64) NULL, size BIGINT UNSIGNED NULL,
		season INT NULL, episode INT NULL, episodeEnd INT NULL, goneAt DATETIME(3) NULL,
		deadAt DATETIME(3) NULL, extra JSON NULL,
		host VARCHAR(255) AS (IF(url LIKE 'http%', SUBSTRING_INDEX(SUBSTRING_INDEX(url, '/', 3), '/', -1), NULL)) STORED,
		linkHash BINARY(20) AS (UNHEX(SHA1(CONCAT_WS('\\0', url, season, episode)))) STORED,
		INDEX (linkHash, itemId))`,
];
const PLAYERS = ['^player\\.example$'];
const IMDB = [
	`CREATE TABLE imdb_title_basics (tconst VARCHAR(12) PRIMARY KEY, title_type VARCHAR(20),
		primary_title VARCHAR(500), original_title VARCHAR(500), start_year SMALLINT UNSIGNED)`,
	`CREATE TABLE imdb_title_akas (id INT UNSIGNED PRIMARY KEY, title_id VARCHAR(12), title TEXT)`,
];

describe.skipIf(!dockerAvailable)('HTTP streams against MySQL 8.0.36 (Integration)', () => {
	let container: StartedTestContainer;
	let db: PrismaClient;
	let service: HttpStreamService;

	beforeAll(async () => {
		container = await new GenericContainer('mysql:8.0.36')
			.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
			.withExposedPorts(3306)
			.withTmpFs({ '/var/lib/mysql': 'rw' })
			// The init run logs "ready for connections" on port 0 first.
			.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
			.withStartupTimeout(180_000)
			.start();
		const url = `mysql://root:test@${container.getHost()}:${container.getMappedPort(3306)}/dmm_test`;
		db = new PrismaClient({ datasourceUrl: url });
		for (const sql of IMDB) await db.$executeRawUnsafe(sql);
		process.env.DATABASE_URL = url;
		service = new (await import('./httpStreams')).HttpStreamService();
	}, 240_000);

	afterAll(async () => {
		await service?.disconnect();
		await db?.$disconnect();
		await container?.stop();
	});

	it('answers nothing where the scraper has no tables, then reads them once they exist', async () => {
		expect(await service.find({ imdbId: 'tt0000001', season: 1, tmdbId: 7 })).toEqual([]);

		for (const sql of TABLES) await db.$executeRawUnsafe(sql);
		await db.$executeRawUnsafe(
			`INSERT INTO imdb_title_basics VALUES ('tt0000001', 'tvSeries', 'A Show', 'A Show', 2010)`
		);
		await db.$executeRawUnsafe(`INSERT INTO ScrapeSite VALUES
			(1, 'https://site.example', '["old.example"]'), (2, 'https://two.example', '[]')`);
		await db.$executeRawUnsafe(`INSERT INTO ScrapeItem (id, siteId, kind, title,
			year, season, episode, episodeEnd, imdbId, tmdbId) VALUES
			(1, 1, 'show', 'A Show', 2010, NULL, NULL, NULL, 'tt0000001', NULL),
			(2, 1, 'season', 'A Show Season 2', NULL, 2, NULL, NULL, NULL, 7),
			(3, 1, 'movie', 'Film Seven', NULL, NULL, NULL, NULL, NULL, 7),
			(4, 1, 'show', 'Another Show', NULL, 1, NULL, NULL, 'tt0000002', 7)`);
		await db.$executeRawUnsafe(`INSERT INTO ScrapeLink (id, itemId, kind, url, label,
			quality, language, size, season, episode, episodeEnd, goneAt) VALUES
			(10, 1, 'embed', '/v10.mp4', NULL, NULL, NULL, NULL, 1, 1, NULL, NULL),
			(11, 1, 'file', 'https://host.example/11', NULL, '1080p', NULL, 6442450944, 2, 1, 2, NULL),
			(12, 1, 'folder', 'https://host.example/12', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
			(13, 1, 'embed', 'https://host.example/13.mp4', NULL, NULL, NULL, NULL, 1, 1, NULL, NOW()),
			(14, 1, 'torrent', 'https://host.example/14', NULL, NULL, NULL, NULL, 1, 1, NULL, NULL),
			(15, 1, 'embed', 'https://player.example/e/15', NULL, NULL, NULL, NULL, 1, 1, NULL, NULL),
			(20, 2, 'embed', 'https://host.example/20.mp4', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
			(21, 2, 'file', 'https://player.example/watch?v=21', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
			(22, 2, 'page', 'https://links.example/22', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
			(30, 3, 'embed', 'https://host.example/30.mp4', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
			(40, 4, 'embed', 'https://host.example/40.mp4', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)`);
	});

	it("reads a season's links and the ones that name no season, each on its own tab", async () => {
		const ids = async (season: number, lockers: boolean, tmdbId?: number, players = PLAYERS) =>
			(
				await service.find({
					imdbId: 'tt0000001',
					season,
					tmdbId,
					lockers,
					playerHosts: players,
				})
			).map((s) => s.id);

		expect(await ids(1, false, 7)).toEqual([10]);
		expect(await ids(1, true, 7)).toEqual([12]);
		// TMDB's id adds the listing without an IMDb id, not film 7 nor the other show. A page
		// that only lists links is on neither tab, a web player's page never a locker.
		expect(await ids(2, false, 7)).toEqual([20, 21]);
		expect(await ids(2, true, 7)).toEqual([11, 12]);
		expect(await ids(2, true)).toEqual([11, 12]);
		// Without a resolver to say which hosts are players
		expect(await ids(2, false, 7, [])).toEqual([20]);
		expect(await ids(2, true, 7, [])).toEqual([21, 11, 12]);
	});

	it('counts an address once over both tabs, and hides it on both when one name is blocked', async () => {
		await db.$executeRawUnsafe(`INSERT INTO ScrapeItem (id, siteId, kind, title, year, imdbId)
			VALUES (50, 1, 'movie', 'Fifth', 2001, 'tt0000050'), (51, 2, 'movie', 'Fifth', 2001, 'tt0000050')`);
		await db.$executeRawUnsafe(`INSERT INTO ScrapeLink (id, itemId, kind, url, label, extra) VALUES
			(500, 50, 'stream', 'https://cdn.example/fifth.mp4', NULL, NULL),
			(501, 51, 'file', 'https://cdn.example/fifth.mp4', NULL, NULL),
			(502, 50, 'page', 'https://host.example/f/2', 'Fifth.2001.1080p-GRP', NULL),
			(503, 51, 'file', 'https://host.example/f/2', 'Download', NULL),
			(504, 51, 'file', 'https://host.example/f/3', NULL, '{"from": "https://links.example/p/9"}')`);
		const ids = async (options: Partial<Parameters<typeof service.find>[0]>) =>
			(await service.find({ imdbId: 'tt0000050', ...options })).map((s) => s.id);

		expect(await ids({})).toEqual([500]);
		expect(await ids({ lockers: true })).toEqual([504, 503]);
		const isBlocked = (name: string) => name === 'Fifth.2001.1080p-GRP';
		expect(await ids({ lockers: true, isBlocked })).toEqual([504]);
		const isAddressBlocked = (url: string) => url === 'https://links.example/p/9';
		expect(await ids({ lockers: true, isAddressBlocked })).toEqual([503]);
	});

	it('keeps a listing that only names its season in the title off the other seasons', async () => {
		await db.$executeRawUnsafe(`INSERT INTO ScrapeItem (id, siteId, kind, title, imdbId)
			VALUES (60, 1, 'movie', 'A Show 2012 S02 Complete Dual Audio', 'tt0000060')`);
		await db.$executeRawUnsafe(`INSERT INTO ScrapeLink (id, itemId, kind, url) VALUES
			(600, 60, 'file', 'https://host.example/f/a'),
			(601, 60, 'file', 'https://host.example/f/A.Show.S02E03.mkv')`);
		const read = async (season: number) =>
			(await service.find({ imdbId: 'tt0000060', season, lockers: true })).map((s) => [
				s.id,
				s.season,
				s.episode,
			]);
		expect(await read(1)).toEqual([]);
		expect(await read(2)).toEqual([
			[601, 2, 3],
			[600, 2, null],
		]);
	});

	it('shows a file on the season its name gives, whatever listing it is on', async () => {
		await db.$executeRawUnsafe(`INSERT INTO ScrapeItem (id, siteId, kind, title, imdbId, season)
			VALUES (61, 1, 'season', 'A Show Season 1', 'tt0000061', 1)`);
		await db.$executeRawUnsafe(`INSERT INTO ScrapeLink (id, itemId, kind, url) VALUES
			(610, 61, 'file', 'https://host.example/f/A.Show.S02E03.mkv'),
			(611, 61, 'file', 'https://host.example/f/A%20Show%20S01E04.mkv')`);
		const read = async (season: number) =>
			(await service.find({ imdbId: 'tt0000061', season, lockers: true })).map((s) => [
				s.id,
				s.season,
				s.episode,
			]);
		expect(await read(1)).toEqual([[611, 1, 4]]);
		expect(await read(2)).toEqual([[610, 2, 3]]);
	});

	it('shows a listing whose site has the wrong id on the title it is, and only there', async () => {
		await db.$executeRawUnsafe(`INSERT INTO ScrapeItem
			(id, siteId, kind, title, imdbId, correctedId, season, episode) VALUES
			(62, 1, 'episode', 'A Hot Spring Show (2024) Season 1', 'tt0000062', 'tt0000063', 1, 2)`);
		await db.$executeRawUnsafe(`INSERT INTO ScrapeLink (id, itemId, kind, url) VALUES
			(620, 62, 'file', 'https://host.example/f/spring')`);
		const read = async (imdbId: string) =>
			(await service.find({ imdbId, season: 1, lockers: true })).map((s) => s.id);
		expect(await read('tt0000062')).toEqual([]);
		expect(await read('tt0000063')).toEqual([620]);
	});

	it('answers plain numbers and absolute addresses', async () => {
		const streams = await service.find({ imdbId: 'tt0000001', season: 2, lockers: true });
		expect(streams[0]).toMatchObject({ id: 11, size: 6442450944, episode: 1, episodeEnd: 2 });
		expect(() => JSON.stringify(streams)).not.toThrow();
		const [first] = await service.find({ imdbId: 'tt0000001', season: 1 });
		expect(first.url).toBe('https://site.example/v10.mp4');
	});

	it('leaves out a link whose file is gone, until it is back', async () => {
		const ids = async () =>
			(await service.find({ imdbId: 'tt0000001', season: 2, lockers: true })).map(
				(s) => s.id
			);
		await db.$executeRawUnsafe(`UPDATE ScrapeLink SET deadAt = NOW() WHERE id = 11`);
		expect(await ids()).toEqual([12]);
		await db.$executeRawUnsafe(`UPDATE ScrapeLink SET deadAt = NULL WHERE id = 11`);
		expect(await ids()).toEqual([11, 12]);
	});

	it('leaves out what a notice names by its page or an old domain of its site', async () => {
		await db.$executeRawUnsafe(`UPDATE ScrapeItem SET path = '/a-show/' WHERE id = 1`);
		const without = async (named: string) =>
			(
				await service.find({
					imdbId: 'tt0000001',
					season: 2,
					tmdbId: 7,
					lockers: true,
					isAddressBlocked: (url) => url === named,
				})
			).map((s) => s.id);
		expect(await without('https://site.example/a-show/')).toEqual([21]);
		expect(await without('https://old.example/')).toEqual([]);
		expect(await without('https://host.example/11')).toEqual([21, 12]);
	});

	it('leaves out an address five unrelated titles list, counting a relative one per site', async () => {
		const titles = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
		for (const [i, title] of titles.entries()) {
			const id = 100 + i;
			// The ad on site 1, and a page of site 2 that only shares its path with ours
			await db.$executeRawUnsafe(`INSERT INTO ScrapeItem (id, siteId, kind, title) VALUES
				(${id}, 1, 'movie', '${title} (2020)'), (${id + 100}, 2, 'movie', '${title} (2020)')`);
			await db.$executeRawUnsafe(`INSERT INTO ScrapeLink (id, itemId, kind, url) VALUES
				(${id}, ${id}, 'file', 'https://ads.example/go'),
				(${id + 100}, ${id + 100}, 'file', '/watch/7'),
				(${id + 200}, ${id}, 'file', 'https://player.example/tv/7')`);
		}
		await db.$executeRawUnsafe(`INSERT INTO ScrapeLink (id, itemId, kind, url) VALUES
			(400, 1, 'file', 'https://ads.example/go'), (401, 1, 'file', '/watch/7'),
			(402, 1, 'file', 'https://player.example/tv/7')`);
		const ids = async () =>
			(await service.find({ imdbId: 'tt0000001', season: 1, tmdbId: 7, lockers: true })).map(
				(s) => s.id
			);
		expect(await ids()).toEqual([402, 401, 12]);

		// Four left: one listing carries this show's id after all, or one no longer has the link
		await db.$executeRawUnsafe(`UPDATE ScrapeItem SET tmdbId = 7 WHERE id = 100`);
		// As a film's number, 7 is another title
		expect(await ids()).toEqual([402, 401, 12]);
		await db.$executeRawUnsafe(`UPDATE ScrapeItem SET kind = 'show' WHERE id = 100`);
		expect(await ids()).toEqual([402, 401, 400, 12]);
		await db.$executeRawUnsafe(`UPDATE ScrapeItem SET tmdbId = NULL WHERE id = 100`);
		await db.$executeRawUnsafe(`UPDATE ScrapeLink SET goneAt = NOW() WHERE id = 100`);
		expect(await ids()).toEqual([402, 401, 400, 12]);
	});
});
