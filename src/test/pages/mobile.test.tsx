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

	it('links to the public Google Play listing, not the closed test', () => {
		render(<MobilePage />);

		expect(screen.getByRole('heading', { name: 'Google Play' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'DMM Mobile on Google Play' })).toHaveAttribute(
			'href',
			'https://play.google.com/store/apps/details?id=com.debridmediamanager.library'
		);
		expect(screen.queryByText(/closed test/i)).not.toBeInTheDocument();
		expect(screen.queryByRole('link', { name: /test page|dmm-mobile-beta/ })).toBeNull();
	});
});
