// @vitest-environment node
import { convertToUserTorrent } from '@/utils/fetchTorrents';
import { filenameParse } from '@/utils/filenameParse';
import { describe, expect, it } from 'vitest';

const show = (name: string) => {
	const { title, seasons, episodeNumbers } = filenameParse(name, true) as Record<string, any>;
	return { title, seasons: seasons ?? [], episodes: episodeNumbers ?? [] };
};

// Titles from nyaa.si's public feed, fetched 2026-12-25. The ones whose name alone types them as
// a show are in the corpus (fixtures/mediaType); getTypeByName takes these for films.
describe('fansub episodes from 1000 up', () => {
	it.each<[string, string, number]>([
		['[KiyoshiiSubs] One Piece - 1165v2 [1080p][H.265 - 10Bit].mkv', 'One Piece', 1165],
		[
			'[ToonsHub] One Piece EP1165 1080p CR WEB-DL AAC2.0 H.264 (English-Sub)',
			'One Piece',
			1165,
		],
		['[Naruto-Kun.Hu] One Piece (Elbaf arc) - 1165 [1080p].mkv', 'One Piece (Elbaf arc)', 1165],
		['[Kaerizaki-Fansub]_One_Piece_1165_[VOSTFR][FHD_1920x1080].mp4', 'One Piece', 1165],
		['[DCFS] Detective Conan 1150 [JP 1149] [720p - Sub ITA - AAC]', 'Detective Conan', 1150],
		[
			'[Anime Land] One Piece 1165 (WEBRip 1080p AV1 AAC) RAW [73748DFD].mkv',
			'One Piece',
			1165,
		],
	])('%s', (name, title, episode) => {
		expect(show(name)).toEqual({ title, seasons: [], episodes: [episode] });
	});

	it('reads one followed by its frame size', () => {
		expect(show('[Group] One Piece - 1165 - 1920x1080 [AAC].mkv').episodes).toEqual([1165]);
	});

	it('labels a library row with the whole episode number', () => {
		const row = convertToUserTorrent({
			id: 'X',
			filename: '[SubsPlease] Detective Conan - 1150 (1080p) [B5379377].mkv',
			bytes: 1,
			status: 'downloaded',
			added: '2026-12-25T00:00:00.000Z',
			links: [],
		} as any);
		expect(row.title).toBe('Detective Conan ➡️ S01E1150');
	});
});

// What a wider rule would break.
describe('four digits that are no fansub episode', () => {
	it.each<[string, number[], number[]]>([
		['Show.1141.720p.HDTV.x264-GRP', [11], [41]],
		['[HorribleSubs] One Piece - 890 [1080p].mkv', [], [890]],
		['[Group] Show - 05 - 1080p [HEVC].mkv', [], [5]],
		['[Group] Show - 05 [1920x1080].mkv', [], [5]],
		['[Group] Show S02E05 - 1080 [HEVC].mkv', [2], [5]],
		['[Group] One Piece 2x05 - 1080 [HEVC].mkv', [2], [5]],
		['[Group] One Piece - 1080 [S02E05] [HEVC].mkv', [2], [5]],
		['[Group] One Piece - 1165 S22E05 [1080p].mkv', [22], [5]],
		['[Group] One Piece (05) - 1080 [HEVC].mkv', [], [5]],
	])('%s', (name, seasons, episodes) => {
		expect(show(name)).toMatchObject({ seasons, episodes });
	});

	it.each<[string, number]>([
		['[Sick-Fansubs] One Piece 1100-1155 [1080p]', 1155],
		['[SubsPlease] One Piece 001-1165 [1080p].mkv', 1165],
		['[Group] One Piece - 1165–1166 [1080p].mkv', 1165],
		['[Group] One Piece E05 - 1080 [HEVC].mkv', 1080],
		['[Group] Yamato - 2199 [1080p].mkv', 2199],
	])('does not take %s for one episode', (name, number) => {
		expect(show(name).episodes).not.toContain(number);
	});

	it('keeps a season the name states', () => {
		expect(show('[SubsPlease] One Piece S02 - 1165 [HEVC].mkv').seasons).toEqual([2]);
	});

	// 1.7 s for this name in an earlier version of the rule, on the page's own thread.
	it('is quick on a name that nearly matches', () => {
		const start = performance.now();
		show(`[TV] One Piece ${'-'.repeat(16000)}x.mkv`);
		expect(performance.now() - start).toBeLessThan(500);
	});
});
