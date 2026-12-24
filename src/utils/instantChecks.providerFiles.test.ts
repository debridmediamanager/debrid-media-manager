import { checkOffcloudCache } from '@/services/offcloud';
import { checkPremiumizeCache } from '@/services/premiumize';
import { checkCachedStatus } from '@/services/torbox';
import discImage from '@/test/fixtures/instantChecks/disc-image-rd-and-premiumize-2026-12-24.json';
import pmCacheCheck from '@/test/fixtures/instantChecks/spiderman3-uhd-premiumize-cache-check.json';
import rdCheck2 from '@/test/fixtures/instantChecks/spiderman3-uhd-rd-check2.json';
import tbCheckcached from '@/test/fixtures/instantChecks/spiderman3-uhd-torbox-checkcached.json';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAvailability, checkPlayableCachedHashes } from './availability';
import {
	checkAvailabilityOc,
	checkAvailabilityPm,
	checkDatabaseAvailabilityRd,
	checkDatabaseAvailabilityTb,
	checkPlayableAvailabilityRd,
} from './instantChecks';

// Real answers for one hash, captured 2026-10-03 (Fizzy card 169, reported by a
// user on Discord 2026-09-28). DMM's RD table lists the unpacked UHD disc, 115
// BDMV files; TorBox lists the same torrent as a single 80.7 GB .zip. The movie
// page runs both checks at once, so either can land second.
//
// A separate file for the same reason as instantChecks.fileSize.test.ts: the RD
// rate limiter keeps module-level timestamps.

vi.mock('./availability', () => ({
	checkAvailabilityByHashes: vi.fn(),
	checkPlayableCachedHashes: vi.fn(),
	MAX_PLAYABLE_HASHES: 1000,
	checkAvailability: vi.fn(),
	checkAvailabilityAd: vi.fn(),
	checkAvailabilityAdByHashes: vi.fn(),
}));

vi.mock('@/services/torbox', () => ({
	checkCachedStatus: vi.fn(),
}));

vi.mock('@/services/premiumize', () => ({
	checkPremiumizeCache: vi.fn(),
}));

vi.mock('@/services/offcloud', () => ({
	checkOffcloudCache: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
	toast: { promise: vi.fn((p) => p), success: vi.fn(), error: vi.fn() },
}));

const HASH = '732d1e50abda37be16d3f7d520c1374f4424be5c';

const createStateHarness = <T extends { hash: string }>(initial: T[]) => {
	let state = [...initial];
	const setter = vi.fn((updater: ((prev: T[]) => T[]) | T[]) => {
		state = typeof updater === 'function' ? updater(state) : updater;
		return state;
	});
	return { getState: () => state, setter };
};

const freshRow = () =>
	({
		hash: HASH,
		title: 'Spider-Man 3',
		fileSize: 0,
		noVideos: false,
		rdAvailable: false,
		adAvailable: false,
		tbAvailable: false,
		pmAvailable: false,
		ocAvailable: false,
		dlAvailable: false,
		files: [],
		medianFileSize: 0,
		biggestFileSize: 0,
		videoCount: 0,
	}) as any;

const identity = (r: any[]) => r;

const runRd = (setter: any) =>
	checkDatabaseAvailabilityRd('key', 'solution', 'tt0413300', [HASH], setter, identity);
const runTb = (setter: any) => checkDatabaseAvailabilityTb('tb-key', [HASH], setter, identity);
const runPm = (setter: any) => checkAvailabilityPm('pm-key', [HASH], setter, identity);
const runOc = (setter: any) => checkAvailabilityOc('oc-key', [HASH], setter, identity);

const expectRdPlayableTbArchive = (row: any) => {
	expect(row.rdAvailable).toBe(true);
	expect(row.noVideos).toBe(false);
	// The folder chip renders on videoCount > 0; it must come from RD's listing.
	expect(row.videoCount).toBeGreaterThan(0);
	expect(row.files).toHaveLength(115);
	expect(row.rdFiles).toHaveLength(115);

	expect(row.tbAvailable).toBe(false);
	expect(row.tbFiles).toHaveLength(1);
	expect(row.tbFiles[0].filename).toMatch(/\.zip$/);
	expect(row.archiveOnly).toEqual({ tb: true });
};

describe('a Debridio marker without an extension', () => {
	// production row, 2026-11-05: Debridio named the release, not a file
	it('marks the row RD-cached, as Torznab already does', async () => {
		vi.mocked(checkAvailability).mockResolvedValue({
			available: [
				{
					hash: HASH,
					files: [
						{
							file_id: 0,
							path: 'Lost S05 1080p BluRay REMUX AVC DTS-HD MA 5.1-FraMeSToR',
							bytes: 1,
							marker: true,
						},
					],
				},
			],
		} as any);
		const { setter, getState } = createStateHarness([freshRow()]);
		await runRd(setter);
		expect(getState()[0].rdAvailable).toBe(true);
	});
});

describe('RD and TorBox file lists for the same hash', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(checkAvailability).mockResolvedValue(rdCheck2 as any);
		vi.mocked(checkCachedStatus).mockResolvedValue(tbCheckcached as any);
		// Premiumize's real cache/check answer for the hash, in the shape
		// checkPremiumizeCache turns it into.
		vi.mocked(checkPremiumizeCache).mockResolvedValue([
			{
				hash: HASH,
				cached: pmCacheCheck.response[0],
				filename: pmCacheCheck.filename[0],
				filesize: Number(pmCacheCheck.filesize[0]),
			},
		]);
		// No Offcloud key to capture with; its cache is measured to be
		// Premiumize's, so the hit mirrors the answer above.
		vi.mocked(checkOffcloudCache).mockResolvedValue([{ hash: HASH, cached: true }]);
	});

	it('keeps the RD listing when TorBox answers after RD with an archive', async () => {
		const { setter, getState } = createStateHarness([freshRow()]);

		await runRd(setter);
		await runTb(setter);

		expectRdPlayableTbArchive(getState()[0]);
	});

	it('still marks RD cached when TorBox answers first with an archive', async () => {
		const { setter, getState } = createStateHarness([freshRow()]);

		await runTb(setter);
		await runRd(setter);

		expectRdPlayableTbArchive(getState()[0]);
	});

	// TorBox packs disc torrents into one .zip: of 283 BDMV torrents TorBox held
	// on 2026-10-03, 122 came back as a single archive while RD listed every
	// one's m2ts files, and Premiumize had 79 of those 122 cached. An archive
	// listing says nothing about the torrent's contents.
	it('does not mark a row with no videos when the only listing is an archive', async () => {
		const { setter, getState } = createStateHarness([freshRow()]);

		await runTb(setter);

		const row = getState()[0];
		expect(row.noVideos).toBe(false);
		expect(row.videoCount).toBe(0);
		expect(row.archiveOnly).toEqual({ tb: true });
	});

	it('still checks Premiumize and Offcloud when TorBox only lists an archive', async () => {
		const { setter, getState } = createStateHarness([freshRow()]);

		await runTb(setter);
		await runPm(setter);
		await runOc(setter);

		const row = getState()[0];
		expect(row.tbAvailable).toBe(false);
		expect(row.pmAvailable).toBe(true);
		expect(row.ocAvailable).toBe(true);
	});

	it('keeps a listing without videos or archives authoritative over a later archive', async () => {
		vi.mocked(checkAvailability).mockResolvedValue({
			available: [
				{
					hash: HASH,
					files: [{ file_id: 1, path: '/Spider-Man 3/cover.jpg', bytes: 1024 }],
				},
			],
		} as any);
		const { setter, getState } = createStateHarness([freshRow()]);

		await runRd(setter);
		await runTb(setter);
		await runPm(setter);

		const row = getState()[0];
		expect(row.noVideos).toBe(true);
		expect(row.pmAvailable).toBe(false);
	});
});

// A row from DMM has no video stats; one from an addon has them, and the name of
// the file it streams. Both must end up the same after the same answers.
describe('rows described by an addon or by DMM', () => {
	const named = [{ fileId: 0, filename: 'Spider-Man 3.mkv', filesize: 0 }];
	const addonRow = () => ({
		...freshRow(),
		files: named,
		medianFileSize: 0,
		origin: { source: 'peerflix', sizeSource: 'peerflix', row: { files: named } },
	});
	const dmmRow = () => {
		const { medianFileSize: _, ...row } = freshRow();
		return row;
	};

	it.each([
		['an addon', addonRow],
		['DMM', dmmRow],
	])("takes Premiumize's size for a row from %s", async (_, row) => {
		vi.mocked(checkPremiumizeCache).mockResolvedValue([
			{ hash: HASH, cached: true, filesize: 5 * 1024 * 1024 },
		] as any);
		const { getState, setter } = createStateHarness([row() as any]);
		await runPm(setter);
		expect(getState()[0].fileSize).toBe(5);
	});

	it.each([
		['an addon', addonRow],
		['DMM', dmmRow],
	])('believes a listing without a video for a row from %s', async (_, row) => {
		vi.mocked(checkCachedStatus).mockResolvedValue({
			success: true,
			data: {
				[HASH]: { hash: HASH, name: 'x', size: 9, files: [{ name: 'x.nfo', size: 9 }] },
			},
		} as any);
		const { getState, setter } = createStateHarness([row() as any]);
		await runTb(setter);
		expect(getState()[0]).toMatchObject({ noVideos: true, tbAvailable: false });
	});
});

// Real answers for one DVD, 2026-12-24: Real-Debrid lists a single .iso, which nothing here
// plays, and Premiumize has it cached. The checks run at once, so any may land first.
describe('a release without videos that Premiumize and Offcloud hold', () => {
	const video = [{ file_id: 1, path: '/Example/film.mkv', bytes: 9e9 }];
	const listing = (files: unknown[]) =>
		vi
			.mocked(checkAvailability)
			.mockResolvedValue({ available: [{ hash: discImage.hash, files }] } as any);
	const row = () => ({ ...freshRow(), hash: discImage.hash });
	const checks = {
		rd: (setter: any) =>
			checkDatabaseAvailabilityRd(
				'k',
				's',
				discImage.imdbId,
				[discImage.hash],
				setter,
				identity
			),
		pm: (setter: any) => checkAvailabilityPm('k', [discImage.hash], setter, identity),
		oc: (setter: any) => checkAvailabilityOc('k', [discImage.hash], setter, identity),
	};
	const orders = [
		['rd', 'pm', 'oc'],
		['pm', 'oc', 'rd'],
		['pm', 'rd', 'oc'],
		['oc', 'rd', 'pm'],
	] as (keyof typeof checks)[][];
	const after = async (order: (keyof typeof checks)[]) => {
		const { setter, getState } = createStateHarness([row()]);
		for (const check of order) await checks[check](setter);
		const { noVideos, pmAvailable, ocAvailable, fileSize } = getState()[0];
		return { noVideos, pmAvailable, ocAvailable, sized: fileSize > 0 };
	};

	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(checkPremiumizeCache).mockResolvedValue([
			{
				hash: discImage.hash,
				cached: discImage.premiumize.response[0],
				filename: discImage.premiumize.filename[0],
				filesize: Number(discImage.premiumize.filesize[0]),
			},
		]);
		vi.mocked(checkOffcloudCache).mockResolvedValue([{ hash: discImage.hash, cached: true }]);
	});

	it.each(orders)('is not marked, in the order %s %s %s', async (...order) => {
		listing(discImage.rdFiles);
		expect(await after(order)).toEqual({
			noVideos: true,
			pmAvailable: false,
			ocAvailable: false,
			sized: true,
		});
	});

	it('is not marked once a listing shows that a finished add holds no video', async () => {
		const added = { ...row(), rdAvailable: true, pmAvailable: true, cloudHits: { pm: true } };
		const { setter, getState } = createStateHarness([added]);
		listing(discImage.rdFiles);
		await checks.rd(setter);
		expect(getState()[0]).toMatchObject({ rdAvailable: false, pmAvailable: false });
	});

	it('is marked after all once a listing with a video comes in', async () => {
		const { setter, getState } = createStateHarness([row()]);
		listing(discImage.rdFiles);
		await checks.rd(setter);
		await checks.pm(setter);
		await checks.oc(setter);
		listing(video);
		await checks.rd(setter);
		expect(getState()[0]).toMatchObject({ pmAvailable: true, ocAvailable: true });
	});

	// A hashlist asks RD, AD and Debrid-Link only whether a hash plays, and gets no files
	it.each([
		['before', ['rd', 'pm']],
		['after', ['pm', 'rd']],
	])('is marked when RD says it plays %s the Premiumize hit', async (_when, order) => {
		vi.mocked(checkPlayableCachedHashes).mockResolvedValue([discImage.hash]);
		const { setter, getState } = createStateHarness([{ ...row(), noVideos: true }]);
		for (const check of order) {
			if (check === 'pm') await checks.pm(setter);
			else await checkPlayableAvailabilityRd('k', 's', [discImage.hash], setter);
		}
		expect(getState()[0]).toMatchObject({ rdAvailable: true, pmAvailable: true });
	});
});
