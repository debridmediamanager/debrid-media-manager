import { describe, expect, it } from 'vitest';
import { EXTERNAL_SOURCE_SETTINGS, parseSizeToMb } from './useExternalSources';

describe('parseSizeToMb', () => {
	it('parses the decimal units addons commonly emit', () => {
		expect(parseSizeToMb('👤 162 💾 83.07 GB ⚙️ ThePirateBay')).toBeCloseTo(83.07 * 1024);
		expect(parseSizeToMb('💾 700 MB')).toBe(700);
		expect(parseSizeToMb('💾 1.5 TB')).toBeCloseTo(1.5 * 1024 * 1024);
	});

	it('parses binary units', () => {
		expect(parseSizeToMb('💾 4.5 GiB')).toBeCloseTo(4.5 * 1024);
		expect(parseSizeToMb('💾 700 MiB')).toBe(700);
	});

	it('handles a comma decimal separator', () => {
		expect(parseSizeToMb('💾 4,5 GB')).toBeCloseTo(4.5 * 1024);
	});

	it('handles commas used as thousand separators', () => {
		expect(parseSizeToMb('💾 1,024.5 MB')).toBeCloseTo(1024.5);
	});

	it('tolerates missing whitespace', () => {
		expect(parseSizeToMb('💾9.94GB')).toBeCloseTo(9.94 * 1024);
	});

	it('returns 0 when no size is present', () => {
		// Peerflix omits the 💾 field entirely on non-cached results
		expect(parseSizeToMb('Michael.2026.2160p.UHD.BluRay.mkv\n  👤 59 🌐 Peerflix')).toBe(0);
		expect(parseSizeToMb('')).toBe(0);
		expect(parseSizeToMb(undefined)).toBe(0);
	});
});

describe('EXTERNAL_SOURCE_SETTINGS', () => {
	const torEntries = EXTERNAL_SOURCE_SETTINGS.filter((entry) => entry.source.endsWith('-tor'));
	const directEntries = EXTERNAL_SOURCE_SETTINGS.filter(
		(entry) => !entry.source.endsWith('-tor')
	);

	it('leaves the Tor variants opt-in, matching the settings screen', () => {
		// these used to be read as `getItem(...) !== 'false'`, so a user who had
		// never touched the toggles saw them off in settings while every search
		// still queried them over Tor
		expect(torEntries).toHaveLength(3);
		expect(torEntries.every((entry) => entry.defaultEnabled === false)).toBe(true);
	});

	// MediaFusion answered every title with an empty list on 2026-12-24
	it('keeps the direct addons on by default, but for MediaFusion', () => {
		expect(directEntries.map((entry) => [entry.source, entry.defaultEnabled])).toEqual([
			['torrentio', true],
			['mediafusion', false],
			['peerflix', true],
		]);
	});

	it('uses the same storage keys the settings screen writes', () => {
		expect(EXTERNAL_SOURCE_SETTINGS.map((entry) => entry.key)).toEqual([
			'settings:enableTorrentio',
			'settings:enableMediaFusion',
			'settings:enablePeerflix',
			'settings:enableTorrentioTor',
			'settings:enableMediaFusionTor',
			'settings:enablePeerflixTor',
		]);
	});
});
