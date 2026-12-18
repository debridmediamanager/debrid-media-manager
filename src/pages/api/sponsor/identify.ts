import { identifyItems, MAX_ITEMS, parseItems } from '@/pages/api/library/identify';
import { validateDmmApiKeyHeader } from '@/pages/api/zurg/auth';
import { cachedSources, namedPlacesFewer, type PlaceRequest } from '@/services/placement';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import type { LibraryIdentification } from '@/utils/libraryIdentify';
import type { NextApiRequest, NextApiResponse } from 'next';

const IMDB_ID = /^tt\d{7,}$/;
/** Files across a request's items that may be placed to check a by-name answer. */
const MAX_FILES = 2000;
/** Items a request may have checked so; the rest are answered by name alone. */
const MAX_CHECKED = 20;
/** Time the checks may take; an item past it is answered by name alone. */
const BUDGET_MS = 20_000;

/**
 * The id and files an item may send beside its name (`{"imdbId": "tt…", "files": [{path, folder?,
 * duration?}]}`, as /api/sponsor/place takes them): the release as the caller holds it. Null where
 * either is missing or malformed.
 */
function heldRelease(raw: unknown, name: string): PlaceRequest | null {
	const { imdbId, files } = (raw ?? {}) as { imdbId?: unknown; files?: unknown };
	if (typeof imdbId !== 'string' || !IMDB_ID.test(imdbId) || !Array.isArray(files)) return null;
	const parsed: PlaceRequest['files'] = [];
	for (const file of files) {
		const { path, folder, duration } = (file ?? {}) as Record<string, unknown>;
		if (typeof path !== 'string' || !path || path.length > 1024) return null;
		parsed.push({
			path,
			folder: typeof folder === 'string' ? folder : null,
			...(typeof duration === 'number' && Number.isFinite(duration) && duration > 0
				? { duration }
				: {}),
		});
	}
	return parsed.length ? { name, hash: null, imdbId, files: parsed } : null;
}

/**
 * The library page's filename identification, for a sponsor's own tools: the same request, answers
 * and HashIdentification cache as /api/library/identify, gated on an active sponsor's DMM API key in
 * `x-api-key`. An item may also send the id and files the caller holds for the release: a show the
 * name names yields to that id where it places fewer of the files (`namedPlacesFewer`), as
 * /api/sponsor/place keeps the id sent: `Die.schweizer.Familie.Robinson.S01.GERMAN.DUBBED` names the
 * 1975 Swiss Family Robinson, where all 50 of its files are Flone of the Mysterious Island's.
 */
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (!(await validateDmmApiKeyHeader(req, res, { surface: 'sponsor-api' }))) return;
	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST');
		return res.status(405).json({ error: 'Method not allowed' });
	}
	const items = parseItems(req.body);
	if (!items) {
		return res.status(400).json({
			error: `Expected {"items": [{"filename": string, "hash"?: string, "imdbId"?: string, "files"?: [{"path": string}]}]} with 1-${MAX_ITEMS} items`,
		});
	}
	const raw = ((req.body as { items: unknown[] }).items ?? []) as unknown[];
	try {
		const answered = await identifyItems(items);
		const deadline = Date.now() + BUDGET_MS;
		let files = 0;
		let checked = 0;
		const results = await Promise.all(
			answered.results.map(async (result, n): Promise<LibraryIdentification | null> => {
				const held = heldRelease(raw[n], items[n].filename);
				if (!result || result.kind !== 'tv' || !held || held.imdbId === result.imdbId)
					return result;
				files += held.files.length;
				if (files > MAX_FILES || ++checked > MAX_CHECKED) return result;
				if (!(await namedPlacesFewer(held, result.imdbId, cachedSources, deadline)))
					return result;
				const found = (await cachedSources.find(held.imdbId!))?.tv_results?.[0];
				const year = Number(String(found?.first_air_date ?? '').slice(0, 4));
				return {
					...result,
					imdbId: held.imdbId!,
					title: typeof found?.name === 'string' ? found.name : result.title,
					year: year > 0 ? year : null,
				};
			})
		);
		return res.status(200).json({ ...answered, results });
	} catch (error) {
		console.error('Failed to identify sponsor filenames', error);
		return res.status(500).json({ error: 'Internal server error' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.sponsorIdentify);
