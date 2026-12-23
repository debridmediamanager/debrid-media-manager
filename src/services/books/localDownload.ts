import { prepareAllDebridBook } from './allDebridClient';
import { resolveBookSpan } from './bookSpan';
import type { BookRecord } from './catalog';
import { readAcross, type RangeReader } from './locate';
import { openRealDebridBook } from './realDebridBooks';

// Both CDNs serve ranges without allowing page JavaScript to read them.
// A server relay would also use a different public IP from the reader.
export class ExtensionRequired extends Error {}
const maxChunk = 1 * 1024 * 1024;
type Request =
	{ op: 'ping'; provider: 'rd' | 'ad' } | { op: 'read'; url: string; start: number; end: number };
function extension(request: Request): Promise<ArrayBuffer> {
	const id = crypto.randomUUID();
	const ping = request.op === 'ping';
	const origin = window.location.origin;
	return new Promise((resolve, reject) => {
		const finish = () => {
			window.clearTimeout(timer);
			window.removeEventListener('message', onMessage);
		};
		const failed = () => {
			finish();
			reject(
				ping
					? new ExtensionRequired()
					: new Error(
							'The extension could not read this book. Check its site permissions and try again.'
						)
			);
		};
		function onMessage(event: MessageEvent) {
			const data = event.data;
			if (
				event.source !== window ||
				event.origin !== origin ||
				data?.type !== 'dmm-books-response' ||
				data.id !== id
			)
				return;
			if (data.ok !== true) return failed();
			if (
				!ping &&
				(!(data.bytes instanceof ArrayBuffer) ||
					data.bytes.byteLength !== request.end - request.start + 1)
			)
				return failed();
			finish();
			resolve(ping ? new ArrayBuffer(0) : data.bytes);
		}
		const timer = window.setTimeout(failed, ping ? 2000 : 45000);
		window.addEventListener('message', onMessage);
		window.postMessage({ type: 'dmm-books-request', id, ...request }, origin);
	});
}

export const readBookRange: RangeReader = async (url, start, end) => {
	if (
		!Number.isSafeInteger(start) ||
		!Number.isSafeInteger(end) ||
		start < 0 ||
		end < start ||
		end - start >= maxChunk
	)
		throw new Error('Invalid book range');
	return new Uint8Array(await extension({ op: 'read', url, start, end }));
};

async function openAd(key: string, book: BookRecord, warn: () => void) {
	const { url, size, release } = await prepareAllDebridBook(key, book, warn);
	return { span: { parts: [{ url, size }], start: 0, length: size }, release };
}

export async function downloadLocalBook(
	provider: 'rd' | 'ad',
	key: string,
	book: BookRecord,
	ip?: string,
	warn: () => void = () => {}
) {
	// Check support before creating anything in the user's library.
	await extension({ op: 'ping', provider });
	const beforeUnload = (event: BeforeUnloadEvent) => {
		event.preventDefault();
		event.returnValue = true;
	};
	window.addEventListener('beforeunload', beforeUnload);
	try {
		const opened =
			provider === 'ad'
				? await openAd(key, book, warn)
				: await openRealDebridBook(key, book, readBookRange, ip, warn);
		try {
			if (!book.member && opened.span.length !== book.size)
				throw new Error('The file size does not match the catalog.');
			const { span, filename } = await resolveBookSpan(book, opened.span, readBookRange);
			if (!Number.isSafeInteger(book.size) || book.size <= 0 || span.length !== book.size)
				throw new Error('The book size does not match the catalog.');
			const chunks: BlobPart[] = [];
			for (let offset = 0; offset < span.length; offset += maxChunk) {
				const chunk = await readAcross(
					span.parts,
					span.start + offset,
					Math.min(maxChunk, span.length - offset),
					readBookRange
				);
				chunks.push(chunk as Uint8Array<ArrayBuffer>);
			}
			return { filename, blob: new Blob(chunks, { type: 'application/octet-stream' }) };
		} finally {
			await opened.release();
		}
	} finally {
		window.removeEventListener('beforeunload', beforeUnload);
	}
}
