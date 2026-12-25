import type { SearchResult } from '@/services/mediasearch';
import { describe, expect, it } from 'vitest';
import { quickSearch } from './quickSearch';
import {
	chosenRelease,
	countedReleaseOptions,
	matchesReleaseTerm,
	RELEASE_OPTIONS,
	withRelease,
	type ReleaseTermKind,
} from './releaseTokens';
import { filterReleases } from './usenetMerge';

const GB = 1024 ** 3;
const held = (kind: ReleaseTermKind, title: string) =>
	RELEASE_OPTIONS[kind]
		.map(({ value }) => value)
		.filter((value) => matchesReleaseTerm(`${kind}:${value}`, { title }, () => 0));

// Names from DMM's search results, read on 2026-12-25.
describe('what a release name states', () => {
	it.each([
		[
			'12 Angry Men 1957 2160p UHD BluRay REMUX DV HDR HEVC AVC FLAC 2 0-PEBBLES104 mkv',
			'remux',
		],
		['The Matrix HD-DVD VC-1 Remux 1080p AC3-PLUS@HDTV CHINA', 'remux'],
		[
			'Dwunastu gniewnych ludzi - 12 Angry Men (1957) [720p] [BDRip.XviD] [Lektor PL]',
			'bluray',
		],
		['12.Angry.Men.1957.BD1080P.X264.AAC.English.CHS-ENG.BDYS', 'bluray'],
		['The.Last.of.Us.S01E09.1080p.WEB.H264-CAKES', 'web-dl'],
		[
			'Severance.S01E04.1080p.ATVP.WEBMux.HEVC.ITA.ENG.DDP5.1.Atmos.x265-BlackBit.mkv',
			'web-dl',
		],
		['[www.BTHDTV.com].The.Last.of.Us.S01.2160p.HMAX.WEB-DL.DDP.5.1.H.265-BlackTV', 'web-dl'],
		['Madame.Web.2024.1080p.BluRay.x264-GRP', 'bluray'],
		['Madame.Web.2024.720p.HDCAM.x264', 'cam'],
		['Madame.Web.720p.HDCAM.x264', 'cam'],
		['Madame.Web.1080p.BluRay.x264', 'bluray'],
		['Severance S01 web ddp6 atmos hevc-d3g', 'web-dl'],
		['Severance.S01E04.WEB-DLRip.1080p.ukr.5.1.HDREZKA.STUDIO.mkv', 'webrip'],
		['Breaking Bad S05E09 HDTV x264-xDVD mkv', 'hdtv'],
		['The.Dark.Knight.2008.DVDRip.XviD-DoNE', 'dvd'],
		['12 Angry Men [1957, США, Психологическая драма, DVD5]', 'dvd'],
		['www.1TamilBlasters.fans - Dune Part Two (2024) [English - HQ CAMRip - x264]', 'cam'],
		['Inception 2010 TS XviD h00ker', 'cam'],
		['The Dark Knight TS XVID - STG', 'cam'],
		['The Dark Knight 2008 DVDScreener English XviD cHeErS', 'cam'],
	])('%s is %s', (title, quality) => {
		expect(held('quality', title)).toEqual([quality]);
	});

	it.each([
		'12.Angry.Men.1957.PL.avi',
		'Inception.2010.1080p.x264.mkv.ts',
		'Cam (2018) 1080p x264',
	])('%s states no quality', (title) => {
		expect(held('quality', title)).toEqual([]);
	});

	it.each([
		[
			'12 Angry Men 1957 2160p UHD BluRay REMUX DV HDR HEVC AVC FLAC 2 0-PEBBLES104 mkv',
			'x265',
		],
		[
			'(12 Angry Men, 1957, Criterion Collection, 1080p, BluRay, AVC1, AC3) - CiNEFiLE.mkv',
			'x264',
		],
		['Dune Part Two 2024 1080p BluRay REMUX AVC TrueHD 7 1 Atmos-UnKn0wn', 'x264'],
		['12 Angry Men 1957 1080p AV1 10Bit DKong.mkv', 'av1'],
		['Inception 2010 Eng DivX byXY avi', 'xvid'],
	])('%s is in %s', (title, codec) => {
		expect(held('codec', title)).toEqual([codec]);
	});

	it.each([
		[
			'12.Angry.Men.1957.2160p.UHD.Blu-ray.DoVi.HDR10.HEVC.DTS-HD.MA.2.0-DiY@HDHome',
			['dv', 'hdr'],
		],
		['12.Angry.Men.1957.BDREMUX.2160p.HDR.DVP8.seleZen.mkv', ['dv', 'hdr']],
		['12 Angry Men 1957 UHD BluRay 2160p FLAC 2 0 DV HEVC REMUX-FraMeSToR mkv', ['dv']],
		['Film.2024.2160p.WEB-DL.DVHDR.H265', ['dv', 'hdr']],
		['Film.2024.2160p.WEB-DL.DoViHDR10.H265', ['dv', 'hdr']],
		['The.Last.Of.Us.S01E01.WEBRip.1080p.rus.Censored.5.1.HDREZKA.STUDIO.mkv', []],
		['PARASITE 2019 1080p HDRip AAC x264-NonDRM', []],
		['The Dark Knight 2008 PAL DVDR', []],
	])('%s has range %s', (title, ranges) => {
		expect(held('hdr', title)).toEqual(ranges);
	});
});

describe('size:', () => {
	const row = (gb: number) =>
		({
			title: `Film ${gb}`,
			fileSize: gb * 1024,
			hash: `${gb}`,
			files: [],
		}) as unknown as SearchResult;
	const torrents = [0, 1, 2, 5, 14.9, 15, 40, 90].map(row);
	const posts = [0, 1, 2, 5, 14.9, 15, 40, 90].map((gb) => ({
		title: `Film ${gb}`,
		size: gb * GB,
	}));

	it.each([
		['size:<2', [1]],
		['size:2-5', [2]],
		['size:5-15', [5, 14.9]],
		['size:15-40', [15]],
		['size:>40', [40, 90]],
		['size:5', [1, 2]],
		['size:500mb-3000mb', [1, 2]],
		['size:500-3000mb', [1, 2]],
		['size:<1500mb', [1]],
		['size:1.5-2.5gb', [2]],
		['-size:>5', [0, 1, 2]],
		['size:', []],
		['size:<', []],
	])('%s keeps the same rows in the torrent and Usenet tabs', (query, sizes) => {
		const titles = sizes.map((gb) => `Film ${gb}`);
		expect(quickSearch(query, torrents).map((r) => r.title)).toEqual(titles);
		expect(filterReleases(query, posts).map((r) => r.title)).toEqual(titles);
	});

	it('counts for each option what choosing it leaves', () => {
		for (const { value, count } of countedReleaseOptions('size', posts, (r) => r.size)) {
			expect(filterReleases(`size:${value}`, posts)).toHaveLength(count);
		}
	});

	it('puts every known size in exactly one option', () => {
		const counted = countedReleaseOptions('size', posts, (r) => r.size);
		expect(counted.reduce((sum, { count }) => sum + count, 0)).toBe(posts.length - 1);
	});

	it('reads the total its card shows, not a smaller scraped size', () => {
		const pack = { ...row(1), biggestFileSize: 20 * 1024 };
		expect(quickSearch('size:15-40', [pack])).toEqual([pack]);
	});
});

describe('named terms in both tabs', () => {
	const title = 'Dune.Part.Two.2024.2160p.WEB-DL.DV.HDR.x265-GRP';
	const torrent = { title, fileSize: 1, hash: 'a', files: [] } as unknown as SearchResult;
	it.each([
		['quality:web-dl codec:x265 hdr:dv res:2160p', true],
		['quality:web codec:hevc hdr:dovi', true],
		['QUALITY:WEB-DL', true],
		['-quality:web-dl', false],
		['-codec:x264', true],
		['codec:av1', false],
		['quality:', false],
	])('%s', (query, kept) => {
		expect(quickSearch(query, [torrent])).toHaveLength(kept ? 1 : 0);
		expect(filterReleases(query, [{ title, size: 1 }])).toHaveLength(kept ? 1 : 0);
	});
});

describe('the choice in a query', () => {
	it('is read, replaced and cleared without touching other terms', () => {
		expect(chosenRelease('dune size:5-15', 'size')).toBe('5-15');
		expect(chosenRelease('codec:hevc', 'codec')).toBe('x265');
		expect(chosenRelease('size:', 'size')).toBe('?');
		expect(chosenRelease('-codec:x264 dune', 'codec')).toBe('');
		expect(withRelease('dune size:<2 res:1080p', 'size', '5-15')).toBe(
			'dune res:1080p size:5-15'
		);
		expect(withRelease('-codec:x264 -codec:av1', 'codec', 'x264')).toBe(
			'-codec:av1 codec:x264'
		);
		expect(withRelease('dune hdr:dv', 'hdr', '')).toBe('dune');
	});
});
