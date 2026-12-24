import {
	showInfoForAD,
	showInfoForDL,
	showInfoForOC,
	showInfoForPM,
	showInfoForPT,
	showInfoForRD,
	showInfoForTB,
} from '@/components/showInfo/index';
import { getMagnetLinks, isAdStatusReady } from '@/services/allDebrid';
import { getTorrentInfo } from '@/services/realDebrid';
import { TorrentInfoResponse } from '@/services/types';
import UserTorrentDB from '@/torrent/db';
import { UserTorrent, UserTorrentStatus } from '@/torrent/userTorrent';
import { filenameParse } from '@/utils/filenameParse';
import { defaultPlayer } from '@/utils/settings';
import { every, some } from 'lodash';
import { Dispatch, SetStateAction } from 'react';
import Modal from '../components/modals/modal';
import type { DialogPoster } from '../components/modals/types';
import { handleReinsertTorrentinRd } from './addMagnet';
import { handleDeleteRdTorrent } from './deleteTorrent';
import { getRdStatus } from './fetchTorrents';
import { fetchLatestRDTorrents } from './libraryFetching';
import { checkArithmeticSequenceInFilenames, isVideo } from './selectable';
import { isWebDownloadRowId } from './torboxWebDownload';

export async function handleShowInfoForRD(
	t: UserTorrent,
	rdKey: string,
	setUserTorrentsList: (fn: (prev: UserTorrent[]) => UserTorrent[]) => void,
	torrentDB: UserTorrentDB,
	setSelectedTorrents: Dispatch<SetStateAction<Set<string>>>,
	poster?: DialogPoster
) {
	Modal.showLoading();
	let info: TorrentInfoResponse;
	try {
		info = await getTorrentInfo(rdKey, t.id.substring(3));
	} catch (error) {
		Modal.close();
		throw error;
	}

	// A row is drawn again only when it is a new object, so it is replaced, never edited
	const changes: Partial<UserTorrent> = {};

	if (t.status === UserTorrentStatus.waiting || t.status === UserTorrentStatus.downloading) {
		const selectedFiles = info.files.filter((f) => f.selected);
		Object.assign(changes, {
			progress: info.progress,
			seeders: info.seeders,
			speed: info.speed,
			status: getRdStatus(info),
			serviceStatus: info.status,
			links: info.links,
			selectedFiles: selectedFiles.map((f, idx) => ({
				fileId: f.id,
				filename: f.path,
				filesize: f.bytes,
				link: selectedFiles.length === info.links.length ? info.links[idx] : '',
			})),
		});
	}

	const filenames = info.files.map((f) => f.path);
	const torrentAndFiles = [t.filename, ...filenames];
	const hasEpisodes = checkArithmeticSequenceInFilenames(filenames);

	if (t.typeSetByHand) {
		// the user has said what it is
	} else if (
		t.mediaType !== 'other' &&
		(every(torrentAndFiles, (f) => !isVideo({ path: f })) ||
			(info.progress === 100 &&
				info.files.filter((f) => f.selected).length !== info.links.length &&
				info.links.length === 1))
	) {
		Object.assign(changes, { mediaType: 'other', title: t.filename, info: undefined });
	} else if (
		t.mediaType === 'movie' &&
		(hasEpisodes ||
			some(torrentAndFiles, (f) => /s\d\d\d?.?e\d\d\d?/i.test(f)) ||
			some(torrentAndFiles, (f) => /season.?\d+/i.test(f)) ||
			some(torrentAndFiles, (f) => /episodes?\s?\d+/i.test(f)) ||
			some(torrentAndFiles, (f) => /\b[a-fA-F0-9]{8}\b/.test(f)))
	) {
		Object.assign(changes, { mediaType: 'tv', info: filenameParse(t.filename, true) });
	} else if (
		t.mediaType === 'tv' &&
		!hasEpisodes &&
		every(torrentAndFiles, (f) => !/s\d\d\d?.?e\d\d\d?/i.test(f)) &&
		every(torrentAndFiles, (f) => !/season.?\d+/i.test(f)) &&
		every(torrentAndFiles, (f) => !/episodes?\s?\d+/i.test(f)) &&
		every(torrentAndFiles, (f) => !/\b[a-fA-F0-9]{8}\b/.test(f))
	) {
		Object.assign(changes, { mediaType: 'movie', info: filenameParse(t.filename) });
	}

	// In one go: the library's setter starts from the list as it was drawn, so a second
	// update in a row would undo the first
	const row: UserTorrent = { ...t, ...changes };
	if (Object.keys(changes).length > 0) {
		setUserTorrentsList((prev) => prev.map((i) => (i.id === t.id ? { ...i, ...changes } : i)));
		await torrentDB.add(row);
	}

	// Define handlers and pass into the modal to avoid window globals
	const onDeleteRd = async (key: string, id: string) => {
		await handleDeleteRdTorrent(key, id);
		setUserTorrentsList((prev) => prev.filter((torrent) => torrent.id !== id));
		await torrentDB.deleteById(id);
		setSelectedTorrents((prev) => {
			prev.delete(id);
			return new Set(prev);
		});
		Modal.close();
	};

	const onReinsertRd = async (
		key: string,
		torrent: UserTorrent,
		reload: boolean,
		selectedFileIds?: string[]
	) => {
		const baseForReinsert: UserTorrent = {
			...row,
			id: torrent.id,
			hash: torrent.hash,
		};

		const newId = await handleReinsertTorrentinRd(
			key,
			baseForReinsert,
			reload,
			selectedFileIds
		);

		let newInfo: TorrentInfoResponse | undefined;
		try {
			newInfo = await getTorrentInfo(key, newId.substring(3));
		} catch (error) {
			console.error('Failed to fetch reinserted torrent info', error);
		}

		const addedDate = newInfo?.added
			? new Date(newInfo.added)
			: baseForReinsert.added
				? new Date(baseForReinsert.added)
				: new Date();

		let updatedTorrent: UserTorrent | undefined;

		setUserTorrentsList((prev) => {
			const existing = prev.find((item) => item.id === torrent.id);
			const base = existing ? { ...existing, ...changes } : { ...baseForReinsert };
			updatedTorrent = {
				...base,
				id: newId,
				added: addedDate,
				...(newInfo
					? {
							serviceStatus: newInfo.status,
							status: getRdStatus(newInfo),
							progress: newInfo.progress,
							seeders: newInfo.seeders,
							speed: newInfo.speed,
							links: newInfo.links,
						}
					: {}),
			};
			const filtered = prev.filter((item) => item.id !== torrent.id);
			return [...filtered, updatedTorrent!];
		});

		const dbRecord = updatedTorrent ?? {
			...baseForReinsert,
			id: newId,
			added: addedDate,
		};

		await torrentDB.upsert(dbRecord);
		await torrentDB.deleteById(torrent.id);

		setSelectedTorrents((prev) => {
			prev.delete(torrent.id);
			return new Set(prev);
		});

		Modal.close();
	};

	void showInfoForRD(
		window.localStorage.getItem('settings:player') || defaultPlayer,
		rdKey,
		info,
		'',
		'movie',
		undefined,
		{
			poster,
			onDeleteRd,
			onReinsertRd,
			onRefreshRd: async () => {
				await fetchLatestRDTorrents(
					rdKey,
					torrentDB,
					setUserTorrentsList,
					(loading) => console.log('Loading:', loading),
					(syncing) => console.log('Syncing:', syncing),
					setSelectedTorrents,
					2
				);
			},
		}
	);
}

export async function handleShowInfoForAD(t: UserTorrent, adKey: string, poster?: DialogPoster) {
	let player = window.localStorage.getItem('settings:player') || defaultPlayer;
	if (player === 'realdebrid') {
		alert('No player selected');
	}
	const info = t.adData!;
	// The library listing carries no files, so a Ready magnet's are fetched on open.
	if (!info.links?.length && isAdStatusReady(info)) {
		info.links = await getMagnetLinks(adKey, info.id).catch(() => []);
	}
	await showInfoForAD(player, adKey, info, '', undefined, { poster });
}

export async function handleShowInfoForTB(
	t: UserTorrent,
	tbKey: string,
	setUserTorrentsList: (fn: (prev: UserTorrent[]) => UserTorrent[]) => void,
	setSelectedTorrents: Dispatch<SetStateAction<Set<string>>>,
	poster?: DialogPoster
) {
	if (!t.tbData) {
		alert(`No TorBox data available for: ${t.title}`);
		return;
	}

	const onDeleteTb = async (key: string, id: string) => {
		const { handleDeleteTbTorrent } = await import('./deleteTorrent');
		await handleDeleteTbTorrent(key, id);
		setUserTorrentsList((prev) => prev.filter((torrent) => torrent.id !== id));
		setSelectedTorrents((prev) => {
			prev.delete(id);
			return new Set(prev);
		});
		Modal.close();
	};

	const player = window.localStorage.getItem('settings:player') || defaultPlayer;
	void showInfoForTB(
		player,
		tbKey,
		t.tbData,
		undefined,
		{ onDeleteTb, poster },
		isWebDownloadRowId(t.id)
	);
}

export async function handleShowInfoForPM(
	t: UserTorrent,
	pmKey: string,
	setUserTorrentsList: (fn: (prev: UserTorrent[]) => UserTorrent[]) => void,
	setSelectedTorrents: Dispatch<SetStateAction<Set<string>>>,
	shouldDownloadMagnets?: boolean,
	poster?: DialogPoster
) {
	const onDeletePm = async (key: string, id: string) => {
		const { handleDeletePmTorrent } = await import('./deleteTorrent');
		await handleDeletePmTorrent(key, id);
		setUserTorrentsList((prev) => prev.filter((torrent) => torrent.id !== id));
		setSelectedTorrents((prev) => {
			prev.delete(id);
			return new Set(prev);
		});
		Modal.close();
	};

	const player = window.localStorage.getItem('settings:player') || defaultPlayer;
	await showInfoForPM(player, pmKey, t, shouldDownloadMagnets, { onDeletePm, poster });
}

export async function handleShowInfoForOC(
	t: UserTorrent,
	ocKey: string,
	setUserTorrentsList: (fn: (prev: UserTorrent[]) => UserTorrent[]) => void,
	setSelectedTorrents: Dispatch<SetStateAction<Set<string>>>,
	shouldDownloadMagnets?: boolean,
	poster?: DialogPoster
) {
	const onDeleteOc = async (key: string, id: string) => {
		const { handleDeleteOcTorrent } = await import('./deleteTorrent');
		await handleDeleteOcTorrent(key, id);
		setUserTorrentsList((prev) => prev.filter((torrent) => torrent.id !== id));
		setSelectedTorrents((prev) => {
			prev.delete(id);
			return new Set(prev);
		});
		Modal.close();
	};

	const player = window.localStorage.getItem('settings:player') || defaultPlayer;
	await showInfoForOC(player, ocKey, t, shouldDownloadMagnets, { onDeleteOc, poster });
}

export async function handleShowInfoForDL(
	t: UserTorrent,
	dlKey: string,
	setUserTorrentsList: (fn: (prev: UserTorrent[]) => UserTorrent[]) => void,
	setSelectedTorrents: Dispatch<SetStateAction<Set<string>>>,
	shouldDownloadMagnets?: boolean,
	poster?: DialogPoster
) {
	const onDeleteDl = async (key: string, id: string) => {
		const { handleDeleteDlTorrent } = await import('./deleteTorrent');
		await handleDeleteDlTorrent(key, id);
		setUserTorrentsList((prev) => prev.filter((torrent) => torrent.id !== id));
		setSelectedTorrents((prev) => {
			prev.delete(id);
			return new Set(prev);
		});
		Modal.close();
	};

	const player = window.localStorage.getItem('settings:player') || defaultPlayer;
	await showInfoForDL(player, dlKey, t, shouldDownloadMagnets, { onDeleteDl, poster });
}

export async function handleShowInfoForPT(
	t: UserTorrent,
	ptKey: string,
	setUserTorrentsList: (fn: (prev: UserTorrent[]) => UserTorrent[]) => void,
	setSelectedTorrents: Dispatch<SetStateAction<Set<string>>>,
	shouldDownloadMagnets?: boolean,
	poster?: DialogPoster
) {
	const onDeletePt = async (key: string, id: string) => {
		const { handleDeletePtTorrent } = await import('./deleteTorrent');
		if (!(await handleDeletePtTorrent(key, id))) return;
		setUserTorrentsList((prev) => prev.filter((torrent) => torrent.id !== id));
		setSelectedTorrents((prev) => {
			prev.delete(id);
			return new Set(prev);
		});
		Modal.close();
	};

	await showInfoForPT(ptKey, t, shouldDownloadMagnets, { onDeletePt, poster });
}
