import sampleFolder from '@/test/fixtures/premiumizePlay/directdl-sample-folder-2026-12-21.json';
import { describe, expect, it } from 'vitest';
import {
	matchPremiumizeFile,
	premiumizePlaybackUrl,
	premiumizeVideoFiles,
} from './premiumizeCastFiles';

const content = [
	{
		path: 'Big Buck Bunny/poster.jpg',
		size: 310380,
		link: 'https://cdn/poster.jpg',
		stream_link: null,
	},
	{ path: 'Big Buck Bunny/subs.srt', size: 140, link: 'https://cdn/subs.srt', stream_link: null },
	{
		path: 'Big Buck Bunny/Big Buck Bunny.mp4',
		size: 276134947,
		link: 'https://cdn/bbb.mp4',
		stream_link: 'https://cdn/bbb-stream.mp4',
	},
] as any;

describe('premiumizeVideoFiles', () => {
	// directdl's top-level location/filename/filesize mirror content[0], which
	// here is a 310 KB poster rather than the 276 MB video.
	it('keeps only videos and puts the biggest first', () => {
		const files = premiumizeVideoFiles(content);
		expect(files).toHaveLength(1);
		expect(files[0].filename).toBe('Big Buck Bunny.mp4');
	});

	it('treats a missing size as zero rather than breaking the sort', () => {
		const files = premiumizeVideoFiles([
			{ path: 'a.mkv', size: null, link: 'https://cdn/a.mkv', stream_link: null },
			{ path: 'b.mkv', size: 10, link: 'https://cdn/b.mkv', stream_link: null },
		] as any);
		expect(files.map((f) => f.filename)).toEqual(['b.mkv', 'a.mkv']);
	});

	it('drops an entry with no link', () => {
		expect(
			premiumizeVideoFiles([{ path: 'a.mkv', size: 1, link: '', stream_link: null }] as any)
		).toEqual([]);
	});
});

describe('matchPremiumizeFile', () => {
	const files = premiumizeVideoFiles([
		{ path: 'Show/Show.S01E01.mkv', size: 10, link: 'https://cdn/e1', stream_link: null },
		{ path: 'Show/Show.S01E02.mkv', size: 20, link: 'https://cdn/e2', stream_link: null },
	] as any);

	it('matches the stored path', () => {
		expect(matchPremiumizeFile(files, 'Show/Show.S01E01.mkv')?.link).toBe('https://cdn/e1');
	});

	it('falls back to the basename when the parent folder differs', () => {
		expect(matchPremiumizeFile(files, 'Other Folder/Show.S01E01.mkv')?.link).toBe(
			'https://cdn/e1'
		);
	});

	it('takes the biggest file when nothing was stored', () => {
		expect(matchPremiumizeFile(files, null)?.link).toBe('https://cdn/e2');
	});

	it('returns nothing when the file is gone from the release', () => {
		expect(matchPremiumizeFile(files, 'Show.S09E99.mkv')).toBeUndefined();
	});
});

describe('premiumizePlaybackUrl', () => {
	it('prefers the transcoded rendition when Premiumize made one', () => {
		expect(premiumizePlaybackUrl(premiumizeVideoFiles(content)[0])).toBe(
			'https://cdn/bbb-stream.mp4'
		);
	});

	it('falls back to the original, which is always present', () => {
		const [file] = premiumizeVideoFiles([
			{ path: 'a.mkv', size: 1, link: 'https://cdn/a.mkv', stream_link: null },
		] as any);
		expect(premiumizePlaybackUrl(file)).toBe('https://cdn/a.mkv');
	});
});

describe('premiumizeVideoFiles and folders that mention samples', () => {
	// A recorded release keeps its 35 GB feature in "Movie and Sample/". The
	// play answered "no video" for it (2026-12-21).
	it('finds the feature in a recorded "Movie and Sample" folder and leaves the sample out', () => {
		expect(
			premiumizeVideoFiles(sampleFolder.body.content).map((file) => file.filename)
		).toEqual(['Dune Part One.mkv']);
	});

	it('never takes a clip in a sample or trailer folder as the feature', () => {
		const clips = [
			{
				path: 'R/Sample 1/clip.mkv',
				size: 200 * 1024 ** 2,
				link: 'https://cdn/a',
				stream_link: null,
			},
			{
				path: 'R/Official Trailer/teaser.mp4',
				size: 90 * 1024 ** 2,
				link: 'https://cdn/b',
				stream_link: null,
			},
			{ path: 'R/R.iso', size: 40 * 1024 ** 3, link: 'https://cdn/c', stream_link: null },
		];
		expect(premiumizeVideoFiles(clips)).toEqual([]);
	});

	it('prefers what isVideo accepts over the folder fallback', () => {
		const files = [
			{
				path: 'R/Movie and Sample/R.mkv',
				size: 30 * 1024 ** 3,
				link: 'https://cdn/a',
				stream_link: null,
			},
			{ path: 'R/R.mkv', size: 2 * 1024 ** 3, link: 'https://cdn/b', stream_link: null },
		];
		expect(premiumizeVideoFiles(files).map((file) => file.path)).toEqual(['R/R.mkv']);
	});
});
