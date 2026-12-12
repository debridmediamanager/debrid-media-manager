import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerMock = {
	isReady: true,
	query: {} as Record<string, string | string[]>,
	push: vi.fn(),
};

vi.mock('next/router', () => ({
	useRouter: () => routerMock,
}));

const localStorageMock = vi.hoisted(() => ({
	setRefreshToken: vi.fn(),
	setAccessToken: vi.fn(),
}));

vi.mock('@/hooks/localStorage', () => ({
	default: (key: string) => [
		null,
		key.includes('refreshToken')
			? localStorageMock.setRefreshToken
			: localStorageMock.setAccessToken,
	],
}));

import TraktCallbackPage from '@/pages/trakt/callback';

beforeEach(() => {
	vi.clearAllMocks();
	routerMock.isReady = true;
	routerMock.query = { code: 'abc123' };
	(globalThis.fetch as any) = vi.fn();
});

describe('TraktCallbackPage', () => {
	it.each<Record<string, string | string[]>>([
		{},
		{ error: 'access_denied' },
		{ code: ['first', 'second'] },
	])('offers a way back when the callback has no usable code (%j)', (query) => {
		routerMock.query = query;
		render(<TraktCallbackPage />);
		expect(screen.getByRole('alert')).toHaveTextContent(/Trakt/i);
		expect(screen.getByRole('link', { name: /dashboard/i })).toHaveAttribute('href', '/');
		expect(fetch).not.toHaveBeenCalled();
	});

	it('waits for the router before exchanging one code exactly once', async () => {
		routerMock.isReady = false;
		routerMock.query = {};
		vi.mocked(fetch).mockResolvedValue(
			new Response(
				JSON.stringify({
					access_token: 'access',
					refresh_token: 'refresh',
					expires_in: 3600,
				})
			)
		);
		const { rerender } = render(<TraktCallbackPage />);
		expect(screen.queryByRole('alert')).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
		routerMock.isReady = true;
		routerMock.query = { code: 'abc+def' };
		rerender(<TraktCallbackPage />);
		await waitFor(() => expect(routerMock.push).toHaveBeenCalledWith('/'));
		expect(fetch).toHaveBeenCalledTimes(1);
		const url = new URL(String(vi.mocked(fetch).mock.calls[0][0]), location.origin);
		expect(url.searchParams.get('code')).toBe('abc+def');
	});

	it('keeps saved tokens intact when the exchange returns no credentials', async () => {
		vi.mocked(fetch).mockResolvedValue(new Response('{}', { status: 502 }));
		render(<TraktCallbackPage />);
		expect(await screen.findByRole('alert')).toHaveTextContent(/Trakt/i);
		expect(localStorageMock.setAccessToken).not.toHaveBeenCalled();
		expect(localStorageMock.setRefreshToken).not.toHaveBeenCalled();
		expect(routerMock.push).not.toHaveBeenCalled();
	});

	it('stores tokens and redirects on success', async () => {
		(globalThis.fetch as any).mockResolvedValue({
			ok: true,
			json: async () => ({
				access_token: 'new-access',
				refresh_token: 'new-refresh',
				expires_in: 3600,
			}),
		});

		render(<TraktCallbackPage />);

		await waitFor(() => {
			expect(localStorageMock.setAccessToken).toHaveBeenCalledWith('new-access', 3600);
			expect(localStorageMock.setRefreshToken).toHaveBeenCalledWith('new-refresh');
			expect(routerMock.push).toHaveBeenCalledWith('/');
		});
	});

	it('shows errors from the exchange endpoint', async () => {
		(globalThis.fetch as any).mockResolvedValue({
			json: async () => ({
				error: 'invalid_grant',
				error_description: 'Code expired',
			}),
		});

		render(<TraktCallbackPage />);

		await waitFor(() => {
			expect(screen.getByText('Error: invalid_grant, Code expired')).toBeInTheDocument();
		});
		expect(localStorageMock.setAccessToken).not.toHaveBeenCalled();
	});
});
