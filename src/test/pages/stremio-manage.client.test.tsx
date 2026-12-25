import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { posterMock, toastMock, saveCastProfileMock } = vi.hoisted(() => ({
	posterMock: vi.fn(({ imdbId, title }: { imdbId: string; title: string }) => (
		<div data-testid={`poster-${imdbId}`}>{title}</div>
	)),
	toastMock: Object.assign(vi.fn(), {
		success: vi.fn(),
		error: vi.fn(),
	}),
	saveCastProfileMock: vi.fn(),
}));

vi.mock('@/components/poster', () => ({
	__esModule: true,
	default: posterMock,
}));

const rdTokenState = vi.hoisted(() => ({
	value: ['rd-token', false] as [string | null, boolean],
}));

vi.mock('@/hooks/auth', () => ({
	__esModule: true,
	useRealDebridAccessToken: () => rdTokenState.value,
}));

vi.mock('@/utils/withAuth', () => ({
	__esModule: true,
	withAuth: (component: any) => component,
}));

vi.mock('lucide-react', () => ({
	__esModule: true,
	Home: () => <svg data-testid="home-icon" />,
	AlertTriangle: () => <svg data-testid="alert-icon" />,
	Eye: () => <svg data-testid="eye-icon" />,
	Trash2: () => <svg data-testid="trash-icon" />,
}));

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('next/image', () => ({
	__esModule: true,
	default: ({ alt, ...props }: any) => (
		<div aria-label={alt} data-testid={props['data-testid'] ?? 'mock-next-image'} {...props} />
	),
}));

vi.mock('next/link', () => ({
	__esModule: true,
	default: ({ href, children, ...props }: any) => (
		<a href={typeof href === 'string' ? href : String(href)} {...props}>
			{children}
		</a>
	),
}));

vi.mock('react-hot-toast', () => ({
	__esModule: true,
	default: toastMock,
	Toaster: () => null,
}));

vi.mock('@/utils/castApiClient', () => ({
	__esModule: true,
	saveCastProfile: saveCastProfileMock,
}));

import { ManagePage } from '@/pages/stremio/manage';

describe('Stremio manage page poster integration', () => {
	let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

	beforeEach(() => {
		posterMock.mockClear();
		toastMock.mockClear();
		toastMock.success.mockClear();
		toastMock.error.mockClear();
		saveCastProfileMock.mockClear();

		window.localStorage.clear();
		window.localStorage.setItem('rd:clientId', JSON.stringify('client-id'));
		window.localStorage.setItem('rd:clientSecret', JSON.stringify('client-secret'));
		window.localStorage.setItem('rd:refreshToken', JSON.stringify('refresh-token'));
		window.localStorage.setItem('rd:accessToken', JSON.stringify('access-token'));

		fetchMock = vi.fn<typeof fetch>(async (input: RequestInfo | URL) => {
			const url = typeof input === 'string' ? input : input.toString();

			if (url.startsWith('/api/stremio/id')) {
				return new Response(JSON.stringify({ id: 'cast-token-abc123' }), { status: 200 });
			}

			if (url.startsWith('/api/stremio/links')) {
				return new Response(
					JSON.stringify([
						{
							imdbId: 'tt1234567:1:1',
							url: 'https://example.com/Example.Show.S01E01.1080p.mkv',
							hash: 'hash-1',
							size: 3072,
							updatedAt: new Date().toISOString(),
						},
						{
							imdbId: 'tt7654321',
							url: 'https://example.com/Example.Movie.2020.1080p.mkv',
							hash: 'hash-2',
							size: 6144,
							updatedAt: new Date().toISOString(),
						},
					]),
					{ status: 200 }
				);
			}

			if (url.startsWith('/api/info/show')) {
				return new Response(JSON.stringify({ title: 'Example Show' }), { status: 200 });
			}

			if (url.startsWith('/api/info/movie')) {
				return new Response(JSON.stringify({ title: 'Example Movie' }), { status: 200 });
			}

			return new Response('Not Found', { status: 404 });
		});

		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		rdTokenState.value = ['rd-token', false];
		vi.unstubAllGlobals();
		window.localStorage.clear();
	});

	it('asks for a Real-Debrid login once the token has settled as absent', () => {
		rdTokenState.value = [null, false];
		render(<ManagePage />);

		expect(screen.getByText('Real-Debrid Required')).toBeInTheDocument();
		expect(screen.getByText('Login with Real-Debrid').closest('a')).toHaveAttribute(
			'href',
			'/realdebrid/login?redirect=%2Fstremio%2Fmanage'
		);
		rdTokenState.value = ['rd-token', false];
	});

	it('keeps the loading state while the token is still loading', () => {
		rdTokenState.value = [null, true];
		render(<ManagePage />);

		expect(screen.getByRole('link', { name: 'Go Home' })).toHaveAttribute('href', '/');
		expect(screen.getByText('Debrid Media Manager is loading...')).toBeInTheDocument();
		expect(screen.queryByText('Real-Debrid Required')).not.toBeInTheDocument();
		rdTokenState.value = ['rd-token', false];
	});

	it('uses poster component with metadata-derived titles for each group', async () => {
		render(<ManagePage />);

		expect(screen.getByRole('link', { name: 'Go Home' })).toHaveAttribute('href', '/');
		await waitFor(() => {
			expect(saveCastProfileMock).toHaveBeenCalledWith(
				{
					clientId: 'client-id',
					clientSecret: 'client-secret',
					refreshToken: 'refresh-token',
				},
				0, // movieMaxSize default
				0, // episodeMaxSize default
				5, // otherStreamsLimit default
				false,
				undefined // hideCastOption default
			);
		});

		await waitFor(() => {
			const titles = posterMock.mock.calls.map(
				([props]) => (props as { title: string }).title
			);
			expect(titles).toContain('Example Show');
			expect(titles).toContain('Example Movie');
		});

		await waitFor(() =>
			expect(
				screen.getByRole('button', {
					name: /Toggle selection for show Example Show/i,
				})
			).toBeInTheDocument()
		);

		expect(fetchMock).toHaveBeenCalledWith('/api/info/show?imdbid=tt1234567');
		expect(fetchMock).toHaveBeenCalledWith('/api/info/movie?imdbid=tt7654321');
	});

	// break-all split every filename at the card edge mid-word, "After An / other"
	// and "Bl / uRay" at 320px; words should only break when one cannot fit. Plain
	// break-words did that but still counted the whole name in the card's minimum
	// width, so one long name widened the card past a phone screen and zoomed the
	// page out (512px wide at 360). overflow-wrap:anywhere breaks the same way and
	// lets the card shrink.
	it('names each link’s checkbox after the file it selects', async () => {
		render(<ManagePage />);
		expect(
			await screen.findByRole('checkbox', { name: /^Select .*Example\.Show\.S01E01/ })
		).toBeInTheDocument();
	});

	it('wraps casted filenames at word boundaries', async () => {
		render(<ManagePage />);

		const filename = await screen.findByText('Example.Movie.2020.1080p.mkv');
		expect(filename).toHaveClass('[overflow-wrap:anywhere]');
		expect(filename).not.toHaveClass('break-all');
	});
});
