import { providerColors } from '@/utils/providerColors';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
	__esModule: true,
	default: ({
		children,
		href,
		...props
	}: {
		children: ReactNode;
		href: string;
		[key: string]: any;
	}) => (
		<a href={href} {...props}>
			{children}
		</a>
	),
}));

vi.mock('next/image', () => ({
	__esModule: true,
	default: ({ alt, ...props }: any) => (
		<span data-testid="mock-image" {...props}>
			{alt}
		</span>
	),
}));

vi.mock('@/hooks/torboxCastToken', () => ({
	useTorBoxCastToken: vi.fn(),
}));

vi.mock('@/hooks/localStorage', () => ({
	__esModule: true,
	default: vi.fn(),
}));

vi.mock('@/components/poster', () => ({
	__esModule: true,
	default: ({ title }: { title: string }) => <div data-testid="poster">{title}</div>,
}));

vi.mock('@/utils/withAuth', () => ({
	withAuth: (Component: any) => Component,
}));

vi.mock('react-hot-toast', () => ({
	toast: Object.assign(vi.fn(), {
		error: vi.fn(),
		success: vi.fn(),
	}),
	Toaster: () => null,
}));

vi.mock('parse-torrent-title', () => ({
	__esModule: true,
	default: { parse: vi.fn(() => ({ title: 'Test', season: undefined, episode: undefined })) },
}));

describe('TorBoxManagePage', () => {
	let fetchSpy: Mock<(...args: Parameters<typeof fetch>) => any>;

	beforeEach(() => {
		vi.clearAllMocks();
		fetchSpy = vi.fn<(...args: Parameters<typeof fetch>) => any>();
		global.fetch = fetchSpy;
	});

	// A key missing from localStorage never arrives, so this used to read
	// "loading..." forever for someone signed in to another provider.
	it('asks for a TorBox login when there is no api key', async () => {
		const useLocalStorage = (await import('@/hooks/localStorage')).default;
		vi.mocked(useLocalStorage).mockReturnValue([null, vi.fn()]);

		const { TorBoxManagePage } = await import('@/pages/stremio-torbox/manage');
		render(<TorBoxManagePage />);

		expect(screen.getByText('TorBox Required')).toHaveClass(providerColors.tb.accent);
		expect(screen.getByRole('link', { name: 'Login with TorBox' })).toHaveClass(
			providerColors.tb.button
		);
		expect(screen.getByText('Login with TorBox').closest('a')).toHaveAttribute(
			'href',
			'/torbox/login?redirect=%2Fstremio-torbox%2Fmanage'
		);
		expect(screen.queryByText('Debrid Media Manager is loading...')).not.toBeInTheDocument();
	});

	it('should show loading text while fetching links', async () => {
		const useLocalStorage = (await import('@/hooks/localStorage')).default;
		vi.mocked(useLocalStorage).mockReturnValue(['test-api-key', vi.fn()]);
		fetchSpy.mockReturnValue(new Promise(() => {}));

		const { TorBoxManagePage } = await import('@/pages/stremio-torbox/manage');
		render(<TorBoxManagePage />);

		expect(screen.getByText('Loading...')).toBeInTheDocument();
		const { useTorBoxCastToken } = await import('@/hooks/torboxCastToken');
		expect(useTorBoxCastToken).toHaveBeenCalledWith({ enroll: true });
	});

	it('should render page title', async () => {
		const useLocalStorage = (await import('@/hooks/localStorage')).default;
		vi.mocked(useLocalStorage).mockReturnValue(['test-api-key', vi.fn()]);
		fetchSpy.mockReturnValue(new Promise(() => {}));

		const { TorBoxManagePage } = await import('@/pages/stremio-torbox/manage');
		render(<TorBoxManagePage />);

		expect(screen.getByRole('heading', { name: 'Casted links' })).toBeInTheDocument();
	});

	it('should show no links message when empty', async () => {
		const useLocalStorage = (await import('@/hooks/localStorage')).default;
		vi.mocked(useLocalStorage).mockReturnValue(['test-api-key', vi.fn()]);
		fetchSpy.mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ links: [] }),
		});

		const { TorBoxManagePage } = await import('@/pages/stremio-torbox/manage');
		render(<TorBoxManagePage />);

		const noLinks = await screen.findByText('No casted links found');
		expect(noLinks).toBeInTheDocument();
	});

	it('should render back link to stremio-torbox', async () => {
		const useLocalStorage = (await import('@/hooks/localStorage')).default;
		vi.mocked(useLocalStorage).mockReturnValue(['test-api-key', vi.fn()]);
		fetchSpy.mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ links: [] }),
		});

		const { TorBoxManagePage } = await import('@/pages/stremio-torbox/manage');
		render(<TorBoxManagePage />);

		const empty = await screen.findByText('No casted links found');
		const backLink = screen.getByRole('link', { name: 'Back to Stremio TorBox' });
		expect(backLink).toHaveAttribute('href', '/stremio-torbox');
		expect(
			backLink.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_PRECEDING
		).toBeTruthy();
	});

	it('should render grouped links', async () => {
		const useLocalStorage = (await import('@/hooks/localStorage')).default;
		vi.mocked(useLocalStorage).mockReturnValue(['test-api-key', vi.fn()]);
		fetchSpy.mockImplementation((input) => {
			const url = input instanceof Request ? input.url : String(input);
			if (url.includes('/api/stremio-tb/links')) {
				return Promise.resolve({
					ok: true,
					json: () =>
						Promise.resolve({
							links: [
								{
									imdbId: 'tt7777777:1:1',
									url: 'https://example.com/show.mkv',
									hash: 'def456',
									size: 4096,
									updatedAt: new Date().toISOString(),
								},
								{
									imdbId: 'tt7777777:1:2',
									url: 'https://example.com/show2.mkv',
									hash: 'def457',
									size: 900,
									updatedAt: new Date().toISOString(),
								},
							],
						}),
				});
			}
			return Promise.resolve({
				ok: true,
				json: () => Promise.resolve({ title: 'Test Show' }),
			});
		});

		const { TorBoxManagePage } = await import('@/pages/stremio-torbox/manage');
		render(<TorBoxManagePage />);

		const selectAll = await screen.findByText('Select All');
		expect(selectAll).toBeInTheDocument();
		expect(screen.getByText('show.mkv')).toBeInTheDocument();
		expect(screen.getByText('S01E01 · 4.00 GB')).toHaveClass(providerColors.tb.accent);
		expect(screen.getByRole('link', { name: /Cast other torrents for/ })).toHaveClass(
			providerColors.tb.badge
		);
		expect(screen.getByRole('button', { name: 'Delete casted link show.mkv' })).toHaveClass(
			'bg-red-600'
		);
		expect(screen.getByText('S01E02 · 0.88 GB')).toBeInTheDocument();
	});
});
