import { describe, expect, it } from 'vitest';
import { nzbAttachment, safeNzbName } from './nzbName';

describe('safeNzbName', () => {
	it('adds the extension a release title has no reason to carry', () => {
		expect(safeNzbName('My.Release.1080p')).toBe('My.Release.1080p.nzb');
	});

	it('leaves an existing extension alone, whatever its case', () => {
		expect(safeNzbName('My.Release.NZB')).toBe('My.Release.NZB');
	});

	it('drops the characters Windows and the filesystem reject', () => {
		expect(safeNzbName('A/B\\C:D*E?F"G<H>I|J')).toBe('ABCDEFGHIJ.nzb');
	});

	it('falls back to a name rather than producing a bare extension', () => {
		expect(safeNzbName('   ')).toBe('release.nzb');
		expect(safeNzbName('')).toBe('release.nzb');
	});

	it('caps the length before the extension is added', () => {
		expect(safeNzbName('x'.repeat(300))).toBe(`${'x'.repeat(200)}.nzb`);
	});
});

describe('nzbAttachment', () => {
	// safeNzbName already drops `*`; the apostrophe and parentheses survive it and
	// encodeURIComponent leaves them raw, but RFC 8187 attr-char excludes them.
	it('percent-encodes the punctuation filename* may not carry raw', () => {
		const name = safeNzbName("Amélie's Fabulous Destiny (2001) 1080p*");
		expect(name).toBe("Amélie's Fabulous Destiny (2001) 1080p.nzb");
		expect(nzbAttachment(name)).toBe(
			`attachment; filename="Am_lie's Fabulous Destiny (2001) 1080p.nzb"; ` +
				`filename*=UTF-8''Am%C3%A9lie%27s%20Fabulous%20Destiny%20%282001%29%201080p.nzb`
		);
	});

	it('still encodes a bare asterisk when given one directly', () => {
		expect(nzbAttachment('a*b.nzb')).toContain("filename*=UTF-8''a%2Ab.nzb");
	});
});
