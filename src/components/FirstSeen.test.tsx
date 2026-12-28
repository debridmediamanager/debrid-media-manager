import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import FirstSeen from './FirstSeen';

describe('FirstSeen', () => {
	it('shows the age and says whose date it is', () => {
		const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
		const { container } = render(<FirstSeen at={at} />);
		expect(container).toHaveTextContent('• 3d ago');
		expect(container.querySelector('span')?.title).toMatch(/^First seen by DMM /);
	});

	it('shows nothing without a date', () => {
		expect(render(<FirstSeen />).container).toBeEmptyDOMElement();
	});
});
