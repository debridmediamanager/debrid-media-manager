import { ModalProvider } from '@/components/modals/ModalContext';
import type { SearchResult } from '@/services/mediasearch';
import { showInfoForSearchResult } from '@/utils/searchResultInfo';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShowInfoHandler } from './InfoDialogActions';
import MovieSearchResults from './MovieSearchResults';
import { fetchMediaInfo } from './showInfo/utils';
import TvSearchResults from './TvSearchResults';

vi.mock('./showInfo/utils', async (importOriginal) => ({
	...(await importOriginal<object>()),
	fetchMediaInfo: vi.fn().mockResolvedValue(null),
}));

const openWatchSpy = vi.hoisted(() => vi.fn());
vi.mock('@/utils/watchService', async (importOriginal) => ({
	...(await importOriginal<object>()),
	openWatch: openWatchSpy,
}));

// The release from the report (Discord, 25 Dec 2026): a season pack cached on
// AllDebrid only, whose card moved while its details were open.
const pack: SearchResult = {
	title: 'Midnight.Mass.S01.iTALiAN.MULTi.1080p.WEB.x264-MeM.mkv',
	fileSize: 25200,
	hash: 'a'.repeat(40),
	rdAvailable: false,
	adAvailable: true,
	tbAvailable: false,
	pmAvailable: false,
	ocAvailable: false,
	dlAvailable: false,
	files: [
		{
			fileId: 1,
			filename: 'Midnight.Mass.S01E01.Libro.I.Genesi.iTALiAN.MULTi.1080p.WEB.x264-MeM.mkv',
			filesize: 3_607_772_528,
		},
	],
	noVideos: false,
	medianFileSize: 3500,
	biggestFileSize: 3950,
	videoCount: 1,
	imdbId: 'tt10574558',
};
const other: SearchResult = { ...pack, title: 'Another.Release.S01', hash: 'b'.repeat(40) };

const handlers = () => {
	const resolved = () => vi.fn().mockResolvedValue(undefined);
	return {
		handleCast: resolved(),
		handleCastAllDebrid: resolved(),
		handleCopyMagnet: vi.fn(),
		checkServiceAvailability: resolved(),
		addRd: resolved(),
		addAd: resolved(),
		addTb: resolved(),
		addPm: resolved(),
		addOc: resolved(),
		deleteRd: resolved(),
		deleteAd: resolved(),
		deleteTb: resolved(),
		deletePm: resolved(),
		deleteOc: resolved(),
		requestContent: resolved(),
	};
};

const setup = (
	kind: 'movie' | 'tv',
	keys: { rdKey: string | null; adKey: string | null; torboxKey: string | null } = {
		rdKey: 'rd',
		adKey: 'ad',
		torboxKey: null,
	}
) => {
	const calls = handlers();
	const handleShowInfo: ShowInfoHandler = (result, dialog) =>
		showInfoForSearchResult({
			result,
			keys,
			player: 'windows/vlc',
			imdbId: 'tt10574558',
			mediaType: kind,
			...dialog,
		});
	const ui = (
		results: SearchResult[],
		hashAndProgress: Record<string, number> = {},
		searchResults = results
	) => {
		const shared = {
			...calls,
			...keys,
			filteredResults: results,
			searchResults,
			onlyShowCached: false,
			premiumizeKey: null,
			offcloudKey: null,
			player: 'windows/vlc',
			hashAndProgress,
			tbHeldElsewhere: new Set<string>(),
			handleShowInfo,
			imdbId: 'tt10574558',
			isHashServiceChecking: () => false,
		};
		return (
			<ModalProvider>
				{kind === 'movie' ? (
					<MovieSearchResults {...shared} movieMaxSize="0" />
				) : (
					<TvSearchResults {...shared} episodeMaxSize="0" expectedEpisodeCount={1} />
				)}
			</ModalProvider>
		);
	};
	return { calls, ui, ...render(ui([pack, other])) };
};

const cardOf = (container: HTMLElement, title: string) =>
	within(container)
		.getByRole('heading', { level: 2, name: title })
		.closest<HTMLElement>('.rounded-lg')!;

const labels = (scope: HTMLElement) =>
	within(scope)
		.getAllByRole('button')
		.map((button) => button.textContent?.trim());

const openInfo = async (container: HTMLElement) => {
	const folder = cardOf(container, pack.title).querySelector('.lucide-folder')!;
	await userEvent.click(folder.closest('button')!);
	return waitFor(() => {
		const slot = document.getElementById('result-actions');
		expect(slot?.childElementCount).toBeTruthy();
		return slot!;
	});
};

describe.each(['movie', 'tv'] as const)('%s info dialog actions', (kind) => {
	beforeEach(() => localStorage.clear());
	afterEach(cleanup);

	it("offers the card's own buttons and runs them on that release", async () => {
		const { container, calls } = setup(kind);
		const slot = await openInfo(container);

		const onCard = labels(cardOf(container, pack.title)).filter(
			(label) => !/video|1\/1|Single|Complete/.test(label ?? '')
		);
		expect(labels(slot)).toEqual(onCard);
		expect(labels(slot)).toEqual([
			'DL with RD',
			'Check RD',
			'Instant AD',
			'Cast (AD)',
			'Watch',
			'Copy',
			'Request',
			'Report',
		]);

		await userEvent.click(within(slot).getByRole('button', { name: /Instant AD/ }));
		expect(calls.addAd).toHaveBeenCalledExactlyOnceWith(pack.hash);
		await userEvent.click(within(slot).getByRole('button', { name: /Check RD/ }));
		expect(calls.checkServiceAvailability).toHaveBeenCalledExactlyOnceWith(pack, ['RD']);
		// Acting on it leaves the dialog open.
		expect(slot.isConnected).toBe(true);
	});

	it('follows the release as checks and adds land', async () => {
		const { container, ui, rerender } = setup(kind);
		const slot = await openInfo(container);

		rerender(ui([other, { ...pack, rdAvailable: true }], { [`ad:${pack.hash}`]: 100 }));

		expect(within(slot).getByRole('button', { name: /Instant RD/ })).toBeTruthy();
		expect(within(slot).getByRole('button', { name: /AD \(100%\)/ })).toBeTruthy();
		expect(within(slot).queryByRole('button', { name: /Check RD/ })).toBeNull();
	});

	it('keeps the buttons when the release drops out of the results', async () => {
		const { container, calls, ui, rerender } = setup(kind);
		const slot = await openInfo(container);

		rerender(ui([{ ...pack, rdAvailable: true }, other]));
		rerender(ui([other]));

		await userEvent.click(within(slot).getByRole('button', { name: /Instant RD/ }));
		expect(calls.addRd).toHaveBeenCalledExactlyOnceWith(pack.hash);
	});

	// `-is:rd` hides a release the moment Check RD finds it, and the dialog went on
	// offering Check RD and Request for it.
	it('follows a release the filters now hide', async () => {
		const { container, ui, rerender } = setup(kind);
		const slot = await openInfo(container);

		rerender(ui([other], {}, [{ ...pack, rdAvailable: true }, other]));

		expect(within(slot).getByRole('button', { name: /Instant RD/ })).toBeTruthy();
		expect(within(slot).queryByRole('button', { name: /Check RD|Request/ })).toBeNull();
	});

	// A watch cleans up the magnet it prepared unless the library already holds it.
	it('tells a file Watch about a magnet added from the dialog', async () => {
		const { container, ui, rerender } = setup(kind);
		await openInfo(container);
		const watch = document.querySelector<HTMLButtonElement>('button[data-watch]')!;

		openWatchSpy.mockClear();
		await userEvent.click(watch);
		expect(openWatchSpy.mock.calls[0][0].adInLibrary).toBe(false);

		rerender(ui([pack, other], { [`ad:${pack.hash}`]: 100 }));
		await userEvent.click(watch);
		expect(openWatchSpy.mock.calls[1][0].adInLibrary).toBe(true);
	});

	it.each(['file', 'release'])(
		'keeps a magnet still being added after a %s Watch',
		async (which) => {
			const { container, calls } = setup(kind);
			let finish = () => {};
			calls.addAd.mockImplementation(
				() => new Promise<void>((resolve) => (finish = resolve))
			);
			const slot = await openInfo(container);
			openWatchSpy.mockClear();

			await userEvent.click(within(slot).getByRole('button', { name: /Instant AD/ }));
			await userEvent.click(
				which === 'file'
					? document.querySelector('button[data-watch]')!
					: within(slot).getByRole('button', { name: 'Watch' })
			);
			expect(openWatchSpy.mock.calls[0][0].adInLibrary).toBe(true);
			finish();
		}
	);

	it("keeps each dialog's buttons its own when two are asked for at once", async () => {
		const pending: Array<(value: null) => void> = [];
		vi.mocked(fetchMediaInfo)
			.mockImplementationOnce(() => new Promise((resolve) => pending.push(resolve)))
			.mockImplementationOnce(() => new Promise((resolve) => pending.push(resolve)));
		const { container, calls } = setup(kind);
		for (const release of [pack, other]) {
			const card = cardOf(container, release.title);
			fireEvent.click(card.querySelector('.lucide-folder')!.closest('button')!);
		}

		for (const [index, release] of [pack, other].entries()) {
			pending[index](null);
			await screen.findByRole('heading', { level: 1, name: release.title });
			const add = await waitFor(() =>
				within(document.getElementById('result-actions')!).getByRole('button', {
					name: /Instant AD/,
				})
			);
			await userEvent.click(add);
			expect(calls.addAd).toHaveBeenLastCalledWith(release.hash);
		}
	});

	it('sends one TorBox add however many of its buttons are pressed', async () => {
		const { container, calls } = setup(kind, { rdKey: null, adKey: null, torboxKey: 'tb' });
		let finish = () => {};
		calls.addTb.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
		const slot = await openInfo(container);

		await userEvent.click(within(slot).getByRole('button', { name: /DL with TB/ }));
		await userEvent.click(screen.getByRole('button', { name: 'Close' }));
		const onCard = within(cardOf(container, pack.title)).getByRole<HTMLButtonElement>(
			'button',
			{ name: /DL with TB/ }
		);
		expect(onCard.disabled).toBe(true);
		fireEvent.click(onCard);
		expect(calls.addTb).toHaveBeenCalledTimes(1);

		finish();
		await waitFor(() => expect(onCard.disabled).toBe(false));
	});

	it('closes only the report on Escape', async () => {
		const { container } = setup(kind);
		const slot = await openInfo(container);

		await userEvent.click(within(slot).getByRole('button', { name: 'Report' }));
		await userEvent.keyboard('{Escape}');
		expect(screen.queryByText('Report Content')).toBeNull();
		expect(slot.isConnected).toBe(true);

		await userEvent.keyboard('{Escape}');
		expect(slot.isConnected).toBe(false);
	});

	it('shows the next release after the first dialog is closed', async () => {
		const { container, calls } = setup(kind);
		await openInfo(container);
		await userEvent.click(screen.getByRole('button', { name: 'Close' }));
		expect(document.getElementById('result-actions')).toBeNull();

		const folder = cardOf(container, other.title).querySelector('.lucide-folder')!;
		await userEvent.click(folder.closest('button')!);
		const add = await waitFor(() =>
			within(document.getElementById('result-actions')!).getByRole('button', {
				name: /Instant AD/,
			})
		);
		await userEvent.click(add);
		expect(calls.addAd).toHaveBeenCalledExactlyOnceWith(other.hash);
	});

	it.each([
		['Real-Debrid', { rdKey: 'rd', adKey: null, torboxKey: null }, 'DL with RD'],
		['AllDebrid', { rdKey: null, adKey: 'ad', torboxKey: null }, 'Instant AD'],
		['TorBox', { rdKey: null, adKey: null, torboxKey: 'tb' }, 'DL with TB'],
	])('has them in the %s dialog', async (_name, keys, label) => {
		const { container } = setup(kind, keys);
		expect(labels(await openInfo(container))).toContain(label);
	});
});
