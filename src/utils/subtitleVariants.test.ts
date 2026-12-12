import type { SearchResult } from '@/services/mediasearch';
import tracks from '@/test/fixtures/torrentSnapshot/subtitle-tracks-2026-12-12.json';
import { describe, expect, it } from 'vitest';
import { quickSearch } from './quickSearch';
import { subtitleCoverage, subtitleVerdict } from './subtitleCoverage';
import { subtitleFilesOfRelease } from './subtitleLanguages';

// Projected subtitle streams from DMM snapshots (2026-12-12). Keep the
// language, title and disposition together, including contradictory tags.
const result = { hash: 'a', title: 'Movie' } as SearchResult;
function coverage(...videos: unknown[][]) {
	const files = videos.map((subs, i) => ({
		path: i + '.mkv',
		MediaInfo: { streams: [{ codec_type: 'video' }, ...subs] },
	}));
	return subtitleCoverage(
		[result],
		new Map([['a', subtitleFilesOfRelease({ files: { ...files } })]])
	);
}
function verdict(query: string, ...subs: unknown[]) {
	return subtitleVerdict(query, coverage(subs).get('a'));
}
const latin = tracks['spa Spanish (Latin American)'];
const castilian = tracks['spa Spanish (Castilian)'];
const generic = tracks['spa Spanish'];

describe('regional tracks and scripts', () => {
	it.each([
		[latin, 'es-419', 'es-ES'],
		[castilian, 'es-ES', 'es-419'],
		[tracks['por Portuguese (Iberian)'], 'pt-PT', 'pt-BR'],
		[tracks['por Portuguese (Brazilian)'], 'pt-BR', 'pt-PT'],
		[tracks['fre French (Canadian)'], 'fr-CA', 'fr-FR'],
		[tracks['fre French (Parisian)'], 'fr-FR', 'fr-CA'],
		[tracks['chi Chinese (Mandarin Traditional)'], 'zh-Hant', 'zh-Hans'],
		[tracks['zho 中文（简体）'], 'zh-Hans', 'zh-Hant'],
	] as const)('distinguishes %s as %s from %s', (track, yes, no) => {
		expect(verdict('subs:' + yes, track)).toBe('match');
		expect(verdict('subs:' + no, track)).toBe('no');
		expect(verdict('-subs:' + no, track)).toBe('match');
		expect(verdict('subs:' + yes.split('-')[0], track)).toBe('match');
	});
	it('keeps unspecified tracks unknown only for the relevant variant', () => {
		expect(verdict('subs:es-419', generic)).toBe('unknown');
		expect(verdict('-subs:es-419', generic, castilian)).toBe('unknown');
		expect(verdict('subs:es-ES', generic, castilian)).toBe('match');
		expect(verdict('-subs:pt-BR', generic)).toBe('match');
		expect(verdict('subs:es-ES subs:es-419', latin, castilian)).toBe('match');
		expect(verdict('subs:es-419', tracks['spa Spanish (Latin America) [Forced]'])).toBe('no');
		expect(verdict('subs:zh-Hant', tracks['chi Chinese (Traditional) (Commentary)'])).toBe(
			'no'
		);
	});
	it('counts each variant once per video and preserves broad matching across regions', () => {
		const map = coverage([latin, latin], [castilian]);
		expect(quickSearch('subs:spa', [result], map)).toEqual([result]);
		expect(quickSearch('subs:es-419', [result], map)).toEqual([]);
		expect(quickSearch('subs:es-419', [result], map, true)).toEqual([result]);
		expect(quickSearch('-subs:es-419', [result], map, true)).toEqual([]);
		expect(subtitleVerdict('subs:SPA_es', map.get('a'))).toBe('partial');
	});
	it('recognizes explicit tags and handles conflicting or unsupported labels conservatively', () => {
		const tag = (language: string, title = '') => ({
			codec_type: 'subtitle',
			tags: { language, title },
		});
		expect(verdict('subs:pt_BR', tag('por-br'))).toBe('match');
		expect(verdict('subs:pt-PT', tag('pt-BR'))).toBe('no');
		expect(verdict('subs:zh-Hant', tag('zh-Hant-TW'))).toBe('match');
		expect(verdict('subs:es-419', tag('es-ES', 'Latin American'))).toBe('unknown');
		expect(verdict('subs:es-419', tag('spa', 'Castilian / Latin American'))).toBe('unknown');
		expect(verdict('subs:es-419', tag('spa', 'Platinum'))).toBe('unknown');
		expect(verdict('subs:en-US', tag('eng'))).toBe('unknown');
	});
});
it('keeps localized forced and signs-only tracks out of language matches', () => {
	for (const key of [
		'ita Forzati',
		'rus Форсированные',
		'ukr форсовані *.srt',
		'por FORÇADA PT-BR',
		'ita Cartelli',
		'eng English (Foreign)',
	] as const) {
		expect(verdict('subs:' + key.slice(0, 3), tracks[key]), key).toBe('no');
	}
});
it('recovers explicit SDH titles and keeps conflicting evidence unknown', () => {
	expect(verdict('subs:en', tracks['und English SDH'])).toBe('match');
	expect(verdict('subs:en', tracks['eng English SDH'])).toBe('match');
	expect(verdict('subs:nl', tracks['dut Spanish (Castilian)'])).toBe('unknown');
	expect(verdict('-subs:es', tracks['dut Spanish (Castilian)'])).toBe('unknown');
});
