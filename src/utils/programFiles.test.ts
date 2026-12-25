import listings from '@/test/fixtures/programFiles/torbox-listings-2026-12-25.json';
import { describe, expect, it } from 'vitest';
import { findProgram } from './programFiles';

const nameIn = (files: { path: string }[], name: RegExp) => files.some((f) => name.test(f.path));

describe('findProgram', () => {
	it.each(Object.entries(listings.fakes))('calls the reported fake %s a fake', (_, files) => {
		expect(findProgram(files)?.fake).toBe(true);
	});

	it('sees past a decoy video, the case an all-programs check misses', () => {
		const decoyed = Object.values(listings.fakes).filter((f) => nameIn(f, /\.mkv$/));
		expect(decoyed.length).toBeGreaterThanOrEqual(3);
		for (const files of decoyed) expect(findProgram(files)?.name).toMatch(/\.exe$/);
	});

	it('calls no real release a fake', () => {
		for (const files of Object.values(listings.real))
			expect(findProgram(files)?.fake ?? false).toBe(false);
	});

	it('names a script beside a video, and passes over the RARBG marker', () => {
		const all = Object.values(listings.real);
		const scripted = all.find((f) => nameIn(f, /\.vbs$/))!;
		expect(findProgram(scripted)).toEqual({ name: 'Importante Leeme!.vbs', fake: false });
		const rarbg = all.find((f) => nameIn(f, /RARBG_DO_NOT_MIRROR\.exe$/))!;
		expect(findProgram(rarbg)).toBeNull();
	});

	it('leaves tools, encode scripts, big packs and empty listings alone', () => {
		const video = { path: 'Film.2021.1080p.mkv', bytes: 9e9 };
		expect(findProgram([video, { path: 'MD5_Checksum_Utility.exe', bytes: 83456 }])?.fake).toBe(
			false
		);
		expect(findProgram([video, { path: 'x264-1080p.bat', bytes: 200 }])?.fake).toBe(false);
		expect(findProgram([video, { path: 'Play.1080p.lnk', bytes: 900 }])?.fake).toBe(false);
		expect(findProgram([{ path: 'Rockman.EXE 1080p.exe', bytes: 48e9 }])).toBeNull();
		expect(findProgram([])).toBeNull();
	});
});
