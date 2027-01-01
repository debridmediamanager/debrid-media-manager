import { repository as db } from '@/services/repository';
import { getTorrentList, getUsenetList, getWebDownloadList } from '@/services/torbox';
import {
	claimLibraryRefresh,
	dropLibraryCopy,
	keepLibraryCopy,
	LibraryEntry,
	readLibraryCopy,
	TorBoxLibrary,
} from '@/services/torboxLibraryCopy';
import { TorBoxTorrentInfo, TorBoxUsenetDownload, TorBoxWebDownload } from '@/services/types';
import { CastFailure, classifyCastError } from '@/utils/castAddonFailure';
import { libraryArtFor, withLibraryArt } from '@/utils/castLibraryArt';
import { parseTorBoxCastTarget } from '@/utils/torboxWebDownload';

export const PAGE_SIZE = 12;

const asList = <T>(data: T[] | T | null | undefined): T[] =>
	!data ? [] : Array.isArray(data) ? data : [data];

/**
 * The cast profile, or null when there is none. A database error propagates:
 * read as "no profile", it would tell the member to set up an addon that is
 * fine, over an outage that is ours.
 */
async function getProfile(userid: string) {
	return db.getTorBoxCastProfile(userid);
}

/** Failures the member must act on, so an old list must not go on hiding them. */
const MEMBER_FAILURES: CastFailure[] = ['credential', 'account', 'confirm'];

const isMemberFailure = (error: unknown) => MEMBER_FAILURES.includes(classifyCastError(error));

/**
 * The playable entries of one side list, or null when TorBox could not give it
 * this time. A plan without that kind of download has none.
 *
 * Web and usenet downloads are read whole: TorBox keeps them in tables of their
 * own whose ids are unrelated to torrent ids, so no single offset walks all
 * three. Losing either must not cost the user their torrents.
 */
async function fetchSideList(
	label: string,
	idPrefix: string,
	call: () => Promise<{
		success: boolean;
		data:
			| Array<TorBoxWebDownload | TorBoxUsenetDownload>
			| TorBoxWebDownload
			| TorBoxUsenetDownload
			| null;
	}>
): Promise<LibraryEntry[] | null> {
	try {
		const response = await call();
		if (!response?.success) return null;
		return asList(response.data)
			.filter((item) => item.download_finished && item.download_present)
			.map((item) => ({ id: `dmm-tb:${idPrefix}${item.id}`, name: item.name }));
	} catch (error) {
		console.error(
			`[TorBox Library] ${label} unavailable:`,
			error instanceof Error ? error.message : 'Unknown error'
		);
		return isMemberFailure(error) ? [] : null;
	}
}

const TORRENT_BATCH = 1000;

/**
 * The library live from TorBox, far enough to hold its first `needed` entries,
 * or null when TorBox would not list the torrents. A side list that failed
 * keeps what `previous` had of it.
 *
 * Torrents are counted after dropping the unplayable, so expired rows cannot
 * leave a hole that hides later pages.
 */
async function fetchLibrary(
	apiKey: string,
	needed: number,
	previous: TorBoxLibrary | null,
	readAt: number
): Promise<TorBoxLibrary | null> {
	const batchAt = (offset: number) => getTorrentList(apiKey, { offset, limit: TORRENT_BATCH });
	const [webList, usenetList, firstBatch] = await Promise.all([
		fetchSideList('web downloads', 'w', () => getWebDownloadList(apiKey)),
		fetchSideList('usenet downloads', 'u', () => getUsenetList(apiKey)),
		batchAt(0).catch((error: unknown) => ({ failure: error })),
	]);
	const web = webList ?? previous?.web ?? [];
	const usenet = usenetList ?? previous?.usenet ?? [];
	const sideCount = web.length + usenet.length;

	const failure = 'failure' in firstBatch ? firstBatch.failure : null;
	if ('failure' in firstBatch || !firstBatch.success) {
		// A torrent outage must not cost a member without a copy the page that
		// the side lists fill alone.
		if (!previous && sideCount >= needed && !isMemberFailure(failure)) {
			return { readAt, web, usenet, torrents: [], complete: false };
		}
		if (failure) throw failure;
		return null;
	}

	const torrents: LibraryEntry[] = [];
	let results: Awaited<ReturnType<typeof getTorrentList>> = firstBatch;
	for (let offset = TORRENT_BATCH; ; offset += TORRENT_BATCH) {
		if (!results.success) return null;
		const batch = asList<TorBoxTorrentInfo>(results.data);
		for (const torrent of batch) {
			if (!torrent.download_finished || !torrent.download_present) continue;
			torrents.push({ id: `dmm-tb:${torrent.id}`, name: torrent.name, hash: torrent.hash });
		}
		const complete = batch.length < TORRENT_BATCH;
		if (complete || sideCount + torrents.length >= needed) {
			return { readAt, web, usenet, torrents, complete };
		}
		results = await batchAt(offset);
	}
}

/** {@link fetchLibrary}, with what it found kept as the account's copy. */
async function readLibrary(apiKey: string, needed: number, previous: TorBoxLibrary | null) {
	const readAt = Date.now();
	try {
		const library = await fetchLibrary(apiKey, needed, previous, readAt);
		if (library) await keepLibraryCopy(apiKey, library);
		return library;
	} catch (error) {
		if (isMemberFailure(error)) await dropLibraryCopy(apiKey, readAt);
		throw error;
	}
}

/**
 * Brings a copy up to date after it has been served. Never rejects. It reads no
 * further than the page just served, so past 1,000 torrents a scroll is live.
 */
async function refreshLibrary(apiKey: string, needed: number, copy: TorBoxLibrary) {
	try {
		if (await claimLibraryRefresh(apiKey, copy)) await readLibrary(apiKey, needed, copy);
	} catch (error) {
		console.error(
			'[TorBox Library] refresh failed:',
			error instanceof Error ? error.message : 'Unknown error'
		);
	}
}

/**
 * One page of the user's TorBox library: web and usenet downloads, then torrents.
 *
 * Answered from the copy kept of the last read, which is then refreshed for the
 * next load. Clients hold their whole home screen for the slowest catalog, and
 * TorBox takes 1.5 s to list a library, often several: Nuvio showed an empty
 * hero for the 6.4 s one took (2026-12-28). So a new download appears one load
 * late. Only an account with no copy, or a scroll past its end, waits for TorBox.
 *
 * The lists are concatenated rather than interleaved because their ids come from
 * different tables and carry no comparable ordering.
 */
export async function getTorBoxDMMLibrary(userid: string, page: number) {
	const profile = await getProfile(userid);
	if (!profile) {
		return { error: 'Go to DMM and connect your TorBox account', status: 401 };
	}

	const { apiKey } = profile;
	const skip = (page - 1) * PAGE_SIZE;
	const needed = skip + PAGE_SIZE;
	const entriesOf = ({ web, usenet, torrents }: TorBoxLibrary) => [
		...web,
		...usenet,
		...torrents,
	];

	const copy = await readLibraryCopy(apiKey);
	let entries: LibraryEntry[];
	if (copy && (copy.complete || entriesOf(copy).length >= needed)) {
		entries = entriesOf(copy);
		void refreshLibrary(apiKey, needed, copy);
	} else {
		const library = await readLibrary(apiKey, needed, copy);
		if (!library) {
			return { error: 'Failed to get user torrents list', status: 500 };
		}
		entries = entriesOf(library);
	}

	// Only torrents carry an info hash, so only they can be identified.
	const metas = await withLibraryArt(
		entries.slice(skip, needed).map(({ id, name, hash }) => ({
			meta: { id, name, type: 'other' },
			hash,
		}))
	);

	// TorBox reports no total, so a full page is the only signal that more exist.
	return {
		data: { metas, hasMore: metas.length === PAGE_SIZE, cacheMaxAge: 0 },
		status: 200,
	};
}

/**
 * The meta for one library entry.
 *
 * `entryId` is the id part of a `dmm-tb:` meta id: `123` for a torrent, `w123`
 * for a web download, `u123` for a usenet download - the same shape the cast
 * route already parses.
 */
export async function getTorBoxDMMTorrent(userid: string, entryId: string) {
	const profile = await getProfile(userid);
	if (!profile) {
		return { error: 'Go to DMM and connect your TorBox account', status: 401 };
	}

	const target = parseTorBoxCastTarget(entryId);
	if (!target) {
		return { error: 'Invalid torrent ID', status: 400 };
	}

	const lookup = {
		webdl: getWebDownloadList,
		usenet: getUsenetList,
		torrent: getTorrentList,
	}[target.kind];
	const result = await lookup(profile.apiKey, { id: target.id });
	if (!result.success || !result.data) {
		return { error: 'Failed to get torrent info', status: 500 };
	}

	const item = asList<TorBoxTorrentInfo | TorBoxWebDownload | TorBoxUsenetDownload>(
		result.data
	)[0];
	if (!item || !item.download_finished || !item.download_present) {
		return { error: 'Torrent not found', status: 404 };
	}

	const metaId = `dmm-tb:${entryId}`;
	const videos = (item.files || []).map((file) => ({
		id: `${metaId}:${file.id}`,
		title: `${file.short_name || file.name} - ${((file.size || 0) / 1024 / 1024 / 1024).toFixed(2)} GB`,
		streams: [
			{
				url: `${process.env.DMM_ORIGIN}/api/stremio-tb/${userid}/play/${entryId}:${file.id}`,
				behaviorHints: {
					bingeGroup: metaId,
				},
			},
		],
	}));

	// Sort videos by title
	videos.sort((a, b) => a.title.localeCompare(b.title));

	const totalSize = (item.files || []).reduce((sum, f) => sum + (f.size || 0), 0);

	return {
		data: {
			meta: {
				id: metaId,
				type: 'other',
				name: `DMM TB: ${item.name} - ${(totalSize / 1024 / 1024 / 1024).toFixed(2)} GB`,
				videos,
				...(target.kind === 'torrent'
					? await libraryArtFor((item as TorBoxTorrentInfo).hash)
					: {}),
			},
			cacheMaxAge: 0,
		},
		status: 200,
	};
}
