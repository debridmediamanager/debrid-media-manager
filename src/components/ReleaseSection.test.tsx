import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ReleaseSection, type ReleaseRow } from './ReleaseSection';

const ROWS: ReleaseRow[] = [
	{ title: 'Bravo.Release.1080p', size: 3 * 1024 ** 3 },
	{ title: 'Alpha.Release.2160p', size: 9 * 1024 ** 3, isPack: true },
];

function Section({ heading }: { heading: string }) {
	return (
		<ReleaseSection
			heading={heading}
			count={`(${ROWS.length})`}
			rows={ROWS}
			rowKey={(r) => r.title}
			actions={(r) => <button type="button">Act on {r.title}</button>}
		/>
	);
}

const titles = () =>
	screen
		.getAllByRole('row')
		.slice(1)
		.map((row) => within(row).getAllByRole('cell')[0].textContent);

beforeEach(() => localStorage.clear());

describe('ReleaseSection', () => {
	it('shows biggest first, with the row actions and the pack badge', () => {
		render(<Section heading="Usenet" />);
		expect(titles()).toEqual(['Season packAlpha.Release.2160p', 'Bravo.Release.1080p']);
		expect(
			screen.getByRole('button', { name: 'Act on Bravo.Release.1080p' })
		).toBeInTheDocument();
	});

	it('sorts by the clicked column and flips on a second click', async () => {
		render(<Section heading="Usenet" />);
		await userEvent.click(screen.getByRole('button', { name: /^release/i }));
		expect(titles()).toEqual(['Season packAlpha.Release.2160p', 'Bravo.Release.1080p']);
		await userEvent.click(screen.getByRole('button', { name: /^release/i }));
		expect(titles()).toEqual(['Bravo.Release.1080p', 'Season packAlpha.Release.2160p']);
	});

	it('is always open, even where an older build stored a folded section', () => {
		// Both keys read "true" in a real browser on 2026-12-16, from the old fold buttons.
		localStorage.setItem('settings:usenetSendCollapsed', 'true');
		localStorage.setItem('settings:easynewsCollapsed', 'true');
		render(<Section heading="Usenet" />);
		expect(screen.getByRole('table')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Usenet/ })).not.toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /Usenet/ })).toHaveTextContent('(2)');
	});
});
