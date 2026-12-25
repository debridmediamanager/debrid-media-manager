import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import OfflinePage from '@/pages/_offline';

describe('offline fallback page', () => {
	it('renders messaging and navigation link', () => {
		render(<OfflinePage />);
		expect(screen.getByRole('heading', { name: /offline/i })).toBeInTheDocument();
		const homeLink = screen.getByRole('link', { name: /Go Home/i });
		expect(homeLink).toBeInTheDocument();
		expect(homeLink).toHaveAttribute('href', '/');
	});
});
