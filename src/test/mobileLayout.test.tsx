import { CastSearchModal } from '@/components/CastSearchModal';
import MediaHeader from '@/components/MediaHeader';
import ReportButton from '@/components/ReportButton';
import TrailerModal from '@/components/TrailerModal';
import AlbumCard from '@/components/music/AlbumCard';
import { renderFileRow } from '@/components/showInfo/components';
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// jsdom lays nothing out, so these hold the rules that keep pages usable on a phone.
// scripts/responsive_matrix.py measures the same pages in a browser.

vi.mock('@/components/RelatedMedia', () => ({ default: () => null }));
vi.mock('@/components/poster', () => ({ default: () => null }));

const css = readFileSync('src/styles/globals.css', 'utf8');

describe('phone layout', () => {
	it('keeps text fields at 16px on every touch screen, not only narrow ones', () => {
		// iOS zooms the page on focus below 16px; a phone on its side is 568 to 932px wide
		const at = css.indexOf('font-size: max(1rem, 16px)');
		expect(at).toBeGreaterThan(0);
		const rule = css.slice(0, at);
		expect(rule.slice(rule.lastIndexOf('@media'))).toMatch(/^@media [^{]*\(pointer: coarse\)/);
	});

	it('leaves min-w-* classes in charge of a field they are put on', () => {
		// Outside a layer it beat every Tailwind class, and the admin key field shrank to nothing
		const at = css.indexOf('min-width: 0');
		expect(at).toBeGreaterThan(0);
		expect(css.slice(css.lastIndexOf('\n}\n', at), at)).toContain('@layer base');
	});

	it('shows the whole synopsis when it is asked for', () => {
		const description = 'A small-time magician is swept away. '.repeat(8).trim();
		render(
			<MediaHeader
				mediaType="movie"
				imdbId="tt1623205"
				title="Oz the Great and Powerful"
				year="2013"
				description={description}
				poster=""
				imdbScore={6.3}
				descLimit={100}
				onDescToggle={vi.fn()}
				actionButtons={null}
			/>
		);
		const text = () => screen.getByTestId('media-description').textContent;
		expect(text()).not.toContain(description);
		fireEvent.click(screen.getByRole('button', { name: 'Synopsis' }));
		expect(text()).toContain(description);
		// Hidden again it is cut again, or turning the phone sideways would unfold it
		fireEvent.click(screen.getByRole('button', { name: 'Hide synopsis' }));
		expect(text()).not.toContain(description);
	});

	it('wraps file names in the torrent dialog, so episodes can be told apart', () => {
		const row = document.createElement('table');
		row.innerHTML = renderFileRow({
			id: 1,
			path: '/[SubsPlease] Shinja Zero no Megami-sama to Hajimeru Isekai Kouryaku - 11.mkv',
			size: 1,
			isSelected: true,
			actions: [],
		});
		const name = [...row.querySelectorAll('span')].find((s) => s.textContent?.includes('- 11'));
		const cell = name!.closest('td')!;
		expect(cell.className).toContain('[overflow-wrap:anywhere]');
		expect(cell.className).not.toContain('whitespace-nowrap');
		// Wide enough that the full-width buttons wrap below; from a zero basis they
		// fitted beside the name and squeezed it to one letter a line
		expect(cell.className).toContain('max-sm:basis-[calc(100%-2rem)]');
		// Nothing but the name: an empty button cell takes no line of its own
		expect(row.querySelector('td')!.childNodes).toHaveLength(0);
		// ...on phones only: elsewhere it holds the column the other rows' buttons are in
		expect(row.querySelector('td')!.className).toMatch(/(^| )max-sm:empty:hidden( |$)/);
		expect(row.querySelector('td')!.className).not.toMatch(/(^| )empty:hidden/);
	});

	it('lets the report dialog scroll and keeps it off the screen edges', () => {
		render(<ReportButton hash={'a'.repeat(40)} imdbId="tt1" userId="u" isShow={true} />);
		fireEvent.click(screen.getByRole('button', { name: /Report/ }));
		const panel = screen.getByText('Report Content').parentElement!;
		expect(panel.className).toMatch(/\bmax-h-full\b.*\boverflow-y-auto\b/);
		expect(panel.parentElement!.className).toMatch(/\bp-4\b/);
	});

	it('sizes the trailer by height too, with its close button inside the screen', () => {
		render(<TrailerModal trailerUrl="https://youtu.be/abc" onClose={vi.fn()} />);
		const close = screen.getByRole('button', { name: 'Close trailer' });
		expect(close.className).not.toMatch(/-(right|top)-\d/);
		expect(close.parentElement!.className).toContain('100dvh');
	});

	it('lets the cast search dialog scroll', () => {
		render(
			<CastSearchModal
				isOpen={true}
				onClose={vi.fn()}
				onSelectImdbId={vi.fn()}
				torrentInfo={{
					title: 't',
					filename: 'f'.repeat(120),
					hash: 'a'.repeat(40),
					files: [],
				}}
			/>
		);
		const panel = screen.getByRole('heading', { name: 'Cast to Stremio' }).parentElement!;
		expect(panel.className).toMatch(/\bmax-h-full\b.*\boverflow-y-auto\b/);
	});

	it('shows an album’s play button where there is no hover', () => {
		const album = {
			hash: 'h',
			mbid: 'm',
			artist: 'Artist',
			album: 'Album',
			year: 2024,
			coverUrl: null,
			trackCount: 1,
			tracks: [],
		};
		render(<AlbumCard {...({ album, onSelect: vi.fn(), onPlay: vi.fn() } as any)} />);
		const play = screen.getByRole('button', { name: 'Play Album by Artist' });
		expect(play.parentElement!.className).toContain('pointer-coarse:opacity-100');
	});
});
