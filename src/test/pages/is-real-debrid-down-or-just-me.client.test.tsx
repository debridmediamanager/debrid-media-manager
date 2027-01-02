import { render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
	CompactWorkingStreamMetrics,
	RealDebridObservabilityStats,
} from '@/lib/observability/getRealDebridObservabilityStats';
import RealDebridStatusPage from '@/pages/is-real-debrid-down-or-just-me';

function buildWorkingStream(): CompactWorkingStreamMetrics {
	return {
		total: 0,
		working: 0,
		rate: 0,
		lastChecked: null,
		failedServers: [],
		workingServers: [],
		lastError: null,
		inProgress: false,
		avgLatencyMs: null,
		fastestServer: null,
		recentChecks: [],
	};
}

const baseStats: RealDebridObservabilityStats = {
	workingStream: buildWorkingStream(),
	rdApi: null,
	torrentio: { inProgress: false, recentChecks: [] },
};

type GlobalWithFetch = typeof globalThis & {
	fetch?: typeof fetch;
};

const globalWithFetch = globalThis as GlobalWithFetch;

const originalFetch = globalWithFetch.fetch;

function setMockFetch(mockImpl: ReturnType<typeof vi.fn>) {
	globalWithFetch.fetch = mockImpl as unknown as typeof fetch;
}

describe('RealDebridStatusPage client refresh', () => {
	beforeEach(() => {
		const defaultFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve(baseStats),
		});
		setMockFetch(defaultFetch);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		if (originalFetch) {
			globalWithFetch.fetch = originalFetch;
		} else {
			Reflect.deleteProperty(globalWithFetch, 'fetch');
		}
	});

	it('renders the download server card', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve(baseStats),
		});
		setMockFetch(mockFetch);

		const { getByTestId } = render(<RealDebridStatusPage />);

		// Wait for data to load
		await waitFor(() => expect(getByTestId('server-speed-card')).toBeTruthy());

		const card = getByTestId('server-speed-card');
		expect(card).toBeTruthy();
		expect(within(card).getByText('Download Servers')).toBeTruthy();
		expect(getByTestId('status-answer').textContent).toBe('Waiting for data');
		expect(getByTestId('status-freshness').textContent?.startsWith('Last updated:')).toBe(true);
	});

	// 6 of 10 servers working turned the stream card amber while the headline
	// still read "Operational": the page had no band between up and down.
	it.each([
		[10, 10, 'Real-Debrid is Operational'],
		[6, 10, 'Real-Debrid is Partially Degraded'],
		[4, 10, 'Real-Debrid is Down'],
	])('calls %i of %i working servers "%s"', async (working, total, headline) => {
		setMockFetch(
			vi.fn().mockResolvedValue({
				ok: true,
				json: () =>
					Promise.resolve({
						...baseStats,
						workingStream: {
							...buildWorkingStream(),
							working,
							total,
							rate: working / total,
						},
					}),
			})
		);

		const { getByRole } = render(<RealDebridStatusPage />);

		await waitFor(() => expect(getByRole('heading', { level: 1 })).toHaveTextContent(headline));
	});

	const slow = (n: number) => ({
		checkedAt: Date.now(),
		files: 10,
		servers: Array.from({ length: n }, (_, i) => ({
			...{ server: String(20 + i), verdict: 'slow' as const, mbps: 9 },
			...{ slowFiles: 8, failedFiles: 0, files: 10 },
		})),
	});

	it.each([
		['two slow servers', 2, 53, {}, 'Real-Debrid is Operational', '2 servers are slow.'],
		['a fifth of them slow', 12, 53, {}, 'Real-Debrid is Partially Degraded', '12 servers'],
		['every server slow', 29, 29, {}, 'Real-Debrid is Partially Degraded', '29 servers'],
		[
			'slow servers it did not ask now',
			12,
			29,
			{ workingServers: [] },
			'Real-Debrid is Operational',
			'are answering.$',
		],
		['a check that stopped', 0, 53, { stale: true }, 'Waiting for data', 'No recent check'],
	])('with %s', async (_name, slowCount, total, over, headline, line) => {
		setMockFetch(
			vi.fn().mockResolvedValue({
				ok: true,
				json: () =>
					Promise.resolve({
						...baseStats,
						serverSpeed: slow(slowCount),
						workingStream: {
							...buildWorkingStream(),
							...{ working: total, total, rate: 1 },
							workingServers: slow(slowCount).servers.map(({ server }) => ({
								server: `${server}-4.download.real-debrid.com`,
								latencyMs: 1,
							})),
							...over,
						},
					}),
			})
		);
		const { getByTestId, getByText } = render(<RealDebridStatusPage />);
		await waitFor(() => expect(getByTestId('status-answer')).toHaveTextContent(headline));
		expect(getByText(new RegExp(line.replace('.', '\\.')))).toBeTruthy();
	});

	it('promotes Debrid Media Manager with an external CTA link', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve(baseStats),
		});
		setMockFetch(mockFetch);

		const { getByRole, getByText } = render(<RealDebridStatusPage />);

		// Wait for data to load - use text content that exists on the page
		await waitFor(() => expect(getByText('About this data')).toBeTruthy());

		// Check for the marketing link to DMM
		const ctaLink = getByRole('link', { name: 'Debrid Media Manager' });
		expect(ctaLink).toBeTruthy();
		expect(ctaLink).toHaveAttribute('href', 'https://debridmediamanager.com/');
		expect(ctaLink).toHaveAttribute('target', '_blank');
		expect(ctaLink).toHaveAttribute('rel', 'noreferrer noopener');
	});

	it('requests verbose stats during client fetch', async () => {
		const resolvedStats = { ...baseStats };
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve(resolvedStats),
		});
		setMockFetch(mockFetch);

		render(<RealDebridStatusPage />);

		// Wait for at least one call
		await waitFor(() => expect(mockFetch).toHaveBeenCalled());

		// Find the observability call (has verbose=true)
		const observabilityCall = mockFetch.mock.calls.find(([url]) => {
			if (typeof url !== 'string') return false;
			return url.includes('/api/observability/real-debrid');
		});
		expect(observabilityCall).toBeTruthy();
		const requestUrl = observabilityCall![0] as string;
		const parsedUrl = new URL(requestUrl);
		expect(parsedUrl.origin).toBe(window.location.origin);
		expect(parsedUrl.searchParams.get('verbose')).toBe('true');
		expect(parsedUrl.searchParams.get('_t')).not.toBeNull();
	});

	it('attaches a mock fetch when none exists', async () => {
		Reflect.deleteProperty(globalWithFetch, 'fetch');
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve(baseStats),
		});
		setMockFetch(mockFetch);
		expect(globalWithFetch.fetch).toBe(mockFetch as unknown as typeof fetch);

		render(<RealDebridStatusPage />);

		// Wait for at least one call
		await waitFor(() => expect(mockFetch).toHaveBeenCalled());
	});

	it('logs when the fetch payload is invalid', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ not: 'expected' }),
		});
		setMockFetch(mockFetch);
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

		render(<RealDebridStatusPage />);

		// Wait for at least one call
		await waitFor(() => expect(mockFetch).toHaveBeenCalled());

		await waitFor(() => {
			const payloadLog = consoleError.mock.calls.find(
				([message]) => message === 'Received invalid Real-Debrid stats payload'
			);
			expect(payloadLog).toBeTruthy();
		});
	});
});
