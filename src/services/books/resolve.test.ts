import { describe, expect, it } from 'vitest';
import { bookFilename } from './resolve';

describe('bookFilename', () => {
	it('names a book after its title and author', () => {
		expect(
			bookFilename(
				{ title: 'Herz im Schneegestöber (German Edition)', author: 'Fischer, Anna' },
				'epub'
			)
		).toBe('Herz im Schneegestöber (German Edition) - Fischer, Anna.epub');
	});

	it('leaves the author off when the title already names them', () => {
		// A real Z-Library title, which the browser pass saved as "… - Frank Herbert - Frank Herbert.pdf".
		const title =
			"Dune collection: Dune, Le messie de Dune, Les enfants de Dune, L'empereur dieu de Dune, Les hérétiques de Dune, La maison des mères, - Frank Herbert";
		expect(bookFilename({ title, author: 'Frank Herbert' }, 'pdf')).toBe(
			"Dune collection Dune, Le messie de Dune, Les enfants de Dune, L'empereur dieu de Dune, Les hérétiques de Dune, La maison des mères, - Frank Herbert.pdf"
		);
	});

	it('names a Sci-Hub paper by its DOI without path separators', () => {
		expect(bookFilename({ title: '10.1177/0734371x20985105', author: '' }, 'pdf')).toBe(
			'10.1177 0734371x20985105.pdf'
		);
	});
});
