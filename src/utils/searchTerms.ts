import deburr from 'lodash/deburr';

// Any of these makes a term a deliberate pattern; a dot does not, since names are dotted.
const PATTERN = /[\\^$*+?()[\]{}|]/;
// "[SubsPlease]", "[WEB-DL]" or "[4K]" as a pattern is "any one of these letters", which
// nearly every name has. "[12]", "[a-z0-9_]" and the brackets in "gr[ae]y" are no tags.
const TAG = /^(?:\d+[kK]|(?!\^)(?!(?:.-.)+$)(?!.*(?:a-z|A-Z|0-9))(?=.*\p{L})[^\\]{3,})$/u;
const literalTags = (term: string) =>
	term.replace(/\[([^\][]*)\]/g, (all, inside: string, at: number) =>
		/[\p{L}\p{N}\\^(|]$/u.test(term.slice(0, at)) ||
		/^[\p{L}\p{N}*+?{]/u.test(term.slice(at + all.length)) ||
		!TAG.test(inside)
			? all
			: `\\[${inside.replace(/[$()*+.?^{|}]/g, '\\$&')}\\]`
	);
// "rd:" asks for a provider's rows, not for names with "rd" in them.
const PROVIDER = /^(?:rd|ad|tb|pm|oc|dl|pt):/i;

/** Lowercase words with no accents, apostrophes or punctuation: "Grey’s.Anatomy" is "greys anatomy". */
const plainWords = (text: string) =>
	deburr(text)
		.toLowerCase()
		.replace(/['’‘`´]/g, '')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

/** What a row shows, one entry per name, with its plain words worked out when first needed. */
export class SearchText {
	private words?: string[];

	constructor(readonly raw: string[]) {}

	get plain(): string[] {
		return (this.words ??= this.raw.map(plainWords));
	}
}

const texts = new WeakMap<object, SearchText>();

/** A row's searchable names, kept for as long as they stay the same. */
export function searchTextOf(row: object, ...raw: string[]): SearchText {
	const known = texts.get(row);
	if (known && known.raw.length === raw.length && known.raw.every((r, i) => r === raw[i])) {
		return known;
	}
	const text = new SearchText(raw);
	texts.set(row, text);
	return text;
}

function patternOf(term: string): RegExp | null {
	try {
		return new RegExp(literalTags(term), 'i');
	} catch {
		return null;
	}
}

export interface SearchTerm {
	/** Punctuation alone, as in "law & order": it narrows nothing. */
	blank: boolean;
	/** The term as a pattern (or, where it is not a valid one, as written). */
	exact: (text: SearchText) => boolean;
	/** `exact`, or the same words punctuated differently. */
	matches: (text: SearchText) => boolean;
}

/** Compile one word of a query, once, for a whole list. */
export function searchTerm(term: string): SearchTerm {
	const pattern = patternOf(term);
	const literal = term.toLowerCase();
	const exact = (text: SearchText) =>
		text.raw.some((name) =>
			pattern ? pattern.test(name) : name.toLowerCase().includes(literal)
		);
	if (PATTERN.test(term) || PROVIDER.test(term)) return { blank: false, exact, matches: exact };

	const plain = plainWords(term);
	// Only a term written with punctuation may ignore where the words break, so that
	// "spider-man" finds "Spiderman" while "her" never finds "The.Rest". It starts where a
	// word does, and a short one keeps its breaks: "u.s." is not in "The House" or "Used".
	const joined = plain.replace(/ /g, '');
	const loose =
		plain && plain !== deburr(term).toLowerCase()
			? new RegExp(`(?:^| )${joined.length < 4 ? plain : [...joined].join(' ?')}`, 'u')
			: null;
	return {
		blank: !plain,
		exact,
		matches: (text) =>
			exact(text) ||
			(!!plain &&
				text.plain.some((words) => (loose ? loose.test(words) : words.includes(plain)))),
	};
}
