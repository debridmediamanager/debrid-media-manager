import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const onQueryChange = vi.fn();
const onMassReport = vi.fn();

vi.mock('@/components/SearchTokens', () => ({
	__esModule: true,
	default: ({ onTokenClick }: { onTokenClick: (token: string) => void }) => (
		<button data-testid="token-button" onClick={() => onTokenClick('1080p')}>
			Token
		</button>
	),
}));

vi.mock('lucide-react', () => ({
	__esModule: true,
	RotateCcw: () => <span data-testid="rotate-icon" />,
	Search: () => <span data-testid="search-icon" />,
}));

import type { SearchResult } from '@/services/mediasearch';
import { quickSearch } from '@/utils/quickSearch';
import SearchControls from './SearchControls';

const defaultProps = {
	query: '',
	onQueryChange,
	filteredCount: 0,
	totalCount: 0,
	showMassReportButtons: false,
	rdKey: null,
	onMassReport,
	mediaType: 'movie' as const,
	title: 'Demo Title',
	year: '1999',
	isShow: false,
};

describe('SearchControls', () => {
	beforeEach(() => {
		onQueryChange.mockReset();
		onMassReport.mockReset();
	});

	it('updates query input with lowercase text and supports reset', () => {
		render(<SearchControls {...defaultProps} />);
		const input = screen.getByPlaceholderText(/filter results/i);
		fireEvent.change(input, { target: { value: 'HDR' } });
		expect(onQueryChange).toHaveBeenCalledWith('hdr');

		expect(screen.getByTitle(/Reset search/i)).toHaveClass('bg-yellow-900');
		fireEvent.click(screen.getByTitle(/Reset search/i));
		expect(onQueryChange).toHaveBeenCalledWith('');
	});

	it('shows mass report buttons only when query, rd key, and flags are present', () => {
		render(
			<SearchControls
				{...defaultProps}
				query="matrix"
				totalCount={3}
				showMassReportButtons
				rdKey="abc"
				mediaType="tv"
			/>
		);

		fireEvent.click(screen.getByText(/Report as Porn/i));
		expect(onMassReport).toHaveBeenCalledWith('porn');

		fireEvent.click(screen.getByText(/Report Wrong IMDB/i));
		expect(onMassReport).toHaveBeenCalledWith('wrong_imdb');

		fireEvent.click(screen.getByText(/Report Wrong Season/i));
		expect(onMassReport).toHaveBeenCalledWith('wrong_season');
	});

	it.each([
		['AllDebrid', { adKey: 'ad' }],
		['TorBox', { torboxKey: 'tb' }],
		['Premiumize', { premiumizeKey: 'pm' }],
		['Offcloud', { offcloudKey: 'oc' }],
		['Debrid-Link', { debridLinkKey: 'dl' }],
	])('shows mass report buttons to a %s-only user', (_name, keys) => {
		render(
			<SearchControls
				{...defaultProps}
				query="filter"
				totalCount={3}
				showMassReportButtons
				{...keys}
			/>
		);
		expect(screen.getByText(/Report as Porn \(3\)/i)).toBeInTheDocument();
	});

	it('shows no mass report buttons without any signed-in service', () => {
		render(
			<SearchControls {...defaultProps} query="filter" totalCount={3} showMassReportButtons />
		);
		expect(screen.queryByText(/Report as Porn/i)).toBeNull();
	});

	it('appends search tokens and color scale queries', () => {
		render(
			<SearchControls
				{...defaultProps}
				query="source:hdr"
				colorScales={[{ threshold: 5, color: 'red-500', label: 'High quality' }]}
				getQueryForScale={(threshold: number) => `videos:${threshold}`}
			/>
		);

		fireEvent.click(screen.getByTestId('token-button'));
		expect(onQueryChange).toHaveBeenCalledWith('source:hdr 1080p');

		fireEvent.click(screen.getByText(/High quality/i));
		expect(onQueryChange).toHaveBeenCalledWith('source:hdr videos:5');
	});

	it('shows on each filter chip how many results it filters to', () => {
		const countFor = vi.fn((q: string) => q.length);
		render(
			<SearchControls
				{...defaultProps}
				query="hdr videos:1"
				rdKey="rd-key"
				colorScales={[{ threshold: 5, color: 'gray-800', label: 'Single' }]}
				getQueryForScale={(threshold: number) => `videos:${threshold}`}
				countFor={countFor}
			/>
		);

		// the chip counts the query its click would set, not the current one
		expect(countFor).toHaveBeenCalledWith('hdr videos:5');
		expect(screen.getByText('Single').textContent).toBe(`Single${'hdr videos:5'.length}`);
		expect(countFor).toHaveBeenCalledWith('hdr videos:1 is:rd');
		expect(screen.getByText('RD ✓').textContent).toBe(`RD ✓${'hdr videos:1 is:rd'.length}`);
	});

	it('omits empty shortcuts while keeping an active cache filter removable', () => {
		render(
			<SearchControls
				{...defaultProps}
				query="is:rd"
				rdKey="rd"
				adKey="ad"
				countFor={() => 0}
				colorScales={[{ threshold: 1, color: 'gray-800', label: 'Single' }]}
				getQueryForScale={() => 'videos:1'}
			/>
		);
		expect(screen.queryByText('Single')).toBeNull();
		expect(screen.queryByText('AD ✓')).toBeNull();
		fireEvent.click(screen.getByText('RD ✓'));
		expect(onQueryChange).toHaveBeenCalledWith('');
	});

	it('puts the availability filters last in the token row', () => {
		const { container } = render(
			<SearchControls
				{...defaultProps}
				rdKey="rd-key"
				torboxKey="tb-key"
				colorScales={[{ threshold: 5, color: 'red-500', label: 'Single' }]}
				getQueryForScale={(threshold: number) => `videos:${threshold}`}
				extraTokens={[{ label: 'Quality releases', query: 'remux' }]}
			/>
		);

		const row = container.querySelectorAll('div.overflow-x-auto > *');
		const labels = Array.from(row).map((el) => el.textContent);
		expect(labels).toEqual([
			'Token',
			'2160p1080p720p',
			'Single',
			'Quality releases',
			'RD ✓TB ✓Any ✓',
		]);
	});

	it('filters by resolution with a button, and hides the ones that find nothing', () => {
		const countFor = (q: string) => (q.includes('res:720p') ? 0 : 4);
		const { rerender } = render(
			<SearchControls {...defaultProps} query="remux" countFor={countFor} />
		);
		expect(screen.queryByRole('button', { name: /^720p/ })).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: /^2160p/ }));
		expect(onQueryChange).toHaveBeenLastCalledWith('remux res:2160p');

		rerender(<SearchControls {...defaultProps} query="res:2160p" countFor={() => 0} />);
		const active = screen.getByRole('button', { name: /^2160p/ });
		expect(active).toHaveAttribute('aria-pressed', 'true');
		fireEvent.click(active);
		expect(onQueryChange).toHaveBeenLastCalledWith('');
	});

	describe('size, quality, codec and HDR', () => {
		const row = (title: string, gb: number) =>
			({ title, fileSize: gb * 1024, hash: title, files: [] }) as unknown as SearchResult;
		const rows = [
			row('Film.2024.2160p.BluRay.REMUX.HEVC.DV', 60),
			row('Film.2024.1080p.WEB-DL.x264', 6),
			row('Film.2024.1080p.WEB-DL.x265', 3),
		];
		const rowsFor = (q: string) => quickSearch(q, rows);
		const list = (name: RegExp) => screen.getByRole('combobox', { name });
		const labels = (name: RegExp) =>
			[...list(name).querySelectorAll('option')].map((o) => o.textContent);

		it('offers what the rest of the query leaves, with counts, after the languages', () => {
			render(
				<SearchControls
					{...defaultProps}
					query="codec:x264"
					rowsFor={rowsFor}
					audioLanguages={new Map()}
					subtitleLanguages={new Map()}
				/>
			);
			expect(labels(/size/i)).toEqual(['Size', '5–15 GB (1)']);
			expect(labels(/codec/i)).toEqual(['Any codec', 'x265 / HEVC (2)', 'x264 / AVC (1)']);
			expect(screen.queryByRole('combobox', { name: /HDR/ })).toBeNull();
			expect(
				screen.getAllByRole('combobox').map((s) => s.querySelector('option')?.textContent)
			).toEqual(['Audio', 'Subs', 'Size', 'Quality', 'Any codec']);
		});

		it('sets, replaces and clears a choice, and shows one that finds nothing', () => {
			const { rerender } = render(
				<SearchControls {...defaultProps} query="film" rowsFor={rowsFor} />
			);
			fireEvent.change(list(/size/i), { target: { value: '>40' } });
			expect(onQueryChange).toHaveBeenLastCalledWith('film size:>40');

			rerender(<SearchControls {...defaultProps} query="film size:7-9" rowsFor={rowsFor} />);
			expect(list(/size/i)).toHaveDisplayValue('Size: 7-9');
			fireEvent.change(list(/size/i), { target: { value: '' } });
			expect(onQueryChange).toHaveBeenLastCalledWith('film');
		});

		it('is absent where the page gives no rows', () => {
			render(<SearchControls {...defaultProps} />);
			expect(screen.queryByRole('combobox')).toBeNull();
		});
	});

	describe('languages', () => {
		const coverage = (...codes: string[]) =>
			new Map([
				[
					'hash',
					{
						unit: 'video' as const,
						total: 1,
						unknown: 0,
						counts: Object.fromEntries(codes.map((code) => [code, 1])),
					},
				],
			]);
		const audio = () => screen.getByRole('combobox', { name: /audio language/i });

		it('filters by the audio and subtitle languages found, and clears them again', () => {
			const tracks = {
				audioLanguages: coverage('eng', 'ger'),
				subtitleLanguages: coverage('spa'),
			};
			const { rerender } = render(
				<SearchControls {...defaultProps} query="remux" {...tracks} />
			);
			expect([...audio().querySelectorAll('option')].map((o) => o.textContent)).toEqual([
				'Audio',
				'English',
				'German',
			]);
			fireEvent.change(audio(), { target: { value: 'de' } });
			expect(onQueryChange).toHaveBeenLastCalledWith('remux audio:de');
			fireEvent.change(screen.getByRole('combobox', { name: /subtitles/i }), {
				target: { value: 'es' },
			});
			expect(onQueryChange).toHaveBeenLastCalledWith('remux subs:es');

			rerender(<SearchControls {...defaultProps} query="remux audio:de" {...tracks} />);
			expect(audio()).toHaveDisplayValue('Audio: German');
			fireEvent.change(audio(), { target: { value: '' } });
			expect(onQueryChange).toHaveBeenLastCalledWith('remux');
		});

		it('keeps a chosen language that no probe has shown yet', () => {
			render(
				<SearchControls {...defaultProps} query="audio:fr" audioLanguages={new Map()} />
			);
			expect(audio()).toHaveDisplayValue('Audio: fr');
		});

		it('offers none where tracks are not probed', () => {
			render(<SearchControls {...defaultProps} />);
			expect(screen.queryByRole('combobox')).toBeNull();
		});

		it('looks at every result once opened, also when no language is known yet', () => {
			const onLanguagesOpen = vi.fn();
			const none = { ...defaultProps, audioLanguages: new Map(), onLanguagesOpen };
			const { rerender } = render(<SearchControls {...none} />);
			expect(audio()).toHaveTextContent('None known yet');
			fireEvent.pointerDown(audio());
			expect(onLanguagesOpen).toHaveBeenCalled();
			rerender(<SearchControls {...none} checkingLanguages />);
			expect(audio()).toHaveTextContent('Checking more results…');
		});
	});
});
