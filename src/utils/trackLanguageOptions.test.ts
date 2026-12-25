import snapshots from '@/test/fixtures/audioLanguages/snapshots-2026-12-25.json';
import { describe, expect, it } from 'vitest';
import { quickSearch } from './quickSearch';
import { audioProbes, coverageOf, subtitleCoverage } from './subtitleCoverage';
import { subtitleFilesOfRelease } from './subtitleLanguages';
import { chosenLanguage, languageOptions, withLanguage } from './trackLanguageOptions';

const results = Object.entries(snapshots.releases).map(([hash, { title }]) => ({
	hash,
	title,
	videoCount: 1,
	files: [],
})) as any[];
const probes = new Map(
	Object.entries(snapshots.releases).map(([hash, r]) => [hash, subtitleFilesOfRelease(r)])
);
const audio = subtitleCoverage(results, audioProbes(probes));
const subs = subtitleCoverage(results, probes);

const covering = (...codes: string[]) =>
	new Map([
		[
			'a',
			{
				unit: 'video' as const,
				total: 1,
				unknown: 0,
				counts: Object.fromEntries(codes.map((code) => [code, 1])),
			},
		],
	]);

describe('languageOptions', () => {
	it('offers only languages that find something in real probes', () => {
		for (const [kind, coverage] of [
			['audio', audio],
			['subs', subs],
		] as const) {
			const options = languageOptions(coverage);
			expect(options.length).toBeGreaterThan(1);
			for (const { tag } of options) {
				const found = quickSearch(`${kind}:${tag}`, results, subs, true, audio);
				expect(found.length, `${kind}:${tag}`).toBeGreaterThan(0);
			}
		}
	});

	it('names languages and regions in order, and skips codes that name none', () => {
		expect(
			languageOptions(covering('spa', 'es-419', 'ger', 'eng', 'heb', 'ind', 'qqq'))
		).toEqual([
			{ tag: 'en', label: 'English' },
			{ tag: 'de', label: 'German' },
			{ tag: 'he', label: 'Hebrew' },
			{ tag: 'id', label: 'Indonesian' },
			{ tag: 'es-419', label: 'Latin American Spanish' },
			{ tag: 'es', label: 'Spanish' },
		]);
	});

	it('leaves out the languages of rows another filter hides', () => {
		const known = new Map([...covering('eng'), ['b', covering('ger').get('a')!]]);
		const shown = coverageOf([{ hash: 'A' }] as any[], known);
		expect(languageOptions(shown).map(({ tag }) => tag)).toEqual(['en']);
	});

	it('has nothing to offer before a probe is known', () => {
		expect(languageOptions(new Map())).toEqual([]);
	});
});

describe('choosing a language', () => {
	const options = languageOptions(covering('eng', 'ger', 'spa', 'es-419'));

	it('reads the choice back from however it was typed', () => {
		expect(chosenLanguage('remux audio:eng', 'audio', options)).toBe('en');
		expect(chosenLanguage('audio:deu', 'audio', options)).toBe('de');
		expect(chosenLanguage('subs:es-419', 'subs', options)).toBe('es-419');
		expect(chosenLanguage('subs:es', 'subs', options)).toBe('es');
		expect(chosenLanguage('subs:en -audio:de', 'audio', options)).toBe('');
	});

	it('shows a choice that is not on the list as typed', () => {
		expect(chosenLanguage('audio:fr', 'audio', options)).toBe('fr');
		expect(chosenLanguage('audio:en audio:de', 'audio', options)).toBe('en de');
		expect(chosenLanguage('audio:', 'audio', options)).toBe('?');
		expect(withLanguage('remux audio:', 'audio', '')).toBe('remux');
	});

	it('swaps and clears the one language, and keeps the rest of the query', () => {
		expect(withLanguage('remux audio:en subs:es is:rd', 'audio', 'de')).toBe(
			'remux subs:es is:rd audio:de'
		);
		expect(withLanguage('remux audio:en audio:de', 'audio', '')).toBe('remux');
		expect(withLanguage('-audio:ru', 'audio', 'en')).toBe('-audio:ru audio:en');
		expect(withLanguage('-audio:rus', 'audio', 'ru')).toBe('audio:ru');
	});
});
