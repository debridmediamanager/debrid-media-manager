import ProgramWarning from '@/components/ProgramWarning';
import SubtitleFlags, { SubtitleFilterSummary } from '@/components/SubtitleFlags';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

it('labels audio languages apart from subtitles', () => {
	const coverage = { unit: 'video' as const, total: 1, unknown: 0, counts: { rus: 1 } };
	render(<SubtitleFlags kind="audio" coverage={coverage} />);
	expect(screen.getByTestId('audio-flags')).toHaveTextContent('Audio:');
	expect(screen.getByLabelText('rus')).toBeInTheDocument();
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
