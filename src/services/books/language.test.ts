import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { bookLanguageLabel, bookLanguages } from './language';

// Every distinct `Book.language` in production on 2027-01-01, with its number of rows.
const live = readFileSync(
	join(process.cwd(), 'src/test/fixtures/books/book-languages-2027-01-01.tsv'),
	'utf8'
)
	.trimEnd()
	.split('\n')
	.slice(1)
	.map((line) => {
		const [language, books] = line.split('\t');
		return { language, books: Number(books) };
	});

describe('bookLanguages', () => {
	it.each([
		['English', ['English']],
		['english', ['English']],
		['eng', ['English']],
		['Eng.', ['English']],
		['fre', ['French']],
		['ger', ['German']],
		['chi', ['Chinese']],
		['zh-Hant', ['Traditional Chinese']],
		['traditional chinese', ['Traditional Chinese']],
		['bn', ['Bangla']],
		['bengali', ['Bangla']],
		['HBS', ['Serbo-Croatian']],
		['German; German; English; English', ['German', 'English']],
		['Dutch; Flemish', ['Dutch']],
		['Greek; Modern', ['Greek']],
		['eng; und', ['English']],
		['engfre; fre', ['English', 'French']],
		['spaeng; eng', ['Spanish', 'English']],
		['engjap; jap', ['English', 'Japanese']],
		['engund; und', ['English']],
		['eng fre', ['English', 'French']],
		['English & Hebrew', ['English', 'Hebrew']],
		['["Japanese"; "English"]', ['Japanese', 'English']],
		['mul', ['Multiple languages']],
		['Various', ['Multiple languages']],
	])('reads %s', (raw, expected) => {
		expect(bookLanguages(raw)).toEqual(expected);
	});

	it.each(['', 'other', 'und', 'zxx', 'Unknown', 'Scholarly Journals', 'DANIEL DEFOE', '2019'])(
		'names nothing for %j',
		(raw) => {
			expect(bookLanguages(raw)).toEqual([]);
		}
	);

	it('names a language for all but a handful of the live rows that state one', () => {
		const silent = new Set(['', 'other', 'und', 'zxx', 'unknown', 'scholarly journals']);
		const unnamed = live.filter(
			({ language }) =>
				!silent.has(language.toLowerCase()) && bookLanguages(language).length === 0
		);
		expect(live.length).toBeGreaterThan(700);
		expect(unnamed.reduce((sum, { books }) => sum + books, 0)).toBeLessThan(100);
		expect(Math.max(...unnamed.map(({ books }) => books))).toBeLessThan(5);
	});
});

describe('bookLanguageLabel', () => {
	it('keeps a long list short', () => {
		expect(bookLanguageLabel('eng; fre; ger')).toBe('English, French, German');
		expect(bookLanguageLabel('Italian; Spanish; French; English')).toBe('Italian, Spanish +2');
		expect(bookLanguageLabel('other')).toBe('');
	});
});
