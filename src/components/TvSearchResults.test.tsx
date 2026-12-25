import type { SearchResult } from '@/services/mediasearch';
import layout from '@/test/fixtures/search-card-layout.json';
import myLoveEunDong from '@/test/fixtures/torbox/my-love-eun-dong-checkcached.json';
import { OUTER_LIMITS, outerLimitsVideos } from '@/test/utils/internetArchiveFixtures';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ptt from 'parse-torrent-title';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TvSearchResults from './TvSearchResults';

const downloadSpy = vi.fn();

vi.mock('@/utils/downloadMagnet', () => ({
	downloadMagnetFile: (...args: any[]) => downloadSpy(...args),
}));

vi.mock('./ReportButton', () => ({
	default: ({ userId }: { userId: string }) => (
		<div data-testid="report-button" data-user-id={userId} />
	),
}));

const openWatchSpy = vi.fn();
vi.mock('@/utils/watchService', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/utils/watchService')>();
	return { ...actual, openWatch: (...args: any[]) => openWatchSpy(...args) };
});

const baseTvResult: SearchResult = {
	title: 'Sample Show',
	fileSize: 1024 * 20,
	hash: 'tv-hash',
	rdAvailable: true,
	adAvailable: false,
	tbAvailable: false,
	pmAvailable: false,
	ocAvailable: false,
	dlAvailable: false,
	files: [{ fileId: 1, filename: 'Sample.S01E01.1080p.mkv', filesize: 1024 * 10 }],
	rdFiles: [{ fileId: 1, filename: 'Sample.S01E01.1080p.mkv', filesize: 1024 * 10 }],
	noVideos: false,
	medianFileSize: 10,
	biggestFileSize: 12,
	videoCount: 1,
	imdbId: 'tt456',
};

const renderTv = (override?: Partial<React.ComponentProps<typeof TvSearchResults>>) => {
	const props: React.ComponentProps<typeof TvSearchResults> = {
		filteredResults: [baseTvResult],
		expectedEpisodeCount: 1,
		onlyShowCached: false,
		episodeMaxSize: '20',
		rdKey: 'rd',
		adKey: null,
		torboxKey: null,
		premiumizeKey: null,
		offcloudKey: null,
		debridLinkKey: null,
		player: '',
		hashAndProgress: {},
		tbHeldElsewhere: new Set(),
		handleShowInfo: vi.fn(),
		handleCast: vi.fn().mockResolvedValue(undefined),
		handleCopyMagnet: vi.fn(),
		checkServiceAvailability: vi.fn().mockResolvedValue(undefined),
		addRd: vi.fn().mockResolvedValue(undefined),
		addAd: vi.fn().mockResolvedValue(undefined),
		addTb: vi.fn().mockResolvedValue(undefined),
		addPm: vi.fn().mockResolvedValue(undefined),
		addOc: vi.fn().mockResolvedValue(undefined),
		addDl: vi.fn().mockResolvedValue(undefined),
		deleteRd: vi.fn().mockResolvedValue(undefined),
		deleteAd: vi.fn().mockResolvedValue(undefined),
		deleteTb: vi.fn().mockResolvedValue(undefined),
		deletePm: vi.fn().mockResolvedValue(undefined),
		deleteOc: vi.fn().mockResolvedValue(undefined),
		deleteDl: vi.fn().mockResolvedValue(undefined),
		imdbId: 'tt456',
		isHashServiceChecking: () => false,
		...override,
	};

	return {
		...render(<TvSearchResults {...props} />),
		props,
	};
};

describe('TvSearchResults', () => {
	beforeEach(() => {
		localStorage.clear();
		downloadSpy.mockReset();
	});

	afterEach(() => {
		cleanup();
	});

	it('starts the title with the audio flag, on no line of its own', () => {
		const eng = { unit: 'video' as const, total: 1, unknown: 0, counts: { eng: 1 } };
		renderTv({ audioLanguages: new Map([['tv-hash', eng]]) });
		expect(screen.getByRole('heading', { level: 2 }).textContent).toMatch(/^🇬🇧\u2060Sample/u);
		expect(screen.queryByText(/Audio:/)).toBeNull();
	});

	// A season page draws again on every key typed in its search box. Reading each
	// file name again each time froze a page of season packs for over a second a key.
	it('reads each file name once, however often it draws', () => {
		const parse = vi.spyOn(ptt, 'parse');
		const files = outerLimitsVideos().map((file, index) => ({
			fileId: index,
			filename: file.path,
			filesize: file.bytes,
		}));
		const names = new Set(files.map((file) => file.filename.split('/').pop()));
		const pack = { ...baseTvResult, files, rdFiles: files, tbFiles: files };
		const { rerender, props } = renderTv({ filteredResults: [pack] });
		expect(parse.mock.calls.length).toBeLessThanOrEqual(names.size);
		parse.mockClear();
		rerender(<TvSearchResults {...props} filteredResults={[{ ...pack }]} />);
		expect(parse).not.toHaveBeenCalled();
		parse.mockRestore();
	});

	// Names, displayed sizes, video counts and RD states from the two reported screenshots.
	it('keeps provider actions and tools together in the compact release card', () => {
		const rows = layout.season;
		renderTv({
			filteredResults: rows.map((row) => ({
				...baseTvResult,
				...row,
				fileSize: row.sizeGB * 1024,
				hash: row.title,
			})),
			requestContent: vi.fn(),
		});
		for (const row of rows) {
			const heading = screen.getByRole('heading', { name: row.title });
			const card = heading.closest('.result-grid > div')!;
			expect(card).toBeTruthy();
			const rd = card.querySelector('[data-action-group="rd"]')!;
			const add = rd.querySelector('button')!;
			const evidence = row.rdAvailable ? 'Reported cached' : 'Cache unknown';
			expect(add).not.toHaveTextContent(evidence);
			expect(add).toHaveAccessibleDescription(new RegExp(evidence));
			expect(add.title).toMatch(/may fetch/i);
			expect(rd).not.toHaveClass('w-full');
			expect(card.querySelector('[aria-expanded]')).toBeNull();
			expect(card).toHaveTextContent('Copy');
			if (!row.rdAvailable) {
				expect(rd).toHaveTextContent('Check RD');
				expect(card).toHaveTextContent('Request');
			}
		}
	});

	// Regression: the card title was clamped to two lines, so a long release name lost
	// the quality and group at its end ("Long torrent names keep getting cut off").
	it('shows a long release name in full, without clamping it', () => {
		const title =
			'Breaking Bad (2008) S02 1080p 10bit BluRay x265 HEVC [Org Zee Cafe Hindi DDP 2.0 ~ 224kbps + English AAC 5.1] ESub ~ Silence';
		renderTv({ filteredResults: [{ ...baseTvResult, title }] });
		const heading = screen.getByRole('heading', { name: title });
		expect(heading.className).not.toMatch(/line-clamp|truncate|text-ellipsis/);
	});

	it('keeps Instant TB on a playable season even with cache-only adds required', async () => {
		localStorage.setItem('settings:tbCacheOnly', 'true');
		const { hash, name } = myLoveEunDong.torrent;
		const { props } = renderTv({
			torboxKey: 'tb',
			filteredResults: [
				{
					...baseTvResult,
					title: name,
					hash,
					tbAvailable: true,
					cacheChecks: { tb: { state: 'hit', at: Date.now() } },
				},
			],
		});
		expect(screen.queryByRole('button', { name: /may fetch/i })).toBeNull();
		await userEvent.click(screen.getByRole('button', { name: 'Instant TB' }));
		expect(props.addTb).toHaveBeenCalledExactlyOnceWith(hash, { onlyIfCached: true });
	});

	it('identifies a TorBox-only reporter, which the report endpoint requires', () => {
		// It sent an empty id, and `/api/report` answers that with a 400.
		renderTv({ rdKey: null, torboxKey: 'tb-key' });
		expect(screen.getByTestId('report-button').getAttribute('data-user-id')).toBe('tb-key');
	});

	it('identifies an Offcloud-only reporter by a tagged id the server digests', () => {
		renderTv({ rdKey: null, offcloudKey: 'oc-key' });
		expect(screen.getByTestId('report-button').getAttribute('data-user-id')).toBe('oc:oc-key');
	});

	it('casts episodes with matching filenames', async () => {
		const { props } = renderTv();
		const castButton = await screen.findByRole('button', { name: /Cast \(RD\)/i });
		await userEvent.click(castButton);
		await waitFor(() => expect(props.handleCast).toHaveBeenCalledWith('tv-hash', ['1']));
	});

	// Regression: the four availability checks run concurrently and each
	// overwrites `files`, so reading the ids off `files` casts with whichever
	// provider answered last. RD file ids and TorBox file ids are different
	// numbering systems - sending one to the other picks a different episode.
	it('casts RD with RD file ids even when a TorBox check overwrote files', async () => {
		const contaminated: SearchResult = {
			...baseTvResult,
			tbAvailable: true,
			// TorBox answered last, so `files` carries TorBox's numbering
			files: [{ fileId: 8, filename: 'Sample.S01E01.1080p.mkv', filesize: 1024 * 10 }],
			rdFiles: [{ fileId: 1, filename: 'Sample.S01E01.1080p.mkv', filesize: 1024 * 10 }],
			tbFiles: [{ fileId: 8, filename: 'Sample.S01E01.1080p.mkv', filesize: 1024 * 10 }],
		};
		const { props } = renderTv({ filteredResults: [contaminated], torboxKey: 'tb' });

		await userEvent.click(await screen.findByRole('button', { name: /Cast \(RD\)/i }));
		await waitFor(() => expect(props.handleCast).toHaveBeenCalledWith('tv-hash', ['1']));
	});

	it('casts TorBox with TorBox file ids even when an RD check overwrote files', async () => {
		const contaminated: SearchResult = {
			...baseTvResult,
			tbAvailable: true,
			// RD answered last, so `files` carries RD's numbering
			files: [{ fileId: 1, filename: 'Sample.S01E01.1080p.mkv', filesize: 1024 * 10 }],
			rdFiles: [{ fileId: 1, filename: 'Sample.S01E01.1080p.mkv', filesize: 1024 * 10 }],
			tbFiles: [{ fileId: 8, filename: 'Sample.S01E01.1080p.mkv', filesize: 1024 * 10 }],
		};
		const handleCastTorBox = vi.fn().mockResolvedValue(undefined);
		renderTv({ filteredResults: [contaminated], torboxKey: 'tb', handleCastTorBox });

		await userEvent.click(await screen.findByRole('button', { name: /Cast \(TB\)/i }));
		await waitFor(() => expect(handleCastTorBox).toHaveBeenCalledWith('tv-hash', ['8']));
	});

	// Regression: an Internet Archive torrent carries every episode twice, the
	// uploaded .mkv and the compressed .mp4 the Archive derives from it. Both ids
	// went to the cast endpoint, which files them under the same episode key, so
	// the derivative - later in the torrent - replaced the source. The listing is
	// the real torrent of an Archive season upload.
	describe('on an Internet Archive season', () => {
		const archiveFiles = outerLimitsVideos().map((f) => ({
			fileId: f.id,
			filename: f.path,
			filesize: f.bytes / 1024 / 1024,
		}));
		const sourceIds = outerLimitsVideos()
			.filter((f) => f.iaSource === 'original')
			.map((f) => `${f.id}`);
		const archive: SearchResult = {
			...baseTvResult,
			hash: OUTER_LIMITS.hash,
			tbAvailable: true,
			adAvailable: true,
			files: archiveFiles,
			rdFiles: archiveFiles,
			tbFiles: archiveFiles,
			medianFileSize: 350,
			videoCount: archiveFiles.length,
		};

		it('casts RD the source file of each episode', async () => {
			const { props } = renderTv({ filteredResults: [archive] });

			await userEvent.click(await screen.findByRole('button', { name: /Cast \(RD\)/i }));

			await waitFor(() => expect(props.handleCast).toHaveBeenCalledTimes(1));
			expect(sourceIds).toHaveLength(17);
			expect(props.handleCast).toHaveBeenCalledWith(OUTER_LIMITS.hash, sourceIds);
		});

		it('casts TorBox the source file of each episode', async () => {
			const handleCastTorBox = vi.fn().mockResolvedValue(undefined);
			renderTv({ filteredResults: [archive], torboxKey: 'tb', handleCastTorBox });

			await userEvent.click(await screen.findByRole('button', { name: /Cast \(TB\)/i }));

			await waitFor(() =>
				expect(handleCastTorBox).toHaveBeenCalledWith(OUTER_LIMITS.hash, sourceIds)
			);
		});

		it('casts AllDebrid the source file of each episode', async () => {
			const handleCastAllDebrid = vi.fn().mockResolvedValue(undefined);
			renderTv({ filteredResults: [archive], adKey: 'ad', handleCastAllDebrid });

			await userEvent.click(await screen.findByRole('button', { name: /Cast \(AD\)/i }));

			await waitFor(() => expect(handleCastAllDebrid).toHaveBeenCalledTimes(1));
			const files = handleCastAllDebrid.mock.calls[0][1] as { filename: string }[];
			expect(files).toHaveLength(17);
			for (const { filename } of files) expect(filename).toMatch(/\.mkv$/);
		});
	});

	// Regression: the cast filter knew `S01E05` and `1x05` only, so a release
	// that numbers episodes without a season (`[BigBoss]My Love Eun Dong 6
	// серия.mp4`, the real TorBox listing) had no episode files and no Cast (TB).
	it('casts TorBox every episode of a release that names no season', async () => {
		const listing = myLoveEunDong.torrent.files.map((f) => ({
			fileId: f.id,
			filename: f.name,
			filesize: f.size / 1024 / 1024,
		}));
		const episodeIds = myLoveEunDong.torrent.files
			.filter((f) => f.name.endsWith('.mp4'))
			.map((f) => `${f.id}`);
		const release: SearchResult = {
			...baseTvResult,
			hash: myLoveEunDong.torrent.hash,
			tbAvailable: true,
			files: listing,
			tbFiles: listing,
			videoCount: 16,
			medianFileSize: 1100,
		};
		const handleCastTorBox = vi.fn().mockResolvedValue(undefined);
		renderTv({
			filteredResults: [release],
			torboxKey: 'tb',
			handleCastTorBox,
			episodeMaxSize: '0',
		});

		await userEvent.click(await screen.findByRole('button', { name: /Cast \(TB\)/i }));

		await waitFor(() => expect(handleCastTorBox).toHaveBeenCalledTimes(1));
		const [hash, ids] = handleCastTorBox.mock.calls[0];
		expect(hash).toBe(myLoveEunDong.torrent.hash);
		expect(episodeIds).toHaveLength(16);
		expect([...ids].sort()).toEqual([...episodeIds].sort());
	});

	// No trustworthy ids means no cast button - offering one would cast a guess.
	it('hides the TorBox cast button when no TorBox file ids are known', () => {
		const noTbIds: SearchResult = { ...baseTvResult, tbAvailable: true, tbFiles: undefined };
		renderTv({
			filteredResults: [noTbIds],
			torboxKey: 'tb',
			handleCastTorBox: vi.fn().mockResolvedValue(undefined),
		});

		expect(screen.queryByRole('button', { name: /Cast \(TB\)/i })).toBeNull();
	});

	it('checks availability for uncached torrents', async () => {
		const uncachedResult = { ...baseTvResult, rdAvailable: false };
		const { props } = renderTv({
			filteredResults: [uncachedResult],
			hashAndProgress: { 'rd:tv-hash': 50 },
		});

		await userEvent.click(
			screen.getByRole('button', { name: /Check RD.*Temporary add · may fetch/i })
		);
		await waitFor(() => expect(props.checkServiceAvailability).toHaveBeenCalled());
	});

	it('downloads magnets when setting enabled', async () => {
		localStorage.setItem('settings:downloadMagnets', 'true');
		renderTv();
		await userEvent.click(screen.getByRole('button', { name: /Download/i }));
		expect(downloadSpy).toHaveBeenCalledWith('tv-hash');
	});

	// The action row reads left to right as "what each service can do", then the
	// things that are not tied to a service. Watch used to sit inside the RD
	// group, which made it look like an RD action when it picks its own service.
	describe('report button', () => {
		// put.io has no reporter identity; its reports posted an empty userId.
		it('is left out for a put.io-only user', () => {
			renderTv({ rdKey: null, putioKey: 'pt-key' });
			expect(screen.queryByTestId('report-button')).toBeNull();
		});

		it('stays for a user with a reporting sign-in', () => {
			renderTv({ putioKey: 'pt-key' });
			expect(screen.getByTestId('report-button')).toHaveAttribute('data-user-id', 'rd');
		});
	});

	describe('size line', () => {
		it('shows total and median per episode for a pack', () => {
			renderTv({
				episodeMaxSize: '0',
				filteredResults: [
					{
						...baseTvResult,
						fileSize: 66 * 1024,
						videoCount: 2,
						medianFileSize: 33 * 1024,
					},
				],
			});

			const size = screen.getByText(/66\.00 GB · 33\.00 GB\/ep/);
			expect(size).toHaveAttribute('title', 'Total: 66.00 GB; Median: 33.00 GB per episode');
		});

		it('shows just the size for a single episode', () => {
			renderTv({
				episodeMaxSize: '0',
				filteredResults: [
					{
						...baseTvResult,
						fileSize: 2 * 1024,
						videoCount: 1,
						medianFileSize: 2 * 1024,
					},
				],
			});

			expect(screen.getByText('2.00 GB')).toBeTruthy();
			expect(screen.queryByText(/GB\/ep/)).toBeNull();
		});
	});

	describe('action row grouping', () => {
		const everywhere = {
			...baseTvResult,
			rdAvailable: false,
			adAvailable: true,
			tbAvailable: true,
			pmAvailable: false,
		};

		const labelsInOrder = (container: HTMLElement) =>
			Array.from(container.querySelectorAll('button')).map((b) =>
				(b.textContent || '').replace(/\s+/g, ' ').trim()
			);

		const indexOfLabel = (labels: string[], needle: string) =>
			labels.findIndex((l) => l.includes(needle));

		it('orders provider buttons RD then AD then TB, ahead of the shared actions', () => {
			const { container } = renderTv({
				rdKey: 'rd-key',
				adKey: 'ad-key',
				torboxKey: 'tb-key',
				player: 'windows/vlc',
				filteredResults: [everywhere],
				sendTbToRd: vi.fn(),
				handleCastAllDebrid: vi.fn(),
				handleCastTorBox: vi.fn(),
			});

			const labels = labelsInOrder(container);
			const rd = indexOfLabel(labels, 'DL with RD');
			const ad = indexOfLabel(labels, 'Instant AD');
			const tb = indexOfLabel(labels, 'Instant TB');
			const tbToRd = indexOfLabel(labels, 'TB \u2192 RD');
			const watch = indexOfLabel(labels, 'Watch');
			const copy = indexOfLabel(labels, 'Copy');

			expect([rd, ad, tb, tbToRd, watch, copy].every((i) => i >= 0)).toBe(true);
			// RD group, then AD group, then TB group
			expect(rd).toBeLessThan(ad);
			expect(ad).toBeLessThan(tb);
			expect(tb).toBeLessThan(watch);
			expect(tbToRd).toBeLessThan(watch);
			// then the service-agnostic tail
			expect(watch).toBeLessThan(copy);
		});

		// Each service's buttons sit in one group that wraps as a unit, so a
		// service never splits across lines; the shared actions follow in the
		// same row instead of under a rule.
		it('groups each service and lets the shared actions follow in the same row', () => {
			const { container } = renderTv({
				rdKey: 'rd-key',
				adKey: 'ad-key',
				torboxKey: 'tb-key',
				player: 'windows/vlc',
				filteredResults: [everywhere],
				sendTbToRd: vi.fn(),
				handleCastAllDebrid: vi.fn(),
				handleCastTorBox: vi.fn(),
			});

			const groups = Array.from(container.querySelectorAll('[data-action-group]'));
			expect(groups.map((g) => g.getAttribute('data-action-group'))).toEqual([
				'rd',
				'ad',
				'tb',
			]);
			expect(groups[0].textContent).toContain('RD');
			expect(groups[1].textContent).toContain('AD');
			expect(groups[2].textContent).toContain('TB');
			for (const g of groups) expect(g).toHaveClass('inline-flex');

			const row = groups[0].parentElement!;
			expect(row).toHaveClass('flex', 'flex-wrap');
			const watch = screen.getByText('Watch').closest('button')!;
			expect(watch.parentElement).toBe(row);
			expect(Array.from(row.children).indexOf(watch)).toBeGreaterThan(
				Array.from(row.children).indexOf(groups[2])
			);
		});

		it('renders a group only for a service that is logged in', () => {
			const { container } = renderTv({
				rdKey: 'rd-key',
				adKey: null,
				torboxKey: 'tb-key',
				player: 'windows/vlc',
				filteredResults: [everywhere],
				sendTbToRd: vi.fn(),
				handleCastTorBox: vi.fn(),
			});

			const groups = Array.from(container.querySelectorAll('[data-action-group]'));
			expect(groups.map((g) => g.getAttribute('data-action-group'))).toEqual(['rd', 'tb']);
		});

		it('renders no service group when no service is logged in', () => {
			const { container } = renderTv({
				rdKey: null,
				adKey: null,
				torboxKey: null,
				premiumizeKey: null,
				player: 'windows/vlc',
				filteredResults: [everywhere],
			});

			expect(container.querySelector('[data-action-group]')).toBeNull();
			expect(screen.getByText('Copy')).toBeTruthy();
		});
	});

	describe('Premiumize watch', () => {
		it('offers no per-row Premiumize check button', () => {
			// Same as the movie grid: the load-time PM probe is the whole check,
			// so a per-row repeat of it is dead weight.
			renderTv({
				rdKey: 'rd-key',
				premiumizeKey: 'pm-key',
				filteredResults: [{ ...baseTvResult, rdAvailable: false, pmAvailable: false }],
			});

			expect(screen.queryByRole('button', { name: /Check PM/i })).toBeNull();
			expect(screen.getByRole('button', { name: /Check RD/i })).toBeTruthy();
		});

		it('hands the Premiumize key to openWatch for a PM-cached result', async () => {
			openWatchSpy.mockClear();
			renderTv({
				rdKey: null,
				premiumizeKey: 'pm-key',
				player: 'windows/vlc',
				filteredResults: [{ ...baseTvResult, rdAvailable: false, pmAvailable: true }],
			});

			await userEvent.click(screen.getByTitle('Watch via Premiumize'));

			await waitFor(() => expect(openWatchSpy).toHaveBeenCalledTimes(1));
			expect(openWatchSpy.mock.calls[0][0]).toMatchObject({
				service: 'pm',
				keys: expect.objectContaining({ premiumizeKey: 'pm-key' }),
			});
		});
	});

	describe('Premiumize cast', () => {
		// Premiumize's `cache/check` is the only availability probe that returns
		// no file listing, so a browser holding only a PM key never learns the
		// episode filenames. Gating the button on a client-side listing is what
		// made Cast (PM) a movies-only button.
		it('offers Cast (PM) for a PM-cached show with no file listing', async () => {
			const handleCastPremiumize = vi.fn().mockResolvedValue(undefined);
			renderTv({
				rdKey: null,
				premiumizeKey: 'pm-key',
				handleCastPremiumize,
				filteredResults: [
					{
						...baseTvResult,
						rdAvailable: false,
						pmAvailable: true,
						files: [],
						rdFiles: undefined,
					},
				],
			});

			await userEvent.click(screen.getByText('Cast (PM)'));

			await waitFor(() => expect(handleCastPremiumize).toHaveBeenCalledTimes(1));
			// The hash is all the server needs - it resolves the episodes itself.
			expect(handleCastPremiumize).toHaveBeenCalledWith('tv-hash');
		});

		it('does not offer Cast (PM) for a show that is not cached in Premiumize', () => {
			renderTv({
				rdKey: null,
				premiumizeKey: 'pm-key',
				handleCastPremiumize: vi.fn(),
				filteredResults: [{ ...baseTvResult, rdAvailable: false, pmAvailable: false }],
			});

			expect(screen.queryByText('Cast (PM)')).toBeNull();
		});
	});
	describe('Offcloud', () => {
		it('adds and removes through the Offcloud handlers', async () => {
			const { props } = renderTv({
				offcloudKey: 'oc-key',
				filteredResults: [{ ...baseTvResult, ocAvailable: true }],
			});

			await userEvent.click(screen.getByRole('button', { name: /Instant OC/i }));
			await waitFor(() => expect(props.addOc).toHaveBeenCalledWith('tv-hash'));
		});

		it('offers RM instead of add once the row is in the Offcloud library', async () => {
			const { props } = renderTv({
				offcloudKey: 'oc-key',
				hashAndProgress: { 'oc:tv-hash': 100 },
			});

			expect(screen.queryByRole('button', { name: /DL with OC/i })).toBeNull();
			await userEvent.click(screen.getByRole('button', { name: /OC \(100%\)/i }));
			await waitFor(() => expect(props.deleteOc).toHaveBeenCalledWith('tv-hash'));
		});

		it('styles the add button with a literal class, never an assembled one', () => {
			renderTv({
				offcloudKey: 'oc-key',
				filteredResults: [{ ...baseTvResult, ocAvailable: true }],
			});

			const button = screen.getByRole('button', { name: /Instant OC/i });
			expect(button.className).toContain('border-green-500');
			expect(button.className).not.toContain('${');
		});

		it('offers no per-row Offcloud check button', () => {
			// Same as the movie grid: the load-time OC probe is the whole check,
			// so a per-row repeat of it is dead weight.
			renderTv({
				rdKey: 'rd-key',
				offcloudKey: 'oc-key',
				filteredResults: [{ ...baseTvResult, rdAvailable: false, ocAvailable: false }],
			});

			expect(screen.queryByRole('button', { name: /Check OC/i })).toBeNull();
			expect(screen.getByRole('button', { name: /Check RD/i })).toBeTruthy();
		});

		it('hands the Offcloud key to openWatch for an OC-cached result', async () => {
			openWatchSpy.mockClear();
			renderTv({
				rdKey: null,
				offcloudKey: 'oc-key',
				player: 'windows/vlc',
				filteredResults: [{ ...baseTvResult, rdAvailable: false, ocAvailable: true }],
			});

			await userEvent.click(screen.getByTitle('Watch via Offcloud'));

			await waitFor(() => expect(openWatchSpy).toHaveBeenCalledTimes(1));
			expect(openWatchSpy.mock.calls[0][0]).toMatchObject({
				service: 'oc',
				keys: expect.objectContaining({ offcloudKey: 'oc-key' }),
			});
		});

		// DMM records Debrid-Link releases and marks them on page load, but "only cached" left
		// them out while the sort put them first: the top row vanished under the filter.
		it('keeps a row cached only on Debrid-Link when "only cached" is on', () => {
			renderTv({
				onlyShowCached: true,
				rdKey: null,
				debridLinkKey: 'dl-key',
				filteredResults: [{ ...baseTvResult, rdAvailable: false, dlAvailable: true }],
			});

			expect(screen.getByText('Sample Show')).toBeTruthy();
		});

		it('keeps an OC-only cached row when "only cached" is on', () => {
			renderTv({
				onlyShowCached: true,
				offcloudKey: 'oc-key',
				filteredResults: [{ ...baseTvResult, rdAvailable: false, ocAvailable: true }],
			});

			expect(screen.getByText('Sample Show')).toBeTruthy();
		});
	});

	describe('Debrid-Link', () => {
		it('offers the add button on a row with no availability flag set anywhere', async () => {
			// Debrid-Link has no cache probe, so its button cannot be gated on one
			// and appears on every row - season packs included, with no file-list
			// gate either (the PM lesson from 2026-08-26).
			const { props } = renderTv({
				debridLinkKey: 'dl-key',
				filteredResults: [{ ...baseTvResult }],
			});

			await userEvent.click(screen.getByRole('button', { name: /Add to DL/i }));
			await waitFor(() => expect(props.addDl).toHaveBeenCalledWith('tv-hash'));
		});

		it('offers Check DL, because the probe mutates like RD and AD do', async () => {
			// Debrid-Link's probe is a bare-hash add, so a hit puts the torrent
			// in the user's library. That is why it is a button and not part of
			// the page sweep: Premiumize's and Offcloud's probes add nothing and
			// can run across every row, this one cannot.
			const { props } = renderTv({
				rdKey: 'rd-key',
				debridLinkKey: 'dl-key',
				filteredResults: [{ ...baseTvResult, rdAvailable: false }],
			});

			await userEvent.click(screen.getByRole('button', { name: /Check DL/i }));
			await waitFor(() =>
				expect(props.checkServiceAvailability).toHaveBeenCalledWith(
					expect.objectContaining({ hash: 'tv-hash' }),
					['DL']
				)
			);
		});

		it('drops the check once the row is known cached, and shows Instant DL', () => {
			renderTv({
				debridLinkKey: 'dl-key',
				filteredResults: [{ ...baseTvResult, dlAvailable: true }],
			});

			expect(screen.queryByRole('button', { name: /Check DL/i })).toBeNull();
			expect(screen.getByRole('button', { name: /Instant DL/i })).toHaveClass(
				'border-green-500'
			);
		});

		it('offers RM instead of add once the row is in the Debrid-Link library', async () => {
			const { props } = renderTv({
				debridLinkKey: 'dl-key',
				hashAndProgress: { 'dl:tv-hash': 100 },
			});

			expect(screen.queryByRole('button', { name: /Add to DL/i })).toBeNull();
			await userEvent.click(screen.getByRole('button', { name: /DL \(100%\)/i }));
			await waitFor(() => expect(props.deleteDl).toHaveBeenCalledWith('tv-hash'));
		});

		it('styles the add button with a literal class, never an assembled one', () => {
			renderTv({
				debridLinkKey: 'dl-key',
				filteredResults: [{ ...baseTvResult }],
			});

			const button = screen.getByRole('button', { name: /Add to DL/i });
			expect(button.className).toContain('border-[#38bdf8]');
			expect(button.className).not.toContain('${');
		});

		it('hands the Debrid-Link credential to openWatch for a row in its library', async () => {
			openWatchSpy.mockClear();
			renderTv({
				rdKey: null,
				debridLinkKey: 'dl-key',
				player: 'windows/vlc',
				hashAndProgress: { 'dl:tv-hash': 100 },
			});

			await userEvent.click(screen.getByTitle('Watch via Debrid-Link'));

			await waitFor(() => expect(openWatchSpy).toHaveBeenCalledTimes(1));
			expect(openWatchSpy.mock.calls[0][0]).toMatchObject({
				service: 'dl',
				keys: expect.objectContaining({ debridLinkKey: 'dl-key' }),
			});
		});

		it('renders nothing at all without a Debrid-Link credential', () => {
			renderTv({
				debridLinkKey: null,
				hashAndProgress: { 'dl:tv-hash': 100 },
			});

			expect(screen.queryByRole('button', { name: /Add to DL/i })).toBeNull();
			expect(screen.queryByRole('button', { name: /DL \(100%\)/i })).toBeNull();
		});
	});
});
