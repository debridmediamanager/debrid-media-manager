import type { SearchResult } from '@/services/mediasearch';
import { normalizeLanguage, type SubtitleFile } from './subtitleLanguages';

/** The language a title was made in, from the metadata a page already loads. */
export function originalLanguage(tmdb: any, mdblist: any): string | undefined {
	const code = tmdb?.original_language ?? mdblist?.language;
	if (typeof code !== 'string') return undefined;
	// TMDB's own code for Cantonese
	return normalizeLanguage(code === 'cn' ? 'zh' : code) ?? undefined;
}

/**
 * A release name that speaks of a dub or of a language. Of 1,135 releases with one
 * untagged audio track on 482 film pages (2026-12-25), 37 did, and those are the ones
 * whose sound may not be the original.
 */
const NAMES_A_LANGUAGE =
	/(?<![a-z])(?:rus|russian|ita|italian|ger|german|french|truefrench|vff|vfq|vf|hindi|tamil|telugu|malayalam|kannada|bengali|spa|spanish|esp|lat|latino?|castellano|(?:of)?dub(?:bed)?|dublado|doblad[oa]|dual|multi|pol|polish|pl|ukr|ukrainian|tur|turkish|por|portuguese|korean|kor|japanese|jpn|chinese|chi|mandarin|hun|cze)(?![a-z])|[\u0400-\u04ff]|[国國粤粵][语語]|配音/i;

/**
 * Reads a lone audio track without a language as the title's original language, which
 * it nearly always is: small encodes drop the tag. Leaves the rest as they are.
 */
export function withOriginalAudio(
	results: SearchResult[],
	probes: ReadonlyMap<string, SubtitleFile[]>,
	original: string | undefined
): ReadonlyMap<string, SubtitleFile[]> {
	if (!original) return probes;
	const map = new Map(probes);
	for (const { hash: raw, title } of results) {
		const hash = raw.toLowerCase();
		const files = probes.get(hash);
		if (!files?.some((f) => f.unlabelled) || NAMES_A_LANGUAGE.test(title)) continue;
		map.set(
			hash,
			files.map((f) =>
				f.unlabelled && !NAMES_A_LANGUAGE.test(f.name)
					? { ...f, languages: [original], untagged: false, assumed: true }
					: f
			)
		);
	}
	return map;
}
