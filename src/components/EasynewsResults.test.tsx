import { toResults } from '@/services/easynews';
import bear from '@/test/fixtures/easynews/search-cocaine-bear-2023-2026-10-25.json';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EasynewsResults from './EasynewsResults';

const sponsorMock = vi.hoisted(() => vi.fn(() => ({ isSponsor: false })));
vi.mock('@/hooks/useSponsor', () => ({
	useSponsor: () => sponsorMock(),
	sponsorHeaders: () => ({ 'x-dmm-sponsor': 'token' }),
}));

vi.mock('react-hot-toast', () => {
	const toastMock = {
		success: vi.fn(),
		error: vi.fn(),
		loading: vi.fn(),
		promise: vi.fn((p: Promise<unknown>) => p),
	};
	return { __esModule: true, default: toastMock, toast: toastMock };
});

const castMock = vi.hoisted(() => vi.fn());
vi.mock('@/utils/easynewsCastApiClient', () => ({ handleCastEasynews: castMock }));

const PATH = '682d74c4d3e935f0dee9a945a6e1a1d8010fde2f543e8.mkv/Cocaine.Bear.2023.mkv';
const HASH = '682d74c4d3e935f0dee9a945a6e1a1d8010fde2f543e8';
const RESULTS = [
	{ path: PATH, title: 'Cocaine.Bear.2023.2160p', size: 44 * 1024 ** 3, sig: 'S'.repeat(143) },
	{ path: `a${PATH}`, title: 'Cocaine.Bear.2023.720p', size: 2 * 1024 ** 3 },
];
const ACCOUNT = { username: 'user', password: 'pass' };

function mockApi(searchStatus = 200) {
	const fetchMock = vi.fn().mockImplementation((url: string) =>
		Promise.resolve(
			url.includes('/link')
				? {
						ok: true,
						json: async () => ({
							url: 'https://ams-dl-01.easynews.com/dl/T/x.mkv',
							intent: 'vlc://ams-dl-01.easynews.com/dl/T/x.mkv',
						}),
					}
				: searchStatus === 200
					? { ok: true, json: async () => ({ results: RESULTS }) }
					: {
							ok: false,
							status: searchStatus,
							json: async () => ({
								error: 'Easynews rejected the username or password',
							}),
						}
		)
	);
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

beforeEach(() => {
	localStorage.clear();
	sponsorMock.mockReturnValue({ isSponsor: false });
});
afterEach(() => vi.unstubAllGlobals());

describe('EasynewsResults', () => {
	it('points to Settings and searches nothing without a login', () => {
		const fetchMock = mockApi();
		render(
			<EasynewsResults title="Cocaine Bear" imdbId="tt14209916" kind="movie" year="2023" />
		);
		expect(screen.getByRole('link', { name: 'Add it in Settings' })).toHaveAttribute(
			'href',
			'/settings'
		);
		expect(screen.queryByLabelText('Easynews password')).not.toBeInTheDocument();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([true, false])(
		'explains where the NZB goes with Send to zurg set to %s',
		async (send) => {
			const user = userEvent.setup();
			localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
			localStorage.setItem('en:sendToZurg', JSON.stringify(send));
			const results = toResults(bear.data, { title: 'Cocaine Bear', year: '2023' }).slice(
				0,
				2
			);
			mockApi().mockResolvedValueOnce({ ok: true, json: async () => ({ results }) });
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			await screen.findByText(results[0].title);
			const hint = screen.getByText(/your browser saves the \.nzb file/i);
			expect(hint).toHaveTextContent(/SABnzbd or NZBGet/);
			const downloads = screen.getAllByRole('button', { name: /Download NZB for/ });
			expect(downloads).toHaveLength(2);
			for (const download of downloads) {
				expect(download).toHaveAccessibleDescription(hint.textContent!);
			}
			await user.click(screen.getByRole('button', { name: /Download from Easynews/ }));
			expect(hint).not.toBeInTheDocument();
		}
	);

	it('searches once with the saved login', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		const fetchMock = mockApi();
		render(
			<EasynewsResults title="Cocaine Bear" imdbId="tt14209916" kind="movie" year="2023" />
		);

		expect(await screen.findByText('Cocaine.Bear.2023.2160p')).toBeInTheDocument();
		expect(bodyOf(fetchMock.mock.calls[0])).toEqual({
			...ACCOUNT,
			title: 'Cocaine Bear',
			year: '2023',
		});
		// Easynews serves two searches at a time per account.
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('sends a refused login back to Settings', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		mockApi(401);
		render(
			<EasynewsResults title="Cocaine Bear" imdbId="tt14209916" kind="movie" year="2023" />
		);

		expect(
			await screen.findByText('Easynews rejected the username or password')
		).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Easynews login' })).toHaveAttribute(
			'href',
			'/settings'
		);
	});

	it('searches a season with a saved login and applies the episode filter', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		const fetchMock = mockApi();
		render(
			<EasynewsResults
				title="Severance"
				imdbId="tt11280740"
				kind="show"
				seasonNum={2}
				countries={['US']}
				rowFilter={(title) => title.includes('720p')}
			/>
		);

		expect(await screen.findByText('Cocaine.Bear.2023.720p')).toBeInTheDocument();
		expect(screen.queryByText('Cocaine.Bear.2023.2160p')).not.toBeInTheDocument();
		expect(screen.getByText('(1 of 2)')).toBeInTheDocument();
		expect(bodyOf(fetchMock.mock.calls[0])).toMatchObject({
			title: 'Severance',
			seasonNum: 2,
			countries: ['US'],
		});
	});

	it('waits for a real season number', () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		const fetchMock = mockApi();
		render(
			<EasynewsResults title="Severance" imdbId="tt11280740" kind="show" seasonNum={NaN} />
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('opens the chosen player with a freshly signed link', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		localStorage.setItem('settings:player', 'ios/vlc');
		const fetchMock = mockApi();
		const user = userEvent.setup();
		const tab: any = {
			location: { href: '' },
			document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
		};
		const originalOpen = window.open;
		window.open = vi.fn(() => tab) as any;
		try {
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			await user.click(
				await screen.findByRole('button', { name: 'Watch Cocaine.Bear.2023.2160p' })
			);
			await waitFor(() =>
				expect(tab.location.href).toBe('vlc://ams-dl-01.easynews.com/dl/T/x.mkv')
			);
			const linkCall = fetchMock.mock.calls.find((c) =>
				String(c[0]).includes('/api/easynews/link')
			)!;
			// With the row's sig and title, so the server keeps its NZB for the Usenet table.
			expect(bodyOf(linkCall)).toEqual({
				...ACCOUNT,
				path: PATH,
				sig: 'S'.repeat(143),
				size: 44 * 1024 ** 3,
				imdbId: 'tt14209916',
				kind: 'movie',
				player: 'ios/vlc',
			});
		} finally {
			window.open = originalOpen;
		}
	});

	it('casts a row to Stremio with the login as one key, then opens Stremio on it', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		mockApi();
		castMock.mockResolvedValue({ filename: 'x.mkv', key: 'tt14209916:2:5' });
		const user = userEvent.setup();
		const originalLocation = window.location;
		const location = { href: '' };
		Object.defineProperty(window, 'location', { configurable: true, value: location });
		try {
			render(
				<EasynewsResults title="Severance" imdbId="tt14209916" kind="show" seasonNum={2} />
			);
			await user.click(
				await screen.findByRole('button', {
					name: 'Cast Cocaine.Bear.2023.2160p to Stremio',
				})
			);
			await waitFor(() =>
				expect(location.href).toBe('stremio:///detail/series/tt14209916/tt14209916:2:5')
			);
			expect(castMock).toHaveBeenCalledWith(
				'show',
				'tt14209916',
				btoa('user:pass'),
				RESULTS[0]
			);
		} finally {
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: originalLocation,
			});
		}
	});

	it('stays on the page when a cast fails', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		mockApi();
		castMock.mockRejectedValue(new Error('this file is no longer available'));
		const user = userEvent.setup();
		const originalLocation = window.location;
		const location = { href: '' };
		Object.defineProperty(window, 'location', { configurable: true, value: location });
		try {
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			await user.click(
				await screen.findByRole('button', {
					name: 'Cast Cocaine.Bear.2023.2160p to Stremio',
				})
			);
			await waitFor(() => expect(castMock).toHaveBeenCalled());
			expect(location.href).toBe('');
		} finally {
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: originalLocation,
			});
		}
	});

	it('sends a row to zurg for a non-sponsor via the wanted page', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		mockApi();
		render(
			<EasynewsResults title="Cocaine Bear" imdbId="tt14209916" kind="movie" year="2023" />
		);
		await screen.findByText('Cocaine.Bear.2023.2160p');
		const links = screen.getAllByRole('link', { name: 'Send to zurg' });
		expect(links[0]).toHaveAttribute('href', '/wanted');
		expect(links[0]).toHaveAttribute(
			'title',
			"Sponsors' zurg fetches titles from their wanted list"
		);
		expect(
			screen.getByRole('button', { name: 'Download NZB for Cocaine.Bear.2023.2160p' })
		).toBeInTheDocument();
	});

	it("saves the row's NZB, fetched with the login, under the name the server gave it", async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		const fetchMock = mockApi();
		const search = fetchMock.getMockImplementation()!;
		fetchMock.mockImplementation((url: string, init?: RequestInit) =>
			url === '/api/easynews/nzb'
				? Promise.resolve({
						ok: true,
						headers: new Headers({
							'Content-Disposition':
								'attachment; filename="Cocaine.Bear.2023.nzb"; filename*=UTF-8\'\'Cocaine.Bear.2023.nzb',
						}),
						blob: async () => new Blob(['<nzb/>']),
					})
				: search(url, init)
		);
		URL.createObjectURL = vi.fn(() => 'blob:nzb');
		URL.revokeObjectURL = vi.fn();
		const saved: string[] = [];
		const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
			this: HTMLAnchorElement
		) {
			saved.push(this.download);
		});
		try {
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			await userEvent.click(
				await screen.findByRole('button', {
					name: 'Download NZB for Cocaine.Bear.2023.2160p',
				})
			);
			await waitFor(() => expect(saved).toEqual(['Cocaine.Bear.2023.nzb']));
			const nzbCall = fetchMock.mock.calls.find((c) => c[0] === '/api/easynews/nzb')!;
			expect(bodyOf(nzbCall)).toEqual({
				...ACCOUNT,
				path: PATH,
				sig: 'S'.repeat(143),
				size: 44 * 1024 ** 3,
				imdbId: 'tt14209916',
				kind: 'movie',
			});
			// The NZB, never the file itself: no signed link is asked for.
			expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/link'))).toBe(false);
		} finally {
			click.mockRestore();
		}
	});

	it('says why when Easynews hands out no NZB', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		const fetchMock = mockApi();
		const search = fetchMock.getMockImplementation()!;
		fetchMock.mockImplementation((url: string, init?: RequestInit) =>
			url === '/api/easynews/nzb'
				? Promise.resolve({
						ok: false,
						status: 422,
						json: async () => ({
							error: 'Easynews did not hand out this NZB; search again',
						}),
					})
				: search(url, init)
		);
		render(
			<EasynewsResults title="Cocaine Bear" imdbId="tt14209916" kind="movie" year="2023" />
		);
		await userEvent.click(
			await screen.findByRole('button', { name: 'Download NZB for Cocaine.Bear.2023.2160p' })
		);
		const toast = (await import('react-hot-toast')).default;
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				'Easynews: Easynews did not hand out this NZB; search again'
			)
		);
	});

	describe('for a sponsor', () => {
		const wantedRow = (over: Record<string, unknown> = {}) => ({
			id: 'w',
			imdbId: 'tt14209916',
			kind: 'movie',
			title: 'Cocaine Bear',
			seasons: null,
			createdAt: '2026-11-07T10:00:00.000Z',
			fulfilledAt: null,
			fulfilled: null,
			lastPolledAt: null,
			...over,
		});
		const pinned = { id: HASH, release: 'Cocaine.Bear.2023.mkv', size: 1, at: 'x' };

		function mockSponsorApi(listed: unknown[]) {
			const fetchMock = mockApi();
			const search = fetchMock.getMockImplementation()!;
			fetchMock.mockImplementation((url: string, init?: RequestInit) => {
				if (url === '/api/wanted')
					return Promise.resolve({ ok: true, json: async () => ({ items: listed }) });
				if (url === '/api/easynews/send')
					return Promise.resolve({
						ok: true,
						json: async () => ({ item: wantedRow({ pins: [pinned] }) }),
					});
				return search(url, init);
			});
			return fetchMock;
		}

		beforeEach(() => {
			sponsorMock.mockReturnValue({ isSponsor: true });
			localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		});

		it('sends the row with its sig and shows it sent', async () => {
			const fetchMock = mockSponsorApi([]);
			const user = userEvent.setup();
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			await screen.findByText('Cocaine.Bear.2023.2160p');
			await user.click(screen.getAllByRole('button', { name: 'Send to zurg' })[0]);

			expect(await screen.findByRole('button', { name: 'Sent to zurg' })).toBeEnabled();
			const call = fetchMock.mock.calls.find((c) => c[0] === '/api/easynews/send')!;
			expect(bodyOf(call)).toEqual({
				...ACCOUNT,
				path: PATH,
				sig: 'S'.repeat(143),
				size: 44 * 1024 ** 3,
				imdbId: 'tt14209916',
				kind: 'movie',
				title: 'Cocaine Bear',
			});
			expect((call[1] as RequestInit).headers).toMatchObject({ 'x-dmm-sponsor': 'token' });
			// One wanted-list read for the whole section.
			expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/wanted')).toHaveLength(1);
		});

		it('says zurg took a pinned film once it is acknowledged', async () => {
			mockSponsorApi([
				wantedRow({
					pins: [pinned],
					fulfilledAt: '2026-11-07T11:00:00.000Z',
					// zurg names an NZB grab after the file it saved.
					fulfilled: {
						release: 'Cocaine.Bear.2023.mkv.nzb',
						grab: 'g',
						torrent: false,
						resolution: '',
					},
				}),
			]);
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			expect(await screen.findByRole('button', { name: 'zurg took it' })).toBeDisabled();
			expect(screen.getByRole('button', { name: 'Send to zurg' })).toBeEnabled();
		});

		// Measured 2026-11-23 (r/debridmediamanager, "Issue with Cast to DDM via Easynews"):
		// a torrent-only zurg cannot play the pinned NZB, searches instead and acknowledges
		// the film with a 2160p torrent. The row used to call that "zurg took it".
		it('says zurg took another release when the acknowledgement is not the pin', async () => {
			mockSponsorApi([
				wantedRow({
					pins: [pinned],
					fulfilledAt: '2026-11-23T22:04:13.000Z',
					fulfilled: {
						release:
							'How the Grinch Stole Christmas 2000 2160p UHD Blu-ray Remux DV HDR HEVC TrueHD Atmos 7 1-CiNEPHiLES',
						grab: 'a'.repeat(40),
						torrent: true,
						resolution: '2160p',
					},
				}),
			]);
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			const button = await screen.findByRole('button', { name: 'zurg took another release' });
			expect(button).toBeEnabled();
			expect(button).toHaveAttribute(
				'title',
				expect.stringContaining('took How the Grinch Stole Christmas 2000 2160p')
			);
			expect(screen.queryByRole('button', { name: 'zurg took it' })).toBeNull();
		});

		// The same zurg tells DMM it takes torrents only, so the button is off before the pin.
		it('switches Send to zurg off when the zurg takes no NZB', async () => {
			const fetchMock = mockSponsorApi([]);
			const listed = fetchMock.getMockImplementation()!;
			fetchMock.mockImplementation((url: string, init?: RequestInit) =>
				url === '/api/wanted'
					? Promise.resolve({
							ok: true,
							json: async () => ({ items: [], takes: ['torrent'] }),
						})
					: listed(url, init)
			);
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			await screen.findByText('Cocaine.Bear.2023.2160p');
			const buttons = await screen.findAllByRole('button', { name: 'Send to zurg' });
			await waitFor(() => expect(buttons[0]).toBeDisabled());
			expect(buttons[0]).toHaveAttribute(
				'title',
				'Your zurg has no Usenet account, so it cannot take an NZB'
			);
			// Download NZB and Watch stay: the file still plays from Easynews.
			expect(screen.getAllByRole('button', { name: /Download NZB for/ })[0]).toBeEnabled();
		});

		it('makes Download NZB the main button when Send to zurg is switched off', async () => {
			localStorage.setItem('en:sendToZurg', 'false');
			mockSponsorApi([]);
			render(
				<EasynewsResults
					title="Cocaine Bear"
					imdbId="tt14209916"
					kind="movie"
					year="2023"
				/>
			);
			await screen.findByText('Cocaine.Bear.2023.2160p');
			expect(screen.queryByRole('button', { name: 'Send to zurg' })).toBeNull();
			expect(
				screen.getAllByRole('button', { name: /^Download NZB for / })[0]
			).toHaveTextContent('Download NZB');
		});
	});
});
