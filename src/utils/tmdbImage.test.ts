import { describe, expect, it } from 'vitest';
import { tmdbImageAt } from './tmdbImage';

const at = (size: string) => `https://image.tmdb.org/t/p/${size}/poster.jpg`;

describe('tmdbImageAt', () => {
	it('asks for a display size in place of the original', () => {
		expect(tmdbImageAt(at('original'), 'w500')).toBe(at('w500'));
		expect(tmdbImageAt(at('w1280'), 'w500')).toBe(at('w500'));
	});

	it('never asks for more than the URL already does', () => {
		expect(tmdbImageAt(at('w342'), 'w500')).toBe(at('w342'));
		expect(tmdbImageAt(at('w500'), 'w500')).toBe(at('w500'));
	});

	it('leaves crops, other hosts and empty values alone', () => {
		for (const url of [
			at('w1920_and_h800_multi_faces'),
			'https://images.metahub.space/poster/small/tt15239678/img',
			'https://m.media-amazon.com/images/M/original/a.jpg',
			'data:image/svg+xml;utf8,x',
			'',
		])
			expect(tmdbImageAt(url, 'w500')).toBe(url);
	});
});
