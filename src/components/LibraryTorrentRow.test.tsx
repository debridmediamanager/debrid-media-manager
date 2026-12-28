import type { MagnetStatus } from '@/services/allDebrid';
import type { TorBoxTorrentInfo } from '@/services/types';
import { UserTorrent, UserTorrentStatus } from '@/torrent/userTorrent';
import {
	handleReinsertTorrentinRd,
	handleRestartTbTorrent,
	handleRestartTorrent,
} from '@/utils/addMagnet';
import {
	handleDeleteAdTorrent,
	handleDeleteDlTorrent,
	handleDeleteOcTorrent,
	handleDeletePmTorrent,
	handleDeletePtTorrent,
	handleDeleteRdTorrent,
	handleDeleteTbTorrent,
} from '@/utils/deleteTorrent';
import { convertToTbUserTorrent } from '@/utils/fetchTorrents';
import { buildLibraryGrouping } from '@/utils/libraryGrouping';
import type { LibraryIdentification } from '@/utils/libraryIdentify';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRouter } from 'next/router';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi, type MockedFunction } from 'vitest';
import adFixture from '../test/fixtures/alldebrid-library-magnet.json';
import tbFixture from '../test/fixtures/torbox-reannounce-finished.json';
import tbMylistEntry from '../test/fixtures/torbox/mylist-entry-349-files-2026-10-22.json';
import tbLibrary from '../test/fixtures/torbox/mylist-library-2026-12-24.json';
import TorrentRow from './LibraryTorrentRow';

type StandaloneRowProps = Omit<ComponentProps<typeof TorrentRow>, 'grouping'>;

function LibraryTorrentRow(props: StandaloneRowProps) {
	const identifications = props.identification
		? { [props.torrent.id]: props.identification }
		: {};
	return (
		<TorrentRow {...props} grouping={buildLibraryGrouping([props.torrent], identifications)} />
	);
}

// Mock dependencies
const readyAdMagnet = { ...adFixture.listStatusMagnet, links: [] } as unknown as MagnetStatus;
const failedAdMagnet = {
	...readyAdMagnet,
	status: 'No peer after 30 minutes',
	statusCode: 7,
} as MagnetStatus;

vi.mock('@/utils/addMagnet');
vi.mock('@/utils/deleteTorrent');
vi.mock('@/utils/copyMagnet');
vi.mock('@/utils/hashList');
vi.mock('next/router', () => ({
	useRouter: vi.fn(),
}));
vi.mock('next/config', () => ({
	default: () => ({
		publicRuntimeConfig: {
			traktClientId: 'test-trakt-client-id',
		},
	}),
}));

const mockHandleReinsertTorrentinRd = handleReinsertTorrentinRd as MockedFunction<
	typeof handleReinsertTorrentinRd
>;
const mockHandleRestartTorrent = handleRestartTorrent as MockedFunction<
	typeof handleRestartTorrent
>;
const mockHandleDeleteRdTorrent = handleDeleteRdTorrent as MockedFunction<
	typeof handleDeleteRdTorrent
>;
const mockHandleDeleteAdTorrent = handleDeleteAdTorrent as MockedFunction<
	typeof handleDeleteAdTorrent
>;
const mockHandleDeleteTbTorrent = handleDeleteTbTorrent as MockedFunction<
	typeof handleDeleteTbTorrent
>;
const mockHandleRestartTbTorrent = handleRestartTbTorrent as MockedFunction<
	typeof handleRestartTbTorrent
>;
const mockHandleDeletePmTorrent = handleDeletePmTorrent as MockedFunction<
	typeof handleDeletePmTorrent
>;
const mockHandleDeleteOcTorrent = handleDeleteOcTorrent as MockedFunction<
	typeof handleDeleteOcTorrent
>;
const mockHandleDeleteDlTorrent = handleDeleteDlTorrent as MockedFunction<
	typeof handleDeleteDlTorrent
>;
const mockHandleDeletePtTorrent = handleDeletePtTorrent as MockedFunction<
	typeof handleDeletePtTorrent
>;

describe('LibraryTorrentRow Reinsert Functionality', () => {
	const mockRouter = {
		push: vi.fn(),
		query: {},
	};

	const mockTorrent: UserTorrent = {
		id: 'rd:123',
		hash: 'abc123hash',
		filename: 'test.mkv',
		title: 'Test Movie',
		bytes: 1000000000,
		progress: 100,
		status: UserTorrentStatus.finished,
		serviceStatus: 'downloaded',
		added: new Date('2024-01-01'),
		mediaType: 'movie',
		links: ['link1', 'link2'],
		selectedFiles: [],
		seeders: 10,
		speed: 0,
	};

	const defaultProps = {
		torrent: mockTorrent,
		rdKey: 'test-rd-key',
		adKey: null,
		tbKey: null,
		pmKey: null,
		ocKey: null,
		dlKey: null,
		shouldDownloadMagnets: false,
		isSelected: false,
		onSelect: vi.fn(),
		onDelete: vi.fn(),
		onShowInfo: vi.fn(),
		onTypeChange: vi.fn(),
		onRefreshLibrary: vi.fn(),
	};

	beforeEach(() => {
		vi.clearAllMocks();
		(useRouter as unknown as ReturnType<typeof vi.fn>).mockReturnValue?.(mockRouter);
		// For safety if not using vi.fn return, set directly
		// @ts-ignore - test mock setup
		(useRouter as any).mockReturnValue?.(mockRouter);
	});

	// At 640 to 1023px, a phone on its side, the icons had shrunk to bare 16px glyphs
	it('keeps the row actions tappable until the table layout takes over', () => {
		const torrent = { ...defaultProps.torrent, hash: 'a'.repeat(40) };
		const { container } = render(<LibraryTorrentRow {...defaultProps} torrent={torrent} />);
		const buttons = [...container.querySelectorAll('button[title]')];
		expect(buttons.length).toBeGreaterThan(3);
		for (const button of buttons) {
			expect(button.className).toMatch(/(^| )p-2\.5( |$)/);
			expect(button.className).not.toMatch(/(sm|lg):p-0/);
		}
	});

	// Delete has no confirmation. 8f1225f7 moved it into the slot Reinsert used to
	// hold, so a member clicking by position deleted instead of reinserting.
	it('keeps Delete beside Share, ahead of Copy magnet and Reinsert', () => {
		const torrent = { ...defaultProps.torrent, hash: 'a'.repeat(40) };
		const { container } = render(<LibraryTorrentRow {...defaultProps} torrent={torrent} />);
		const titles = [...container.querySelectorAll('button[title]')]
			.map((b) => b.getAttribute('title'))
			.filter((t) => ['Share', 'Delete', 'Copy magnet url', 'Reinsert'].includes(t!));
		expect(titles).toEqual(['Share', 'Delete', 'Copy magnet url', 'Reinsert']);
	});

	it('renders the statusless row a queued TorBox add left in browsers', () => {
		// What every load of /library read back from IndexedDB and threw on: a queued add's
		// list lookup, whole library and all, converted as if it were one torrent.
		const torrent = convertToTbUserTorrent([tbMylistEntry] as unknown as TorBoxTorrentInfo);
		expect(torrent.id).toBe('tb:undefined');
		expect(torrent.serviceStatus).toBeUndefined();

		const { container } = render(
			<LibraryTorrentRow {...defaultProps} torrent={torrent} tbKey="test-tb-key" />
		);

		expect(container).toHaveTextContent('undefined');
	});

	describe('Premiumize cast button', () => {
		const pmProps = (overrides: Partial<UserTorrent> = {}) => ({
			...defaultProps,
			rdKey: null,
			pmKey: 'test-pm-key',
			torrent: { ...mockTorrent, id: 'pm:abc', hash: 'f'.repeat(40), ...overrides },
		});

		it('renders for a Premiumize row that reports an info hash', () => {
			const { container } = render(<LibraryTorrentRow {...pmProps()} />);
			expect(container.querySelector('button[title="Cast (PM)"]')).toBeInTheDocument();
		});

		// Measured at 390px: the bare 16px icons were too small to hit on a phone;
		// 10px padding keeps a 36px target and fits the row's size and date beside them.
		it('gives every row action a finger-sized target on phones', () => {
			const { container } = render(<LibraryTorrentRow {...pmProps()} />);
			const actions = container.querySelectorAll('td button[title]');
			expect(actions.length).toBeGreaterThan(0);
			actions.forEach((b) => expect(b).toHaveClass('p-2.5', 'lg:p-1'));
		});

		// A row whose transfer record was cleared reports no info hash, and
		// Premiumize resolves a cast from the hash alone - so there is nothing to
		// cast and the button must not be offered.
		it('is hidden when the row has no info hash', () => {
			const { container } = render(<LibraryTorrentRow {...pmProps({ hash: '' })} />);
			expect(container.querySelector('button[title="Cast (PM)"]')).not.toBeInTheDocument();
		});

		it('is hidden without a Premiumize key', () => {
			const { container } = render(<LibraryTorrentRow {...pmProps()} pmKey={null} />);
			expect(container.querySelector('button[title="Cast (PM)"]')).not.toBeInTheDocument();
		});

		it('posts the key as a bearer token, never in the URL', async () => {
			const fetchMock = vi.fn().mockResolvedValue({
				json: async () => ({ status: 'success', redirectUrl: '/x' }),
			});
			vi.stubGlobal('fetch', fetchMock);

			const { container } = render(<LibraryTorrentRow {...pmProps()} />);
			fireEvent.click(container.querySelector('button[title="Cast (PM)"]')!);
			await waitFor(() => expect(fetchMock).toHaveBeenCalled());

			const [url, init] = fetchMock.mock.calls[0];
			expect(url).toBe(`/api/stremio-pm/cast/library/${'f'.repeat(40)}`);
			expect(url).not.toContain('test-pm-key');
			expect(init.headers.Authorization).toBe('Bearer test-pm-key');
		});
	});

	describe('Offcloud rows', () => {
		const ocProps = (overrides: Partial<UserTorrent> = {}) => ({
			...defaultProps,
			rdKey: null,
			ocKey: 'test-oc-key',
			torrent: {
				...mockTorrent,
				id: 'oc:req123',
				hash: 'a'.repeat(40),
				serviceStatus: 'downloaded',
				...overrides,
			},
		});

		it('deletes through the Offcloud handler', async () => {
			mockHandleDeleteOcTorrent.mockResolvedValueOnce(true);
			const onDelete = vi.fn();

			const { container } = render(<LibraryTorrentRow {...ocProps()} onDelete={onDelete} />);
			fireEvent.click(container.querySelector('button[title="Delete"]')!);

			await waitFor(() =>
				expect(mockHandleDeleteOcTorrent).toHaveBeenCalledWith('test-oc-key', 'oc:req123')
			);
			expect(onDelete).toHaveBeenCalledWith('oc:req123');
		});

		// `created` is where a zombie sits forever, so the row has to say so
		// rather than showing Offcloud's raw enum.
		it('renders the friendly status text for an unstarted item', () => {
			render(
				<LibraryTorrentRow
					{...ocProps({
						serviceStatus: 'created',
						status: UserTorrentStatus.waiting,
						filename: 'Magnet',
					})}
				/>
			);
			expect(screen.getByText(/Queued/)).toBeInTheDocument();
		});

		// A plain HTTP submission genuinely has no info hash, the same shape a
		// hashless Premiumize row already has.
		it('hides the magnet-shaped actions when the row has no info hash', () => {
			const { container } = render(<LibraryTorrentRow {...ocProps({ hash: '' })} />);
			expect(container.querySelector('button[title="Share"]')).not.toBeInTheDocument();
			expect(
				container.querySelector('button[title="Copy magnet url"]')
			).not.toBeInTheDocument();
		});

		it('renders a cast button for a row that reports an info hash', () => {
			const { container } = render(<LibraryTorrentRow {...ocProps()} />);
			expect(container.querySelector('button[title="Cast (OC)"]')).toBeInTheDocument();
		});

		// A plain HTTP submission never had an info hash, and Offcloud resolves a
		// cast from the hash alone - there is nothing to cast.
		it('hides the cast button when the row has no info hash', () => {
			const { container } = render(<LibraryTorrentRow {...ocProps({ hash: '' })} />);
			expect(container.querySelector('button[title="Cast (OC)"]')).not.toBeInTheDocument();
		});

		it('hides the cast button without an Offcloud key', () => {
			const { container } = render(<LibraryTorrentRow {...ocProps()} ocKey={null} />);
			expect(container.querySelector('button[title="Cast (OC)"]')).not.toBeInTheDocument();
		});

		it('casts with the key as a bearer token and the request id in the URL', async () => {
			const fetchMock = vi.fn().mockResolvedValue({
				json: async () => ({ status: 'success', redirectUrl: '/x' }),
			});
			vi.stubGlobal('fetch', fetchMock);

			const { container } = render(<LibraryTorrentRow {...ocProps()} />);
			fireEvent.click(container.querySelector('button[title="Cast (OC)"]')!);
			await waitFor(() => expect(fetchMock).toHaveBeenCalled());

			const [url, init] = fetchMock.mock.calls[0];
			expect(url).toBe(`/api/stremio-oc/cast/library/${'a'.repeat(40)}?requestId=req123`);
			// The Offcloud key is the whole account, so it never reaches a URL.
			expect(url).not.toContain('test-oc-key');
			expect(init.headers.Authorization).toBe('Bearer test-oc-key');
		});
	});

	describe('put.io rows', () => {
		const ptProps = (overrides: Partial<UserTorrent> = {}) => ({
			...defaultProps,
			rdKey: null,
			ptKey: 'test-pt-key',
			torrent: {
				...mockTorrent,
				id: 'pt:9004',
				hash: 'c'.repeat(40),
				status: UserTorrentStatus.downloading,
				progress: 40,
				serviceStatus: 'WAITING_FOR_COMPLETE_QUEUE',
				...overrides,
			},
		});

		it('deletes through the put.io handler and drops the row only on success', async () => {
			mockHandleDeletePtTorrent.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
			const onDelete = vi.fn();

			const { container } = render(<LibraryTorrentRow {...ptProps()} onDelete={onDelete} />);
			const button = container.querySelector('button[title="Delete"]')!;
			fireEvent.click(button);
			await waitFor(() =>
				expect(mockHandleDeletePtTorrent).toHaveBeenCalledWith('test-pt-key', 'pt:9004')
			);
			expect(onDelete).not.toHaveBeenCalled();
			fireEvent.click(button);
			await waitFor(() => expect(onDelete).toHaveBeenCalledWith('pt:9004'));
		});

		it("names put.io's status rather than showing the raw word", () => {
			render(<LibraryTorrentRow {...ptProps()} />);
			expect(screen.getByText(/Finishing/)).toBeInTheDocument();
			expect(screen.queryByText(/WAITING_FOR_COMPLETE_QUEUE/)).toBeNull();
		});

		it('offers no cast for a put.io row', () => {
			const { container } = render(<LibraryTorrentRow {...ptProps()} />);
			expect(container.querySelector('button[title^="Cast"]')).toBeNull();
		});
	});

	describe('Debrid-Link rows', () => {
		const dlProps = (overrides: Partial<UserTorrent> = {}) => ({
			...defaultProps,
			rdKey: null,
			dlKey: 'test-dl-key',
			torrent: {
				...mockTorrent,
				id: 'dl:seed-1',
				hash: 'b'.repeat(40),
				serviceStatus: '100',
				...overrides,
			},
		});

		it('deletes through the Debrid-Link handler', async () => {
			mockHandleDeleteDlTorrent.mockResolvedValueOnce(true);
			const onDelete = vi.fn();

			const { container } = render(<LibraryTorrentRow {...dlProps()} onDelete={onDelete} />);
			fireEvent.click(container.querySelector('button[title="Delete"]')!);

			await waitFor(() =>
				expect(mockHandleDeleteDlTorrent).toHaveBeenCalledWith('test-dl-key', 'dl:seed-1')
			);
			expect(onDelete).toHaveBeenCalledWith('dl:seed-1');
		});

		// The row stores the raw numeric status, and `6` is
		// VERIFICATION|DOWNLOADING - a status no equality ladder would name.
		it('names a combined status flag rather than showing the number', () => {
			render(
				<LibraryTorrentRow
					{...dlProps({
						serviceStatus: '6',
						status: UserTorrentStatus.downloading,
						filename: 'Magnet',
					})}
				/>
			);
			expect(screen.getByText(/Downloading/)).toBeInTheDocument();
		});

		// `hashString` rides on every seedbox row, so the magnet-shaped actions
		// are always available - unlike Premiumize's and Offcloud's.
		it('always offers the magnet-shaped actions', () => {
			const { container } = render(<LibraryTorrentRow {...dlProps()} />);
			expect(container.querySelector('button[title="Share"]')).toBeInTheDocument();
			expect(container.querySelector('button[title="Copy magnet url"]')).toBeInTheDocument();
		});

		it('renders a cast button for a row that reports an info hash', () => {
			const { container } = render(<LibraryTorrentRow {...dlProps()} />);
			expect(container.querySelector('button[title="Cast (DL)"]')).toBeInTheDocument();
		});

		// Every seedbox row carries `hashString`, so this is a row restored from
		// an old cache rather than a shape Debrid-Link produces - and a cast is
		// addressed by hash, so there is nothing to cast.
		it('hides the cast button when the row has no info hash', () => {
			const { container } = render(<LibraryTorrentRow {...dlProps({ hash: '' })} />);
			expect(container.querySelector('button[title="Cast (DL)"]')).not.toBeInTheDocument();
		});

		it('hides the cast button without a Debrid-Link credential', () => {
			const { container } = render(<LibraryTorrentRow {...dlProps()} dlKey={null} />);
			expect(container.querySelector('button[title="Cast (DL)"]')).not.toBeInTheDocument();
		});

		// The torrent id goes over because listing by id costs no quota, while
		// resolving by hash means an add - one of the day's 50 torrents.
		it('casts with the credential as a bearer token and the torrent id in the URL', async () => {
			const fetchMock = vi.fn().mockResolvedValue({
				json: async () => ({ status: 'success', redirectUrl: '/x' }),
			});
			vi.stubGlobal('fetch', fetchMock);

			const { container } = render(<LibraryTorrentRow {...dlProps()} />);
			fireEvent.click(container.querySelector('button[title="Cast (DL)"]')!);
			await waitFor(() => expect(fetchMock).toHaveBeenCalled());

			const [url, init] = fetchMock.mock.calls[0];
			expect(url).toBe(`/api/stremio-dl/cast/library/${'b'.repeat(40)}?torrentId=seed-1`);
			// Debrid-Link accepts `?access_token=` upstream, so a credential must
			// never reach a URL.
			expect(url).not.toContain('test-dl-key');
			expect(init.headers.Authorization).toBe('Bearer test-dl-key');
		});
	});

	describe('Reinsert Button Click', () => {
		it('should call handleReinsertTorrentinRd without selectedFileIds for RD torrents', async () => {
			mockHandleReinsertTorrentinRd.mockResolvedValueOnce('rd:reinserted');

			const { container } = render(<LibraryTorrentRow {...defaultProps} />);

			// Find the reinsert button
			const reinsertButton = container.querySelector('button[title="Reinsert"]');
			expect(reinsertButton).toBeInTheDocument();

			// Click the reinsert button
			fireEvent.click(reinsertButton!);

			await waitFor(() => {
				// Should call handleReinsertTorrentinRd with no selectedFileIds
				expect(mockHandleReinsertTorrentinRd).toHaveBeenCalledWith(
					'test-rd-key',
					mockTorrent,
					true
				);
				// Should NOT pass selectedFileIds since the function handles it internally
				expect(mockHandleReinsertTorrentinRd).toHaveBeenCalledTimes(1);
				expect(mockHandleReinsertTorrentinRd.mock.calls[0].length).toBe(3);
			});

			// Should call onDelete after successful reinsert
			expect(defaultProps.onDelete).toHaveBeenCalledWith('rd:123');

			// Should refresh library
			expect(defaultProps.onRefreshLibrary).toHaveBeenCalled();
		});

		it('should handle AllDebrid torrents differently', async () => {
			const adTorrent = { ...mockTorrent, id: 'ad:456', adData: failedAdMagnet };
			const adProps = {
				...defaultProps,
				torrent: adTorrent,
				rdKey: null,
				adKey: 'test-ad-key',
			};

			mockHandleRestartTorrent.mockResolvedValueOnce(undefined);

			const { container } = render(<LibraryTorrentRow {...adProps} />);

			const reinsertButton = container.querySelector('button[title="Reinsert"]');
			fireEvent.click(reinsertButton!);

			await waitFor(() => {
				// Should call handleRestartTorrent for AD
				expect(mockHandleRestartTorrent).toHaveBeenCalledWith('test-ad-key', 'ad:456');
				// Should NOT call RD reinsert
				expect(mockHandleReinsertTorrentinRd).not.toHaveBeenCalled();
			});

			// Should still refresh library
			expect(adProps.onRefreshLibrary).toHaveBeenCalled();
		});

		it('should call appropriate restart function for TB torrents', async () => {
			const tbTorrent = {
				...mockTorrent,
				id: 'tb:789',
				tbData: {
					...tbFixture.torrent,
					id: 789,
					active: true,
				} as unknown as TorBoxTorrentInfo,
			};
			const tbProps = {
				...defaultProps,
				torrent: tbTorrent,
				rdKey: null,
				adKey: null,
				tbKey: 'test-tb-key',
			};

			mockHandleRestartTbTorrent.mockResolvedValueOnce(undefined);

			const { container } = render(<LibraryTorrentRow {...tbProps} />);

			const reinsertButton = container.querySelector('button[title="Reinsert"]');
			fireEvent.click(reinsertButton!);

			await waitFor(() => {
				// Should call handleRestartTbTorrent for TB
				expect(mockHandleRestartTbTorrent).toHaveBeenCalledWith('test-tb-key', 'tb:789');
				// Should NOT call RD reinsert or AD restart
				expect(mockHandleReinsertTorrentinRd).not.toHaveBeenCalled();
				expect(mockHandleRestartTorrent).not.toHaveBeenCalled();
			});

			// Should still refresh library
			expect(tbProps.onRefreshLibrary).toHaveBeenCalled();
		});

		it('waits for RD reinsertion before refreshing library', async () => {
			const refreshSpy = vi.fn();
			const onDelete = vi.fn();
			let resolveReinsert: ((value: string) => void) | undefined;
			const reinsertPromise = new Promise<string>((resolve) => {
				resolveReinsert = resolve;
			});

			mockHandleReinsertTorrentinRd.mockReturnValueOnce(reinsertPromise);

			const { container } = render(
				<LibraryTorrentRow
					{...defaultProps}
					onRefreshLibrary={refreshSpy}
					onDelete={onDelete}
				/>
			);

			const reinsertButton = container.querySelector('button[title="Reinsert"]');
			fireEvent.click(reinsertButton!);

			await waitFor(() => {
				expect(mockHandleReinsertTorrentinRd).toHaveBeenCalledWith(
					'test-rd-key',
					expect.any(Object),
					true
				);
			});

			expect(refreshSpy).not.toHaveBeenCalled();
			expect(onDelete).not.toHaveBeenCalled();
			expect(typeof resolveReinsert).toBe('function');

			resolveReinsert?.('rd:deferred');

			await waitFor(() => {
				expect(refreshSpy).toHaveBeenCalled();
				expect(onDelete).toHaveBeenCalledWith('rd:123');
			});
		});

		it('should handle errors gracefully', async () => {
			const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
			const error = new Error('Reinsert failed');
			mockHandleReinsertTorrentinRd.mockRejectedValueOnce(error);

			const { container } = render(<LibraryTorrentRow {...defaultProps} />);

			const reinsertButton = container.querySelector('button[title="Reinsert"]');
			fireEvent.click(reinsertButton!);

			await waitFor(() => {
				expect(consoleErrorSpy).toHaveBeenCalledWith(error);
			});

			// Should NOT call onDelete or refresh on error
			expect(defaultProps.onDelete).not.toHaveBeenCalled();
			expect(defaultProps.onRefreshLibrary).not.toHaveBeenCalled();

			consoleErrorSpy.mockRestore();
		});

		it('should stop event propagation to prevent row click', async () => {
			mockHandleReinsertTorrentinRd.mockResolvedValueOnce('rd:reinserted-again');

			const { container } = render(<LibraryTorrentRow {...defaultProps} />);

			const reinsertButton = container.querySelector('button[title="Reinsert"]');
			const clickEvent = new MouseEvent('click', { bubbles: true });
			const stopPropagationSpy = vi.spyOn(clickEvent, 'stopPropagation');

			fireEvent(reinsertButton!, clickEvent);

			expect(stopPropagationSpy).toHaveBeenCalled();
		});
	});

	describe('Added Column Formatting', () => {
		it('formats added timestamp using UTC timezone', () => {
			const spy = vi.spyOn(Date.prototype, 'toLocaleString');
			try {
				render(<LibraryTorrentRow {...defaultProps} />);

				const sawUtc = spy.mock.calls.some(
					([localeArg, optionsArg]) =>
						localeArg === undefined &&
						Boolean(
							optionsArg &&
							typeof optionsArg === 'object' &&
							'timeZone' in optionsArg &&
							optionsArg.timeZone === 'UTC'
						)
				);
				expect(sawUtc).toBe(true);
			} finally {
				spy.mockRestore();
			}
		});
	});

	describe('Delete Button', () => {
		it('should call appropriate delete function for RD torrents', async () => {
			mockHandleDeleteRdTorrent.mockResolvedValueOnce(true);

			const { container } = render(<LibraryTorrentRow {...defaultProps} />);

			const deleteButton = container.querySelector('button[title="Delete"]');
			fireEvent.click(deleteButton!);

			await waitFor(() => {
				expect(mockHandleDeleteRdTorrent).toHaveBeenCalledWith('test-rd-key', 'rd:123');
				expect(defaultProps.onDelete).toHaveBeenCalledWith('rd:123');
			});
		});

		it('should call appropriate delete function for AD torrents', async () => {
			const adTorrent = { ...mockTorrent, id: 'ad:456' };
			const adProps = {
				...defaultProps,
				torrent: adTorrent,
				rdKey: null,
				adKey: 'test-ad-key',
			};

			mockHandleDeleteAdTorrent.mockResolvedValueOnce(true);

			const { container } = render(<LibraryTorrentRow {...adProps} />);

			const deleteButton = container.querySelector('button[title="Delete"]');
			fireEvent.click(deleteButton!);

			await waitFor(() => {
				expect(mockHandleDeleteAdTorrent).toHaveBeenCalledWith('test-ad-key', 'ad:456');
				expect(adProps.onDelete).toHaveBeenCalledWith('ad:456');
			});
		});

		it('should call appropriate delete function for TB torrents', async () => {
			const tbTorrent = { ...mockTorrent, id: 'tb:789' };
			const tbProps = {
				...defaultProps,
				torrent: tbTorrent,
				rdKey: null,
				adKey: null,
				tbKey: 'test-tb-key',
			};

			mockHandleDeleteTbTorrent.mockResolvedValueOnce(true);

			const { container } = render(<LibraryTorrentRow {...tbProps} />);

			const deleteButton = container.querySelector('button[title="Delete"]');
			fireEvent.click(deleteButton!);

			await waitFor(() => {
				expect(mockHandleDeleteTbTorrent).toHaveBeenCalledWith('test-tb-key', 'tb:789');
				expect(tbProps.onDelete).toHaveBeenCalledWith('tb:789');
			});
		});
	});

	describe('Cast Quick Action', () => {
		it('calls cast API endpoint for RD torrents when rdKey is present', async () => {
			const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
				json: () => Promise.resolve({ status: 'success', redirectUrl: 'stremio://test' }),
			} as Response);
			render(<LibraryTorrentRow {...defaultProps} />);
			const castButton = screen.getByTitle('Cast (RD)');
			fireEvent.click(castButton);
			const expectedUrl = `/api/stremio/cast/library/${mockTorrent.id.substring(3)}:${mockTorrent.hash}`;
			await waitFor(() => {
				// The key rides in the header: a query parameter is written
				// verbatim into every access log on the way, and an RD apitoken
				// key never expires.
				expect(fetchSpy).toHaveBeenCalledWith(expectedUrl, {
					headers: { Authorization: `Bearer ${defaultProps.rdKey}` },
				});
			});
			fetchSpy.mockRestore();
		});

		it('hides cast button when rdKey is missing', () => {
			const { queryByTitle } = render(<LibraryTorrentRow {...defaultProps} rdKey={null} />);
			expect(queryByTitle('Cast (RD)')).not.toBeInTheDocument();
		});

		it('hides cast button for non-RD torrents', () => {
			const { queryByTitle } = render(
				<LibraryTorrentRow
					{...defaultProps}
					torrent={{ ...defaultProps.torrent, id: 'ad:456' }}
				/>
			);
			expect(queryByTitle('Cast (RD)')).not.toBeInTheDocument();
		});
	});

	describe('Row Display', () => {
		it('should display torrent information correctly', () => {
			render(<LibraryTorrentRow {...defaultProps} />);

			// Check title is displayed
			expect(screen.getByText('Test Movie')).toBeInTheDocument();

			// Check file size (approx 1GB in GiB units)
			expect(screen.getByText('0.9 GB')).toBeInTheDocument();

			// The provider's own "done" word is on nearly every row, so it is left out
			expect(screen.queryByText('Downloaded')).toBeNull();
		});

		it('still names a finished status that is not the done word', () => {
			const { container } = render(
				<LibraryTorrentRow
					{...defaultProps}
					rdKey={null}
					tbKey="test-tb-key"
					torrent={{ ...mockTorrent, id: 'tb:1', serviceStatus: 'expired' }}
				/>
			);
			expect(container.textContent).toContain('expired');
		});

		it('names the provider status of a transfer that has not started', () => {
			render(
				<LibraryTorrentRow
					{...defaultProps}
					rdKey={null}
					tbKey="test-tb-key"
					torrent={{
						...mockTorrent,
						id: 'tb:1',
						status: UserTorrentStatus.waiting,
						serviceStatus: 'queued',
						progress: 0,
						speed: 0,
					}}
				/>
			);
			expect(screen.getByText('Queued')).toBeInTheDocument();
			expect(screen.queryByText(/0\.00%/)).toBeNull();
		});

		// A TorBox row still checking reported a negative size, shown as "-0.0 GB".
		it('never shows a negative size', () => {
			const { container } = render(
				<LibraryTorrentRow
					{...defaultProps}
					rdKey={null}
					tbKey="test-tb-key"
					torrent={{
						...mockTorrent,
						id: 'tb:1',
						bytes: -1,
						status: UserTorrentStatus.waiting,
						serviceStatus: 'checking',
						progress: 0,
						speed: 0,
					}}
				/>
			);
			expect(container.textContent).not.toContain('-0.0 GB');
			expect(screen.getByText(/^0\.0 GB/)).toBeInTheDocument();
		});

		it('reads an unnamed magnet as "Magnet", not its hash', () => {
			const hash = 'a'.repeat(40);
			const { container } = render(
				<LibraryTorrentRow
					{...defaultProps}
					torrent={{
						...mockTorrent,
						hash,
						filename: hash,
						title: hash,
						status: UserTorrentStatus.downloading,
						serviceStatus: 'magnet_conversion',
						progress: 0,
						speed: 0,
					}}
				/>
			);
			expect(container.textContent).not.toContain(hash);
			expect(screen.getByText('Magnet')).toBeInTheDocument();
			expect(screen.getByText('Converting Magnet')).toBeInTheDocument();
		});

		it('hides the filename line when it only repeats the title', () => {
			const { container } = render(
				<LibraryTorrentRow
					{...defaultProps}
					torrent={{
						...mockTorrent,
						title: 'Big Buck Bunny',
						filename: 'Big Buck Bunny',
					}}
				/>
			);
			expect(container.textContent!.match(/Big Buck Bunny/g)).toHaveLength(1);
		});

		it('shows the added date short, with the full UTC timestamp in its title', () => {
			render(
				<LibraryTorrentRow
					{...defaultProps}
					torrent={{ ...mockTorrent, added: new Date('2024-10-15T03:39:54Z') }}
				/>
			);
			const cell = screen.getByText(/Oct 15, 2024/);
			expect(cell).toHaveAttribute('title', expect.stringMatching(/UTC$/));
		});

		it('should show progress for downloading torrents', () => {
			const downloadingTorrent = {
				...mockTorrent,
				status: UserTorrentStatus.downloading,
				progress: 45.67,
				seeders: 5,
				speed: 1000000,
			};

			render(<LibraryTorrentRow {...defaultProps} torrent={downloadingTorrent} />);

			// Check progress percentage
			expect(screen.getByText('45.67%')).toBeInTheDocument();

			// Check seeders
			expect(screen.getByText('5')).toBeInTheDocument();

			// Check speed (1 MB/s)
			expect(screen.getByText('1 MB/s')).toBeInTheDocument();
		});

		it('should apply selected styling when selected', () => {
			const { container } = render(<LibraryTorrentRow {...defaultProps} isSelected={true} />);

			const row = container.querySelector('tr');
			expect(row).toHaveClass('bg-green-800');
		});
	});

	describe('Conditional Rendering', () => {
		// Clicking Reinsert on these did nothing at all (2026-10-25), and on a
		// healthy AllDebrid magnet it drew a bare "Failed to restart".
		it.each([
			['a Ready AllDebrid magnet', { id: 'ad:813291548', adData: readyAdMagnet }],
			['Premiumize', { id: 'pm:tNwjm2iDZBrmew324IRGIwA' }],
			['Offcloud', { id: 'oc:bUk9yEUGbyeBokKgW9wyBA' }],
			['Debrid-Link', { id: 'dl:s1p7g8e3g1olpl44s8ocwn1p' }],
			[
				'a finished TorBox torrent',
				{
					id: `tb:${tbFixture.torrent.id}`,
					tbData: tbFixture.torrent as unknown as TorBoxTorrentInfo,
				},
			],
		])('offers no Reinsert for %s', (_name, over) => {
			const { container } = render(
				<LibraryTorrentRow {...defaultProps} torrent={{ ...mockTorrent, ...over }} />
			);

			expect(container.querySelector('button[title="Reinsert"]')).toBeNull();
		});

		it('should not call reinsert if no rdKey for RD torrent', async () => {
			const propsNoRdKey = { ...defaultProps, rdKey: null };

			const { container } = render(<LibraryTorrentRow {...propsNoRdKey} />);

			const reinsertButton = container.querySelector('button[title="Reinsert"]');
			fireEvent.click(reinsertButton!);

			await waitFor(() => {
				expect(mockHandleReinsertTorrentinRd).not.toHaveBeenCalled();
			});
		});

		it('should not call reinsert if no adKey for AD torrent', async () => {
			const adTorrent = { ...mockTorrent, id: 'ad:456', adData: failedAdMagnet };
			const propsNoAdKey = {
				...defaultProps,
				torrent: adTorrent,
				rdKey: null,
				adKey: null,
			};

			const { container } = render(<LibraryTorrentRow {...propsNoAdKey} />);

			const reinsertButton = container.querySelector('button[title="Reinsert"]');
			fireEvent.click(reinsertButton!);

			await waitFor(() => {
				expect(mockHandleRestartTorrent).not.toHaveBeenCalled();
			});
		});
	});

	describe('Premiumize rows', () => {
		const pmProps = (over: Partial<UserTorrent> = {}) => ({
			...defaultProps,
			rdKey: null,
			pmKey: 'test-pm-key',
			torrent: {
				...mockTorrent,
				id: 'pm:tC_c5ShzmbWdwiIc-KMP_5A',
				hash: 'dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c',
				serviceStatus: 'finished',
				...over,
			},
		});

		it('deletes through the Premiumize path, not another service', async () => {
			mockHandleDeletePmTorrent.mockResolvedValueOnce(true);
			const onDelete = vi.fn();

			const { container } = render(<LibraryTorrentRow {...pmProps()} onDelete={onDelete} />);
			fireEvent.click(container.querySelector('button[title="Delete"]')!);

			await waitFor(() =>
				expect(mockHandleDeletePmTorrent).toHaveBeenCalledWith(
					'test-pm-key',
					'pm:tC_c5ShzmbWdwiIc-KMP_5A'
				)
			);
			expect(mockHandleDeleteRdTorrent).not.toHaveBeenCalled();
			expect(mockHandleDeleteTbTorrent).not.toHaveBeenCalled();
			expect(onDelete).toHaveBeenCalledWith('pm:tC_c5ShzmbWdwiIc-KMP_5A');
		});

		it('offers magnet actions while the transfer still reports a hash', () => {
			const { container } = render(<LibraryTorrentRow {...pmProps()} />);

			expect(container.querySelector('button[title="Share"]')).toBeInTheDocument();
			expect(container.querySelector('button[title="Copy magnet url"]')).toBeInTheDocument();
		});

		it('hides magnet actions on cloud content with no hash left', () => {
			// transfer/clearfinished leaves the files and takes the record, and
			// with it the only route to the info hash.
			const { container } = render(
				<LibraryTorrentRow {...pmProps({ id: 'pm:fhp92DFAmxWqvNFC_IzGbWw', hash: '' })} />
			);

			expect(container.querySelector('button[title="Share"]')).not.toBeInTheDocument();
			expect(
				container.querySelector('button[title="Copy magnet url"]')
			).not.toBeInTheDocument();
			expect(container.querySelector('button[title="Delete"]')).toBeInTheDocument();
		});

		it('shows a Premiumize status in words', () => {
			const { container } = render(
				<LibraryTorrentRow {...pmProps({ serviceStatus: 'stored' })} />
			);

			expect(container.textContent).toContain('In cloud');
		});
	});
	describe('identified movie', () => {
		const renderRow = (identification?: LibraryIdentification) =>
			render(
				<table>
					<tbody>
						<LibraryTorrentRow
							{...defaultProps}
							torrent={{
								...mockTorrent,
								filename: 'Spider-Man.Brand.New.Day.2026.1080p.WEB-DL.mkv',
								title: 'Spider-Man Brand New Day (2026)',
								info: {
									title: 'Spider-Man Brand New Day',
									year: 2026,
								} as unknown as UserTorrent['info'],
							}}
							identification={identification}
						/>
					</tbody>
				</table>
			);

		it('replaces the parsed title with the verified one and links to its movie page', () => {
			renderRow({
				imdbId: 'tt22084616',
				title: 'Spider-Man: Brand New Day',
				year: 2026,
				kind: 'movie',
			});
			expect(screen.getByText('Spider-Man: Brand New Day (2026)')).toBeInTheDocument();
			expect(screen.queryByText('Spider-Man Brand New Day (2026)')).toBeNull();
			expect(
				screen.getByLabelText('Verified: identified from the filename as tt22084616')
			).toBeInTheDocument();
			expect(screen.getByRole('link', { name: 'Go to movie page' })).toHaveAttribute(
				'href',
				'/movie/tt22084616'
			);
		});

		it('keeps the parsed title and the search without a confident identification', () => {
			renderRow();
			expect(screen.getByText('Spider-Man Brand New Day (2026)')).toBeInTheDocument();
			expect(screen.queryByLabelText(/Verified/)).toBeNull();
			expect(screen.getByRole('link', { name: 'Search again' })).toHaveAttribute(
				'href',
				'/search?query=Spider-Man%20Brand%20New%20Day%202026'
			);
		});

		// the parser takes the trailing group for the film's year
		it('searches without the release group', () => {
			render(
				<table>
					<tbody>
						<LibraryTorrentRow
							{...defaultProps}
							torrent={{
								...mockTorrent,
								mediaType: 'movie',
								filename: 'Some.Film.1080p.x265.[HashMiner]',
								title: 'Some Film ([HashMiner])',
								info: {
									title: 'Some Film',
									year: '[HashMiner]',
								} as unknown as UserTorrent['info'],
							}}
						/>
					</tbody>
				</table>
			);
			expect(screen.getByRole('link', { name: 'Search again' })).toHaveAttribute(
				'href',
				'/search?query=Some%20Film'
			);
		});

		it('names an identified show, keeps its seasons and links to its show page', () => {
			render(
				<table>
					<tbody>
						<LibraryTorrentRow
							{...defaultProps}
							torrent={{
								...mockTorrent,
								mediaType: 'tv',
								title: 'Game of Thrones ➡️ S04',
								info: {
									title: 'Game of Thrones',
								} as unknown as UserTorrent['info'],
							}}
							identification={{
								imdbId: 'tt0944947',
								title: 'Game of Thrones',
								year: 2011,
								kind: 'tv',
							}}
						/>
					</tbody>
				</table>
			);
			// the verified name keeps the seasons the release holds
			expect(screen.getByText('Game of Thrones (2011) ➡️ S04')).toBeInTheDocument();
			expect(screen.getByRole('link', { name: 'Go to show page' })).toHaveAttribute(
				'href',
				'/show/tt0944947'
			);
		});

		// the hash map knew nothing for this release, so a cast used to stop at the IMDb
		// search modal; the identified id goes along, marked so the route does not save it
		it('casts with the identified id instead of asking for one', async () => {
			const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
				json: () => Promise.resolve({ status: 'success', redirectUrl: 'stremio://test' }),
			} as Response);
			renderRow({
				imdbId: 'tt22084616',
				title: 'Spider-Man: Brand New Day',
				year: 2026,
				kind: 'movie',
			});
			fireEvent.click(screen.getByTitle('Cast (RD)'));
			await waitFor(() =>
				expect(fetchSpy).toHaveBeenCalledWith(
					`/api/stremio/cast/library/${mockTorrent.id.substring(3)}:${mockTorrent.hash}?imdbId=tt22084616&identified=1`,
					{ headers: { Authorization: `Bearer ${defaultProps.rdKey}` } }
				)
			);
			fetchSpy.mockRestore();
		});

		// ymsita's library filed this single episode as a movie; the identifier knows better
		it('links by what the identifier found, not by the library guess', () => {
			renderRow({ imdbId: 'tt12057106', title: 'Tower of God', year: 2020, kind: 'tv' });
			expect(screen.getByRole('link', { name: 'Go to show page' })).toHaveAttribute(
				'href',
				'/show/tt12057106'
			);
		});
	});

	// 413 of 555 rows in a real library: finished and playable, only no longer seeded
	it('does not call a finished TorBox torrent stalled', () => {
		const row = convertToTbUserTorrent(tbLibrary.data[0] as any);
		expect(row.serviceStatus).toBe('stalled (no seeds)');
		const { rerender } = render(<LibraryTorrentRow {...defaultProps} torrent={row} />, {
			container: document.body.appendChild(document.createElement('tbody')),
		});
		expect(screen.queryByText(/stalled/)).not.toBeInTheDocument();

		const dead = convertToTbUserTorrent({
			...tbLibrary.data[0],
			download_finished: false,
			download_present: false,
			progress: 0,
		} as any);
		rerender(<LibraryTorrentRow {...defaultProps} torrent={dead} />);
		expect(screen.getByText('stalled (no seeds)')).toBeInTheDocument();
	});
});
