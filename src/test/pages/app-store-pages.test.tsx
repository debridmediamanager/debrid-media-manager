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

	// Until 2026-12-31 the policy, which App Review reads beside the app, described Search and signed-in title pages as
	// part of every app, while the Apple builds have neither and the review notes said so.
	it('says Search and signed-in title pages are on Android only, and what the library sends', async () => {
		const { default: PrivacyPage } = await import('@/pages/privacy');
		render(<PrivacyPage />);

		expect(screen.queryByRole('heading', { name: 'Search and opening pages' })).toBeNull();
		const search = screen.getByRole('heading', { name: 'Search, on Android only' });
		expect(search.parentElement?.textContent).toMatch(
			/iPhone, iPad and Apple TV only searches your own library/
		);
		expect(screen.getAllByText(/one-time code/)).toHaveLength(1);
		expect(search.parentElement?.textContent).toContain('one-time code');
		expect(screen.getByText(/names and hashes of the releases in your library/)).toBeTruthy();
	});

	// The app's push() (dmm-mobile src/session.ts) rewrites only the rows of logins still connected, and none after the
	// last one: the policy used to say a disconnected service was removed from the saved copy.
	it('does not promise that disconnecting a service deletes its saved copy', async () => {
		const { default: PrivacyPage } = await import('@/pages/privacy');
		render(<PrivacyPage />);

		expect(screen.queryByText(/disconnect in the app is removed from the saved/)).toBeNull();
		expect(screen.getByText(/own account stays until you delete it/)).toBeTruthy();
		expect(screen.queryByText(/sends each one only to the service/)).toBeNull();
	});

	it('shows support signed out, with the demo button everyone sees and no key to know', async () => {
		const { default: SupportPage } = await import('@/pages/support');
		render(<SupportPage />);

		expect(screen.getByRole('heading', { level: 1, name: 'Help and support' })).toBeTruthy();
		expect(screen.getByText(/Try the demo library/)).toBeTruthy();
		expect(document.body.textContent).not.toContain('dmmdemo');
		expect(authed).not.toHaveBeenCalled();
	});

	it('says what a tracker and a shared hash list are given', async () => {
		const { default: PrivacyPage } = await import('@/pages/privacy');
		const text = (render(<PrivacyPage />).container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/how far you got and what you mark as watched/);
		expect(text).toMatch(/removes there what you unmark/);
		expect(text).toMatch(/its title may be what you had typed in the library search/);
		expect(text).toMatch(/where you gave it permission to, which films and episodes you play/);
		expect(text).toMatch(/offline or closed before that, the login can stay there/);
		expect(text).toMatch(/demo films come from the Internet Archive/);
		expect(text).toMatch(
			/also holds what you saved on debridmediamanager.com, such as an Easynews login, your DMM API key/
		);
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
