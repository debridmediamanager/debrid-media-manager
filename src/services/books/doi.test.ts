import { afterEach, describe, expect, it, vi } from 'vitest';
import work from './__fixtures__/openalex-joss-00024.json';
import { doiTitles, findOpenPdf, parseDoi } from './doi';

afterEach(() => vi.unstubAllGlobals());

describe('DOI', () => {
	it('preserves punctuation in a pasted resolver link, ignoring analytics parameters', () => {
		const id = parseDoi('  https://doi.org/10.1093/nq%2Fcxlix.aug01.82a?ref=q#article  ');
		expect(id).toBe('10.1093/nq/cxlix.aug01.82a');
		expect(doiTitles(id!)).toEqual([id, '10.1093/nq%2fcxlix.aug01.82a']);
		expect(doiTitles('10.1177/0759106320978334')).toEqual(['10.1177/0759106320978334']);
	});

	it('keeps long DOI suffixes and rejects malformed queries', () => {
		const doi = '10.1093/' + 'a'.repeat(220);
		expect(parseDoi(doi)).toBe(doi);
		for (const text of [
			'https://example.org/10.1093/123',
			'10.1093/',
			'10.1093/%zz',
			'10.1093/title author',
			'10.1093/%00',
		]) {
			expect(parseDoi(text)).toBeNull();
		}
	});

	it('requires the requested DOI and an explicit open, HTTPS PDF link', async () => {
		const pdf = work.best_oa_location;
		const invalid = [
			{ ...pdf, is_oa: false },
			...['http://example.org/x', 'https://a@example.org', 'bad', 'javascript:void(0)'].map(
				(pdf_url) => ({ ...pdf, pdf_url })
			),
		];
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(Response.json(work))
			.mockResolvedValueOnce(Response.json({ doi: work.doi, locations: invalid }))
			.mockResolvedValueOnce(Response.json({ doi: work.doi, locations: [...invalid, pdf] }));
		vi.stubGlobal('fetch', fetch);
		expect(await findOpenPdf('10.1177/0759106320978334')).toBeNull();
		expect(await findOpenPdf('10.21105/joss.00024')).toBeNull();
		expect((await findOpenPdf('10.21105/joss.00024'))?.href).toBe(pdf.pdf_url);
	});
});
