import ProgramWarning from '@/components/ProgramWarning';
import { languageEmojis } from '@/components/showInfo/languages';
import { AudioFlags, SubtitleFilterSummary } from '@/components/SubtitleFlags';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

it('shows audio languages as flags alone, with the detail in the tooltip', () => {
	const counts = { eng: 2, fre: 1, 'fr-CA': 1 };
	const coverage = { unit: 'episode' as const, total: 2, unknown: 1, counts };
	const { container, rerender } = render(<AudioFlags coverage={coverage} />);
	const flags = screen.getByTestId('audio-flags');
	expect(flags.textContent).toBe(`${languageEmojis.eng}\u00a0${languageEmojis.fre}\u2060`);
	expect(flags.title).toBe(
		'Audio: eng in 2 of 2 episodes, fr-CA in 1 of 2 episodes, fre in 1 of 2 episodes'
	);
	rerender(<AudioFlags coverage={{ ...coverage, counts: {} as typeof counts }} />);
	expect(container).toBeEmptyDOMElement();
});

it('says how many results are unknown and offers to include them', () => {
	const onIncludeUnknown = vi.fn();
	const props = {
		kind: 'audio' as const,
		partial: 0,
		unknown: 7,
		checking: false,
		includePartial: false,
		onIncludePartial: vi.fn(),
		onIncludeUnknown,
	};
	const { rerender } = render(
		<SubtitleFilterSummary {...props} matches={3} includeUnknown={false} />
	);
	expect(screen.getByRole('status')).toHaveTextContent('3 matches, 0 partial, 7 unknown');
	fireEvent.click(screen.getByLabelText('Include unknown'));
	expect(onIncludeUnknown).toHaveBeenCalledWith(true);
	rerender(<SubtitleFilterSummary {...props} matches={10} includeUnknown />);
	expect(screen.getByRole('status')).toHaveTextContent('3 matches, 0 partial, 7 unknown');
});

it('names the program a release holds', () => {
	const { container, rerender } = render(<ProgramWarning />);
	expect(container).toBeEmptyDOMElement();
	rerender(<ProgramWarning program={{ name: 'Importante Leeme!.vbs', fake: false }} />);
	expect(screen.getByTestId('program-warning')).toHaveTextContent('Importante Leeme!.vbs');
});
