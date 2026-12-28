import { describe, expect, it } from 'vitest';
import {
	filterStreams,
	hostOf,
	matchesEpisode,
	partOf,
	toButtons,
	toCards,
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
