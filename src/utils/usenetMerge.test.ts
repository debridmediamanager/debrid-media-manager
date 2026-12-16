import type { EasynewsResult } from '@/services/easynews';
import type { UsenetResult } from '@/services/nzb2rd';
import oppenheimer from '@/test/fixtures/usenetMerge/oppenheimer-tt15398776.json';
import { describe, expect, it } from 'vitest';
import { mergeReleases, releaseName } from './usenetMerge';

const indexer = oppenheimer.indexer as UsenetResult[];
const easynews = oppenheimer.easynews as EasynewsResult[];
const GB = 1024 ** 3;

const rowsNamed = (rows: ReturnType<typeof mergeReleases>, fragment: string) =>
	rows.filter((r) => r.title.toLowerCase().includes(fragment.toLowerCase()));

describe('mergeReleases on the Oppenheimer Usenet tab (2026-12-16)', () => {
	const rows = mergeReleases(indexer, easynews);

	it('lists the 64 posts both sources carry once, with both sets of buttons', () => {
		expect(rows.filter((r) => r.indexer && r.easynews)).toHaveLength(64);
		expect(rows).toHaveLength(indexer.length + easynews.length - 64);
		// Every source row lands in exactly one table row.
		expect(rows.filter((r) => r.indexer)).toHaveLength(indexer.length);
		expect(rows.filter((r) => r.easynews)).toHaveLength(easynews.length);
		expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
	});

	it('matches names across case, punctuation and a trailing .mkv', () => {
		const pristine = rowsNamed(rows, 'h264-pristine');
		expect(pristine).toHaveLength(1);
		expect(pristine[0].easynews?.title).toBe('oppenheimer.2023.1080p.bluray.h264-pristine');
		expect(pristine[0].title).toBe('Oppenheimer.2023.1080p.BluRay.H264-PRiSTiNE');
		expect(
			releaseName('Oppenheimer 2023 1080P AMZN WEB-DL H265 DDP5.1 [HIN+ENG] ESUB-SHB931.mkv')
		).toBe(releaseName('Oppenheimer 2023 1080P AMZN WEB-DL H265 DDP5.1 [HIN+ENG] ESUB-SHB931'));
	});

	it('keeps a same-named upload of another size apart', () => {
		// 5.48 GB on Easynews against a 17.69 GB indexer post.
		const lihdl = rowsNamed(rows, 'H264-LiHDL');
		expect(lihdl).toHaveLength(2);
		expect(lihdl.every((r) => !(r.indexer && r.easynews))).toBe(true);
		// The indexer's 0.44 GB SHB931 post is a lone .mkv, not Easynews's 4.30 GB file.
		expect(rowsNamed(rows, '1080P AMZN WEB-DL H265 DDP5.1 [HIN+ENG] ESUB-SHB931')).toHaveLength(
			2
		);
	});

	it('pairs one of two same-named Easynews files with the post, the closest in size', () => {
		const jenna = rowsNamed(rows, 'jennaortegaUHD');
		expect(jenna).toHaveLength(2);
		const paired = jenna.find((r) => r.indexer && r.easynews);
		expect(Math.round(paired!.easynews!.size / GB)).toBe(118);
		expect(jenna.find((r) => !r.indexer)?.easynews && true).toBe(true);
	});

	it('shows the indexer size on a paired row', () => {
		const saon = rowsNamed(rows, 'NF.WEB-DL.DDP5.1.HEVC-Saon')[0];
		expect(saon.size).toBe(saon.indexer!.size);
	});
});

describe('mergeReleases', () => {
	it('pairs an Easynews file with the post DMM stored from it, whatever its name', () => {
		const stored: UsenetResult = { id: 'en:abc', title: 'Film.2020.1080p', size: 10 * GB };
		const file: EasynewsResult = {
			path: 'abc.mkv/film 2020 1080p.mkv',
			title: 'film 2020 1080p (repost)',
			size: 3 * GB,
		};
		const rows = mergeReleases([stored], [file]);
		expect(rows).toEqual([expect.objectContaining({ indexer: stored, easynews: file })]);
	});

	it('pairs a post of unknown size by name', () => {
		const posting: UsenetResult = { id: 'ds:1', title: 'Film.2020.1080p', size: 0 };
		const file: EasynewsResult = {
			path: 'h.mkv/Film.2020.1080p.mkv',
			title: 'Film.2020.1080p',
			size: 3 * GB,
		};
		const [row] = mergeReleases([posting], [file]);
		expect(row).toMatchObject({ indexer: posting, easynews: file, size: 3 * GB });
	});
});
