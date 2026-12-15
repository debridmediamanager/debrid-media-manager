import {
	deleteMagnet,
	getMagnetLinks,
	getMagnetStatus,
	getMagnetStatusAd,
	unlockLink,
	uploadMagnet,
} from '@/services/allDebrid';
import { checkRateLimitFor } from '@/services/rateLimit/withRateLimit';
import { rdNamesOnRecord } from '@/services/rdNamesOnRecord';
import {
	addHashAsMagnet,
	deleteTorrent as deleteRdTorrent,
	getTorrentInfo as getRdTorrentInfo,
	getUserTorrentsList,
	selectFiles,
	unrestrictLink,
} from '@/services/realDebrid';
import { repository as db } from '@/services/repository';
import {
	createTorrent,
	deleteTorrent as deleteTbTorrent,
	getTorrentList,
	requestDownloadLink,
} from '@/services/torbox';
import { MissingProviderKeyError, ProviderProbeError } from '@/services/torznab/providerCache';
import type { SearchType } from '@/services/torznab/resolve';
import { CACHED_SEEDERS, parseFeedOptions, runSearch } from '@/services/torznab/search';
import { torznabSearchBudget } from '@/services/torznab/searchBudget';
import type { TorBoxTorrentInfo } from '@/services/types';
import { handleSelectFilesInRd } from '@/utils/addMagnet';
import { delay } from '@/utils/delay';
import { extractTorrentInputs } from '@/utils/extractHashes';
import type { NextApiResponse } from 'next';

/**
 * The tools DMM's MCP endpoint (`/mcp`, see docs/mcp.md) offers. Each is a thin
 * wrapper over a function the site or the sponsor API already runs: the Torznab
 * search a sponsor's *arr uses, the availability tables `/api/sponsor/availability`
 * reads, and the provider clients the cast routes call from the server with the
 * user's own debrid key.
 *
 * Every page is capped. RD's client serialises every request dmm-01 sends to RD,
 * whoever's key it carries, so a tool that walked a whole library would hold up
 * every cast and Stremio play behind it. There is no bulk delete for the same
 * reason and because a model should not be one call away from clearing a library.
 */

export type Provider = 'rd' | 'tb' | 'ad';
export const PROVIDERS: readonly Provider[] = ['rd', 'tb', 'ad'];
const PROVIDER_NAMES: Record<Provider, string> = {
	rd: 'Real-Debrid',
	tb: 'TorBox',
	ad: 'AllDebrid',
};
/** The header each provider's key arrives in. Never a URL, never a tool argument. */
export const PROVIDER_KEY_HEADERS: Record<Provider, string> = {
	rd: 'x-rd-key',
	tb: 'x-tb-key',
	ad: 'x-ad-key',
};

export interface McpToolContext {
	shortId: string;
	keys: Partial<Record<Provider, string>>;
	clientIp: string;
	/** For the rate-limit headers the shared budget helpers write. */
	res: NextApiResponse;
}

/** A failure the caller should read: becomes an `isError` tool result, not a JSON-RPC error. */
export class ToolError extends Error {}

type Args = Record<string, unknown>;

export interface McpTool {
	name: string;
	title: string;
	description: string;
	inputSchema: Record<string, unknown>;
	annotations: {
		readOnlyHint: boolean;
		destructiveHint?: boolean;
		idempotentHint?: boolean;
		openWorldHint: boolean;
	};
	run(args: Args, ctx: McpToolContext): Promise<unknown>;
}

const INFO_HASH = /^[a-f0-9]{40}$/i;
const IMDB_ID = /^tt\d{1,10}$/;
const MAX_LIBRARY_PAGE = 100;
const DEFAULT_LIBRARY_PAGE = 50;
const MAX_SEARCH_RESULTS = 50;
const MAX_AVAILABILITY_HASHES = 100;

const providerProperty = {
	type: 'string',
	enum: PROVIDERS,
	description:
		'rd = Real-Debrid, tb = TorBox, ad = AllDebrid. The key goes in the x-rd-key, x-tb-key or x-ad-key header.',
};

function str(args: Args, name: string, required: true): string;
function str(args: Args, name: string, required?: false): string | undefined;
function str(args: Args, name: string, required = false): string | undefined {
	const value = args[name];
	if (value === undefined || value === null || value === '') {
		if (required) throw new ToolError(`"${name}" is required`);
		return undefined;
	}
	if (typeof value !== 'string') throw new ToolError(`"${name}" must be a string`);
	return value.trim();
}

function int(args: Args, name: string, min: number, max: number, fallback?: number) {
	const value = args[name];
	if (value === undefined || value === null) {
		if (fallback === undefined) throw new ToolError(`"${name}" is required`);
		return fallback;
	}
	if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
		throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
	}
	return value;
}

function bool(args: Args, name: string): boolean {
	const value = args[name];
	if (value === undefined || value === null) return false;
	if (typeof value !== 'boolean') throw new ToolError(`"${name}" must be true or false`);
	return value;
}

function provider(args: Args): Provider {
	const value = str(args, 'provider', true);
	if (!(PROVIDERS as readonly string[]).includes(value)) {
		throw new ToolError(`"provider" must be one of ${PROVIDERS.join(', ')}`);
	}
	return value as Provider;
}

function keyFor(ctx: McpToolContext, which: Provider): string {
	const key = ctx.keys[which];
	if (!key) {
		throw new ToolError(
			`No ${PROVIDER_NAMES[which]} key: add the ${PROVIDER_KEY_HEADERS[which]} header to this MCP server's configuration`
		);
	}
	return key;
}

/** RD and TorBox ids are numbers on TorBox and AllDebrid, short strings on RD. */
function torrentId(args: Args, which: Provider): string {
	const id = str(args, 'id', true);
	if (which === 'rd' ? !/^[A-Z0-9]{1,32}$/i.test(id) : !/^\d{1,15}$/.test(id)) {
		throw new ToolError(`"id" is not a ${PROVIDER_NAMES[which]} torrent id`);
	}
	return id;
}

const torrentIdProperty = {
	type: 'string',
	description:
		'The torrent id from list_library (RD: letters and digits; TorBox, AllDebrid: a number).',
};

function hashOrMagnet(args: Args): { hash: string; source: string } {
	const source = str(args, 'hash', true);
	const hash = INFO_HASH.test(source)
		? source.toLowerCase()
		: /^magnet:\?/i.test(source)
			? extractTorrentInputs(source)[0]?.hash
			: undefined;
	if (!hash) throw new ToolError('"hash" must be a 40-character info hash or a magnet link');
	return { hash, source };
}

function tbTorrents(data: TorBoxTorrentInfo[] | TorBoxTorrentInfo | null | undefined) {
	return Array.isArray(data) ? data : data ? [data] : [];
}

function tbSummary(t: TorBoxTorrentInfo) {
	return {
		id: String(t.id),
		name: t.name,
		hash: t.hash,
		bytes: t.size,
		status: t.download_state,
		progress: Math.round((t.progress ?? 0) * 100),
		added: t.created_at,
	};
}

/** Turns a provider's answer to a refused request into something a model can act on. */
function providerFailure(which: Provider, error: unknown): never {
	if (error instanceof ToolError) throw error;
	const status = (error as { response?: { status?: number } })?.response?.status;
	const name = PROVIDER_NAMES[which];
	if (status === 401 || status === 403) {
		throw new ToolError(
			`${name} refused the key (HTTP ${status}). Check the key in the header.`
		);
	}
	if (status === 404) throw new ToolError(`${name} has no such torrent`);
	if (status === 429)
		throw new ToolError(`${name} is rate limiting this account; try again shortly`);
	if (status === 509) throw new ToolError(`${name} says every active slot is in use`);
	if (status === 451 && which === 'rd') {
		throw new ToolError(
			'Real-Debrid refused the add (451). It is usually a pause on the account for a few minutes, sometimes a release RD blocks; try again later.'
		);
	}
	const message = error instanceof Error ? error.message : String(error);
	throw new ToolError(`${name} request failed${status ? ` (HTTP ${status})` : ''}: ${message}`);
}

async function onProvider<T>(which: Provider, call: () => Promise<T>): Promise<T> {
	try {
		return await call();
	} catch (error) {
		providerFailure(which, error);
	}
}

const searchReleases: McpTool = {
	name: 'search_releases',
	title: 'Search DMM releases',
	description:
		"Search DMM's torrent index, the same one its Torznab feed serves. Name the title by IMDb id when you know it; free text works too. Results are ordered cached first. Pass cachedOn to mark which releases that provider has cached.",
	inputSchema: {
		type: 'object',
		properties: {
			query: { type: 'string', description: 'Free-text title, e.g. "The Matrix 1999".' },
			imdbId: { type: 'string', description: 'IMDb id such as tt0133093.' },
			kind: {
				type: 'string',
				enum: ['movie', 'tv', 'any'],
				description: 'Restrict to films or shows. Default any.',
			},
			season: { type: 'integer', minimum: 0 },
			episode: { type: 'integer', minimum: 1 },
			cachedOn: {
				type: 'string',
				enum: ['rd', 'ad', 'dl', 'tb', 'pm', 'oc'],
				description:
					"Mark cached on this provider. rd, ad and dl come from DMM's own records; others need that provider's key linked on debridmediamanager.com/torznab. With rd, releases Real-Debrid refuses by name are left out, as on the rd Torznab feed.",
			},
			cachedOnly: { type: 'boolean', description: 'Only releases cached on cachedOn.' },
			limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH_RESULTS, default: 25 },
			offset: { type: 'integer', minimum: 0, default: 0 },
		},
	},
	annotations: { readOnlyHint: true, openWorldHint: false },
	async run(args, ctx) {
		const query = str(args, 'query');
		const imdbId = str(args, 'imdbId');
		if (imdbId && !IMDB_ID.test(imdbId))
			throw new ToolError('"imdbId" must look like tt0133093');
		if (!query && !imdbId) throw new ToolError('Give "query" or "imdbId"');
		const kind = str(args, 'kind') ?? 'any';
		const t: SearchType = kind === 'movie' ? 'movie' : kind === 'tv' ? 'tvsearch' : 'search';
		if (kind !== 'movie' && kind !== 'tv' && kind !== 'any') {
			throw new ToolError('"kind" must be movie, tv or any');
		}
		const cachedOn = str(args, 'cachedOn');
		const cachedOnly = bool(args, 'cachedOnly');
		if (cachedOnly && !cachedOn) throw new ToolError('"cachedOnly" needs "cachedOn"');
		const options = parseFeedOptions(
			cachedOn ? (cachedOnly ? [cachedOn, 'cached'] : [cachedOn]) : []
		);
		if (!options) throw new ToolError(`"cachedOn" must be one of rd, ad, dl, tb, pm, oc`);

		const season = args.season === undefined ? undefined : int(args, 'season', 0, 9999);
		const episode = args.episode === undefined ? undefined : int(args, 'episode', 1, 99999);
		const limit = int(args, 'limit', 1, MAX_SEARCH_RESULTS, 25);
		const offset = int(args, 'offset', 0, 100_000, 0);

		// The same per-sponsorship budget as the Torznab feed: a search here is that search.
		if (
			!(await checkRateLimitFor(
				`sponsor:${ctx.shortId}`,
				await torznabSearchBudget(ctx.shortId),
				ctx.res
			))
		) {
			throw new ToolError('Search limit reached for this sponsorship; try again in a minute');
		}

		try {
			const page = await runSearch(
				t,
				{
					...(query && { q: query }),
					...(imdbId && { imdbid: imdbId }),
					...(season !== undefined && { season: String(season) }),
					...(episode !== undefined && { ep: String(episode) }),
					limit: String(limit),
					offset: String(offset),
				},
				options,
				{ shortId: ctx.shortId }
			);
			return {
				total: page.total,
				offset: page.offset,
				results: page.items.map((item) => ({
					title: item.title,
					hash: item.infoHash,
					bytes: item.size,
					...(cachedOn && {
						cached: item.cachedOn
							? item.cachedOn.includes(cachedOn)
							: item.seeders >= CACHED_SEEDERS,
					}),
				})),
			};
		} catch (error) {
			if (error instanceof MissingProviderKeyError) {
				throw new ToolError(
					`${error.message}. Link one on debridmediamanager.com/torznab to search with it.`
				);
			}
			if (error instanceof ProviderProbeError) throw new ToolError(error.message);
			throw error;
		}
	},
};

const checkAvailability: McpTool = {
	name: 'check_availability',
	title: 'Check cached availability',
	description:
		"Which of these info hashes DMM users have found cached on Real-Debrid (rd), AllDebrid (ad) or Debrid-Link (dl), with their files. Uses DMM's records; it does not ask the provider.",
	inputSchema: {
		type: 'object',
		required: ['service', 'hashes'],
		properties: {
			service: { type: 'string', enum: ['rd', 'ad', 'dl'] },
			hashes: {
				type: 'array',
				items: { type: 'string' },
				minItems: 1,
				maxItems: MAX_AVAILABILITY_HASHES,
			},
			imdbId: { type: 'string', description: 'Limit the answer to this title.' },
		},
	},
	annotations: { readOnlyHint: true, openWorldHint: false },
	async run(args) {
		const service = str(args, 'service', true);
		if (service !== 'rd' && service !== 'ad' && service !== 'dl') {
			throw new ToolError('"service" must be rd, ad or dl');
		}
		const imdbId = str(args, 'imdbId');
		if (imdbId && !IMDB_ID.test(imdbId))
			throw new ToolError('"imdbId" must look like tt0133093');
		const raw = args.hashes;
		const hashes = Array.isArray(raw)
			? raw.map((h) => (typeof h === 'string' ? h.trim().toLowerCase() : ''))
			: [];
		if (
			!hashes.length ||
			hashes.length > MAX_AVAILABILITY_HASHES ||
			!hashes.every((h) => INFO_HASH.test(h))
		) {
			throw new ToolError(
				`"hashes" must be 1-${MAX_AVAILABILITY_HASHES} 40-character info hashes`
			);
		}
		const available =
			service === 'dl'
				? await db.checkAvailabilityDl(hashes, imdbId)
				: service === 'rd'
					? imdbId
						? await db.checkAvailability(imdbId, hashes)
						: await db.checkAvailabilityByHashes(hashes)
					: imdbId
						? await db.checkAvailabilityAd(imdbId, hashes)
						: await db.checkAvailabilityAdByHashes(hashes);
		return { available };
	},
};

const listLibrary: McpTool = {
	name: 'list_library',
	title: 'List library',
	description:
		'One page of the torrents in your debrid library, newest first. Page through with page; each page holds at most 100.',
	inputSchema: {
		type: 'object',
		required: ['provider'],
		properties: {
			provider: providerProperty,
			page: { type: 'integer', minimum: 1, default: 1 },
			limit: {
				type: 'integer',
				minimum: 1,
				maximum: MAX_LIBRARY_PAGE,
				default: DEFAULT_LIBRARY_PAGE,
			},
		},
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async run(args, ctx) {
		const which = provider(args);
		const key = keyFor(ctx, which);
		const page = int(args, 'page', 1, 100_000, 1);
		const limit = int(args, 'limit', 1, MAX_LIBRARY_PAGE, DEFAULT_LIBRARY_PAGE);

		if (which === 'rd') {
			const { data, totalCount } = await onProvider(which, () =>
				getUserTorrentsList(key, limit, page, true)
			);
			return {
				total: totalCount,
				page,
				torrents: data.map((t) => ({
					id: t.id,
					name: t.filename,
					hash: t.hash,
					bytes: t.bytes,
					status: t.status,
					progress: t.progress,
					added: t.added,
				})),
			};
		}
		if (which === 'tb') {
			const result = await onProvider(which, () =>
				getTorrentList(key, { offset: (page - 1) * limit, limit })
			);
			if (!result.success)
				throw new ToolError(`TorBox: ${result.detail || 'request failed'}`);
			return { page, torrents: tbTorrents(result.data).map(tbSummary) };
		}
		// AllDebrid answers the whole list at once; DMM pages it here.
		const status = await onProvider(which, () => getMagnetStatus(key));
		const magnets = [...status.data.magnets].sort(
			(a, b) => (b.uploadDate ?? 0) - (a.uploadDate ?? 0)
		);
		return {
			total: magnets.length,
			page,
			torrents: magnets.slice((page - 1) * limit, page * limit).map((m) => ({
				id: String(m.id),
				name: m.filename,
				hash: m.hash,
				bytes: m.size,
				status: m.status,
				added: m.uploadDate ? new Date(m.uploadDate * 1000).toISOString() : undefined,
			})),
		};
	},
};

const getTorrent: McpTool = {
	name: 'get_torrent',
	title: 'Torrent details',
	description:
		'Status, files and download links of one torrent in your library. Use its links or file ids with get_download_link.',
	inputSchema: {
		type: 'object',
		required: ['provider', 'id'],
		properties: { provider: providerProperty, id: torrentIdProperty },
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async run(args, ctx) {
		const which = provider(args);
		const key = keyFor(ctx, which);
		const id = torrentId(args, which);

		if (which === 'rd') {
			const info = await onProvider(which, () => getRdTorrentInfo(key, id, true));
			return {
				id: info.id,
				name: info.filename,
				hash: info.hash,
				bytes: info.bytes,
				status: info.status,
				progress: info.progress,
				added: info.added,
				files: info.files.map((f) => ({
					id: f.id,
					path: f.path,
					bytes: f.bytes,
					selected: f.selected === 1,
				})),
				// One per selected file, in file order, unless RD packed them into a RAR.
				links: info.links,
			};
		}
		if (which === 'tb') {
			const result = await onProvider(which, () => getTorrentList(key, { id: Number(id) }));
			const torrent = tbTorrents(result.data)[0];
			if (!result.success || !torrent) throw new ToolError('TorBox has no such torrent');
			return {
				...tbSummary(torrent),
				files: (torrent.files ?? []).map((f) => ({
					id: f.id,
					path: f.name,
					bytes: f.size,
				})),
			};
		}
		// By id AllDebrid answers `magnets` as one object, not a list (`getMagnetStatusAd`).
		const [magnet, links] = await onProvider(which, () =>
			Promise.all([getMagnetStatusAd(key, Number(id)), getMagnetLinks(key, Number(id))])
		);
		if (!magnet?.id) throw new ToolError('AllDebrid has no such magnet');
		return {
			id: String(magnet.id),
			name: magnet.filename,
			hash: magnet.hash,
			bytes: magnet.size,
			status: magnet.status,
			files: links.map((l) => ({ path: l.filename, bytes: l.size, link: l.link })),
		};
	},
};

const addTorrent: McpTool = {
	name: 'add_torrent',
	title: 'Add to library',
	description:
		'Add a release to your debrid library by info hash or magnet link. On Real-Debrid DMM selects the video files (all files when there are none), as the site does.',
	inputSchema: {
		type: 'object',
		required: ['provider', 'hash'],
		properties: {
			provider: providerProperty,
			hash: { type: 'string', description: 'A 40-character info hash or a magnet link.' },
		},
	},
	annotations: {
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: false,
		openWorldHint: true,
	},
	async run(args, ctx) {
		const which = provider(args);
		const key = keyFor(ctx, which);
		const { hash, source } = hashOrMagnet(args);

		if (which === 'rd') {
			const names = await rdNamesOnRecord(hash);
			const id = await onProvider(which, () => addHashAsMagnet(key, source, true, { names }));
			await handleSelectFilesInRd(key, `rd:${id}`, true);
			const info = await onProvider(which, () => getRdTorrentInfo(key, id, true));
			return { id, name: info.filename, status: info.status, progress: info.progress };
		}
		if (which === 'tb') {
			const result = await onProvider(which, () => createTorrent(key, { magnet: source }));
			if (!result.success || !result.data) {
				throw new ToolError(`TorBox: ${result.detail || 'add failed'}`);
			}
			return {
				id:
					result.data.torrent_id === undefined
						? undefined
						: String(result.data.torrent_id),
				queuedId: result.data.queued_id,
				hash: result.data.hash ?? hash,
			};
		}
		const upload = await onProvider(which, () => uploadMagnet(key, [source]));
		const magnet = upload.magnets[0];
		if (!magnet || magnet.error) {
			throw new ToolError(`AllDebrid: ${magnet?.error?.message ?? 'add failed'}`);
		}
		return { id: String(magnet.id), name: magnet.name, hash: magnet.hash, ready: magnet.ready };
	},
};

/** The ids RD reports selected, in order. */
function selectedIds(info: { files?: { id: number; selected: number }[] }): number[] {
	return (info.files ?? [])
		.filter((f) => f.selected === 1)
		.map((f) => f.id)
		.sort((a, b) => a - b);
}

const REINSERT_READY_POLLS = 3;
const REINSERT_READY_POLL_MS = 2_000;

const sameIds = (a: number[], b: number[]) =>
	a.length === b.length && a.every((id, i) => id === b[i]);

const selectRdFiles: McpTool = {
	name: 'select_files',
	title: 'Choose files (Real-Debrid)',
	description:
		'Real-Debrid only: choose which files of a torrent to keep, by the file ids get_torrent lists. Use it on a pack to keep only some episodes. RD fixes a selection once it is made, so for a torrent that already has one DMM adds the release again with the new selection and then removes the old copy, as the site does: the torrent gets a new id. A finished torrent is kept when the new selection would have to download again.',
	inputSchema: {
		type: 'object',
		required: ['id', 'fileIds'],
		properties: {
			id: torrentIdProperty,
			fileIds: { type: 'array', items: { type: 'integer' }, minItems: 1 },
		},
	},
	annotations: {
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	async run(args, ctx) {
		const key = keyFor(ctx, 'rd');
		const id = torrentId(args, 'rd');
		const raw = args.fileIds;
		if (
			!Array.isArray(raw) ||
			!raw.length ||
			!raw.every((f) => typeof f === 'number' && Number.isInteger(f) && f > 0)
		) {
			throw new ToolError('"fileIds" must be a list of file ids from get_torrent');
		}
		const wanted = [...new Set(raw as number[])].sort((a, b) => a - b);
		const current = await onProvider('rd', () => getRdTorrentInfo(key, id, true));
		const known = new Set((current.files ?? []).map((f) => f.id));
		const unknown = wanted.filter((f) => !known.has(f));
		if (unknown.length)
			throw new ToolError(`No such file ids in this torrent: ${unknown.join(', ')}`);

		// Only while RD waits for a selection does it take one; after that it answers
		// 204 to a new selection and changes nothing (measured 2026-12-15).
		if (current.status === 'waiting_files_selection') {
			await onProvider('rd', () => selectFiles(key, id, wanted.map(String), true));
			const info = await onProvider('rd', () => getRdTorrentInfo(key, id, true));
			if (!sameIds(selectedIds(info), wanted)) {
				throw new ToolError('Real-Debrid did not take the selection');
			}
			return { id, status: info.status, selected: wanted };
		}
		if (sameIds(selectedIds(current), wanted)) {
			return { id, status: current.status, selected: wanted };
		}

		// What DMM's "change selection" does (`handleReinsertTorrentinRd`): add the hash
		// again, select on the new copy, and remove the old one only once that worked.
		const names = await rdNamesOnRecord(current.hash);
		const newId = await onProvider('rd', () =>
			addHashAsMagnet(key, current.hash, true, { names: [current.filename, ...names] })
		);
		let info;
		try {
			await onProvider('rd', () => selectFiles(key, newId, wanted.map(String), true));
			info = await onProvider('rd', () => getRdTorrentInfo(key, newId, true));
			if (!sameIds(selectedIds(info), wanted)) {
				throw new ToolError(
					'Real-Debrid did not take the selection; the torrent is unchanged'
				);
			}
			// A cached selection is ready within seconds, as on the site's add.
			for (let i = 0; i < REINSERT_READY_POLLS && info.progress !== 100; i++) {
				await delay(REINSERT_READY_POLL_MS);
				info = await onProvider('rd', () => getRdTorrentInfo(key, newId, true));
			}
			// RD caches a torrent's whole file set, not each subset: a finished
			// torrent is never traded for one that has to download again.
			if (current.progress === 100 && info.progress !== 100) {
				throw new ToolError(
					'Real-Debrid has not cached this selection and would download it again; your torrent was left as it was'
				);
			}
		} catch (error) {
			await deleteRdTorrent(key, newId, true).catch(() => undefined);
			throw error;
		}
		await onProvider('rd', () => deleteRdTorrent(key, id, true));
		return { id: newId, replaced: id, status: info.status, selected: wanted };
	},
};

const deleteTorrentTool: McpTool = {
	name: 'delete_torrent',
	title: 'Remove from library',
	description:
		'Remove one torrent from your debrid library. This cannot be undone; confirm with the user first.',
	inputSchema: {
		type: 'object',
		required: ['provider', 'id'],
		properties: { provider: providerProperty, id: torrentIdProperty },
	},
	annotations: {
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: true,
		openWorldHint: true,
	},
	async run(args, ctx) {
		const which = provider(args);
		const key = keyFor(ctx, which);
		const id = torrentId(args, which);
		if (which === 'rd') await onProvider(which, () => deleteRdTorrent(key, id, true));
		else if (which === 'tb') {
			const result = await onProvider(which, () => deleteTbTorrent(key, Number(id)));
			if (!result.success)
				throw new ToolError(`TorBox: ${result.detail || 'request failed'}`);
		} else await onProvider(which, () => deleteMagnet(key, id));
		return { deleted: id };
	},
};

const getDownloadLink: McpTool = {
	name: 'get_download_link',
	title: 'Download link',
	description:
		'A direct download or streaming URL for one file. Real-Debrid and AllDebrid take a link from get_torrent; TorBox takes the torrent id and a file id. The URL is tied to the address this request came from and may expire.',
	inputSchema: {
		type: 'object',
		required: ['provider'],
		properties: {
			provider: providerProperty,
			link: { type: 'string', description: 'RD or AllDebrid: a link from get_torrent.' },
			id: { type: 'string', description: 'TorBox: the torrent id.' },
			fileId: { type: 'integer', description: 'TorBox: the file id from get_torrent.' },
		},
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async run(args, ctx) {
		const which = provider(args);
		const key = keyFor(ctx, which);
		if (which === 'tb') {
			const id = torrentId(args, which);
			const fileId = args.fileId === undefined ? undefined : int(args, 'fileId', 0, 1e9);
			const result = await onProvider(which, () =>
				requestDownloadLink(key, {
					torrent_id: Number(id),
					...(fileId !== undefined ? { file_id: fileId } : { zip_link: true }),
					...(ctx.clientIp && { user_ip: ctx.clientIp }),
				})
			);
			if (!result.success || !result.data)
				throw new ToolError(`TorBox: ${result.detail || 'request failed'}`);
			return { url: result.data };
		}
		const link = str(args, 'link', true);
		if (which === 'rd') {
			if (!/^https:\/\/real-debrid\.com\/d\/[A-Z0-9]+$/i.test(link)) {
				throw new ToolError(
					'"link" must be a https://real-debrid.com/d/... link from get_torrent'
				);
			}
			const result = await onProvider(which, () =>
				unrestrictLink(key, link, ctx.clientIp, true)
			);
			return {
				url: result.download,
				filename: result.filename,
				bytes: result.filesize,
				streamable: result.streamable === 1,
			};
		}
		if (!/^https:\/\//i.test(link))
			throw new ToolError('"link" must be a link from get_torrent');
		const result = await onProvider(which, () => unlockLink(key, link));
		return { url: result.link, filename: result.filename, bytes: result.filesize };
	},
};

export const MCP_TOOLS: readonly McpTool[] = [
	searchReleases,
	checkAvailability,
	listLibrary,
	getTorrent,
	addTorrent,
	selectRdFiles,
	deleteTorrentTool,
	getDownloadLink,
];
