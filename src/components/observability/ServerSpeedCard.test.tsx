import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ServerSpeed } from '@/lib/observability/serverSpeedVerdict';
import { ServerSpeedCard } from './ServerSpeedCard';

const server = (id: string, over: Partial<ServerSpeed> = {}): ServerSpeed => ({
	...{ server: id, verdict: 'fast', mbps: 600, slowFiles: 0, failedFiles: 0, files: 10 },
	...over,
});

describe('ServerSpeedCard', () => {
	it('groups servers by verdict and says for how many files', () => {
		const { container, getByText, getByTitle, queryByText } = render(
			<ServerSpeedCard
				answering={{ failedServers: [] }}
				speed={{
					checkedAt: 0,
					files: 10,
					servers: [
						server('20', { verdict: 'slow', mbps: 16, slowFiles: 7 }),
						server('129', { verdict: 'some', failedFiles: 1 }),
						server('133'),
					],
				}}
			/>
		);
		expect(container.textContent).toContain('1/3');
		expect(getByText('Slow (1)')).toBeTruthy();
		expect(getByText('Slow for some files (1)')).toBeTruthy();
		expect(getByTitle('Server 20, slow for 7 of 10 files').textContent).toContain('16 Mbit/s');
		expect(getByTitle('Server 129, no answer for 1 of 10 files').textContent).toBe(
			'1291 of 10 files'
		);
		expect(queryByText(/Not answering/)).toBeNull();
	});

	const host = (id: string) => `${id}-4.download.real-debrid.com`;

	it('shows main and country servers apart', () => {
		const { container, getByText } = render(
			<ServerSpeedCard
				speed={{
					...{ checkedAt: 0, files: 10, countryFiles: 5 },
					servers: [
						server('20', { verdict: 'down' }),
						server('chi1', { verdict: 'slow', mbps: 2, slowFiles: 4, files: 5 }),
						server('nyk1', { mbps: 160 }),
					],
				}}
				answering={{ failedServers: [host('20')] }}
			/>
		);
		expect(container.textContent).toContain('Main servers0/1fast');
		expect(container.textContent).toContain('Country servers1/2normal for their distance');
		expect(getByText('CHI1').textContent).toBe('CHI12 Mbit/s');
		expect(getByText('Not answering (1)')).toBeTruthy();
		expect(container.textContent).not.toContain('600 Mbit/s');
		expect(container.textContent).not.toContain('Servers not answering');
	});

	it('still names servers that do not answer when there is no speed result', () => {
		const { getByText } = render(
			<ServerSpeedCard speed={null} answering={{ failedServers: [host('20')] }} />
		);
		expect(getByText('No recent speed test')).toBeTruthy();
		expect(getByText('Servers not answering (1)')).toBeTruthy();
		expect(getByText('20')).toBeTruthy();
	});
});
