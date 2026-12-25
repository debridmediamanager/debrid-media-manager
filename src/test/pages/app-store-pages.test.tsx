import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

/**
 * App Store and Google Play link DMM Mobile to /privacy and /support, and their reviewers open
 * them signed out: behind withAuth they would land on /start instead.
 */

const authed = vi.fn();
vi.mock('@/utils/withAuth', () => ({ withAuth: (Component: any) => (authed(), Component) }));
vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/Logo', () => ({ Logo: () => null }));

describe('the pages the app stores link to', () => {
	it('shows the privacy policy signed out, with a contact address', async () => {
		const { default: PrivacyPage } = await import('@/pages/privacy');
		render(<PrivacyPage />);

		expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Go Home' })).toHaveAttribute('href', '/');
		expect(
			screen
				.getAllByRole('link', { name: 'support@debridmediamanager.com' })[0]
				.getAttribute('href')
		).toBe('mailto:support@debridmediamanager.com');
		expect(authed).not.toHaveBeenCalled();
	});

	it('shows support signed out, with the demo button reviewers use and the key as a fallback', async () => {
		const { default: SupportPage } = await import('@/pages/support');
		render(<SupportPage />);

		expect(screen.getByRole('heading', { level: 1, name: 'Help and support' })).toBeTruthy();
		expect(screen.getByText(/Try the demo library/)).toBeTruthy();
		expect(screen.getByText('dmmdemo')).toBeTruthy();
		expect(authed).not.toHaveBeenCalled();
	});

	// The App Store listing's Marketing URL. App Review rejected 1.3.0 four times under 5.6 ("features ... hidden
	// during the review process") while that URL was the DMM home page, which sells the catalogue the Apple app
	// leaves out, and /mobile, which tells iPhone users to sideload a build. This page describes the App Store app only.
	it('describes only the App Store app, signed out', async () => {
		const { default: ApplePage } = await import('@/pages/apple');
		const { container } = render(<ApplePage />);
		const text = container.textContent ?? '';

		expect(
			screen.getByRole('heading', {
				level: 1,
				name: 'DMM Mobile for iPhone, iPad and Apple TV',
			})
		).toBeTruthy();
		expect(text).toMatch(/Try the demo library/);
		expect(screen.getByRole('link', { name: 'Help and support' }).getAttribute('href')).toBe(
			'/support'
		);
		expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
			'/privacy'
		);
		expect(container.querySelector('a[href="/"]')).toBeNull();
		for (const absent of [
			/android/i,
			/google play/i,
			/altstore|sidestore|sideload/i,
			/over the air|over-the-air/i,
			/get fixes/i,
			/\.apk/i,
			/fire tv/i,
			/amazon/i,
			/search (dmm|the catalogue)/i,
			/usenet|torznab|newznab/i,
		]) {
			expect(text).not.toMatch(absent);
		}
		expect(authed).not.toHaveBeenCalled();
	});
});
