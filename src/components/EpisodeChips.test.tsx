import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import EpisodeChips from './EpisodeChips';

it('distinguishes the selected episode from available and empty episodes in a compact row', () => {
	render(
		<EpisodeChips
			items={[
				{ filter: null, label: 'All' },
				{ filter: 1, label: '01', count: 1 },
				{ filter: 2, label: '02', empty: true },
			]}
			selected={1}
			onSelect={vi.fn()}
			testId="episodes"
		/>
	);
	expect(screen.getByRole('button', { name: 'All' })).toHaveClass('border-yellow-500', 'py-0.5');
	expect(screen.getByRole('button', { pressed: true })).toHaveClass('border-red-500');
	expect(screen.getByRole('button', { name: '02' })).toBeDisabled();
});
