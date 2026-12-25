import { RedisWithMemory } from '@/services/torznab/redisWithMemory';
import { isFilmFile } from '@/utils/selectable';
import { subtitleFilesOfRelease, type SubtitleFile } from '@/utils/subtitleLanguages';
import axios from 'axios';
import { randomUUID } from 'node:crypto';

type Listing = { hash: string; files: { path: string; bytes: number; marker?: true }[] };
type Index = Record<string, SubtitleFile | null>;

const PREFIX = 'subtitle:remux:v1:';
/** v2: answers carry audio. The pause and the slot stay shared with replicas on the old build. */
const ANSWERS = 'subtitle:remux:v2:';
const instanceId = randomUUID();
const store = new RedisWithMemory(process.env.REDIS_URL, 350);
const pending = new Map<string, Promise<Index | undefined>>();

function record(x: unknown): x is Record<string, unknown> {
	return x !== null && typeof x === 'object' && !Array.isArray(x);
}

// Project the title response before caching it. Never store upstream filenames,
// content IDs or raw track titles. Apply exactly the local subtitle rules.
export function indexMovieVersions(rows: unknown): Index {
	if (!Array.isArray(rows)) throw new Error('Invalid movie versions');
	const index: Index = {};
	for (const row of rows) {
		if (
			!record(row) ||
			typeof row.size !== 'number' ||
			!Number.isSafeInteger(row.size) ||
			row.size <= 0 ||
			!Array.isArray(row.sources) ||
			!Array.isArray(row.tracks)
		)
			continue;
		const tracks: unknown[] = row.tracks;
		if (
			!tracks.every(
				(t) => record(t) && typeof t.kind === 'string' && typeof t.is_external === 'boolean'
			)
		)
			continue;
		// A video-only or partial probe cannot establish subtitle absence.
		if (!tracks.some((t) => record(t) && t.kind === 'audio' && !t.is_external)) continue;
		const streams = tracks.flatMap((t) => {
			if (
				!record(t) ||
				t.is_external ||
				!['video', 'subtitle', 'audio'].includes(String(t.kind))
			)
				return [];
			return [
				{
					codec_type: t.kind,
					tags: { language: t.language, title: t.title },
					disposition: { forced: t.is_forced ? 1 : 0 },
				},
			];
		});
		const duration = typeof row.duration === 'number' && row.duration > 0 ? row.duration : 0;
		const [file] = subtitleFilesOfRelease({
			files: { movie: { bytes: row.size, MediaInfo: { streams, format: { duration } } } },
		});
		if (!file) continue;
		file.source = 'remuxdb';
		for (const source of row.sources) {
			if (
				!record(source) ||
				source.kind !== 'torrent' ||
				typeof source.torrent_info_hash !== 'string' ||
				!/^[a-f0-9]{40}$/i.test(source.torrent_info_hash)
			)
				continue;
			const key = source.torrent_info_hash.toLowerCase() + ':' + row.size;
			// Repeated source rows are common. Conflicting probes prove neither answer.
			if (index[key] === undefined) index[key] = file;
			else if (JSON.stringify(index[key]) !== JSON.stringify(file)) index[key] = null;
		}
	}
	return index;
}

function cooldown(value: unknown) {
	const raw = String(value ?? '');
	const seconds = /^\d+$/.test(raw)
		? Number(raw)
		: Math.ceil((Date.parse(raw) - Date.now()) / 1000);
	return Math.max(60, Math.min(seconds || 0, 86400));
}

async function lookup(imdbId: string) {
	const key = ANSWERS + imdbId;
	const [cached, paused] = await store.get([key, PREFIX + 'paused']);
	if (cached) return JSON.parse(cached) as Index;
	// One cold request per five seconds across the fleet. If Redis is
	// unavailable the same ceiling applies independently in each process.
	if (paused || !(await store.setIfAbsent(PREFIX + 'slot', '1', 5))) return;
	try {
		const res = await axios.get<unknown>(
			'https://remuxdb.1632022.xyz/api/media/' + imdbId + '/versions',
			{
				headers: {
					'x-client-id': instanceId,
					'User-Agent': 'DebridMediaManager/1.0 (movie subtitles)',
				},
				maxRedirects: 0,
				maxContentLength: 8 * 1024 * 1024,
				signal: AbortSignal.timeout(2000),
				validateStatus: () => true,
			}
		);
		if (res.status !== 200 && res.status !== 404) {
			await store.set([[PREFIX + 'paused', '1', cooldown(res.headers['retry-after'])]]);
			return;
		}
		const index = indexMovieVersions(res.status === 404 ? [] : res.data);
		const serialized = JSON.stringify(index);
		if (serialized.length > 256_000) throw new Error('Too many movie versions');
		await store.set([[key, serialized, Object.keys(index).length ? 4 * 60 * 60 : 30 * 60]]);
		return index;
	} catch {
		await store.set([[PREFIX + 'paused', '1', 60]]);
		return;
	}
}

export async function remuxMovieSubtitles(imdbId: string, listings: Listing[]) {
	const answers: Record<string, SubtitleFile[]> = {};
	if (!/^tt\d{7,10}$/.test(imdbId)) return answers;
	const candidates = listings.flatMap(({ hash, files }) => {
		const movies = files.filter((f) => !f.marker && isFilmFile(f.path));
		// Leave multi-cut releases to DMM. A scan of one file cannot settle
		// whether the other files have the requested language.
		if (movies.length !== 1) return [];
		const { bytes } = movies[0];
		if (files.filter((f) => f.bytes === bytes).length !== 1) return [];
		return [{ hash: hash.toLowerCase(), bytes }];
	});
	if (!candidates.length) return answers;
	let request = pending.get(imdbId);
	if (!request) {
		request = lookup(imdbId).finally(() => pending.delete(imdbId));
		pending.set(imdbId, request);
	}
	const index = await request;
	if (!index) return;
	for (const { hash, bytes } of candidates) {
		const file = index[hash + ':' + bytes];
		if (file) answers[hash] = [file];
	}
	return answers;
}
