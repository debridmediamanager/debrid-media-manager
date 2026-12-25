import snapshots from '@/test/fixtures/audioLanguages/snapshots-2026-12-25.json';
import listings from '@/test/fixtures/programFiles/torbox-listings-2026-12-25.json';
import { describe, expect, it } from 'vitest';
import { quickSearch } from './quickSearch';
import { audioProbes, probeHashes, subtitleCoverage, subtitleStats } from './subtitleCoverage';
import { subtitleFilesOfRelease } from './subtitleLanguages';

const unknownHash = 'f'.repeat(40);
const results = [
	...Object.entries(snapshots.releases).map(([hash, { title }]) => ({ hash, title })),
	{ hash: unknownHash, title: 'Never scanned' },
].map((r) => ({ ...r, videoCount: 1, files: [] })) as any[];
const probes = new Map(
	Object.entries(snapshots.releases).map(([hash, r]) => [hash, subtitleFilesOfRelease(r)])
);
const audio = subtitleCoverage(results, audioProbes(probes));
const languagesOf = (hash: string) => Object.keys(audio.get(hash)?.counts ?? {});
const search = (query: string, includeUnknown = false) =>
	quickSearch(query, results, undefined, false, audio, includeUnknown).map((r) => r.hash);
const holding = (code: string) =>
	Object.keys(snapshots.releases).filter((h) => languagesOf(h).includes(code));

describe('audio languages of search results', () => {
	it('reads the audio tracks of stored probes', () => {
		expect(holding('eng').length).toBeGreaterThan(0);
		expect(holding('rus').some((h) => !holding('eng').includes(h))).toBe(true);
	});

	it('filters by audio: and leaves a release nobody scanned out unless asked', () => {
		expect(search('audio:en')).toEqual(holding('eng'));
		expect(search('audio:en', true)).toEqual([...holding('eng'), unknownHash]);
		expect(search('-audio:ru')).toEqual(
			Object.keys(snapshots.releases).filter((h) => !holding('rus').includes(h))
		);
		expect(subtitleStats('audio:en', results, new Map(), audio).unknown).toBe(1);
	});

	it('counts subs: and audio: together, exactly as the search answers', () => {
		const cover = (counts: Record<string, number>, unknown = 0) => ({
			unit: 'episode' as const,
			total: 10,
			unknown,
			counts,
		});
		const rows = ['a', 'b', 'c'].map((hash) => ({ hash, title: hash, files: [] })) as any[];
		const subs = new Map([['b', cover({ spa: 10 })]]);
		// a: some English, French not known; b and c: nobody scanned the audio
		const sound = new Map([['a', cover({ eng: 5 }, 5)]]);
		for (const query of ['audio:en audio:fr', 'audio:en subs:es', 'audio:en', '-audio:en']) {
			const { partial, unknown } = subtitleStats(query, rows, subs, sound);
			const shown = (p: boolean, u: boolean) =>
				quickSearch(query, rows, subs, p, sound, u).length;
			expect(shown(true, false) - shown(false, false)).toBe(partial);
			expect(shown(false, true) - shown(false, false)).toBe(unknown);
		}
		expect(subtitleStats('audio:en subs:es', rows, subs, sound).unknown).toBeGreaterThan(0);
	});

	it('does not count commentary or audio description', () => {
		const track = (language: string, title: string, disposition = {}) => ({
			codec_type: 'audio',
			tags: { language, title },
			disposition,
		});
		const [file] = subtitleFilesOfRelease({
			files: {
				a: {
					path: '/a.mkv',
					bytes: 1,
					MediaInfo: {
						streams: [
							{ codec_type: 'video' },
							track('rus', 'Dub'),
							track('eng', "Director's Commentary"),
							track('eng', '', { visual_impaired: 1 }),
						],
					},
				},
			},
		});
		expect(file.audio).toEqual({ languages: ['rus'], untagged: false });
	});

	it('asks about cached results only, unless every result is wanted', () => {
		const rows = results.map((r, i) => ({ ...r, pmAvailable: i === 1 }));
		expect(probeHashes(rows, false)).toEqual([rows[1].hash]);
		expect(probeHashes(rows, true)).toHaveLength(rows.length);
	});
});

it('drops malware from the results whatever is searched for', () => {
	const fake = {
		...results[0],
		hash: Object.keys(listings.fakes)[0],
		program: { name: 'x.exe', fake: true },
	};
	const mixed = { ...results[0], program: { name: 'Importante Leeme!.vbs', fake: false } };
	expect(quickSearch('', [fake, mixed])).toEqual([mixed]);
	expect(quickSearch('dune', [fake])).toEqual([]);
	expect(quickSearch('', results)).toBe(results);
});
