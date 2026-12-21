// @vitest-environment node
/**
 * The audiobook feed's SQL against a real MySQL 8.0.36, the server dmmdb runs.
 *
 * Rows are real AudiobookBay posts as abb-scraper's sync writes them: the eight of
 * audiobooks-2026-12-20.tsv, plus audiobooks-torznab-2026-12-21.tsv with the three
 * Project Hail Mary posts and one torrent posted twice (207270 and 207271). The
 * queries are what Prowlarr and LazyLibrarian send
 * (src/test/fixtures/torznab/audiobook-clients-2026-12-21.json).
 *
 * Needs Docker. Skipped without it, like the other integration tests.
 */
import { setBlocklistForTests } from '@/services/takedown/blocklist';
import clients from '@/test/fixtures/torznab/audiobook-clients-2026-12-21.json';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import path from 'path';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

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

const rows = (file: string) => {
	const [head, ...lines] = readFileSync(
		path.resolve(__dirname, '../../test/fixtures/books', file),
		'utf8'
	)
		.trimEnd()
		.split('\n')
		.map((l) => l.split('\t'));
	return lines.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};

const sent = (match: (q: Record<string, string>) => boolean) =>
	clients.requests.map((r) => r.query as unknown as Record<string, string>).find(match)!;

describe.skipIf(!dockerAvailable)('Audiobook Torznab feed on MySQL 8.0.36 (Integration)', () => {
	let container: StartedTestContainer;
	let db: PrismaClient;
	let feed: typeof import('./audiobooks');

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
		const all = [
			...rows('audiobooks-2026-12-20.tsv'),
			...rows('audiobooks-torznab-2026-12-21.tsv'),
		];
		await db.audioBook.createMany({
			data: all.map((r) => ({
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
		feed = await import('./audiobooks');
	}, 240_000);

	beforeEach(() => setBlocklistForTests([]));

	afterAll(async () => {
		setBlocklistForTests([]);
		await db?.$disconnect();
		await container?.stop();
	});

	const any = { scope: 'any', cachedOnly: false } as const;

	it("answers Prowlarr's Test with the newest posts, each torrent once", async () => {
		const page = await feed.runAudiobookSearch(
			'search',
			sent((q) => q.t === 'search' && !q.q),
			any
		);
		// Without the `[format bitrate]` the feed adds.
		const posts = page.items.map((i) => i.title.replace(/ \[[^\]]*\]$/, ''));
		expect(posts.slice(0, 3)).toEqual([
			'Misinformation and the Aging American: The Paradox of Engagement and Truth Discernment - Benjamin Lyons',
			'Disbelief: The Origins of Atheism in a Religious Species - Will Gervais',
			'The Primal Hunter Book 16 - Zogarth',
		]);
		// 13 posts, two of them one torrent, all on the one page Prowlarr reads.
		expect(page.total).toBe(12);
		expect(page.items).toHaveLength(12);
		expect(new Set(page.items.map((i) => i.infoHash)).size).toBe(page.items.length);
	});

	it('finds every Project Hail Mary post for each way a client asks', async () => {
		for (const query of [
			sent((q) => q.t === 'search' && q.q === 'Project Hail Mary'),
			sent((q) => q.t === 'book'),
			sent((q) => q.q === 'Andy Weir Project Hail Mary'),
		]) {
			const page = await feed.runAudiobookSearch(query.t as 'search' | 'book', query, any);
			// Two MP3 posts and an M4B one, told apart by name.
			expect(page.items.map((i) => i.title).sort(), JSON.stringify(query)).toEqual([
				'Project Hail Mary - Andy Weir [M4B 128 Kbps]',
				'Project Hail Mary - Andy Weir [MP3 128 Kbps]',
				'Project Hail Mary - Andy Weir [MP3]',
			]);
			expect(page.items[0].magnetUrl).toMatch(/^magnet:\?xt=urn:btih:[0-9a-f]{40}&dn=.*&tr=/);
			expect(page.items.every((i) => i.seeders === 100)).toBe(true);
		}
	});

	it('serves only what the named service holds on a cached path', async () => {
		const dune = { t: 'search', q: 'Dune' };
		const pm = await feed.runAudiobookSearch('search', dune, { scope: 'pm', cachedOnly: true });
		const tb = await feed.runAudiobookSearch('search', dune, { scope: 'tb', cachedOnly: true });
		const all = await feed.runAudiobookSearch('search', dune, any);
		expect(all.total).toBe(6);
		expect(pm.items.every((i) => i.cachedOn?.includes('pm'))).toBe(true);
		expect(tb.items.every((i) => i.cachedOn?.includes('tb'))).toBe(true);
		expect(pm.items.map((i) => i.title)).toContain('Dune Messiah');
		expect(tb.items.length).toBeLessThan(all.items.length);
	});

	it('leaves out torrents taken down, from a search and from the newest', async () => {
		setBlocklistForTests(['bfa1dd296152b902a88442856447f6badffb3e4f']);
		const newest = await feed.runAudiobookSearch('search', { t: 'search' }, any);
		expect(newest.items.map((i) => i.infoHash)).not.toContain(
			'bfa1dd296152b902a88442856447f6badffb3e4f'
		);
		const found = await feed.runAudiobookSearch('search', { t: 'search', q: 'Disbelief' }, any);
		expect(found.total).toBe(0);
	});

	it('serves the newest cached posts on a cached path asked for nothing', async () => {
		const page = await feed.runAudiobookSearch(
			'search',
			{ t: 'search' },
			{
				scope: 'tb',
				cachedOnly: true,
			}
		);
		expect(page.total).toBeGreaterThan(0);
		expect(page.items.every((i) => i.cachedOn?.includes('tb'))).toBe(true);
	});
});
