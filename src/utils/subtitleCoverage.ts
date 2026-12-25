import type { SearchResult } from '@/services/mediasearch';
import { isAvailable } from './results';
import { isVideo } from './selectable';
import {
	hasTrackToken,
	normalizeLanguage,
	subtitleQueryCode,
	type SubtitleFile,
	type TrackKind,
} from './subtitleLanguages';
import type { TvEpisodeFilter, TvEpisodeMatch } from './tvEpisodes';

export interface SubtitleScope {
	read: (name: string) => TvEpisodeMatch;
	filter: TvEpisodeFilter | null;
	seasonSize: number;
}

export interface SubtitleCoverage {
	unit: 'episode' | 'video';
	total: number;
	unknown: number;
	counts: Record<string, number>;
	unspecified?: Set<string>;
	remux?: boolean;
	/** Some of it is the title's original language, not a tag. */
	assumed?: boolean;
}

export type SubtitleLanguageMap = ReadonlyMap<string, SubtitleCoverage>;

function countTracks(
	files: SubtitleFile[],
	total: number,
	unit: SubtitleCoverage['unit']
): SubtitleCoverage {
	const counts: Record<string, number> = {};
	const unspecified = new Set<string>();
	let unknown = total - files.length;
	for (const file of files) {
		if (file.untagged) unknown++;
		for (const code of file.languages) {
			counts[code] = (counts[code] ?? 0) + 1;
			const variants = file.variants?.[code];
			if (!variants?.length || variants.includes(null)) unspecified.add(code);
			for (const variant of variants ?? []) {
				if (variant) counts[variant] = (counts[variant] ?? 0) + 1;
			}
		}
	}
	return {
		unit,
		total,
		unknown,
		counts,
		unspecified,
		remux: files.some((f) => f.source === 'remuxdb'),
		...(files.some((f) => f.assumed) ? { assumed: true } : {}),
	};
}

function movieCoverage(result: SearchResult, files: SubtitleFile[]) {
	// Ignore short introductions and extras, as zurg does. A listed video
	// without a probe can still be the feature, so leave a gap for it.
	const longest = files.reduce((max, f) => Math.max(max, f.seconds), 0);
	const main = files.filter((f) => !f.seconds || f.seconds >= longest / 5);
	const missing = Math.max(0, (result.videoCount || 0) - files.length);
	return countTracks(main, main.length + missing, 'video');
}

function tvCoverage(result: SearchResult, files: SubtitleFile[], scope: SubtitleScope) {
	const { read, filter, seasonSize } = scope;
	const release = read(result.title);
	const requested = typeof filter === 'number' ? filter : null;
	const byEpisode = new Map<number, SubtitleFile>();
	const listed = new Set<number>();
	// A sponsor's probe may have no name. Only borrow an episode from a
	// listing of the same hash when the byte size identifies just one file.
	const names = new Map<number, string | null>();
	for (const f of result.files ?? []) {
		if (f.marker || !isVideo({ path: f.filename })) continue;
		const name = f.filename.split(/[\\/]/).pop() ?? '';
		names.set(f.filesize, names.has(f.filesize) ? null : name);
		const match = read(name);
		if (match.kind === 'episodes') for (const ep of match.episodes) listed.add(ep);
	}
	for (const file of files) {
		let match = read(file.name || names.get(file.bytes) || '');
		// A single named release may contain an unnumbered video. A pack
		// with one probe gives no such evidence.
		if (
			!file.name &&
			!names.get(file.bytes) &&
			match.kind === 'other' &&
			files.length === 1 &&
			result.videoCount === 1 &&
			release.kind === 'episodes'
		)
			match = release;
		if (match.kind !== 'episodes') continue;
		for (const ep of match.episodes) {
			// Like casting, take the biggest copy, never union different encodes.
			if (!byEpisode.has(ep) || byEpisode.get(ep)!.bytes < file.bytes)
				byEpisode.set(ep, file);
		}
	}
	if (requested !== null) {
		const file = byEpisode.get(requested);
		return file ? countTracks([file], 1, 'episode') : undefined;
	}
	if (!byEpisode.size) return undefined;
	const wanted = new Set(listed);
	if (release.kind === 'episodes') for (const ep of release.episodes) wanted.add(ep);
	for (const ep of byEpisode.keys()) wanted.add(ep);
	const pack =
		release.kind === 'pack' ||
		(release.kind === 'other' &&
			(wanted.size > 1 || result.videoCount > 1 || files.length > 1));
	// The season page's display fallback (13) is not evidence of a season's length.
	// Neither one probe nor a multi-season file count proves the length
	// of this season. Wait for season metadata on such a pack.
	if (pack && !seasonSize) return undefined;
	const total = pack ? Math.max(wanted.size, seasonSize) : wanted.size;
	return countTracks([...byEpisode.values()], total, 'episode');
}

/** Cache probes by hash, but always calculate coverage for the current page. */
export function subtitleCoverage(
	results: SearchResult[],
	probes: ReadonlyMap<string, SubtitleFile[]>,
	scope?: SubtitleScope | null
): SubtitleLanguageMap {
	const map = new Map<string, SubtitleCoverage>();
	if (scope === null || !probes.size) return map;
	for (const result of results) {
		const hash = result.hash.toLowerCase();
		const files = probes.get(hash);
		if (!files?.length) continue;
		const coverage = scope ? tvCoverage(result, files, scope) : movieCoverage(result, files);
		if (coverage) map.set(hash, coverage);
	}
	return map;
}

/** The coverage of these results alone, e.g. those an episode filter leaves. */
export const coverageOf = (results: SearchResult[], coverage: SubtitleLanguageMap) =>
	new Map(
		results.flatMap((r) => {
			const hash = r.hash.toLowerCase();
			const own = coverage.get(hash);
			return own ? [[hash, own] as const] : [];
		})
	);

/** Results asked about when only the audio flags want them: one request's worth. */
const FLAGGED_RESULTS = 100;

/** The hashes to ask for probes of: all of them, or the first cached ones. */
export const probeHashes = (results: SearchResult[], all: boolean) =>
	(all ? results : results.filter(isAvailable).slice(0, FLAGGED_RESULTS)).map((r) => r.hash);

/** The same probes read for their audio tracks, for `subtitleCoverage`. */
export function audioProbes(probes: ReadonlyMap<string, SubtitleFile[]>) {
	const map = new Map<string, SubtitleFile[]>();
	for (const [hash, files] of probes) {
		const audio = files.flatMap(({ name, bytes, seconds, source, audio }) =>
			audio ? [{ name, bytes, seconds, source, ...audio }] : []
		);
		if (audio.length) map.set(hash, audio);
	}
	return map;
}

export function subtitleVerdict(
	query: string,
	coverage?: SubtitleCoverage,
	kind: TrackKind = 'subs'
) {
	let partial = false,
		unknown = false;
	for (const term of query.toLowerCase().split(/\s+/)) {
		if (!hasTrackToken(term, kind)) continue;
		const tag = term.slice(term.indexOf(':') + 1);
		const language = normalizeLanguage(tag);
		if (!language) return 'no';
		if (!coverage) {
			unknown = true;
			continue;
		}
		const code = subtitleQueryCode(language, tag);
		const count = code ? (coverage.counts[code] ?? 0) : 0;
		const uncertain =
			coverage.unknown ||
			(code !== language &&
				(coverage.unspecified?.has(language) || (!code && coverage.counts[language])));
		if (term.startsWith('-')) {
			if (count) return 'no';
			if (uncertain) unknown = true;
		} else if (!count) {
			if (!uncertain) return 'no';
			unknown = true;
		} else if (count < coverage.total) partial = true;
	}
	return unknown ? 'unknown' : partial ? 'partial' : 'match';
}

/** One verdict for all of a query's `subs:` and `audio:` terms: a release fails when any of them does. */
export function trackVerdict(
	query: string,
	hash: string,
	subtitles?: SubtitleLanguageMap,
	audio?: SubtitleLanguageMap
) {
	const verdicts = [
		subtitleVerdict(query, subtitles?.get(hash.toLowerCase()), 'subs'),
		subtitleVerdict(query, audio?.get(hash.toLowerCase()), 'audio'),
	];
	return (['no', 'unknown', 'partial'] as const).find((v) => verdicts.includes(v)) ?? 'match';
}

export function subtitleStats(
	query: string,
	results: SearchResult[],
	subtitles: SubtitleLanguageMap,
	audio?: SubtitleLanguageMap
) {
	let partial = 0,
		unknown = 0;
	for (const result of results) {
		const status = trackVerdict(query, result.hash, subtitles, audio);
		if (status === 'partial') partial++;
		if (status === 'unknown') unknown++;
	}
	return { partial, unknown };
}
