// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	CAST_PLAY_SERVICES,
	CAST_PLAY_VIDEO_DIR,
	CAST_PLAY_VIDEO_SECONDS,
	type CastPlayService,
	castPlayVideoFiles,
	castPlayVideoText,
	castPlayVideoUrl,
} from './castPlayVideos';

type Box = { type: string; start: number; end: number };

/** The boxes directly inside `buffer[start, end)`. */
const boxesIn = (buffer: Buffer, start: number, end: number): Box[] => {
	const boxes: Box[] = [];
	let offset = start;
	while (offset + 8 <= end) {
		const size = buffer.readUInt32BE(offset);
		const type = buffer.toString('latin1', offset + 4, offset + 8);
		if (size < 8) break;
		boxes.push({ type, start: offset, end: offset + size });
		offset += size;
	}
	return boxes;
};

/** Duration in seconds from the movie header. */
const durationOf = (buffer: Buffer, moov: Box): number => {
	const mvhd = boxesIn(buffer, moov.start + 8, moov.end).find((box) => box.type === 'mvhd')!;
	const body = mvhd.start + 8;
	const version = buffer.readUInt8(body);
	if (version === 1) {
		const timescale = buffer.readUInt32BE(body + 20);
		return Number(buffer.readBigUInt64BE(body + 24)) / timescale;
	}
	const timescale = buffer.readUInt32BE(body + 12);
	return buffer.readUInt32BE(body + 16) / timescale;
};

const videos = castPlayVideoFiles().map(({ file }) => file);
const services = Object.keys(CAST_PLAY_SERVICES) as CastPlayService[];

describe('DMM Cast play notice videos', () => {
	it.each(videos)('%s is a faststart MP4 that runs the declared length', (video) => {
		const buffer = readFileSync(
			path.join(process.cwd(), 'public', CAST_PLAY_VIDEO_DIR, `${video}.mp4`)
		);
		const top = boxesIn(buffer, 0, buffer.length);
		const types = top.map((box) => box.type);

		expect(types[0]).toBe('ftyp');
		// A player streams it from the first byte, so the index comes first.
		expect(types.indexOf('moov')).toBeGreaterThan(-1);
		expect(types.indexOf('moov')).toBeLessThan(types.indexOf('mdat'));
		// Long enough that reading it never crosses Stremio's 70% watched mark.
		expect(
			durationOf(
				buffer,
				top.find((box) => box.type === 'moov')!
			)
		).toBeCloseTo(CAST_PLAY_VIDEO_SECONDS, 0);
		expect(buffer.length).toBeLessThan(1024 * 1024);
	});

	// Kept from before the per-service notices so a player still holding one
	// of those redirects gets a video. Nothing redirects to them any more.
	const LEGACY = ['account-refused', 'set-up-again', 'sign-in-again'];

	it('are exactly the files in public, besides the three legacy ones', () => {
		const onDisk = readdirSync(path.join(process.cwd(), 'public', CAST_PLAY_VIDEO_DIR))
			.filter((name) => name.endsWith('.mp4'))
			.map((name) => name.replace(/\.mp4$/, ''))
			.sort();
		expect(onDisk).toEqual([...videos, ...LEGACY].sort());
	});

	it('are addressed on the public origin', () => {
		expect(castPlayVideoUrl('file-unavailable', 'pm')).toBe(
			'https://debridmediamanager.com/noprecache/cast-play/file-unavailable.mp4'
		);
		expect(castPlayVideoUrl('account-refused', 'rd')).toBe(
			'https://debridmediamanager.com/noprecache/cast-play/account-refused-rd.mp4'
		);
	});

	// A member with an old Real-Debrid addon beside a new Premiumize one read
	// "your debrid service" as Premiumize and reported it expired (2026-12-20).
	it.each(['account-refused', 'sign-in-again', 'set-up-again'] as const)(
		'%s names the service whose addon played it and says to remove it after a move',
		(video) => {
			for (const service of services) {
				const { name } = CAST_PLAY_SERVICES[service];
				const { title, lines } = castPlayVideoText(video, service);
				expect(title).toContain(name);
				expect(lines.join(' ')).toContain(`Remove DMM Cast for ${name}`);
				expect(`${title} ${lines.join(' ')}`).not.toMatch(/your debrid service/i);
				for (const other of services.filter((s) => s !== service)) {
					expect(castPlayVideoUrl(video, other)).not.toBe(
						castPlayVideoUrl(video, service)
					);
				}
			}
		}
	);

	it('fit the frame: at most six lines of at most 58 characters', () => {
		for (const { text } of castPlayVideoFiles()) {
			expect(text.lines.length).toBeLessThanOrEqual(6);
			for (const line of text.lines) expect(line.length).toBeLessThanOrEqual(58);
		}
	});
});
