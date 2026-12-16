import oppenheimer from '@/test/fixtures/usenetMerge/oppenheimer-tt15398776.json';
import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UsenetReleases from './UsenetReleases';

vi.mock('@/hooks/useSponsor', () => ({
	useSponsor: () => ({ isSponsor: false }),
	sponsorHeaders: () => ({}),
}));
vi.mock('@/utils/torboxPlan', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/torboxPlan')>()),
	fetchTorBoxPlan: async () => null,
}));
vi.mock('react-hot-toast', () => {
	const toastMock = { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() };
	return { __esModule: true, default: toastMock, toast: toastMock };
});

const ACCOUNT = { username: 'user', password: 'pass' };

// The live Oppenheimer Usenet tab of 2026-12-16: 129 indexer postings, 158 Easynews files.
function mockApis(easynews: unknown[] = oppenheimer.easynews) {
	const fetchMock = vi.fn().mockImplementation((url: string) =>
		Promise.resolve({
			ok: true,
			json: async () =>
				url.includes('/api/easynews/search')
					? { results: easynews }
					: url.includes('/registered')
						? { transfers: [] }
						: { results: oppenheimer.indexer },
		})
	);
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

const rowNamed = (name: string) =>
	screen.getAllByRole('row').filter((row) => within(row).queryAllByText(name).length > 0);

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('UsenetReleases', () => {
	it('lists both sources in one always-open table, a post both carry once', async () => {
		// What the old fold buttons left in a real browser.
		localStorage.setItem('settings:usenetSendCollapsed', 'true');
		localStorage.setItem('settings:easynewsCollapsed', 'true');
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		mockApis();
		render(
			<UsenetReleases
				imdbId="tt15398776"
				kind="movie"
				title="Oppenheimer"
				year="2023"
				rdKey="rd"
			/>
		);

		await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(1 + 223));
		expect(screen.getAllByRole('table')).toHaveLength(1);
		expect(screen.getByRole('heading', { name: /Usenet/ })).toHaveTextContent('(223)');
		expect(screen.queryByRole('button', { name: /^Usenet/ })).not.toBeInTheDocument();

		// One row, with Real-Debrid and the indexer's NZB beside Easynews's Watch and Cast.
		const [saon] = rowNamed('Oppenheimer.2023.1080p.NF.WEB-DL.DDP5.1.HEVC-Saon');
		expect(rowNamed('Oppenheimer.2023.1080p.NF.WEB-DL.DDP5.1.HEVC-Saon')).toHaveLength(1);
		const buttons = within(saon);
		expect(buttons.getByRole('button', { name: /DMM → Real-Debrid/ })).toBeInTheDocument();
		expect(buttons.getByRole('button', { name: /Download clean NZB/ })).toBeInTheDocument();
		expect(buttons.getByRole('button', { name: /^Watch / })).toBeInTheDocument();
		expect(buttons.getByRole('button', { name: /^Cast / })).toBeInTheDocument();
		expect(
			buttons.queryByRole('button', { name: /^Download NZB for/ })
		).not.toBeInTheDocument();

		// An Easynews-only file keeps its own NZB download.
		const [easynewsOnly] = rowNamed(
			'Oppenheimer 2023 1080P AMZN WEB-DL H265 DDP5.1 [HIN+ENG] ESUB-SHB931'
		);
		expect(
			within(easynewsOnly).getByRole('button', { name: /^Download NZB for/ })
		).toBeInTheDocument();
		expect(
			within(easynewsOnly).queryByRole('button', { name: /DMM → Real-Debrid/ })
		).not.toBeInTheDocument();
	});

	it('shows the indexer rows and the Easynews sign-up line without an Easynews login', async () => {
		const fetchMock = mockApis();
		render(
			<UsenetReleases
				imdbId="tt15398776"
				kind="movie"
				title="Oppenheimer"
				year="2023"
				rdKey="rd"
			/>
		);

		await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(1 + 129));
		expect(screen.getByRole('link', { name: 'Add it in Settings' })).toBeInTheDocument();
		expect(
			fetchMock.mock.calls.some(([url]) => String(url).includes('/api/easynews/search'))
		).toBe(false);
	});

	it('says once that nothing was found when neither source has a row', async () => {
		localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
		);
		render(<UsenetReleases imdbId="tt1" kind="movie" title="Nothing" rdKey="rd" />);

		expect(await screen.findByText('No Usenet results found.')).toBeInTheDocument();
		expect(screen.queryByText('No Easynews results found.')).not.toBeInTheDocument();
		expect(screen.queryByRole('table')).not.toBeInTheDocument();
	});

	describe('on a season page', () => {
		const GB = 1024 ** 3;
		const INDEXER = [
			{ id: 'ds:1', title: 'Show.S01E01.1080p.WEB-DL-GRP', size: 2 * GB },
			{ id: 'ds:2', title: 'Show.S01E02.1080p.WEB-DL-GRP', size: 2 * GB },
			{ id: 'ds:3', title: 'Show.S01.1080p.WEB-DL-GRP', size: 20 * GB },
		];
		const EASYNEWS = [
			{
				path: 'a.mkv/Show.S01E01.1080p.WEB-DL-GRP.mkv',
				title: 'show.s01e01.1080p.web-dl-grp',
				size: 1.85 * GB,
			},
			{
				path: 'b.mkv/Show.S01E02.720p.WEB-DL-OTHER.mkv',
				title: 'Show.S01E02.720p.WEB-DL-OTHER',
				size: GB,
			},
		];
		const firstEpisodeOrPack = (title: string) => /E01|S01\./i.test(title);
		const reader = (title: string) =>
			(/S01\./i.test(title) ? { kind: 'pack' } : { kind: 'episode' }) as never;

		function renderSeason(rowFilter: (title: string) => boolean, seasonNum = 1) {
			localStorage.setItem('en:account', JSON.stringify(ACCOUNT));
			vi.stubGlobal(
				'fetch',
				vi.fn().mockImplementation((url: string) =>
					Promise.resolve({
						ok: true,
						json: async () =>
							url.includes('/api/easynews/search')
								? { results: EASYNEWS }
								: url.includes('/registered')
									? { transfers: [] }
									: { results: INDEXER },
					})
				)
			);
			return render(
				<UsenetReleases
					imdbId="tt0000001"
					kind="show"
					title="Show"
					seasonNum={seasonNum}
					rdKey="rd"
					rowFilter={rowFilter}
					episodeReader={reader}
				/>
			);
		}

		it('counts the episode chip rows against every post found and marks the pack', async () => {
			renderSeason(firstEpisodeOrPack);
			await waitFor(() =>
				expect(screen.getByRole('heading', { name: /Usenet/ })).toHaveTextContent(
					'(2 of 4)'
				)
			);
			expect(screen.getAllByRole('row')).toHaveLength(1 + 2);
			const [episode] = rowNamed('Show.S01E01.1080p.WEB-DL-GRP');
			expect(within(episode).getByRole('button', { name: /^Watch / })).toBeInTheDocument();
			expect(screen.getByText('Season pack')).toBeInTheDocument();
		});

		it('says when the episode chip leaves nothing', async () => {
			renderSeason(() => false);
			expect(
				await screen.findByText(
					'None of the 4 Usenet results match the episode picked above.'
				)
			).toBeInTheDocument();
			expect(screen.queryByRole('table')).not.toBeInTheDocument();
		});

		it('gives no "of" count while another season is still loading', async () => {
			const view = renderSeason(firstEpisodeOrPack);
			const heading = () => screen.getByRole('heading', { name: /Usenet/ });
			await waitFor(() => expect(heading()).toHaveTextContent('(2 of 4)'));

			// Season 2's searches have not answered yet.
			vi.stubGlobal(
				'fetch',
				vi.fn(() => new Promise(() => {}))
			);
			view.rerender(
				<UsenetReleases
					imdbId="tt0000001"
					kind="show"
					title="Show"
					seasonNum={2}
					rdKey="rd"
					rowFilter={firstEpisodeOrPack}
					episodeReader={reader}
				/>
			);
			await waitFor(() => expect(heading()).not.toHaveTextContent('(2 of 4)'));
			expect(heading()).not.toHaveTextContent(/ of /);
		});
	});
});
