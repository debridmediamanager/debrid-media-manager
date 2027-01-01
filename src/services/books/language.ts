// The catalog's language is whatever each source wrote: "English", "english", "eng",
// "eng; fre", "engfre; fre", "zh-Hant", "other", or an author's name by mistake. Show a
// name only for what is clearly a language. Server only: Chromium's Intl.DisplayNames knows
// fewer languages than Node's, and the table below is undefined there.

const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

function codeName(code: string): string | undefined {
	try {
		return names.of(code);
	} catch {
		return undefined;
	}
}

/** Languages the sources spell out, by code, so a name and its code read the same. */
const SPELLED_OUT = (
	'af am ar az ba be bg bn bo br bs ca cs cy da de dv el en eo es et eu fa fi fil fr ga gd gl gu he hi hr hu ' +
	'hy ia id is it ja jv ka kk km kn ko ku ky la lt lv mi mk ml mn mr ms my nb ne nl no om or pa pl ps pt ro ru ' +
	'sa sat si sk sl so sq sr sv sw ta te tg th tk tl tr tt ug uk ur uz vi yi yo zh zh-hant zu'
).split(' ');

const MULTIPLE = 'Multiple languages';

const NAMES = new Map<string, string>([
	...SPELLED_OUT.map((code) => [codeName(code)!.toLowerCase(), codeName(code)!] as const),
	['bengali', codeName('bn')!],
	['castilian', codeName('es')!],
	['chroatian', codeName('hr')!],
	['flemish', codeName('nl')!],
	['gaelic', 'Gaelic'],
	['malaysian', codeName('ms')!],
	['maori', codeName('mi')!],
	['moldavian', codeName('ro')!],
	['moldovan', codeName('ro')!],
	['norwedgian', codeName('no')!],
	['oriya', codeName('or')!],
	['sichuan_yi', codeName('ii')!],
	['sinhalese', codeName('si')!],
	['slovene', codeName('sl')!],
	['tagalog', codeName('fil')!],
	// Codes that Intl does not know, or names as something else.
	['esp', codeName('es')!],
	['hbs', 'Serbo-Croatian'],
	['jap', codeName('ja')!],
	['multiple', MULTIPLE],
	['multiple languages', MULTIPLE],
	['various', MULTIPLE],
]);

// "No language": what Intl would otherwise put a name to.
const NONE = new Set(['und', 'zxx', 'mis']);

function nameOf(word: string): string[] {
	const name = NAMES.get(word);
	if (name) return [name];
	if (NONE.has(word)) return [];
	if (/^[a-z]{2,3}(-[a-z]{4})?$/.test(word)) return [codeName(word) ?? []].flat();
	// Internet Archive runs two codes together: "engfre; fre", "eng fre", "engund; und".
	const pair = word.match(/^(eng) ?([a-z]{3})$|^([a-z]{3}) ?(eng)$/);
	return pair ? pair.slice(1).filter(Boolean).flatMap(nameOf) : [];
}

/** The languages a catalog value names, each once, in its order; empty when it names none. */
export function bookLanguages(raw: string): string[] {
	const words = raw
		.toLowerCase()
		.split(/[;,/&]/)
		.map((word) => word.replace(/^[^a-z]+|[^a-z]+$/g, ''));
	return [...new Set(words.flatMap(nameOf))];
}

/** What a book's card says about its language. */
export function bookLanguageLabel(raw: string): string {
	const found = bookLanguages(raw);
	if (found.length > 3) return `${found.slice(0, 2).join(', ')} +${found.length - 2}`;
	return found.join(', ');
}
