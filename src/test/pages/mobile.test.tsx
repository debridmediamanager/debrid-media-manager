import MobilePage from '@/pages/mobile';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('/mobile', () => {
	beforeEach(() => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => new Promise(() => undefined))
		);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('links to the live Amazon Appstore listing', () => {
		render(<MobilePage />);

		expect(screen.getByRole('heading', { name: 'Amazon Appstore' })).toBeInTheDocument();
		expect(
			screen.getByRole('link', { name: 'Debrid Media Manager from the Amazon Appstore' })
		).toHaveAttribute('href', 'https://www.amazon.com/dp/B0HRQBCR4M');
	});
});
