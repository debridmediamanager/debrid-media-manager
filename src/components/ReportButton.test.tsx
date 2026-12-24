import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { axiosPostMock } = vi.hoisted(() => ({
	axiosPostMock: vi.fn(),
}));
const { generateTokenAndHashMock } = vi.hoisted(() => ({
	generateTokenAndHashMock: vi.fn(),
}));
const { toastMock } = vi.hoisted(() => ({
	toastMock: {
		success: vi.fn(),
		error: vi.fn(),
	},
}));

vi.mock('axios', () => ({
	__esModule: true,
	default: {
		post: (...args: any[]) => axiosPostMock(...args),
	},
}));

vi.mock('react-hot-toast', () => ({
	__esModule: true,
	default: toastMock,
}));

vi.mock('@/utils/token', () => ({
	generateTokenAndHash: () => generateTokenAndHashMock(),
}));

vi.mock('lucide-react', () => ({
	__esModule: true,
	AlertTriangle: () => <svg data-testid="alert-icon" />,
}));

import ReportButton from './ReportButton';

describe('ReportButton', () => {
	beforeEach(() => {
		axiosPostMock.mockReset();
		toastMock.success.mockReset();
		toastMock.error.mockReset();
		generateTokenAndHashMock.mockReset().mockResolvedValue(['token', 'hash']);
	});

	it('draws its dialog outside the release card, which clips what it holds', () => {
		const { container } = render(<ReportButton hash="hash" imdbId="tt123" userId="user1" />);
		fireEvent.click(screen.getByRole('button', { name: /Report/i }));

		expect(container).not.toContainElement(screen.getByText('Report Content'));
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByText('Report Content')).toBeNull();
	});

	it('opens the dialog and submits a report successfully', async () => {
		axiosPostMock.mockResolvedValue({});
		render(<ReportButton hash="hash" imdbId="tt123" userId="user1" isShow />);

		fireEvent.click(screen.getByRole('button', { name: /Report/i }));
		fireEvent.click(screen.getByText(/XXX \/ Porn Content/i));

		await waitFor(() => expect(axiosPostMock).toHaveBeenCalled());
		expect(axiosPostMock).toHaveBeenCalledWith('/api/report', {
			hash: 'hash',
			imdbId: 'tt123',
			userId: 'user1',
			type: 'porn',
			dmmProblemKey: 'token',
			solution: 'hash',
		});
		expect(toastMock.success).toHaveBeenCalledWith('Report submitted.');
	});

	it('renders the season-specific action for shows and handles errors', async () => {
		axiosPostMock.mockRejectedValue(new Error('fail'));
		render(<ReportButton hash="hash" imdbId="tt999" userId="user2" isShow />);

		fireEvent.click(screen.getByRole('button', { name: /Report/i }));
		fireEvent.click(screen.getByText(/Tagged for Wrong Season/i));

		await waitFor(() =>
			expect(toastMock.error).toHaveBeenCalledWith('Report submission failed.')
		);
	});

	it('tells the user when the token could not be minted', async () => {
		generateTokenAndHashMock.mockRejectedValue(new Error('challenge down'));
		render(<ReportButton hash="hash" imdbId="tt123" userId="user1" />);

		fireEvent.click(screen.getByRole('button', { name: /Report/i }));
		fireEvent.click(screen.getByText(/XXX \/ Porn Content/i));

		await waitFor(() =>
			expect(toastMock.error).toHaveBeenCalledWith('Report submission failed.')
		);
		expect(axiosPostMock).not.toHaveBeenCalled();
	});
});
