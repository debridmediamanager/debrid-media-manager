import { ArchiveError } from '@/services/books/archive';
import { getBook } from '@/services/books/catalog';
import { BookNotFoundError, rangesAcross } from '@/services/books/locate';
import {
	BookProvider,
	ENABLED_PROVIDERS,
	NotCachedError,
	PROVIDER_NAMES,
} from '@/services/books/providers';
import { accountRefusal } from '@/services/books/refusal';
import { resolveBook, streamSpan } from '@/services/books/resolve';
import { RATE_LIMIT_CONFIGS } from '@/services/rateLimit/configs';
import { checkRateLimitFor } from '@/services/rateLimit/withRateLimit';
import { getClientIpFromRequest } from '@/utils/clientIp';
import { readBearerKey } from '@/utils/providerKeyHeader';
import { requireSponsor } from '@/utils/requireSponsor';
import { NextApiRequest, NextApiResponse } from 'next';

export const config = { api: { responseLimit: false } };

const PROVIDERS = new Set<BookProvider>(ENABLED_PROVIDERS);

/**
 * POST {id, md5, provider[, stream]} with the user's key for that service as `Authorization: Bearer`.
 *
 * For Real-Debrid and AllDebrid, omit the key. Returns the selected record for local resolution.
 * For TorBox and Premiumize, DMM finds the book and answers `{kind: 'ranges', ranges, length, filename}`: the
 * byte ranges of the user's own links that hold it (the whole file, a member of a
 * tar or zip, or of the zip TorBox and Premiumize pack a many-file torrent into,
 * which is most of them). The browser fetches them from the service itself, so no
 * book passes through DMM: TorBox's CDN allows debridmediamanager.com's range
 * reads and Premiumize's allows any origin (checked 2026-12-19).
 * With `stream: true` the slice is instead read here and streamed as an attachment,
 * for a browser that could not fetch it from the service directly.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	const sponsor = await requireSponsor(req, res);
	if (!sponsor) return;
	if (
		!(await checkRateLimitFor(
			`sponsor:${sponsor.shortId}`,
			RATE_LIMIT_CONFIGS.booksDownload,
			res
		))
	) {
		return res.status(429).json({ error: 'Too many downloads, wait a minute' });
	}
	const key = readBearerKey(req);
	const id = Number(req.body?.id);
	const provider = req.body?.provider as BookProvider;
	if (provider !== 'ad' && provider !== 'rd' && !key)
		return res.status(400).json({ error: 'Log in to the debrid service first' });
	if (!Number.isInteger(id) || id <= 0 || !PROVIDERS.has(provider)) {
		return res.status(400).json({ error: 'Unknown book or service' });
	}

	const book = await getBook(id);
	if (!book) return res.status(404).json({ error: 'This book is no longer in the catalog' });
	// The loader reassigns numeric IDs on every catalog swap. Compare the
	// selected content before creating a provider transfer, including on fallback.
	if (!book.md5 || !/^[a-f0-9]{32}$/.test(book.md5) || book.md5 !== req.body?.md5) {
		return res.status(409).json({
			error: 'This book could not be verified. Reload the page and search again.',
		});
	}
	const name = PROVIDER_NAMES[provider];
	if (!book.providers.includes(provider)) {
		return res.status(409).json({ error: `${name} was not seen holding this book` });
	}

	// The extension reads these providers on the sponsor's IP. The caller needs
	// the current catalog coordinates, never a server-side unlock or proxy.
	if (provider === 'ad' || provider === 'rd') {
		res.setHeader('Cache-Control', 'private, no-store');
		return res.status(200).json({
			kind: 'local',
			book,
			...(provider === 'rd' ? { ip: getClientIpFromRequest(req) } : {}),
		});
	}
	let resolved;
	try {
		resolved = await resolveBook(book, provider, key!);
	} catch (error) {
		if (error instanceof NotCachedError) {
			return res.status(410).json({ error: `${name} no longer has this book cached` });
		}
		if (error instanceof BookNotFoundError || error instanceof ArchiveError) {
			return res
				.status(502)
				.json({ error: `${name} lists this torrent differently: ${error.message}` });
		}
		const refusal = accountRefusal(error, name);
		// Marked, because an ended sponsorship is a 401 too and no other service helps there.
		if (refusal) return res.status(401).json({ error: refusal, accountRefused: true });
		console.error('[books] resolve failed', { id, provider, error: (error as Error)?.message });
		return res.status(502).json({ error: `Could not reach ${name}. Try again.` });
	}

	if (req.body?.stream !== true) {
		return res.status(200).json({
			kind: 'ranges',
			ranges: rangesAcross(resolved.span.parts, resolved.span.start, resolved.span.length),
			length: resolved.span.length,
			filename: resolved.filename,
		});
	}
	res.status(200);
	res.setHeader('Content-Type', 'application/octet-stream');
	res.setHeader('Content-Length', String(resolved.span.length));
	res.setHeader(
		'Content-Disposition',
		`attachment; filename="${resolved.filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(resolved.filename)}`
	);
	res.setHeader('Cache-Control', 'no-store');
	try {
		for await (const chunk of streamSpan(resolved.span)) {
			if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
		}
		res.end();
	} catch (error) {
		console.error('[books] stream failed', { id, provider, error: (error as Error)?.message });
		res.destroy();
	}
}
