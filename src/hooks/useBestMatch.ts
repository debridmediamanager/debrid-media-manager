import type { SearchResult } from '@/services/mediasearch';
import { BEST_MATCH_SETTING, bestMatchScores, byBestMatch, torrentGroup } from '@/utils/bestMatch';
import { getLocalStorageItemOrDefault } from '@/utils/browserStorage';
import { quickSearch } from '@/utils/quickSearch';
import { hasTrackToken } from '@/utils/subtitleLanguages';
import {
	useCallback,
	useEffect,
	useRef,
	useState,
	type Dispatch,
	type SetStateAction,
} from 'react';

export interface BestMatchToggleState {
	preference: string;
	on: boolean;
	onToggle: () => void;
}

/** The preference saved in Settings, and whether this page follows it. */
export function useBestMatch() {
	const [preference] = useState(() =>
		getLocalStorageItemOrDefault(BEST_MATCH_SETTING, '').trim()
	);
	const [on, setOn] = useState(true);
	return { preference, on, setOn };
}

type Keep = (term: string, rows: SearchResult[]) => SearchResult[];

/**
 * A torrent page's own sort with the best match first in each group. It is the sort itself, not
 * a step after it, so rows move only when the page sorts them: once every availability check is
 * in, not on each answer (#370). `sizeSort` has to be stable.
 *
 * `toggle` is undefined while no preference is saved. `needsTracks` says the preference names
 * audio or subtitle languages, which the page looks up for useBestMatchTracks. `hold` marks
 * a search with checks open and returns its release, called before its own last sort. Searches of
 * one title overlap ("Show More Results"); a new title's `run` drops what the last one left open.
 */
export function useBestMatchSort(
	sizeSort: (results: SearchResult[]) => SearchResult[],
	setResults: Dispatch<SetStateAction<SearchResult[]>>
) {
	const { preference, on, setOn } = useBestMatch();
	const onRef = useRef(true);
	const heldRef = useRef({ run: -1, open: 0 });
	const hold = useCallback((run: number) => {
		if (heldRef.current.run !== run) heldRef.current = { run, open: 0 };
		heldRef.current.open++;
		return () => {
			if (heldRef.current.run === run) heldRef.current.open--;
		};
	}, []);
	const keepRef = useRef<Keep>((term, rows) => quickSearch(term, rows));

	const sort = useCallback(
		(results: SearchResult[]) => {
			const bySize = sizeSort(results);
			if (!preference || !onRef.current) return bySize;
			const scores = bestMatchScores(preference, bySize, keepRef.current);
			return byBestMatch(bySize, scores, torrentGroup);
		},
		[preference, sizeSort]
	);

	const toggle: BestMatchToggleState | undefined = preference
		? {
				preference,
				on,
				onToggle: () => {
					onRef.current = !on;
					setOn(!on);
					setResults((prev) => sort([...prev]));
				},
			}
		: undefined;
	const needsTracks = hasTrackToken(preference, 'audio') || hasTrackToken(preference, 'subs');
	return { sort, toggle, needsTracks, hold, keepRef, heldRef, onRef };
}

/**
 * Scores with the page's own filter, and sorts again when what it knows of the languages changes
 * the order: an answer landing, another episode, a check that found more files. `keep` has to
 * change with those. A sort that moves nothing keeps the same array, which ends the cycle of
 * results giving a new `keep` and that a new sort.
 */
export function useBestMatchTracks(
	{ sort, needsTracks, keepRef, heldRef, onRef }: ReturnType<typeof useBestMatchSort>,
	setResults: Dispatch<SetStateAction<SearchResult[]>>,
	keep: Keep
) {
	keepRef.current = keep;
	useEffect(() => {
		if (!needsTracks || !onRef.current || heldRef.current.open > 0) return;
		setResults((prev) => {
			const next = sort([...prev]);
			return next.every((row, i) => row === prev[i]) ? prev : next;
		});
	}, [needsTracks, keep, sort, setResults, heldRef, onRef]);
}
