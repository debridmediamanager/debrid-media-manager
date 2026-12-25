import {
	normalizeLanguage,
	subtitleFilesOfRelease,
	subtitleQueryCode,
	type SubtitleFile,
} from '@/utils/subtitleLanguages';

// The subtitle languages of search results, asked of /api/library/mediainfo (the
// stored probes a DMM page may read without a provider login) for the hashes on
// the page once its results have rendered, and kept in localStorage by hash so a
// release is asked about once. A hash with no stored probe is kept too, for less
// time: zurg may probe it any day, while a stored probe of a release only gains files.

/** Hashes per request; the route's own ceiling. */
export const MEDIAINFO_BATCH = 100;
const ROUTE = '/api/library/mediainfo';
/** Refusals per batch before it is given up; the route allows ten calls a minute. */
const MAX_REFUSALS = 3;

export const HIT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MISS_TTL_MS = 12 * 60 * 60 * 1000;
/** Entries kept; past it the soonest to expire are dropped first. */
export const MAX_ENTRIES = 5000;
// A few large series can fill localStorage long before the hash limit.
const MAX_CACHE_CHARS = 1_000_000;
export const STORAGE_KEY = 'dmm:subtitleFiles:v5';

/** languages (null when the hash has no stored probe) and when the entry expires. */
type Entry = [SubtitleFile[] | null, number];
type Store = Record<string, Entry>;

// A cached local miss must not hide an opted-in result, and external
// results must never appear on TV pages or after opting out.
function cacheKey(hash: string, deps: CacheDeps) {
	return deps.remuxMovie ? deps.remuxMovie + ':' + hash : hash;
}

export interface CacheDeps {
	remuxMovie?: string;
	storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
	now?: () => number;
}

function storageOf(deps: CacheDeps) {
	if (deps.storage !== undefined) return deps.storage;
	try {
		return typeof window === 'undefined' ? null : window.localStorage;
	} catch {
		return null;
	}
}

function validVariants(value: unknown) {
	if (value === undefined) return true;
	return (
		!!value &&
		typeof value === 'object' &&
		!Array.isArray(value) &&
		Object.entries(value).every(
			([language, codes]) =>
				Array.isArray(codes) &&
				new Set(codes).size === codes.length &&
				codes.every(
					(code: unknown) =>
						code === null ||
						(typeof code === 'string' &&
							code !== language &&
							normalizeLanguage(code) === language &&
							subtitleQueryCode(language, code) === code)
				)
		)
	);
}

function validTracks(value: any): boolean {
	return (
		!!value &&
		typeof value === 'object' &&
		typeof value.untagged === 'boolean' &&
		(value.unlabelled === undefined || value.unlabelled === true) &&
		validVariants(value.variants) &&
		Array.isArray(value.languages) &&
		value.languages.every(
			(code: unknown) => typeof code === 'string' && /^[a-z]{3}$/.test(code)
		)
	);
}

function validFiles(value: unknown): value is SubtitleFile[] {
	return (
		Array.isArray(value) &&
		value.length > 0 &&
		value.every(
			(f) =>
				f &&
				typeof f.name === 'string' &&
				Number.isFinite(f.bytes) &&
				Number.isFinite(f.seconds) &&
				validTracks(f) &&
				(f.audio === undefined || validTracks(f.audio))
		)
	);
}

function readStore(deps: CacheDeps): Store {
	try {
		const raw = storageOf(deps)?.getItem(STORAGE_KEY);
		const parsed = raw ? JSON.parse(raw) : {};
		return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
			? parsed
			: {};
	} catch {
		return {};
	}
}

function writeStore(store: Store, deps: CacheDeps) {
	const now = (deps.now ?? Date.now)();
	// Storage is the user's to edit: an entry of any other shape is dropped, not read.
	let entries = Object.entries(store).filter(
		([, entry]) => Array.isArray(entry) && entry[1] > now
	);
	if (entries.length > MAX_ENTRIES) {
		entries = entries.sort((a, b) => a[1][1] - b[1][1]).slice(-MAX_ENTRIES);
	}
	try {
		let serialized = JSON.stringify(Object.fromEntries(entries));
		while (serialized.length > MAX_CACHE_CHARS) {
			// New hashes are appended at the end. Evict old batches first.
			entries = entries.slice(Math.ceil(entries.length / 2));
			serialized = JSON.stringify(Object.fromEntries(entries));
		}
		storageOf(deps)?.setItem(STORAGE_KEY, serialized);
	} catch {
		// a full or blocked storage only costs asking again next visit
	}
}

/**
 * What the cache already knows of `hashes`: `known` holds each hash with a stored
 * probe and its languages, `unknown` each hash cached as having none, and `missing`
 * the hashes to ask about.
 */
export function cachedSubtitleLanguages(hashes: string[], deps: CacheDeps = {}) {
	const now = (deps.now ?? Date.now)();
	const store = readStore(deps);
	const known = new Map<string, SubtitleFile[]>();
	const unknown = new Set<string>();
	const missing: string[] = [];
	for (const hash of hashes) {
		const entry = store[cacheKey(hash, deps)];
		if (!Array.isArray(entry) || !(entry[1] > now)) missing.push(hash);
		else if (validFiles(entry[0])) known.set(hash, entry[0]);
		else if (entry[0] === null) unknown.add(hash);
		else missing.push(hash);
	}
	return { known, unknown, missing };
}

/** Keep each asked hash's answer: its languages, or null when it had no stored probe. */
export function cacheSubtitleLanguages(
	answers: Map<string, SubtitleFile[] | null>,
	deps: CacheDeps = {}
) {
	if (!answers.size) return;
	const now = (deps.now ?? Date.now)();
	const store = readStore(deps);
	for (const [hash, languages] of answers) {
		const ttl = deps.remuxMovie
			? (languages ? 4 * 60 : 30) * 60_000
			: languages
				? HIT_TTL_MS
				: MISS_TTL_MS;
		store[cacheKey(hash, deps)] = [languages, now + ttl];
	}
	writeStore(store, deps);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface FetchDeps extends CacheDeps {
	post?: typeof fetch;
	wait?: (ms: number) => Promise<unknown>;
	signal?: AbortSignal;
}

/**
 * Ask the route about `hashes` (lowercase info hashes) in batches of 100, caching
 * and handing each batch's answers to `onBatch` as it lands: languages for a hash
 * with a stored probe, null for one without. A batch the rate limit refuses waits
 * out its Retry-After; any other failure skips the batch and leaves its hashes
 * uncached, so they stay unknown until the next search.
 */
export async function fetchSubtitleLanguages(
	hashes: string[],
	onBatch: (answers: Map<string, SubtitleFile[] | null>) => void,
	deps: FetchDeps = {}
): Promise<void> {
	const post = deps.post ?? fetch;
	const wait = deps.wait ?? sleep;
	for (let at = 0; at < hashes.length; at += MEDIAINFO_BATCH) {
		const batch = hashes.slice(at, at + MEDIAINFO_BATCH);
		for (let refusals = 0; refusals < MAX_REFUSALS; refusals++) {
			if (deps.signal?.aborted) return;
			try {
				const response = await post(ROUTE, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						hashes: batch,
						view: 'subtitles',
						remuxMovie: deps.remuxMovie,
					}),
					signal: deps.signal,
				});
				if (response.status === 429) {
					const seconds = Number(response.headers.get('retry-after')) || 10;
					await wait(Math.min(seconds, 60) * 1000);
					continue;
				}
				if (!response.ok) break;
				const { subtitles, releases, remuxUnavailable } = (await response.json()) as {
					remuxUnavailable?: boolean;
					subtitles?: Record<string, unknown>;
					releases?: Record<string, unknown>;
				};
				if (deps.signal?.aborted) return;
				const answers = new Map<string, SubtitleFile[] | null>();
				for (const hash of batch) {
					// An older replica can still return full probes during a rolling deploy.
					const files = subtitles?.[hash] ?? subtitleFilesOfRelease(releases?.[hash]);
					answers.set(hash, validFiles(files) ? files : null);
				}
				// A timeout or cooldown leaves missing releases retryable.
				const cacheable = remuxUnavailable
					? new Map([...answers].filter(([, files]) => files))
					: new Map(answers);
				// An older replica's answer has no audio; ask again rather than keep it a week.
				for (const [hash, files] of cacheable)
					if (files?.some((f) => !f.audio)) cacheable.delete(hash);
				cacheSubtitleLanguages(cacheable, deps);
				onBatch(answers);
			} catch {
				// flags are a nicety; the results work without them
			}
			break;
		}
	}
}
