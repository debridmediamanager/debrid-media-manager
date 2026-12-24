import {
	checkCachedStatus,
	createTorrent,
	deleteTorrent,
	getTorrentList,
	getWebDownloadList,
	requestDownloadLink,
	requestWebDownloadLink,
} from '@/services/torbox';
import { TorBoxFile, TorBoxTorrentInfo } from '@/services/types';
import { CastItemGoneError } from '@/utils/castAddonFailure';
import { delay } from '@/utils/delay';
import { showEpisodeOf } from './castLibraryPlan';

const MAX_POLL_ATTEMPTS = 30;
const POLL_INTERVAL_MS = 2000;

async function waitForTorrentReady(
	apiKey: string,
	torrentId: number
): Promise<TorBoxTorrentInfo | null> {
	for (let i = 0; i < MAX_POLL_ATTEMPTS; i++) {
		const result = await getTorrentList(apiKey, { id: torrentId });
		if (!result.success || !result.data) {
			await delay(POLL_INTERVAL_MS);
			continue;
		}

		const torrent = Array.isArray(result.data) ? result.data[0] : result.data;
		if (!torrent) {
			await delay(POLL_INTERVAL_MS);
			continue;
		}

		if (torrent.download_finished && !torrent.download_present) {
			throw new CastItemGoneError('Torrent content is no longer present on TorBox');
		}
		if (torrent.download_finished && torrent.download_present) {
			return torrent;
		}

		await delay(POLL_INTERVAL_MS);
	}

	return null;
}

// TorBox's /torrents/createtorrent is fast when adding a new torrent but can
// hang 30+s when the torrent already exists in the user's account (returns
// "Found Cached Torrent"). To avoid that slow path, we first try to locate the
// torrent in the user's existing library via /torrents/mylist (consistently
// fast). If found, we skip createTorrent entirely.
async function findUserTorrentByHash(
	apiKey: string,
	hash: string
): Promise<{ torrent: TorBoxTorrentInfo | null; existingIds: Set<number> | null }> {
	const existingIds = new Set<number>();
	try {
		for (let offset = 0; ; offset += 1000) {
			const result = await getTorrentList(apiKey, { offset, limit: 1000 });
			if (!result.success || !result.data) return { torrent: null, existingIds: null };
			const list = Array.isArray(result.data) ? result.data : [result.data];
			for (const torrent of list) existingIds.add(torrent.id);
			const torrent = list.find((t) => t.hash?.toLowerCase() === hash.toLowerCase());
			if (torrent) return { torrent, existingIds };
			if (list.length < 1000) return { torrent: null, existingIds };
		}
	} catch {
		// An unavailable page is unknown ownership, never evidence of absence.
		return { torrent: null, existingIds: null };
	}
}

/**
 * What to do with a torrent this call had to add.
 *
 * Resolving someone else's cast means adding their torrent to the *viewer's*
 * account - a TorBox torrent id only resolves inside the account that created
 * it, so there is no other way to mint a link. The viewer never asked for that
 * torrent, so the play path releases it again once the link exists.
 *
 * Deleting does not disturb playback. Measured 2026-08-24: a range request
 * opened before the delete kept streaming for 44 s afterwards and read its
 * whole 50 MiB range, a fresh seek on the same link answered 206, and
 * `requestdl` on the deleted id still minted a working link. The grant outlives
 * the library entry.
 *
 * Cast time is the opposite case and keeps the torrent: the caster chose this
 * content, and the stored `torrentId` is what makes their own playback a single
 * API call instead of an add-and-mint round trip.
 */
export interface TorBoxAddPolicy {
	/** Delete the torrent again if this call is what added it. */
	releaseIfAdded?: boolean;
}

const releaseIfAdded = async (
	apiKey: string,
	policy: TorBoxAddPolicy | undefined,
	addedThisCall: boolean,
	torrentId: number
) => {
	if (!policy?.releaseIfAdded || !addedThisCall || !torrentId) return;
	await deleteTorrent(apiKey, torrentId).catch(() => undefined);
};

export const getTorBoxStreamUrl = async (
	apiKey: string,
	hash: string,
	fileId: number,
	mediaType: string
): Promise<[string, number, number, number, number, number]> => {
	let streamUrl = '';
	let seasonNumber = -1;
	let episodeNumber = -1;
	let fileSize = 0;
	let torrentId = 0;
	let addedThisCall = false;

	try {
		// First check if the torrent is cached
		const cachedStatus = await checkCachedStatus({ hash, list_files: true }, apiKey);
		if (!cachedStatus.success || !cachedStatus.data) {
			throw new Error('Failed to check cached status');
		}

		const cachedData = cachedStatus.data as Record<string, any>;
		if (!cachedData[hash]) {
			throw new CastItemGoneError('Torrent not cached on TorBox');
		}

		const { torrent: existing, existingIds } = await findUserTorrentByHash(apiKey, hash);
		let torrent: TorBoxTorrentInfo | null = null;
		if (existing) {
			torrentId = existing.id;
			torrent =
				existing.download_finished && existing.download_present
					? existing
					: await waitForTorrentReady(apiKey, torrentId);
		} else {
			const createResult = await createTorrent(apiKey, {
				magnet: `magnet:?xt=urn:btih:${hash}`,
			});

			if (
				!createResult.success ||
				!createResult.data ||
				createResult.data.torrent_id === undefined
			) {
				throw new Error('Failed to add torrent to TorBox');
			}

			torrentId = createResult.data.torrent_id;
			addedThisCall = existingIds?.has(torrentId) === false;
			torrent = await waitForTorrentReady(apiKey, torrentId);
		}

		try {
			if (!torrent) {
				throw new Error('Torrent did not become ready in time');
			}

			// Find the file
			const file = torrent.files?.find((f) => f.id === fileId);
			if (!file) {
				throw new CastItemGoneError(`File with ID ${fileId} not found in torrent`);
			}

			// Get download link
			const downloadResult = await requestDownloadLink(apiKey, {
				torrent_id: torrentId,
				file_id: fileId,
			});

			if (!downloadResult.success || !downloadResult.data) {
				throw new Error('Failed to get download link');
			}

			streamUrl = downloadResult.data;

			// Parse season/episode from filename if TV; no season named is season 1
			if (mediaType === 'tv' || mediaType === 'series') {
				const filename = file.name || file.short_name || '';
				const info = showEpisodeOf(filename);
				seasonNumber = info?.season ?? -1;
				episodeNumber = info?.episode ?? -1;
			}

			fileSize = Math.round((file.size || 0) / 1024 / 1024);
		} catch (e) {
			// Clean up only torrents this call added, so we don't delete the
			// user's preexisting library entries on transient failures.
			if (addedThisCall && torrentId) {
				await deleteTorrent(apiKey, torrentId).catch(() => undefined);
			}
			throw e;
		}
	} catch (e) {
		throw e;
	}

	return [streamUrl, seasonNumber, episodeNumber, fileSize, torrentId, fileId];
};

// Get stream URL for a file matching the given filename
export const getFileByNameTorBoxStreamUrl = async (
	apiKey: string,
	hash: string,
	targetFilename: string,
	policy?: TorBoxAddPolicy
): Promise<[string, number, number, number, string]> => {
	let streamUrl = '';
	let fileSize = 0;
	let torrentId = 0;
	let fileId = 0;
	let filename = '';
	let addedThisCall = false;

	try {
		// First check if the torrent is cached
		const cachedStatus = await checkCachedStatus({ hash, list_files: true }, apiKey);
		if (!cachedStatus.success || !cachedStatus.data) {
			throw new Error('Failed to check cached status');
		}

		const cachedData = cachedStatus.data as Record<string, any>;
		if (!cachedData[hash]) {
			throw new CastItemGoneError('Torrent not cached on TorBox');
		}

		const { torrent: existing, existingIds } = await findUserTorrentByHash(apiKey, hash);
		let torrent: TorBoxTorrentInfo | null = null;
		if (existing) {
			torrentId = existing.id;
			torrent =
				existing.download_finished && existing.download_present
					? existing
					: await waitForTorrentReady(apiKey, torrentId);
		} else {
			const createResult = await createTorrent(apiKey, {
				magnet: `magnet:?xt=urn:btih:${hash}`,
			});

			if (
				!createResult.success ||
				!createResult.data ||
				createResult.data.torrent_id === undefined
			) {
				throw new Error('Failed to add torrent to TorBox');
			}

			torrentId = createResult.data.torrent_id;
			addedThisCall = existingIds?.has(torrentId) === false;
			torrent = await waitForTorrentReady(apiKey, torrentId);
		}

		try {
			if (!torrent) {
				throw new Error('Torrent did not become ready in time');
			}

			// Find file matching the target filename
			if (!torrent.files || torrent.files.length === 0) {
				throw new CastItemGoneError('No files in torrent');
			}

			// Try exact match first, then partial match on the filename part
			let matchedFile = torrent.files.find((f) => {
				const name = f.name || f.short_name || '';
				const shortName = name.split('/').pop() || name;
				return shortName === targetFilename || name === targetFilename;
			});

			// If no exact match, try case-insensitive
			if (!matchedFile) {
				const lowerTarget = targetFilename.toLowerCase();
				matchedFile = torrent.files.find((f) => {
					const name = f.name || f.short_name || '';
					const shortName = name.split('/').pop() || name;
					return (
						shortName.toLowerCase() === lowerTarget ||
						name.toLowerCase() === lowerTarget
					);
				});
			}

			if (!matchedFile) {
				throw new CastItemGoneError(`File "${targetFilename}" not found in torrent`);
			}

			fileId = matchedFile.id;
			filename = matchedFile.name || matchedFile.short_name || '';

			// Get download link
			const downloadResult = await requestDownloadLink(apiKey, {
				torrent_id: torrentId,
				file_id: fileId,
			});

			if (!downloadResult.success || !downloadResult.data) {
				throw new Error('Failed to get download link');
			}

			streamUrl = downloadResult.data;
			fileSize = Math.round((matchedFile.size || 0) / 1024 / 1024);

			await releaseIfAdded(apiKey, policy, addedThisCall, torrentId);
		} catch (e) {
			if (addedThisCall && torrentId) {
				await deleteTorrent(apiKey, torrentId).catch(() => undefined);
			}
			throw e;
		}
	} catch (e) {
		throw e;
	}

	return [streamUrl, fileSize, torrentId, fileId, filename];
};

export const getBiggestFileTorBoxStreamUrl = async (
	apiKey: string,
	hash: string,
	policy?: TorBoxAddPolicy
): Promise<[string, number, number, number, string]> => {
	let streamUrl = '';
	let fileSize = 0;
	let torrentId = 0;
	let fileId = 0;
	let filename = '';
	let addedThisCall = false;

	try {
		// First check if the torrent is cached
		const cachedStatus = await checkCachedStatus({ hash, list_files: true }, apiKey);
		if (!cachedStatus.success || !cachedStatus.data) {
			throw new Error('Failed to check cached status');
		}

		const cachedData = cachedStatus.data as Record<string, any>;
		if (!cachedData[hash]) {
			throw new CastItemGoneError('Torrent not cached on TorBox');
		}

		const { torrent: existing, existingIds } = await findUserTorrentByHash(apiKey, hash);
		let torrent: TorBoxTorrentInfo | null = null;
		if (existing) {
			torrentId = existing.id;
			torrent =
				existing.download_finished && existing.download_present
					? existing
					: await waitForTorrentReady(apiKey, torrentId);
		} else {
			const createResult = await createTorrent(apiKey, {
				magnet: `magnet:?xt=urn:btih:${hash}`,
			});

			if (
				!createResult.success ||
				!createResult.data ||
				createResult.data.torrent_id === undefined
			) {
				throw new Error('Failed to add torrent to TorBox');
			}

			torrentId = createResult.data.torrent_id;
			addedThisCall = existingIds?.has(torrentId) === false;
			torrent = await waitForTorrentReady(apiKey, torrentId);
		}

		try {
			if (!torrent) {
				throw new Error('Torrent did not become ready in time');
			}

			// Find the biggest file
			if (!torrent.files || torrent.files.length === 0) {
				throw new CastItemGoneError('No files in torrent');
			}

			const biggestFile = torrent.files.reduce((prev, current) => {
				return (prev.size || 0) > (current.size || 0) ? prev : current;
			});

			fileId = biggestFile.id;
			filename = biggestFile.name || biggestFile.short_name || '';

			// Get download link
			const downloadResult = await requestDownloadLink(apiKey, {
				torrent_id: torrentId,
				file_id: fileId,
			});

			if (!downloadResult.success || !downloadResult.data) {
				throw new Error('Failed to get download link');
			}

			streamUrl = downloadResult.data;
			fileSize = Math.round((biggestFile.size || 0) / 1024 / 1024);

			await releaseIfAdded(apiKey, policy, addedThisCall, torrentId);
		} catch (e) {
			if (addedThisCall && torrentId) {
				await deleteTorrent(apiKey, torrentId).catch(() => undefined);
			}
			throw e;
		}
	} catch (e) {
		throw e;
	}

	return [streamUrl, fileSize, torrentId, fileId, filename];
};

/**
 * A cached torrent in the account with its files listed, added if it is not there yet. Asked once
 * for a season: every file of it used to check, list and wait for the same torrent again.
 */
export const readyTorBoxTorrent = async (
	apiKey: string,
	hash: string
): Promise<TorBoxTorrentInfo> => {
	// First check if the torrent is cached
	const cachedStatus = await checkCachedStatus({ hash, list_files: true }, apiKey);
	if (!cachedStatus.success || !cachedStatus.data) {
		throw new Error('Failed to check cached status');
	}

	const cachedData = cachedStatus.data as Record<string, any>;
	if (!cachedData[hash]) {
		throw new CastItemGoneError('Torrent not cached on TorBox');
	}

	const { torrent: existing } = await findUserTorrentByHash(apiKey, hash);
	let torrent: TorBoxTorrentInfo | null = null;
	if (existing) {
		torrent =
			existing.download_finished && existing.download_present
				? existing
				: await waitForTorrentReady(apiKey, existing.id);
	} else {
		const createResult = await createTorrent(apiKey, {
			magnet: `magnet:?xt=urn:btih:${hash}`,
		});

		if (
			!createResult.success ||
			!createResult.data ||
			createResult.data.torrent_id === undefined
		) {
			throw new Error('Failed to add torrent to TorBox');
		}

		torrent = await waitForTorrentReady(apiKey, createResult.data.torrent_id);
	}

	if (!torrent) {
		throw new Error('Torrent did not become ready in time');
	}

	return torrent;
};

// Get stream URL for a specific file without deleting the torrent
// This is useful when casting multiple files from the same torrent
export const getTorBoxStreamUrlKeepTorrent = async (
	apiKey: string,
	hash: string,
	fileId: number,
	mediaType: string,
	/** The torrent, where the caller has it already (`readyTorBoxTorrent`). */
	ready?: Promise<TorBoxTorrentInfo>
): Promise<[string, number, number, number, number, number, string]> => {
	let streamUrl = '';
	let seasonNumber = -1;
	let episodeNumber = -1;
	let fileSize = 0;
	let torrentId = 0;
	let filename = '';

	try {
		const torrent = await (ready ?? readyTorBoxTorrent(apiKey, hash));
		torrentId = torrent.id;

		// Find the file
		const file = torrent.files?.find((f) => f.id === fileId);
		if (!file) {
			throw new CastItemGoneError(`File with ID ${fileId} not found in torrent`);
		}

		filename = file.name || file.short_name || '';

		// Get download link
		const downloadResult = await requestDownloadLink(apiKey, {
			torrent_id: torrentId,
			file_id: fileId,
		});

		if (!downloadResult.success || !downloadResult.data) {
			throw new Error('Failed to get download link');
		}

		streamUrl = downloadResult.data;

		// Parse season/episode from filename if TV; no season named is season 1
		if (mediaType === 'tv' || mediaType === 'series') {
			const info = showEpisodeOf(filename);
			seasonNumber = info?.season ?? -1;
			episodeNumber = info?.episode ?? -1;
		}

		fileSize = Math.round((file.size || 0) / 1024 / 1024);
	} catch (e) {
		throw e;
	}

	return [streamUrl, seasonNumber, episodeNumber, fileSize, torrentId, fileId, filename];
};

const matchFileByName = (files: TorBoxFile[], targetFilename: string): TorBoxFile | undefined => {
	const shortNameOf = (f: TorBoxFile) => {
		const name = f.name || f.short_name || '';
		return { name, shortName: name.split('/').pop() || name };
	};
	const exact = files.find((f) => {
		const { name, shortName } = shortNameOf(f);
		return shortName === targetFilename || name === targetFilename;
	});
	if (exact) return exact;

	const lowerTarget = targetFilename.toLowerCase();
	return files.find((f) => {
		const { name, shortName } = shortNameOf(f);
		return shortName.toLowerCase() === lowerTarget || name.toLowerCase() === lowerTarget;
	});
};

// Web downloads can't be re-added from a hash the way a torrent can — they only
// exist in the account that created them — so this resolves against the user's
// own list and fails if it isn't there.
export const getWebDownloadStreamUrlByHash = async (
	apiKey: string,
	hash: string,
	targetFilename?: string
): Promise<string> => {
	let item;
	for (let offset = 0; ; offset += 1000) {
		const list = await getWebDownloadList(apiKey, { offset, limit: 1000 });
		if (!list.success || !list.data) {
			throw new Error('Failed to list TorBox web downloads');
		}
		const items = Array.isArray(list.data) ? list.data : [list.data];
		item = items.find((w) => w.hash?.toLowerCase() === hash.toLowerCase());
		if (item || items.length < 1000) break;
	}
	if (!item) {
		throw new CastItemGoneError('Web download not found on TorBox');
	}

	const files = item.files ?? [];
	if (files.length === 0) {
		throw new CastItemGoneError('No files in web download');
	}

	const file =
		(targetFilename ? matchFileByName(files, targetFilename) : undefined) ??
		files.reduce((prev, current) => ((prev.size || 0) > (current.size || 0) ? prev : current));

	const downloadResult = await requestWebDownloadLink(apiKey, {
		web_id: item.id,
		file_id: file.id,
	});
	if (!downloadResult.success || !downloadResult.data) {
		throw new Error('Failed to get download link');
	}

	return downloadResult.data;
};

// Resolve a torrent the user already holds, without consulting TorBox's global
// cache first.
//
// The cached helpers above bail out with "Torrent not cached on TorBox" before
// they ever look at the account, which is right for a search result but wrong
// for a library entry: the library row can outlive its entry in the shared
// cache, and the file is still sitting there ready to stream. Returns '' when
// the hash is not in the user's list, so callers can fall through.
export const getOwnedTorBoxStreamUrl = async (
	apiKey: string,
	hash: string,
	targetFilename?: string
): Promise<string> => {
	const { torrent } = await findUserTorrentByHash(apiKey, hash);
	const files = torrent?.files ?? [];
	if (!torrent || !torrent.download_finished || !torrent.download_present || files.length === 0)
		return '';

	const file =
		(targetFilename ? matchFileByName(files, targetFilename) : undefined) ??
		files.reduce((prev, current) => ((prev.size || 0) > (current.size || 0) ? prev : current));

	const downloadResult = await requestDownloadLink(apiKey, {
		torrent_id: torrent.id,
		file_id: file.id,
	});
	if (!downloadResult.success || !downloadResult.data) return '';

	return downloadResult.data;
};
