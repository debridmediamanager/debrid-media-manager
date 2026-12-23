import {
	addHashAsMagnet,
	deleteTorrent,
	getTorrentInfo,
	selectFiles,
	unrestrictLink,
} from '@/services/realDebrid';
import type { TorrentInfoResponse } from '@/services/types';
import type { BookRecord } from './catalog';
import { BookNotFoundError, samePath, type RangeReader, type Span } from './locate';
import { NotCachedError } from './providers';
import { locateRarFile } from './rar';

/**
 * RD caches a selection. The catalog checked "all", and selecting just one
 * ebook from a cached collection started a fresh download. A new ID can
 * briefly return 404 on either info or selection. Retry only on that ID.
 */
async function cachedSelection(
	key: string,
	id: string,
	hash: string
): Promise<TorrentInfoResponse> {
	let selected = false;
	for (let attempt = 0; attempt < 8; attempt++) {
		if (attempt) await new Promise((resolve) => setTimeout(resolve, 400));
		try {
			const info = await getTorrentInfo(key, id, false);
			if (info.id !== id || info.hash?.toLowerCase() !== hash.toLowerCase())
				throw new BookNotFoundError('The collection does not match');
			if (info.status === 'downloaded') return info;
			if (info.status === 'waiting_files_selection') {
				if (!selected) {
					await selectFiles(key, id, ['all'], false);
					selected = true;
				}
			} else if (info.status !== 'magnet_conversion' && info.status !== 'queued') break;
		} catch (error) {
			if ((error as { response?: { status?: number } })?.response?.status !== 404)
				throw error;
		}
	}
	throw new NotCachedError('Real-Debrid did not return a cached collection');
}

async function outerFile(
	key: string,
	book: BookRecord,
	info: TorrentInfoResponse,
	read: RangeReader | undefined,
	ipAddress: string
): Promise<Span> {
	if (
		info.links?.length !== 1 ||
		!info.links[0] ||
		!info.files?.length ||
		info.files.some((file) => file.selected !== 1)
	)
		throw new BookNotFoundError('Expected one link for the complete collection');
	const matches = info.files.filter((file) => samePath(file.path, book.path));
	if (matches.length !== 1) throw new BookNotFoundError('Expected one matching file');
	const file = matches[0];
	if (
		!Number.isSafeInteger(file.bytes) ||
		file.bytes <= 0 ||
		(!book.member && file.bytes !== book.size)
	)
		throw new BookNotFoundError('Unexpected file size');

	// Authorize the IP reading the file, even though API calls go through DMM.
	const { download, filesize, filename } = await unrestrictLink(
		key,
		info.links[0],
		ipAddress,
		false
	);
	if (!download || !Number.isSafeInteger(filesize) || filesize < file.bytes)
		throw new BookNotFoundError('Invalid download size or link');
	const part = { url: download, size: filesize };
	if (info.files.length === 1 && filesize === file.bytes)
		return { parts: [part], start: 0, length: filesize };
	if (!/\.rar$/i.test(filename)) throw new BookNotFoundError('Expected a stored RAR');
	if (!read) throw new Error('A local reader is needed for Real-Debrid archives');
	return locateRarFile(part, book.path, file.bytes, read, book.rdHeaderOffset);
}

/**
 * addHashAsMagnet requires a 201 and RD creates a distinct ID even when
 * the account holds the same hash already. Never find a deletion target
 * by hash. Keep the new ID alive through the caller's final range read.
 */
export async function openRealDebridBook(
	key: string,
	book: BookRecord,
	read?: RangeReader,
	ipAddress = '',
	warn: () => void = () => {}
): Promise<{ span: Span; release: () => Promise<void> }> {
	const id = await addHashAsMagnet(key, book.btih, false, { names: [book.path, book.title] });
	if (typeof id !== 'string' || !/^[a-z0-9]+$/i.test(id))
		throw new Error('Real-Debrid did not return a torrent ID');
	let cleanup: Promise<void> | undefined;
	const release = () => (cleanup ??= deleteTorrent(key, id, false).catch(warn));
	try {
		const info = await cachedSelection(key, id, book.btih);
		return { span: await outerFile(key, book, info, read, ipAddress), release };
	} catch (error) {
		await release();
		throw error;
	}
}
