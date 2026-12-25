import {
	flattenMagnetFiles,
	isAdStatusReady,
	type MagnetFile,
	type MagnetStatus,
	waitForAdRateLimit,
} from '@/services/allDebrid';
import { normalizeHash, toMagnetUri } from '@/utils/extractHashes';
import { samePath } from './locate';

type PreparedBook = { url: string; size: number; release: () => Promise<void> };
type Upload = { id: number; hash: string; ready: boolean; error?: unknown };
type Listing = { id: string | number; files: MagnetFile[]; error?: unknown };

const unavailable = 'AllDebrid could not prepare this book. Try again later.';
const notCached = 'AllDebrid no longer has this collection cached.';
const noCleanup = async () => {};

// The shared Axios client retries writes after 5xx. AD deduplicates adds and even
// reuses deleted IDs, so a replayed delete could remove a later addition. Use the
// same v4.1 forms without replay, redirects or logging provider messages/URLs.
async function post<T>(key: string, route: string, form: Record<string, string>): Promise<T> {
	await waitForAdRateLimit();
	let code: unknown;
	try {
		const response = await fetch('https://api.alldebrid.com/v4.1/' + route, {
			method: 'POST',
			headers: { Authorization: 'Bearer ' + key },
			body: new URLSearchParams(form),
			redirect: 'error',
			credentials: 'omit',
			signal: AbortSignal.timeout(15000),
		});
		if (response.ok) {
			const result = await response.json();
			if (result?.status === 'success' && result.data) return result.data;
			// A refused key is a 200 too; the code alone tells it from an outage.
			code = result?.error?.code;
		}
	} catch {
		// Network and parse errors can include the request or provider response.
	}
	throw Object.assign(new Error(unavailable), { code });
}

async function library(key: string) {
	const { magnets, fullsync } = await post<{ magnets: MagnetStatus[]; fullsync?: boolean }>(
		key,
		'magnet/status',
		{ _fresh: String(Date.now()) }
	);
	if (
		fullsync === false ||
		!Array.isArray(magnets) ||
		magnets.some((m) => !Number.isSafeInteger(m?.id) || m.id <= 0 || !normalizeHash(m.hash)) ||
		new Set(magnets.map((m) => m.id)).size !== magnets.length
	)
		throw new Error(unavailable);
	return magnets;
}

function matching(magnets: MagnetStatus[], hash: string) {
	const matches = magnets.filter((m) => normalizeHash(m.hash) === hash);
	if (matches.length > 1) throw new Error(unavailable);
	return matches[0];
}

// Serialize preparation and cleanup for one collection across tabs. No key in
// the lock name. Older browsers serialize Books operations within this tab.
let pending = Promise.resolve();
async function serialized<T>(hash: string, work: () => Promise<T>): Promise<T> {
	if (typeof navigator !== 'undefined' && navigator.locks)
		return navigator.locks.request('dmm:books:ad:' + hash, work);
	const result = pending.then(work);
	pending = result.then(noCleanup, noCleanup);
	return result;
}

async function prepare(
	key: string,
	hash: string,
	path: string,
	warn: () => void
): Promise<PreparedBook> {
	const before = await library(key);
	const existing = matching(before, hash);
	let id: number;
	let cleanup = noCleanup;
	try {
		if (existing) {
			if (!isAdStatusReady(existing))
				throw new Error('This collection is not ready in your AllDebrid library.');
			id = existing.id;
		} else {
			const start = Math.floor(Date.now() / 1000);
			const { magnets } = await post<{ magnets: Upload[] }>(key, 'magnet/upload', {
				'magnets[]': toMagnetUri(hash),
			});
			const end = Math.floor(Date.now() / 1000);
			const upload = magnets?.[0];
			if (
				!upload ||
				magnets.length !== 1 ||
				upload.error ||
				normalizeHash(upload.hash) !== hash ||
				!Number.isSafeInteger(upload.id) ||
				upload.id <= 0 ||
				before.some((m) => m.id === upload.id)
			)
				throw new Error(unavailable);
			id = upload.id;

			// A stale cache flag can start an uncached add. Only remove a fresh,
			// positively identified entry. A missing timestamp or an old ID stays.
			// A status read is safe to retry. Never repeat the upload or delete.
			const currentLibrary = await library(key)
				.catch(() => library(key))
				.catch((error) => {
					warn();
					throw error;
				});
			const added = matching(currentLibrary, hash);
			if (!added || added.id !== id) {
				warn();
				throw new Error(unavailable);
			}
			const stamp = added.uploadDate;
			if (
				stamp !== undefined &&
				Number.isSafeInteger(stamp) &&
				stamp >= start &&
				stamp <= end
			) {
				cleanup = async () => {
					const current = matching(await library(key), hash);
					if (current?.id === id && current.uploadDate === stamp)
						await post(key, 'magnet/delete', { id: String(id) });
				};
			} else {
				// An uncertain timestamp (including clock skew) cannot establish ownership.
				warn();
			}
			if (upload.ready !== true) throw new Error(notCached);
			if (!isAdStatusReady(added)) throw new Error(unavailable);
		}

		const { magnets } = await post<{ magnets: Listing[] }>(key, 'magnet/files', {
			'id[]': String(id),
		});
		const listing = magnets?.[0];
		if (
			!listing ||
			magnets.length !== 1 ||
			String(listing.id) !== String(id) ||
			listing.error ||
			!Array.isArray(listing.files)
		)
			throw new Error(unavailable);
		const files = flattenMagnetFiles(listing.files).filter((file) => samePath(file.n, path));
		if (files.length !== 1 || !files[0].l)
			throw new Error('AllDebrid did not list a unique file for this book.');
		const { link, filesize } = await post<{ link: string; filesize: number }>(
			key,
			'link/unlock',
			{ link: files[0].l }
		);
		if (!Number.isSafeInteger(filesize) || filesize <= 0 || filesize !== files[0].s)
			throw new Error(unavailable);
		try {
			if (typeof link !== 'string') throw new Error(unavailable);
			const url = new URL(link);
			if (url.protocol !== 'https:' || url.username || url.password)
				throw new Error(unavailable);
		} catch {
			throw new Error(unavailable);
		}
		let released: Promise<void> | undefined;
		return {
			url: link,
			size: filesize,
			release: () => (released ??= serialized(hash, cleanup).catch(warn)),
		};
	} catch (error) {
		await cleanup().catch(warn);
		throw error;
	}
}

export function prepareAllDebridBook(
	key: string,
	book: { btih: string; path: string },
	warn: () => void = () => {}
): Promise<PreparedBook> {
	const hash = normalizeHash(book.btih);
	if (!hash || !book.path || !key) return Promise.reject(new Error(unavailable));
	return serialized(hash, () => prepare(key, hash, book.path, warn));
}
