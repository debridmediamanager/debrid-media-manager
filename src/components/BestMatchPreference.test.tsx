import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BestMatchPreference from './BestMatchPreference';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('react-hot-toast', () => ({ __esModule: true, default: { error: toastError } }));

const saved = () => localStorage.getItem('settings:bestMatch');
const field = () => screen.getByLabelText('Best match');

describe('BestMatchPreference', () => {
	beforeEach(() => localStorage.clear());

	it('builds the preference from the lists and saves each change', async () => {
		render(<BestMatchPreference />);
		await userEvent.selectOptions(screen.getByLabelText('Preferred resolution'), '1080p');
		await userEvent.selectOptions(screen.getByLabelText('Preferred quality'), 'bluray');
		expect(saved()).toBe('res:1080p quality:bluray');
		await userEvent.selectOptions(screen.getByLabelText('Preferred resolution'), '720p');
		expect(field()).toHaveValue(saved());
		expect(saved()).toContain('res:720p');
		expect(saved()).not.toContain('1080p');
		await userEvent.selectOptions(screen.getByLabelText('Preferred resolution'), '');
		expect(saved()).toBe('quality:bluray');
	});

	it('shows a typed size of its own in the size list', () => {
		render(<BestMatchPreference />);
		fireEvent.change(field(), { target: { value: 'Size:7-15 BluRay' } });
		expect(saved()).toBe('size:7-15 bluray');
		expect(screen.getByLabelText('Preferred size')).toHaveDisplayValue('Size: 7-15');
	});

	it('says so when the browser does not save it', () => {
		render(<BestMatchPreference />);
		const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		fireEvent.change(field(), { target: { value: '1080p' } });
		set.mockRestore();
		expect(toastError).toHaveBeenCalled();
		expect(field()).toHaveValue('');
	});
});
