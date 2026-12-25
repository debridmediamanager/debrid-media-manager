import movie from '@/test/fixtures/torrentSnapshot/remuxdb-movie-2026-12-12.json';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { indexMovieVersions, remuxMovieSubtitles } from './remuxMovieSubtitles';

const { listing, version, imdbId } = movie;
const {
	hash,
	files: [file],
} = listing;
const key = hash + ':' + file.bytes;
const response = { data: [version], status: 200, headers: {} };

describe('RemuxDB movie subtitle fallback', () => {
	beforeEach(() => {
		vi.useFakeTimers({ now: Date.UTC(2026, 11, 12) });
		vi.spyOn(axios, 'get').mockResolvedValue(response);
	});
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('projects only internal video, subtitle and audio tracks using local rules', () => {
		const tracks = [
			...version.tracks,
			{ kind: 'subtitle', language: 'fra', is_external: true },
			{ kind: 'subtitle', language: 'ita', is_external: false, title: 'Forzati' },
			{
				kind: 'subtitle',
				language: 'spa',
				is_external: false,
				title: 'Spanish (Latin American)',
			},
			{ kind: 'subtitle', is_external: false },
		];
		const index = indexMovieVersions([{ ...version, tracks }]);
		expect(index[key]).toEqual({
			source: 'remuxdb',
			name: '',
			bytes: file.bytes,
			seconds: version.duration,
			languages: ['eng', 'rus', 'spa'],
			variants: { spa: ['es-419'] },
			untagged: true,
			audio: { languages: ['eng', 'rus'], untagged: false },
		});
	});
	it('rejects unusable sources, size mismatches and invalid streams', () => {
		for (const patch of [
			{ size: '1' },
			{ size: -1 },
			{ size: 1.5 },
			{ sources: [{ ...version.sources[0], kind: 'nzb' }] },
			{ tracks: [null] },
			{ tracks: [{ kind: 'video' }] },
			{ tracks: version.tracks.slice(1) },
			{ tracks: version.tracks.filter((t) => t.kind !== 'audio') },
			{ tracks: [{ kind: 'video', is_external: true }] },
		]) {
			expect(indexMovieVersions([{ ...version, ...patch }])).toEqual({});
		}
		expect(() => indexMovieVersions({})).toThrow();
	});
	it('deduplicates repeated sources and rejects conflicting reports even after another repeat', () => {
		expect(indexMovieVersions([version, version])[key]?.languages).toEqual(['eng', 'rus']);
		const silent = { ...version, tracks: version.tracks.filter((t) => t.kind !== 'subtitle') };
		expect(indexMovieVersions([version, silent, version])[key]).toBeNull();
	});
	it('skips invalid IDs, absence, placeholders, same-size collisions and multiple cuts before lookup', async () => {
		expect(await remuxMovieSubtitles('../tt0133093', [listing])).toEqual({});
		for (const files of [
			[],
			[{ ...file, marker: true as const }],
			[file, { ...file, path: 'sidecar.srt' }],
			[file, { ...file, bytes: file.bytes + 1 }],
			[{ ...file, path: 'trailer.mp4' }],
		]) {
			expect(await remuxMovieSubtitles(imdbId, [{ hash, files }])).toEqual({});
		}
		expect(axios.get).not.toHaveBeenCalled();
	});
	it('shares a lookup, caches across batches, requires exact bytes, and backs off on errors', async () => {
		const get = vi.mocked(axios.get);
		const [first, second] = await Promise.all([
			remuxMovieSubtitles(imdbId, [listing]),
			remuxMovieSubtitles(imdbId, [listing]),
		]);
		expect(first?.[hash]?.[0].languages).toEqual(['eng', 'rus']);
		expect(second).toEqual(first);
		expect(
			await remuxMovieSubtitles(imdbId, [
				{ hash, files: [{ ...file, bytes: file.bytes + 1 }] },
			])
		).toEqual({});
		expect(
			await remuxMovieSubtitles(imdbId, [{ hash: 'b'.repeat(40), files: [file] }])
		).toEqual({});
		expect(await remuxMovieSubtitles('tt1234567', [listing])).toBeUndefined();
		expect(get).toHaveBeenCalledTimes(1);
		expect(get.mock.calls[0][1]).toMatchObject({ maxRedirects: 0, maxContentLength: 8388608 });
		vi.advanceTimersByTime(4 * 60 * 60 * 1000 + 1);
		get.mockResolvedValueOnce({ status: 429, data: [], headers: { 'retry-after': '120' } });
		expect(await remuxMovieSubtitles(imdbId, [listing])).toBeUndefined();
		vi.advanceTimersByTime(90_000);
		expect(await remuxMovieSubtitles(imdbId, [listing])).toBeUndefined();
		expect(get).toHaveBeenCalledTimes(2);
		vi.advanceTimersByTime(30_001);
		get.mockRejectedValueOnce(new Error('timeout'));
		expect(await remuxMovieSubtitles(imdbId, [listing])).toBeUndefined();
		vi.advanceTimersByTime(60_001);
		get.mockResolvedValueOnce({ ...response, status: 404, data: { error: 'not found' } });
		expect(await remuxMovieSubtitles(imdbId, [listing])).toEqual({});
		vi.advanceTimersByTime(29 * 60_000);
		expect(await remuxMovieSubtitles(imdbId, [listing])).toEqual({});
		expect(get).toHaveBeenCalledTimes(4);
		vi.advanceTimersByTime(60_001);
		expect(await remuxMovieSubtitles(imdbId, [listing])).toEqual(first);
		expect(get).toHaveBeenCalledTimes(5);
	});
});
