import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const sponsorMock = vi.fn();

vi.mock('@/hooks/useSponsor', () => ({
	__esModule: true,
	useSponsor: () => sponsorMock(),
	sponsorHeaders: () => ({}),
}));
vi.mock('@/components/Logo', () => ({ __esModule: true, Logo: () => <div /> }));
vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('next/link', () => ({
	__esModule: true,
	default: ({ href, children, ...rest }: any) => (
		<a href={String(href)} {...rest}>
			{children}
		</a>
	),
}));

import McpPage from '@/pages/mcp';
import { MCP_TOOLS } from '@/services/mcp/tools';

const API_KEY = 'a1b2c3' + 'd'.repeat(54) + 'ef12';
const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
	sponsorMock.mockReset();
	writeText.mockClear();
	Object.defineProperty(navigator, 'clipboard', {
		value: { writeText },
		configurable: true,
		writable: true,
	});
});

it('lists every tool the server offers', () => {
	sponsorMock.mockReturnValue({ isSponsor: false, apiKey: null });
	render(<McpPage />);
	for (const tool of MCP_TOOLS) expect(screen.getByTestId(`tool-${tool.name}`)).toBeTruthy();
});

it('shows a visitor where the key comes from', () => {
	sponsorMock.mockReturnValue({ isSponsor: false, apiKey: null });
	render(<McpPage />);
	expect(screen.getByTestId('sponsor-strip')).toBeTruthy();
	expect(screen.getByTestId('claude-command').textContent).toContain('YOUR_DMM_API_KEY');
});

it("masks a sponsor's key on screen but copies the whole command", async () => {
	sponsorMock.mockReturnValue({ isSponsor: true, apiKey: API_KEY });
	render(<McpPage />);
	const command = screen.getByTestId('claude-command');
	expect(command.textContent).not.toContain(API_KEY);
	expect(command.textContent).toContain('/mcp');
	fireEvent.click(screen.getByLabelText('Copy command'));
	await waitFor(() => expect(writeText).toHaveBeenCalled());
	const copied = writeText.mock.calls[0][0] as string;
	expect(copied).toContain(`x-api-key: ${API_KEY}`);
	expect(copied).toContain('claude mcp add --transport http dmm http://localhost:3000/mcp');
	expect(screen.queryByTestId('sponsor-strip')).toBeNull();
});
