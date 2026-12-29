import { describe, expect, it } from 'vitest';
import {
	filterStreams,
	hostOf,
	isVideoUrl,
	matchesEpisode,
	partOf,
	toButtons,
	toCards,
	toTiles,
	unlockServicesOf,
	watchVia,
	type HttpStream,
} from './httpStreams';

const stream = (over: Partial<HttpStream> = {}): HttpStream => ({
	id: 1,
	title: 'A Show',
	kind: 'embed',
	url: 'https://www.player.example/e/1',
	season: 1,
	episode: null,
	episodeEnd: null,
	...over,
});

describe('matchesEpisode', () => {
	const run = stream({ episode: 3, episodeEnd: 5 });
	const season = stream();
	const unstated = stream({ season: null, episode: 4 });

	it.each([
		[null, [true, true, true]],
		[4, [true, false, false]],
		[6, [false, false, false]],
		['packs', [false, true, false]],
		['other', [false, false, true]],
	] as const)('chip %s', (chip, expected) => {
		expect([run, season, unstated].map((s) => matchesEpisode(s, chip))).toEqual(expected);
	});
});

describe('isVideoUrl', () => {
	it.each([
		['https://media.example/download/a/Film%20(1947).mp4', true],
		['https://media.example/c8/index.m3u8?t=1', true],
		['https://player.example/embed/tt1234567', false],
		['https://player.example/e/abc/Film.2020.mp4', false],
		['https://player.example/embed?file=Film.mp4', false],
		['https://www.rapidgator.net/file/7b3f/A.Film.mkv', false],
		// Android's intents are built for https only
		['http://media.example/Film.mkv', false],
		['not an address', false],
	])('%s: %s', (url, expected) => expect(isVideoUrl(url)).toBe(expected));
});

describe('watchVia', () => {
	const file = (url: string, over: Partial<HttpStream> = {}) =>
		stream({ kind: 'file', url, ...over });
	const film = file('https://rapidgator.net/file/7b3f/A.Film.2026.1080p.WEB.x264.mkv');
	const nameless = file('https://1fichier.com/?871itc9df20jo9xj940d');

	it('plays a file with the first service that has the host and a key', () => {
		expect(watchVia(film, { ad: 'k', pm: 'k' })).toBe('ad');
		expect(watchVia(film, { pm: 'k' })).toBeNull();
		expect(watchVia(nameless, { ad: null, pm: 'k' })).toBe('pm');
		expect(watchVia(nameless, {})).toBeNull();
		expect(unlockServicesOf(nameless)).toEqual(['ad', 'pm']);
	});

	it('takes a film called part two for a film', () => {
		const url = 'https://rapidgator.net/file/7b3f/A.Film.Part2.2026.mkv';
		expect(watchVia(file(url), { ad: 'k' })).toBe('ad');
	});

	it('has the resolver find the stream of a web player page', () => {
		expect(watchVia(stream({ kind: 'stream', opens: true }), {})).toBe('open');
		const second = { opens: true, label: 'Part 2' };
		expect(watchVia(stream({ kind: 'stream', ...second }), {})).toBe('open');
		expect(watchVia(stream({ kind: 'file', ...second }), {})).toBeNull();
	});

	it('plays a video address without any key', () => {
		expect(watchVia(stream(), {})).toBe('direct');
	});

	it('never offers an archive or another host', () => {
		const keys = { ad: 'k', pm: 'k' };
		for (const one of [
			file('https://rapidgator.net/file/7b3f/A.Film.2026.part2.rar'),
			file('https://rapidgator.net/file/7b3f/A.Film.2026.rar.html'),
			file('https://1fichier.com/?871itc9df20jo9xj940d', { label: 'A.Film.zip' }),
			file('https://1fichier.com/?871itc9df20jo9xj940d', { label: 'Part 2' }),
			file('https://notrapidgator.net/file/7b3f/A.Film.mkv'),
			file('https://host.example/A.Film.mkv'),
		]) {
			expect(watchVia(one, keys)).toBeNull();
		}
	});

	it('puts a playable file first on its card', () => {
		const keys = { ad: 'k' };
		const other = file('https://a-host.example/A.Film.mkv', { id: 2 });
		expect(toCards([other, film], keys)[0].streams).toEqual([film, other]);
		expect(toCards([film, other])[0].streams).toEqual([other, film]);
	});
});

describe('toCards', () => {
	it('puts one title and episode on one card, what plays first, parts in order', () => {
		const part = (n: number) =>
			stream({ id: n, kind: 'file', url: `https://host.example/x/Film.part${n}.rar` });
		const cards = toCards([part(10), part(2), stream({ id: 99, title: 'a show' })]);

		expect(cards).toHaveLength(1);
		expect(cards[0].streams.map((s) => s.id)).toEqual([99, 2, 10]);
		expect(cards[0].streams.map(partOf)).toEqual([null, 2, 10]);
	});

	it('sorts by episode and leaves the unstated season last', () => {
		const cards = toCards([
			stream({ season: null, episode: 1 }),
			stream(),
			stream({ episode: 2 }),
			stream({ episode: 1 }),
		]);
		expect(cards.map((c) => [c.season, c.episode])).toEqual([
			[1, 1],
			[1, 2],
			[1, null],
			[null, 1],
		]);
	});
});

describe('toTiles', () => {
	it('names the player once, or the site and its release, by episode then picture', () => {
		const tiles = toTiles([
			stream({ id: 1, episode: 2, quality: '720p', label: 'A.Show.S01E02' }),
			stream({ id: 2, episode: 2, quality: '4k', source: 'Player', language: 'German' }),
			stream({ id: 3, episode: 1, size: 1024 ** 3 }),
		]);
		expect(tiles.map((t) => [t.stream.id, t.name, t.facts])).toEqual([
			[3, 'player.example', ['1.00 GB', 'A Show']],
			[2, 'Player', ['German']],
			[1, 'player.example', ['A.Show.S01E02']],
		]);
	});
});

describe('toButtons', () => {
	const file = (id: number, name: string) =>
		stream({ id, kind: 'file', url: `https://host.example/${id}/${name}`, quality: '1080p' });

	it('folds the parts of a split file, and only of the same file', () => {
		const buttons = toButtons([
			file(1, 'A.part01.rar'),
			file(2, 'A.part02.rar'),
			file(3, 'B.part01.rar'),
			file(4, '100%.mkv'),
		]);
		expect(buttons.map((b) => [b.text, b.streams.length])).toEqual([
			['host.example · 1080p · 2 parts', 2],
			['host.example · 1080p · part 1', 1],
			['host.example · 1080p', 1],
		]);
	});

	it('folds parts of different sizes under their total, and takes an undecodable address', () => {
		const part = (id: number, gb: number) => ({
			...file(id, `A.part0${id}.rar`),
			size: gb * 1024 ** 3,
		});
		expect(toButtons([part(1, 2), part(2, 1)]).map((b) => b.text)).toEqual([
			'host.example · 1080p · 3.00 GB · 2 parts',
		]);
		expect(toButtons([file(3, '%FF.part01.rar')])).toHaveLength(1);
		const signed = [file(4, 'A.part01.rar?token=ab'), file(5, 'A.part02.rar?token=cd')];
		expect(toButtons(signed)).toHaveLength(1);
		// Two archives stay two, named by the label or with an escaped & in the name
		const opaque = (id: number, label: string) => ({ ...stream({ id, kind: 'file' }), label });
		expect(toButtons([opaque(6, 'A.part01.rar'), opaque(7, 'B.part02.rar')])).toHaveLength(2);
		expect(
			toButtons([file(8, 'A%26Film.part01.rar'), file(9, 'B%26Film.part02.rar')])
		).toHaveLength(2);
	});

	it('tells links apart by their label, else by a number', () => {
		const texts = toButtons([
			stream({ id: 1, label: 'EP-6' }),
			stream({ id: 2, label: 'EP-7' }),
			stream({ id: 3 }),
			stream({ id: 4 }),
			stream({ id: 5, url: 'https://other.example/e', size: 1024 ** 3 }),
		]).map((b) => b.text);
		expect(texts).toEqual([
			'player.example · EP-6',
			'player.example · EP-7',
			'player.example · #1',
			'player.example · #2',
			'other.example · 1.00 GB',
		]);
	});
});

it('filters by every word and leaves out the minus words', () => {
	const hd = stream({ id: 1, quality: '1080p' });
	const sd = stream({ id: 2, quality: '480p' });
	expect(filterStreams('PLAYER 1080p', [hd, sd])).toEqual([hd]);
	expect(filterStreams('show -1080p', [hd, sd])).toEqual([sd]);
	expect(filterStreams('(', [hd])).toEqual([]);
	expect(hostOf(hd)).toBe('player.example');
});
