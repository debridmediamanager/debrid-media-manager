import { cachedSubtitleLanguages, fetchSubtitleLanguages } from '@/utils/subtitleLanguageCache';
import type { SubtitleFile } from '@/utils/subtitleLanguages';
import { useEffect, useMemo, useState } from 'react';

/** How long the result list must stay unchanged before it is asked about: sources land one by one. */
export const SETTLE_MS = 800;

/**
 * The subtitle languages of the releases on a search page, once `enabled`. Asked
 * after the results render and have settled, never as part of the search itself,
 * and only for hashes the cache does not already answer. A hash absent from
 * `files` is unknown.
 */
export function useSubtitleLanguages(hashes: string[], enabled: boolean, remuxMovie?: string) {
	const [files, setFiles] = useState<Map<string, SubtitleFile[]>>(() => new Map());
	const [checking, setChecking] = useState(false);

	// One key per set of hashes, so a re-render with the same results asks nothing.
	const key = useMemo(
		() => [...new Set(hashes.map((h) => h.toLowerCase()))].sort().join(','),
		[hashes]
	);

	useEffect(() => {
		if (!enabled || !key) return;
		const wanted = key.split(',');
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			// Take what the cache holds now. A hash it no longer answers for (expired,
			// or cached as having no snapshot) loses any languages read earlier: it is
			// unknown until it is answered again, so a failed refresh cannot keep it known.
			const { known, missing } = cachedSubtitleLanguages(wanted, { remuxMovie });
			setFiles(known);
			if (!missing.length) return;
			setChecking(true);
			await fetchSubtitleLanguages(
				missing,
				(answers) => {
					if (controller.signal.aborted) return;
					setFiles((prev) => {
						const next = new Map(prev);
						answers.forEach((langs, hash) => {
							if (langs) next.set(hash, langs);
							else next.delete(hash);
						});
						return next;
					});
				},
				{ signal: controller.signal, remuxMovie }
			);
			if (!controller.signal.aborted) setChecking(false);
		}, SETTLE_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
			setChecking(false);
		};
	}, [key, enabled, remuxMovie]);

	return { files, checking };
}
