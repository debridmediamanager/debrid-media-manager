import type { UserTorrent } from '@/torrent/userTorrent';
import { filenameParse } from '@/utils/filenameParse';
import { getMediaId } from '@/utils/mediaId';

/** A movie or show content-identifier confidently named from a release filename. */
export interface LibraryIdentification {
	imdbId: string;
	title: string;
	year: number | null;
	/** What the identifier found the release to be, whatever the library guessed. */
	kind: 'movie' | 'tv';
	/** A show's season pages by its name (`releaseSeasons`); absent on a movie. */
	seasons?: number[];
}

/** Items per request; the route's own ceiling. */
export const IDENTIFY_BATCH = 500;
/** Refusals per batch before it is given up; the route allows ten batches a minute. */
const MAX_REFUSALS = 5;

/** What a page row must carry to be asked about; a hashlist row passes its hash as `id`. */
export type IdentifyItem = Pick<UserTorrent, 'id' | 'filename' | 'hash' | 'mediaType'>;

/** Library items worth asking about: movies and shows with a real release name. */
export function identifiable(torrent: IdentifyItem): boolean {
	return (
		(torrent.mediaType === 'movie' || torrent.mediaType === 'tv') &&
		Boolean(torrent.filename) &&
		torrent.filename !== torrent.hash &&
		!['Invalid Magnet', 'Magnet', 'noname'].includes(torrent.filename)
	);
}

/** The stored-answers route: the identifier is never asked, so a whole list fits. */
export const STORED_ROUTE = { url: '/api/library/identified', batch: 5000 };
const IDENTIFY_ROUTE = { url: '/api/library/identify', batch: IDENTIFY_BATCH };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ask /api/library/identify (or `route`) about `torrents` in batches, handing each batch's
 * confident matches (by library id) to `onFound` as it lands. A batch the rate
 * limit refuses waits out its Retry-After and is asked again, so a library past
 * ten batches is named in full rather than cut off; any other failure skips the
 * batch and its rows simply stay unnamed.
 */
export async function identifyLibrary(
	torrents: IdentifyItem[],
	onFound: (found: Record<string, LibraryIdentification>) => void,
	post: typeof fetch = fetch,
	wait: (ms: number) => Promise<unknown> = sleep,
	route = IDENTIFY_ROUTE
): Promise<void> {
	for (let at = 0; at < torrents.length; at += route.batch) {
		const batch = torrents.slice(at, at + route.batch);
		for (let refusals = 0; refusals < MAX_REFUSALS; refusals++) {
			try {
				const response = await post(route.url, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						items: batch.map((t) => ({
							filename: t.filename,
							hash: t.hash || undefined,
						})),
					}),
				});
				if (response.status === 429) {
					const seconds = Number(response.headers.get('retry-after')) || 10;
					await wait(Math.min(seconds, 60) * 1000);
					continue;
				}
				if (!response.ok) break;
				const { results } = (await response.json()) as {
					results: (LibraryIdentification | null)[];
				};
				const found: Record<string, LibraryIdentification> = {};
				batch.forEach((t, i) => {
					if (results[i]) found[t.id] = results[i];
				});
				if (Object.keys(found).length) onFound(found);
			} catch {
				// identification is a nicety; the library works without it
			}
			break;
		}
	}
}

/** "Title (Year)", keeping the seasons a show's parsed title ends in: "Title ➡️ S01". */
export function identifiedTitle(found: LibraryIdentification, parsedTitle: string): string {
	const seasons = parsedTitle.includes(' ➡️ ')
		? parsedTitle.slice(parsedTitle.indexOf(' ➡️ '))
		: '';
	return `${found.title}${found.year ? ` (${found.year})` : ''}${seasons}`;
}

// Each batch of names files the whole library again; a row filed before keeps its new self.
const filed = new WeakMap<UserTorrent, UserTorrent>();

function fileAs(t: UserTorrent, kind: 'movie' | 'tv'): UserTorrent {
	const before = filed.get(t);
	if (before?.mediaType === kind) return before;
	let row: UserTorrent = { ...t, mediaType: kind };
	try {
		const info = kind === 'tv' ? filenameParse(t.filename, true) : filenameParse(t.filename);
		if (info.title && /\w/.test(info.title)) {
			row = { ...row, info, title: getMediaId(info, kind, false) || t.title };
		}
	} catch {
		// a name that only parses as the other type keeps the title it has
	}
	filed.set(t, row);
	return row;
}

/**
 * The library with each identified row filed as what it was identified as, so the Movies
 * and TV shows filters agree with the title and link the row shows. A type picked by hand
 * stands, and a row that already agrees keeps its identity.
 */
export function withIdentifiedTypes(
	torrents: UserTorrent[],
	identifications: Readonly<Record<string, LibraryIdentification>>
): UserTorrent[] {
	let changed = false;
	const typed = torrents.map((t) => {
		const kind = identifications[t.id]?.kind;
		if (!kind || kind === t.mediaType || t.mediaType === 'other' || t.typeSetByHand) return t;
		changed = true;
		return fileAs(t, kind);
	});
	return changed ? typed : torrents;
}
