import untagged from '@/test/fixtures/audioLanguages/untagged-2026-12-25.json';
import { describe, expect, it } from 'vitest';
import { originalLanguage, withOriginalAudio } from './originalAudio';
import { quickSearch } from './quickSearch';
import { audioProbes, subtitleCoverage } from './subtitleCoverage';
import { subtitleFilesOfRelease } from './subtitleLanguages';

const releases = Object.entries(untagged.releases);
const rows = releases.map(([hash, { title }]) => ({
	hash,
	title,
	videoCount: 1,
	files: [],
})) as any[];
const probes = audioProbes(new Map(releases.map(([h, r]) => [h, subtitleFilesOfRelease(r)])));
const [plain, ...dubs] = rows;
const coverage = (original?: string) =>
	subtitleCoverage(rows, withOriginalAudio(rows, probes, original));

const probe = (...audio: { language?: string; title?: string }[]) => ({
	files: {
		a: {
			path: '/Film.2026.1080p.mkv',
			bytes: 1,
			MediaInfo: {
				streams: [
					{ codec_type: 'video' },
					...audio.map((tags) => ({ codec_type: 'audio', tags })),
				],
			},
		},
	},
});
const unlabelled = (...audio: Parameters<typeof probe>) =>
	!!subtitleFilesOfRelease(probe(...audio))[0].audio?.unlabelled;

describe('a lone audio track without a language', () => {
	it('is read as the original language of the title', () => {
		expect(coverage().get(plain.hash)).toMatchObject({ counts: {}, unknown: 1 });
		const known = coverage('eng');
		expect(known.get(plain.hash)).toMatchObject({
			counts: { eng: 1 },
			unknown: 0,
			assumed: true,
		});
		const found = (q: string) => quickSearch(q, rows, undefined, false, known);
		expect(found('audio:en')).toEqual([plain]);
		expect(found('-audio:en')).toEqual([]);
	});

	it('stays unknown when the release name speaks of another language', () => {
		expect(dubs).toHaveLength(2);
		for (const { hash } of dubs)
			expect(coverage('eng').get(hash)).toMatchObject({ counts: {}, unknown: 1 });
	});

	it('is told from a dub, a second track and a track that says its language', () => {
		expect(unlabelled({})).toBe(true);
		expect(unlabelled({ language: 'und', title: 'AAC 5.1' })).toBe(true);
		expect(unlabelled({ title: 'MVO (Jaskier)' })).toBe(false);
		expect(unlabelled({ title: 'Дубляж' })).toBe(false);
		expect(unlabelled({ language: 'eng', title: 'Russian' })).toBe(false);
		expect(unlabelled({}, { language: 'rus' })).toBe(false);
		expect(unlabelled({ language: 'eng' })).toBe(false);
	});
});

it('takes the original language from TMDB, then MDBList', () => {
	expect(originalLanguage({ original_language: 'ko' }, { language: 'en' })).toBe('kor');
	expect(originalLanguage(null, { language: 'en' })).toBe('eng');
	expect(originalLanguage({ original_language: 'cn' }, null)).toBe('chi');
	expect(originalLanguage({ original_language: 'xx' }, null)).toBeUndefined();
	expect(originalLanguage(null, null)).toBeUndefined();
});
