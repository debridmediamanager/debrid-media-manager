import { createRequire } from 'module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const moment = require('moment');
const browserMoment = require('../../../browser-moment.js');
const handlers = require('parse-torrent-title/src/handlers');

// The formats of parse-torrent-title's date handlers, in the order it adds them.
const FORMATS = [
	'YYYY MM DD',
	'DD MM YYYY',
	'MM DD YYYY',
	'MM DD YY',
	'DD MM YY',
	'DD MMM YYYY',
	'DD MMM YY',
	'YYYYMMDD',
];

const patterns: RegExp[] = [];
handlers.addDefaults({
	addHandler: (name: string, pattern: RegExp) => {
		if (name === 'date') patterns.push(pattern);
	},
});

const two = (n: number) => String(n).padStart(2, '0');
const range = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, i) => from + i);
const MONTH_NAMES = [
	['Jan', 'January'],
	['Feb', 'february'],
	['MAR', 'March'],
	['apr', 'April'],
	['May'],
	['Jun', 'June'],
	['Jul', 'July'],
	['Aug', 'AUGUST'],
	['Sep', 'Sept', 'September'],
	['Oct', 'October'],
	['Nov', 'November'],
	['Dec', 'December'],
];

function* names(): Generator<string> {
	const years = [1960, 1969, 1970, 1999, 2000, 2008, 2020, 2023, 2024, 2029];
	for (const year of years)
		for (const month of range(1, 12))
			for (const day of range(1, 31))
				for (const sep of ['.', ' ', '-', '/']) {
					const [y, m, d] = [String(year), two(month), two(day)];
					yield [y, m, d].join(sep);
					yield `[${[d, m, y].join(sep)}]`;
					yield [m, d, y].join(sep);
					yield [m, d, y.slice(2)].join(sep);
					yield [d, m, y.slice(2)].join(sep);
					yield `${y}${m}${d}`;
					if (sep !== '.' && sep !== ' ') continue;
					for (const name of MONTH_NAMES[month - 1])
						for (const written of [d, String(day), `${day}th`, `${day} st`]) {
							yield [written, name, y].join(sep);
							yield [written, name, y.slice(2)].join(sep);
						}
				}
}

describe('browser-moment.js', () => {
	it('knows every format parse-torrent-title asks for', () => {
		expect(patterns).toHaveLength(FORMATS.length);
	});

	it('gives the date moment gives, for every date the parser can match', () => {
		const matched = new Array(FORMATS.length).fill(0);
		const wrong: string[] = [];
		for (const name of names()) {
			const title = `Show ${name} 1080p`;
			patterns.forEach((pattern, i) => {
				const found = title.match(pattern);
				if (!found) return;
				matched[i]++;
				const input = (found[1] ?? found[0]).replace(/\W+/g, ' ').trim();
				const real = moment(input, FORMATS[i]).format('YYYY-MM-DD');
				const ours = browserMoment(input, FORMATS[i]).format('YYYY-MM-DD');
				if (real !== ours) wrong.push(`${input} as ${FORMATS[i]}: ${real} / ${ours}`);
			});
		}
		expect(wrong.slice(0, 20)).toEqual([]);
		// every pattern was really exercised
		expect(Math.min(...matched)).toBeGreaterThan(1000);
	});

	// The parser itself, as the browser runs it: with this file where it asks for moment.
	it('parses release names the same inside the parser', () => {
		const load = () => {
			for (const id of Object.keys(require.cache))
				if (id.includes('parse-torrent-title')) delete require.cache[id];
			return require('parse-torrent-title');
		};
		const id = require.resolve('moment');
		const real = load();
		const cached = require.cache[id]!;
		const own = cached.exports;
		cached.exports = browserMoment;
		try {
			const browser = load();
			expect(browser).not.toBe(real);
			const titles = [
				'The.Daily.Show.2024.03.05.Guest.1080p.WEB.h264-EDITH',
				'Some Show 5th Jan 2021 720p HDTV',
				'WWE.Raw.12.25.23.1080p.HDTV',
				'Show.20240229.1080p',
				'Show 31.02.2024 720p',
				'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX-GRP',
				...Array.from(names()).filter((_, i) => i % 97 === 0),
			];
			for (const title of titles) expect(browser.parse(title)).toEqual(real.parse(title));
			expect(browser.parse(titles[0]).date).toBe('2024-03-05');
		} finally {
			cached.exports = own;
			load();
		}
	});

	it('refuses a format it was not checked against', () => {
		expect(() => browserMoment('2020', 'YYYY')).toThrow('does not read');
	});
});
