import library from '@/test/fixtures/torbox/mylist-library-2026-12-24.json';
import { UserTorrentStatus } from '@/torrent/userTorrent';
import { describe, expect, it } from 'vitest';
import { convertToTbUserTorrent } from './fetchTorrents';
import { filterLibraryItems } from './libraryFilters';
import { buildLibraryGrouping } from './libraryGrouping';
import { identifiedTitle, withIdentifiedTypes } from './libraryIdentify';
import { quickSearch, quickSearchLibrary } from './quickSearch';

// "DMM is so slow and the filters never work so I'm endless scrolling through hundreds
// of torrents" (r/TorBoxApp 1ysj9k8, 2026-12-24), checked against a real TorBox library.
const rows = library.data.map((t) => convertToTbUserTorrent(t as any));
const names = (list: { filename: string }[]) => list.map((t) => t.filename);
const filter = (torrents: typeof rows, query: object) =>
	filterLibraryItems({ torrents, grouping: buildLibraryGrouping(torrents), ...query }).list;
const search = (query: string) => names(quickSearchLibrary(query, rows));
const starting = (...starts: string[]) =>
	names(rows).filter((n) => starts.some((s) => n.startsWith(s)));

const onePiece = {
	imdbId: 'tt0388629',
	title: 'One Piece',
	year: 1999,
	kind: 'tv' as const,
};

describe('the Movies and TV shows filters on a TorBox library', () => {
	it('files an episode named without a season under TV shows', () => {
		const tv = names(filter(rows, { mediaType: 'tv' }));
		expect(tv).toEqual(expect.arrayContaining(starting('[HorribleSubs] One Piece - ')));
		expect(names(filter(rows, { mediaType: 'movie' }))).toEqual(
			expect.arrayContaining(starting('The Shawshank', 'Thunderbolts', 'Big Buck Bunny'))
		);
	});

	it('files a row as what it was identified as, whatever its name reads as', () => {
		const row = rows.find((t) => t.filename.startsWith('[HorribleSubs] One Piece   811'))!;
		expect(row.mediaType).toBe('movie');
		const found = { [row.id]: onePiece };

		const typed = withIdentifiedTypes(rows, found);
		expect(names(filter(typed, { mediaType: 'movie' }))).not.toContain(row.filename);
		expect(names(filter(typed, { mediaType: 'tv' }))).toContain(row.filename);
		// rows that already agree keep their identity, so they are not drawn again
		expect(typed.filter((t, i) => t !== rows[i])).toHaveLength(1);
		expect(withIdentifiedTypes(typed, found)).toBe(typed);
	});

	it.each(['ONE PIECE - 890.mkv', 'One Piece - 890v2.mkv', 'Show.S02.1080p.mkv'])(
		'files %s under TV shows',
		(name) => {
			const row = convertToTbUserTorrent({
				...library.data[0],
				name,
				files: [{ ...library.data[0].files[0], name, short_name: name }],
			} as any);
			expect(row.mediaType).toBe('tv');
		}
	);

	it.each([
		'Dune.2021.Complete.UHD.BluRay.mkv',
		'Apollo-13.1995.1080p.mkv',
		'Catch-22.1970.mkv',
		'Dune (2021) - 1080p - 10-bit.mkv',
		'Some Film - 1080 - x264.mkv',
	])('files %s under Movies', (name) => {
		const disc = convertToTbUserTorrent({
			...library.data[0],
			name,
			files: [{ ...library.data[0].files[0], name, short_name: name }],
		} as any);
		expect(disc.mediaType).toBe('movie');
	});

	it('keeps a row it filed when the next batch of names lands', () => {
		const row = rows.find((t) => t.filename.startsWith('[HorribleSubs] One Piece   811'))!;
		const first = withIdentifiedTypes(rows, { [row.id]: onePiece });
		const next = withIdentifiedTypes(rows, {
			[row.id]: onePiece,
			'tb:0': { ...onePiece, title: 'Another' },
		});
		expect(next.map((t, i) => t === first[i])).not.toContain(false);
	});

	it('leaves a type picked by hand and a release without video alone', () => {
		const byHand = { ...rows[0], mediaType: 'movie' as const, typeSetByHand: true };
		const other = { ...rows[1], mediaType: 'other' as const };
		const list = [byHand, other];
		expect(withIdentifiedTypes(list, { [byHand.id]: onePiece, [other.id]: onePiece })).toBe(
			list
		);
	});
});

describe('the No seeds and Failed filters on a TorBox library', () => {
	// A magnet nobody seeds, as measured: this state at progress 0, never finished
	const dead = convertToTbUserTorrent({
		...library.data[0],
		download_state: 'stalled (no seeds)',
		download_finished: false,
		download_present: false,
		progress: 0,
		seeds: 0,
	} as any);

	it('lists an unfinished torrent without seeds under No seeds, not Failed', () => {
		expect(filter([dead], { status: 'slow' })).toEqual([dead]);
		expect(filter([dead], { status: 'inprogress' })).toEqual([dead]);
		expect(filter([dead], { status: 'failed' })).toEqual([]);
	});

	it.each(['error', 'failed (Aborted, cannot be completed)', 'expired', 'missingFiles'])(
		'still lists "%s" under Failed',
		(download_state) => {
			const row = convertToTbUserTorrent({
				...library.data[0],
				download_state,
				download_finished: false,
				download_present: false,
			} as any);
			expect(row.status).toBe(UserTorrentStatus.error);
		}
	);

	it('never calls a finished torrent failed for its seeding state', () => {
		expect(filter(rows, { status: 'failed' })).toEqual([]);
		expect(filter(rows, { status: 'slow' })).toEqual([]);
	});
});

describe('the library search box', () => {
	it.each([
		["rory's dance", 'Gilmore Girls S01E09'],
		['rory’s dance', 'Gilmore Girls S01E09'],
		['gilmore girls: s01', 'Gilmore Girls S01E09'],
		['shawshank redemption & 1994', 'The Shawshank'],
		['thunder-bolts', 'Thunderbolts'],
		['web.dl', undefined],
		['[HorribleSubs] One Piece - 890 [1080p].mkv', '[HorribleSubs] One Piece - 890'],
	])('finds %s', (query, start) => {
		expect(search(query)).toEqual(start ? starting(start) : []);
	});

	it('finds every release of a show however it is punctuated', () => {
		const all = starting('Gilmore Girls', '-Gilmore-Girls');
		expect(search('gilmore-girls')).toEqual(all);
		expect(search('gilmore.girls')).toEqual(all);
		expect(search('Gilmore Girls')).toEqual(all);
	});

	it('reads a bracketed tag as the tag, not as any of its letters', () => {
		expect(search('[SubsPlease]')).toEqual(starting('[SubsPlease]'));
	});

	it('finds a row by the title it shows', () => {
		const row = rows.find((t) => t.filename.startsWith('Big Buck'))!;
		const shown = (t: (typeof rows)[number]) =>
			t === row
				? identifiedTitle({ ...onePiece, title: 'Pokémon', year: 2008 }, t.title)
				: t.title;
		expect(quickSearchLibrary('pokemon 2008', rows, shown)).toEqual([row]);
	});

	it('still takes a regex, whose capitals mean something', () => {
		expect(search('^gilmore')).toEqual(starting('Gilmore Girls'));
		expect(search('S05E(07|18)')).toHaveLength(2);
		expect(search('^big\\D+$')).toEqual(['Big Buck Bunny']);
	});

	it('takes a provider prefix as the provider, never as letters in a name', () => {
		const bird = { ...rows[0], id: 'tb:1', filename: 'Birdman.2014.mkv', title: 'Birdman' };
		const dune = { ...rows[0], id: 'rd:2', filename: 'Dune.2021.mkv', title: 'Dune' };
		expect(quickSearchLibrary('rd:', [bird, dune])).toEqual([dune]);
		const dead = { ...bird, title: 'The Walking Dead: Daryl Dixon (2023)' };
		expect(quickSearchLibrary('ad:', [dead, dune])).toEqual([]);
		expect(quickSearchLibrary('rd: -', [bird, dune])).toEqual([]);
		expect(quickSearchLibrary('tb: dead', [dead, dune])).toEqual([dead]);
	});

	it('tells a bracketed tag from a set of characters', () => {
		const list = ['Movie.1.mkv', 'Movie.3.mkv', 'Dune [WEB-DL].mkv'].map((filename) => ({
			...rows[0],
			filename,
			title: filename,
		}));
		expect(names(quickSearchLibrary('movie.[12]', list))).toEqual(['Movie.1.mkv']);
		expect(names(quickSearchLibrary('[12]', list))).toEqual(['Movie.1.mkv']);
		expect(names(quickSearchLibrary('[0-9]', list))).toHaveLength(2);
		expect(quickSearchLibrary('[a-zA-Z0-9_]', list)).toHaveLength(3);
		expect(names(quickSearchLibrary('[WEB-DL]', list))).toEqual(['Dune [WEB-DL].mkv']);
		expect(names(quickSearchLibrary('[WEB-DL].mkv', list))).toEqual(['Dune [WEB-DL].mkv']);
		expect(quickSearchLibrary('[4K]', list)).toEqual([]);
		expect(names(quickSearchLibrary('^[DEF]', list))).toEqual(['Dune [WEB-DL].mkv']);
		expect(quickSearchLibrary('[SubsPlease][1080p]', list)).toEqual([]);
		expect(names(quickSearchLibrary('d[aeiou]ne', list))).toEqual(['Dune [WEB-DL].mkv']);
	});

	it('does not find a short dotted word inside others', () => {
		const list = ['The.House.mkv', 'Used.Cars.mkv', 'U.S.Marshals.mkv'].map((filename) => ({
			...rows[0],
			filename,
			title: filename,
		}));
		expect(names(quickSearchLibrary('u.s.', list))).toEqual(['U.S.Marshals.mkv']);
	});

	it('does not join words nobody wrote together', () => {
		// "Shawshank Redemption" holds "kred" only across its space
		expect(search('kred')).toEqual([]);
	});
});

describe('the filter box on movie and show pages', () => {
	const results = [
		{ title: 'Greys.Anatomy.S01.1080p.WEB-DL', hash: 'a' },
		{ title: 'Greys Anatomy S01 720p WEB DL', hash: 'b' },
	] as any[];

	it('matches whatever the punctuation', () => {
		expect(quickSearch("grey's anatomy: s01", results)).toHaveLength(2);
		expect(quickSearch('web-dl', results)).toHaveLength(2);
	});

	it('hides releases by video count', () => {
		const counted = [1, 2, 9].map((videoCount) => ({ ...results[0], videoCount }));
		const left = (q: string) => quickSearch(q, counted).map((r) => r.videoCount);
		expect(left('-videos:1')).toEqual([2, 9]);
		expect(left('-videos:>2')).toEqual([1, 2]);
		expect(left('videos:<9')).toEqual([1, 2]);
	});

	it('hides exactly what an exclusion names', () => {
		expect(quickSearch('-web-dl', results).map((r) => r.hash)).toEqual(['b']);
	});
});
