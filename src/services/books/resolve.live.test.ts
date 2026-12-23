/**
 * Opt-in: resolves real books on real accounts and checks every byte by md5.
 *
 *	PM_LIVE_KEY=<premiumize key> TB_LIVE_KEY=<torbox key> \
 *	  npx vitest run --config vitest.live.config.ts src/services/books
 *
 * The books are rows of the catalog (2026-12-19): a LibGen book TorBox and
 * Premiumize both serve from their own zip of `r_752000` (on Premiumize it is the
 * member that crosses from `.z01` into `.zip`), a Z-Library book inside a 216 GB
 * pilimi tar, and a Sci-Hub paper inside a stored zip. The download deletes the
 * TorBox torrent it added itself; afterAll only cleans up if that ever fails.
 */
import { deleteTorrent, getTorrentList } from '@/services/torbox';
import { createHash } from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BookRecord } from './catalog';
import { ServerBookProvider } from './providers';
import { resolveBook, streamSpan } from './resolve';

const PM = process.env.PM_LIVE_KEY;
const TB = process.env.TB_LIVE_KEY;

const book = (b: Partial<BookRecord> & Pick<BookRecord, 'btih' | 'path' | 'size'>): BookRecord => ({
	id: 1,
	md5: null,
	member: null,
	memberOffset: null,
	title: 'Test',
	author: '',
	ext: '',
	providers: ['tb', 'pm'],
	...b,
});

const R752 = '0110649ba72712e0cfe6355963c28a9c5b1b8a1d';
const crossing = book({
	btih: R752,
	path: '752000/797d00501d4bc4032f39dd6dd02933ce',
	size: 11021201,
});
const plain = book({ btih: R752, path: '752000/766c6dd26a43c7b4e54fd60cb9fe709c', size: 750785 });
const zlibTar = book({
	btih: '5bee70b427e3b35c6202e797d730569710031172',
	path: 'pilimi-zlib2-17060000-17149999.tar',
	member: 'tar',
	memberOffset: 1024,
	size: 3353287,
	ext: 'epub',
});
const sciHub = book({
	btih: '18ce0f01903dfebeaaa83d19bf7e3ddd9b7e0a50',
	path: '87300000/libgen.scimag87305000-87305999.zip',
	member: 'zip',
	memberOffset: 0,
	size: 235630,
	ext: 'pdf',
});

async function md5Of(b: BookRecord, provider: ServerBookProvider, key: string) {
	const resolved = await resolveBook(b, provider, key);
	const hash = createHash('md5');
	for await (const chunk of streamSpan(resolved.span)) hash.update(chunk);
	return { md5: hash.digest('hex'), filename: resolved.filename };
}

describe.skipIf(!PM)('books on Premiumize (live)', () => {
	it('reads a member that crosses split-zip volumes', async () => {
		expect(await md5Of(crossing, 'pm', PM!)).toMatchObject({
			md5: '797d00501d4bc4032f39dd6dd02933ce',
		});
	}, 120_000);

	it('reads a Z-Library book out of its tar', async () => {
		expect(await md5Of(zlibTar, 'pm', PM!)).toEqual({
			md5: '1f4199a1eaaa33a3d79ba8c7f8315111',
			filename: 'Test.epub',
		});
	}, 120_000);

	it('reads the first corrected ZIP64 paper by its archived offset', async () => {
		const paper = {
			...sciHub,
			path: '87300000/libgen.scimag87387000-87387999.zip',
			memberOffset: 2150226950,
			size: 1111828,
		};
		expect((await md5Of(paper, 'pm', PM!)).md5).toBe('8c02d3ed80a6c137745ecb85a5f8e5fc');
	}, 120_000);

	it('reads a Sci-Hub paper out of its zip', async () => {
		// AA's byte offsets name this paper's md5 at the same spot.
		expect(await md5Of(sciHub, 'pm', PM!)).toMatchObject({
			md5: '06f53d02fe7b9ce3be0c6603ec5f7193',
		});
	}, 120_000);
});

describe.skipIf(!TB)('books on TorBox (live)', () => {
	const withHash = async (hash = R752) => {
		const list = await getTorrentList(TB!);
		return (Array.isArray(list.data) ? list.data : []).filter((t) => t.hash === hash);
	};
	let hadIt = true;
	beforeAll(async () => {
		hadIt = (await withHash()).length > 0;
	});
	// Only what this run added: a torrent the account already held stays.
	afterAll(async () => {
		if (hadIt) return;
		for (const t of await withHash()) await deleteTorrent(TB!, t.id);
	});

	it('verifies a Z-Library 3 file against the reported digest', async () => {
		const record = book({
			btih: '008bd41119c19f080a5650a465cc3e70106bdaf2',
			path: 'annas_archive_data__aacid__zlib3_files__20230808T081059Z--20230808T081100Z/aacid__zlib3_files__20230808T081059Z__23079432__7URYfknLKxeHe4MobPdsUS',
			size: 42669,
			md5: 'b11072db3bf16c5dcb353c0d9512a24c',
		});
		const before = await withHash(record.btih);
		expect((await md5Of(record, 'tb', TB!)).md5).toBe(record.md5);
		expect((await withHash(record.btih)).map((t) => t.id)).toEqual(before.map((t) => t.id));
	}, 120000);

	it('reads a LibGen book out of the zip TorBox packed the torrent into, and leaves no torrent', async () => {
		// The links are resolved, then the torrent this download added is deleted, and the
		// bytes are read after that: TorBox links outlive the torrent.
		expect(await md5Of(plain, 'tb', TB!)).toMatchObject({
			md5: '766c6dd26a43c7b4e54fd60cb9fe709c',
		});
		if (!hadIt) expect(await withHash()).toEqual([]);
	}, 120_000);
});
