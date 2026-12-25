import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AdminLayout } from './AdminLayout';

vi.mock('next/router', () => ({ useRouter: () => ({ pathname: '/admin/settings' }) }));

it('keeps Home and the current section visible before admin sign-in', () => {
	render(<AdminLayout title="Site settings">{() => <p>Restricted</p>}</AdminLayout>);
	const header = within(screen.getByRole('banner'));
	expect(header.getByRole('heading', { name: 'Site settings', level: 1 })).toBeVisible();
	expect(header.getByRole('link', { name: 'Go Home' })).toHaveAttribute('href', '/');
	const nav = within(screen.getByRole('navigation', { name: 'Admin' }));
	expect(nav.getByRole('link', { current: 'page' })).toHaveAttribute('href', '/admin/settings');
	expect(screen.getByPlaceholderText('Admin token')).toBeVisible();
	expect(screen.queryByText('Restricted')).toBeNull();
});
