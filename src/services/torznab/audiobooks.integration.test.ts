// @vitest-environment node
/**
 * The audiobook search's SQL against a real MySQL 8.0.36, the server dmmdb runs.
 *
 * Rows are real AudiobookBay posts as abb-scraper's sync writes them: the eight of
 * audiobooks-2026-12-20.tsv, audiobooks-torznab-2026-12-21.tsv with the three
 * Project Hail Mary posts and one torrent posted twice (207270 and 207271), and
 * audiobooks-held-elsewhere-2026-12-21.tsv with three that Real-Debrid or
 * AllDebrid holds, with their real `Available` and `AvailableAd` rows
 * (audiobooks-availability-2026-12-21.tsv) in dmmdb's own DDL
 * (availability-ddl-2026-12-21.sql). The queries are what Prowlarr and
 * LazyLibrarian send (src/test/fixtures/torznab/audiobook-clients-2026-12-21.json).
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
import type { TorznabFeedOptions } from './search';

let dockerAvailable = false;
try {
	const { getContainerRuntimeClient } = await import('testcontainers');
	await getContainerRuntimeClient();
	dockerAvailable = true;
} catch {
	dockerAvailable = false;
}

const FIXTURES = path.resolve(__dirname, '../../test/fixtures/books');

const statements = (file: string) =>
	readFileSync(file, 'utf8')
		.split(';')
		.map((s) =>
			s
				.split('\n')
				.filter((line) => !line.startsWith('--'))
				.join('\n')
				.trim()
		)
		.filter(Boolean);

const DDL = [
	...statements(
		path.resolve(__dirname, '../../../prisma/migrations/20261220_audiobooks/migration.sql')
	),
	...statements(path.join(FIXTURES, 'availability-ddl-2026-12-21.sql')),
];

const rows = (file: string) => {
	const [head, ...lines] = readFileSync(path.join(FIXTURES, file), 'utf8')
		.trimEnd()
		.split('\n')
		.map((l) => l.split('\t'));
	return lines.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};

const sent = (match: (q: Record<string, string>) => boolean) =>
	clients.requests.map((r) => r.query as unknown as Record<string, string>).find(match)!;

const feedOf = (cache: TorznabFeedOptions['cache'], cachedOnly = false): TorznabFeedOptions => ({
	cache,
	cachedOnly,
});

const LONG_RUN = '93d3ee99990703153604b50205f3c4b1e4b1ed91'; // RD only
const ENCANTO = '46c2549d1b65cd71963a947086b21c7987a258e9'; // RD and Premiumize
const SILENT_HILL = '2e54ace6c1ebe5b76f9a6876862da71eecd614d4'; // AllDebrid and Premiumize

describe.skipIf(!dockerAvailable)('Audiobook Torznab search on MySQL 8.0.36 (Integration)', () => {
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
			...rows('audiobooks-held-elsewhere-2026-12-21.tsv'),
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
		const now = new Date('2026-12-21T00:00:00Z');
		for (const held of rows('audiobooks-availability-2026-12-21.tsv')) {
			const common = {
				hash: held.hash,
				imdbId: '',
				// The last row's empty trailing fields do not survive `trimEnd`.
				filename: held.filename ?? '',
				originalFilename: held.originalFilename ?? '',
				bytes: BigInt(0),
				originalBytes: BigInt(0),
				host: '',
				progress: 100,
				status: held.status,
				ended: now,
				updatedAt: now,
			};
			if (held.table === 'Available') await db.available.create({ data: common });
			else
				await db.availableAd.create({
					data: { ...common, statusCode: Number(held.statusCode) },
				});
		}
		process.env.DATABASE_URL = url;
		feed = await import('./audiobooks');
	}, 240_000);

	beforeEach(() => setBlocklistForTests([]));

	afterAll(async () => {
		setBlocklistForTests([]);
		await db?.$disconnect();
		await container?.stop();
	});

	const any = feedOf('any');
	// The old `/audiobooks` URL's plain path.
	const tbOrPm: TorznabFeedOptions = { cache: 'any', providers: ['tb', 'pm'], cachedOnly: false };

	it('lists the newest posts, each torrent once, when asked for nothing', async () => {
		const page = await feed.runAudiobookSearch('search', { t: 'search', cat: '3030' }, any);
		// Without the `[format bitrate]` the feed adds.
		const posts = page.items.map((i) => i.title.replace(/ \[[^\]]*\]$/, ''));
		// Held books first, each group newest first. The plain feed counts what
		// Real-Debrid and AllDebrid hold, as it does for films and TV.
		expect(posts.slice(0, 4)).toEqual([
			'The Long Run: Interstellar Medic, Book 1 - Patrick Chiles',
			'Encanto Novelization - Angela Cervantes',
			'Return to Silent Hill: The Official Movie Novelization - John Passarella',
			'Misinformation and the Aging American: The Paradox of Engagement and Truth Discernment - Benjamin Lyons',
		]);
		expect(posts.slice(-3)).toEqual(['Dune', 'Children of Dune', 'Dune (complete series)']);
		const old = await feed.runAudiobookSearch('search', { t: 'search', cat: '3030' }, tbOrPm);
		expect(old.items[0].title).toMatch(/^Misinformation and the Aging American/);
		// 16 posts, two of them one torrent, all on the one page Prowlarr reads.
		expect(page.total).toBe(15);
		expect(page.items).toHaveLength(15);
		expect(new Set(page.items.map((i) => i.infoHash)).size).toBe(page.items.length);
	});

	it('finds every Project Hail Mary post for each way a client asks', async () => {
		for (const query of [
			sent((q) => q.t === 'search' && q.q === 'Project Hail Mary'),
			sent((q) => q.t === 'book'),
			sent((q) => q.q === 'Andy Weir Project Hail Mary'),
		]) {
			const page = await feed.runAudiobookSearch(query.t as 'search' | 'book', query, tbOrPm);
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
		const pm = await feed.runAudiobookSearch('search', dune, feedOf('pm', true));
		const tb = await feed.runAudiobookSearch('search', dune, feedOf('tb', true));
		const all = await feed.runAudiobookSearch('search', dune, any);
		expect(all.total).toBe(6);
		expect(pm.items.every((i) => i.cachedOn?.includes('pm'))).toBe(true);
		expect(tb.items.every((i) => i.cachedOn?.includes('tb'))).toBe(true);
		expect(pm.items.map((i) => i.title)).toContain('Dune Messiah');
		expect(tb.items.length).toBeLessThan(all.items.length);
	});

	it("reads Real-Debrid's and AllDebrid's holdings from DMM's records", async () => {
		const newest = { t: 'search', cat: '3030' };
		const rd = await feed.runAudiobookSearch('search', newest, feedOf('rd', true));
		expect(rd.items.map((i) => i.infoHash)).toEqual([LONG_RUN, ENCANTO]);
		expect(rd.items.every((i) => i.cachedOn?.join() === 'rd' && i.seeders === 100)).toBe(true);

		const ad = await feed.runAudiobookSearch('search', newest, feedOf('ad', true));
		expect(ad.items.map((i) => i.infoHash)).toEqual([SILENT_HILL]);

		// The plain feed counts Real-Debrid and AllDebrid; naming them all counts all.
		const plain = await feed.runAudiobookSearch('search', newest, any);
		const on = Object.fromEntries(plain.items.map((i) => [i.infoHash, i.cachedOn?.join()]));
		expect(on[LONG_RUN]).toBe('rd');
		expect(on[ENCANTO]).toBe('rd');
		expect(on[SILENT_HILL]).toBe('ad');
		const every = await feed.runAudiobookSearch('search', newest, {
			cache: 'any',
			providers: ['tb', 'pm', 'rd', 'ad'],
			cachedOnly: false,
		});
		const all = Object.fromEntries(every.items.map((i) => [i.infoHash, i.cachedOn?.join()]));
		expect(all[ENCANTO]).toBe('pm,rd');
		expect(all[SILENT_HILL]).toBe('pm,ad');

		// Named in a search too, and over several providers.
		const found = await feed.runAudiobookSearch(
			'search',
			{ t: 'search', q: 'Encanto' },
			{ cache: 'any', providers: ['ad', 'rd'], cachedOnly: true }
		);
		expect(found.items.map((i) => [i.infoHash, i.cachedOn?.join()])).toEqual([[ENCANTO, 'rd']]);
	});

	it('marks nothing cached on Offcloud, which no record covers', async () => {
		const newest = { t: 'search', cat: '3030' };
		const oc = await feed.runAudiobookSearch('search', newest, feedOf('oc'));
		expect(oc.total).toBe(15);
		expect(oc.items.every((i) => i.seeders === 1 && !i.cachedOn)).toBe(true);
		expect((await feed.runAudiobookSearch('search', newest, feedOf('oc', true))).total).toBe(0);
	});

	it("takes a torrent's TorBox and Premiumize flags from whichever post the check reached", async () => {
		// 207271 reposts 207270's torrent; as if synced after the last daily check.
		const disbelief = 'bfa1dd296152b902a88442856447f6badffb3e4f';
		const before = await db.audioBook.findMany({ where: { id: { in: [207270, 207271] } } });
		// Retitled so that a search reaches the repost alone, as one past the
		// candidates or the newest hundred would be.
		await db.audioBook.update({
			where: { id: 207271 },
			data: {
				title: 'Disbelief (Unabridged Repost) - Will Gervais',
				cachedTb: false,
				cachedPm: false,
				checkedAt: null,
			},
		});
		await db.audioBook.update({
			where: { id: 207270 },
			data: { cachedPm: true, checkedAt: new Date('2026-12-20T15:32:52Z') },
		});
		try {
			const found = await feed.runAudiobookSearch(
				'search',
				{ t: 'search', q: 'Unabridged Repost' },
				feedOf('pm')
			);
			expect(found.items.map((i) => [i.infoHash, i.seeders])).toEqual([[disbelief, 100]]);
			const cached = await feed.runAudiobookSearch(
				'search',
				{ t: 'search', q: 'Unabridged Repost' },
				feedOf('pm', true)
			);
			expect(cached.items.map((i) => i.infoHash)).toEqual([disbelief]);
			// The Books page shows it as checked and held, as the post it repeats.
			const books = await import('@/services/books/audiobooks');
			const page = (await books.searchAudioBooks('Unabridged Repost'))!.results;
			expect(page.map((b) => [b.id, b.cached, b.checked])).toEqual([[207271, ['pm'], true]]);

			// A newer check that found it gone outweighs the older one that found it.
			await db.audioBook.update({
				where: { id: 207271 },
				data: { checkedAt: new Date('2026-12-21T04:30:00Z') },
			});
			const gone = await feed.runAudiobookSearch(
				'search',
				{ t: 'search', q: 'Disbelief' },
				feedOf('pm')
			);
			expect(gone.items.map((i) => [i.infoHash, i.seeders])).toEqual([[disbelief, 1]]);
			const none = await feed.runAudiobookSearch(
				'search',
				{ t: 'search', q: 'Disbelief' },
				feedOf('pm', true)
			);
			expect(none.total).toBe(0);
		} finally {
			for (const row of before)
				await db.audioBook.update({ where: { id: row.id }, data: row });
		}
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
		const page = await feed.runAudiobookSearch('search', { t: 'search' }, feedOf('tb', true));
		expect(page.total).toBeGreaterThan(0);
		expect(page.items.every((i) => i.cachedOn?.includes('tb'))).toBe(true);
	});
});
