import type { SubtitleLanguageMap } from './subtitleCoverage';
import {
	normalizeLanguage,
	subtitleQueryCode,
	TWO_LETTER_TO_BIBLIOGRAPHIC,
	type TrackKind,
} from './subtitleLanguages';

export interface LanguageOption {
	/** What follows `audio:` or `subs:`, e.g. `en` or `es-419`. */
	tag: string;
	label: string;
}

const WITHDRAWN = new Set(['in', 'iw', 'ji']);
const TWO_LETTER = new Map(
	Object.entries(TWO_LETTER_TO_BIBLIOGRAPHIC)
		.filter(([two]) => two.length === 2 && !WITHDRAWN.has(two))
		.map(([two, code]) => [code, two])
);

const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
function nameOf(tag: string) {
	try {
		return names.of(tag);
	} catch {
		return undefined;
	}
}

/** The languages found in any of the probed results, by name. */
export function languageOptions(coverage: SubtitleLanguageMap): LanguageOption[] {
	const codes = new Set<string>();
	for (const { counts } of coverage.values()) for (const code in counts) codes.add(code);
	return [...codes]
		.flatMap((code) => {
			// Regional codes (`es-419`) are two-letter already, the rest are ISO 639-2/B.
			const tag = TWO_LETTER.get(code) ?? code;
			const label = nameOf(tag);
			return label ? [{ tag: tag.toLowerCase(), label }] : [];
		})
		.sort((a, b) => a.label.localeCompare(b.label));
}

const sameLanguage = (a: string, b: string) => {
	const [x, y] = [a, b].map((tag) => {
		const language = normalizeLanguage(tag);
		return language && (subtitleQueryCode(language, tag) ?? tag.toLowerCase());
	});
	return !!x && x === y;
};

const tagsOf = (query: string, prefix: string) =>
	query
		.split(/\s+/)
		.filter((term) => term.toLowerCase().startsWith(prefix))
		.map((term) => term.slice(prefix.length));

/**
 * The languages a query asks for, as the option that says the same (`audio:eng` is `en`) or
 * as typed; '' for none. Exclusions (`-audio:ru`) are not a choice and stay out.
 */
export function chosenLanguage(query: string, kind: TrackKind, options: LanguageOption[]): string {
	const tags = tagsOf(query, `${kind}:`);
	const option = tags.length === 1 && options.find(({ tag }) => sameLanguage(tag, tags[0]));
	// A term still being typed (`audio:`) already filters, so it can be cleared too.
	return option ? option.tag : tags.join(' ') || (tags.length ? '?' : '');
}

/** Ask for one language of this kind, or for none with ''. Exclusions of others are kept. */
export function withLanguage(query: string, kind: TrackKind, tag: string): string {
	const rest = query.split(/\s+/).filter((term) => {
		const lower = term.toLowerCase();
		if (!term || lower.startsWith(`${kind}:`)) return false;
		return !(
			tag &&
			lower.startsWith(`-${kind}:`) &&
			sameLanguage(term.slice(kind.length + 2), tag)
		);
	});
	return (tag ? [...rest, `${kind}:${tag}`] : rest).join(' ');
}
