// What `moment` is in the browser bundles (next.config.js). parse-torrent-title is the
// only package here that uses it, for one thing: turning a release name's date, already
// matched by one of its eight patterns, into YYYY-MM-DD. The whole library cost every
// page that reads release names 180 KB of script. browser-moment.test.ts compares the
// two over every date form the parser accepts; the server keeps the real one.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FORMATS = new Set([
	'YYYY MM DD',
	'DD MM YYYY',
	'MM DD YYYY',
	'MM DD YY',
	'DD MM YY',
	'DD MMM YYYY',
	'DD MMM YY',
	'YYYYMMDD',
]);

const pad = (n, width) => String(n).padStart(width, '0');

function parse(input, format) {
	const parts =
		format === 'YYYYMMDD'
			? [input.slice(0, 4), input.slice(4, 6), input.slice(6, 8)]
			: // An ordinal belongs to its day only when it touches it: `1 st Jan` is no date.
				(input.match(/\d+(?:st|nd|rd|th)?|[a-z]+/gi) ?? []);
	const order = format === 'YYYYMMDD' ? ['YYYY', 'MM', 'DD'] : format.split(' ');
	const found = {};
	order.forEach((token, i) => (found[token] = parts[i] ?? ''));

	const day = parseInt(found.DD, 10);
	const month =
		'MMM' in found ? MONTHS.indexOf(found.MMM.slice(0, 3).toLowerCase()) + 1 : Number(found.MM);
	// Two digits read as moment reads them: 69 to 99 are the 1900s.
	const year =
		'YY' in found
			? Number(found.YY) + (Number(found.YY) > 68 ? 1900 : 2000)
			: Number(found.YYYY);
	const real = month >= 1 && month <= 12 && day >= 1 && day <= new Date(year, month, 0).getDate();
	return real ? `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` : 'Invalid date';
}

module.exports = function moment(input, format) {
	if (!FORMATS.has(format)) throw new Error(`browser-moment.js does not read "${format}"`);
	const text = parse(input, format);
	return {
		format(output) {
			if (output !== 'YYYY-MM-DD')
				throw new Error(`browser-moment.js does not write "${output}"`);
			return text;
		},
	};
};
