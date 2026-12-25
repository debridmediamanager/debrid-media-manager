import { SearchResult } from '@/services/mediasearch';
import { UserTorrent } from '@/torrent/userTorrent';
import { matchesReleaseTerm } from '@/utils/releaseTokens';
import { torrentBytes } from '@/utils/results';
import { searchTerm, searchTextOf } from '@/utils/searchTerms';
import { trackVerdict, type SubtitleLanguageMap } from '@/utils/subtitleCoverage';

// "tb:" is the rows TorBox holds, never a name with "tb:" in it: people bulk delete by it
const PROVIDER = /^(?:rd|ad|tb|pm|oc|dl|pt):$/;

/**
 * Library rows whose filename or shown title has every word of `query`, or whose id,
 * hash or provider status is that word. Each word may be a regex; one that is not
 * matches whatever the punctuation, so "grey's anatomy" finds Greys.Anatomy.
 */
export function quickSearchLibrary(
	query: string,
	unfiltered: UserTorrent[],
	titleOf: (torrent: UserTorrent) => string = (t) => t.title
) {
	const whole = query.trim().toLowerCase();
	if (!whole) return unfiltered;
	const words = query
		.trim()
		.split(/\s+/)
		.map((word) => ({ word: word.toLowerCase(), term: searchTerm(word) }));
	const named = words.filter(({ term }) => !term.blank);
	// ("rd: -" still asks for the hyphen: a provider alone would be all of its rows)
	const terms = named.some(({ word }) => !PROVIDER.test(word)) ? named : words;
	const byProvider = words.some(({ word }) => PROVIDER.test(word));

	return unfiltered.filter((t) => {
		const text = searchTextOf(t, t.filename ?? '', titleOf(t) ?? '');
		return (
			terms.every(
				({ word, term }) =>
					t.id.substring(0, 3).toLowerCase() === word ||
					(!PROVIDER.test(word) && term.matches(text)) ||
					t.id.substring(3).toLowerCase() === word ||
					t.hash.toLowerCase() === word ||
					t.serviceStatus?.toLowerCase() === word
			) ||
			// a pasted filename, whose brackets would otherwise read as a pattern
			(!byProvider && text.raw.some((name) => name.toLowerCase().includes(whole)))
		);
	});
}

export function quickSearch(
	query: string,
	unfiltered: SearchResult[],
	subtitles?: SubtitleLanguageMap,
	includePartial = false,
	audio?: SubtitleLanguageMap,
	includeUnknown = false
) {
	// Malware posing as the release is no result, whatever was searched for.
	if (unfiltered.some((t) => t.program?.fake))
		unfiltered = unfiltered.filter((t) => !t.program?.fake);
	if (!query) return unfiltered;
	const words = query.split(/\s+/).map((subquery) => {
		const isExclusion = subquery.startsWith('-');
		const q = (isExclusion ? subquery.substring(1) : subquery).toLowerCase();
		return { subquery, isExclusion, q, term: searchTerm(q) };
	});
	const hasNamedTerm = words.some(({ q, term }) => q && !term.blank);
	const isTrackTerm = (q: string) => q.startsWith('subs:') || q.startsWith('audio:');
	const byTracks = words.some(({ q }) => isTrackTerm(q));
	const hasTracks = (t: SearchResult) => {
		const verdict = trackVerdict(query, t.hash, subtitles, audio);
		return (
			verdict === 'match' ||
			(includePartial && verdict === 'partial') ||
			(includeUnknown && verdict === 'unknown')
		);
	};
	return unfiltered.filter(
		(t) =>
			(!byTracks || hasTracks(t)) &&
			words.every(({ subquery, isExclusion, q, term }) => {
				// Skip if the term is just a hyphen, or other punctuation between words
				if (subquery === '-') return true;
				// `hasTracks` judged these together
				if (isTrackTerm(q)) return true;
				if (term.blank && !isExclusion && hasNamedTerm) return true;

				// Handle video count queries
				if (q.startsWith('videos:')) {
					const value = q.substring(7);
					const count = t.videoCount || 0;

					// videos:N, videos:<N, videos:>N
					const [, sign, number] = /^([<>]?)(\d+)$/.exec(value) ?? [];
					if (!number) return false;
					const wanted = parseInt(number);
					const matches =
						sign === '<'
							? count < wanted
							: sign === '>'
								? count > wanted
								: count === wanted;
					return matches !== isExclusion;
				}

				// res:1080p, size:5-15, quality:remux, codec:x265, hdr:dv
				const named = matchesReleaseTerm(q, t, torrentBytes, isExclusion);
				if (named !== null) return named;

				// Handle debrid availability queries
				// (is:rd, is:ad, is:tb, is:pm, is:oc, is:dl, is:cached, is:uncached)
				if (q.startsWith('is:')) {
					const value = q.substring(3);
					const anyAvailable = !!(
						t.rdAvailable ||
						t.adAvailable ||
						t.tbAvailable ||
						t.pmAvailable ||
						t.ocAvailable ||
						t.dlAvailable
					);

					let available: boolean;
					switch (value) {
						case 'rd':
							available = !!t.rdAvailable;
							break;
						case 'ad':
							available = !!t.adAvailable;
							break;
						case 'tb':
							available = !!t.tbAvailable;
							break;
						case 'pm':
							available = !!t.pmAvailable;
							break;
						case 'oc':
							available = !!t.ocAvailable;
							break;
						case 'dl':
							available = !!t.dlAvailable;
							break;
						case 'cached':
							available = anyAvailable;
							break;
						case 'uncached':
							available = !anyAvailable;
							break;
						default:
							return false;
					}

					return isExclusion ? !available : available;
				}

				// Regular title/hash search. Only what a term asks for is matched loosely:
				// an exclusion hides exactly what it names.
				const text = searchTextOf(t, t.title);
				return isExclusion
					? !(term.exact(text) || t.hash === q)
					: term.matches(text) || t.hash === q;
			})
	);
}
