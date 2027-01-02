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
				answering={{ workingServers: [], failedServers: [] }}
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

	it('counts locations and names one that does not answer', () => {
		const { container, getByText } = render(
			<ServerSpeedCard
				speed={{ checkedAt: 0, files: 10, servers: [server('20', { verdict: 'down' })] }}
				answering={{
					workingServers: [{ server: host('nyk1') }, { server: host('rbx') }],
					failedServers: [host('akl1'), host('20')],
				}}
			/>
		);
		expect(getByText('Locations not answering (1)')).toBeTruthy();
		expect(getByText('AKL1')).toBeTruthy();
		expect(getByText('Not answering (1)')).toBeTruthy();
		expect(container.textContent).toContain('2 of 3 locations worldwide answer');
		expect(container.textContent).not.toContain('600 Mbit/s');
	});

	it('still names servers that do not answer when there is no speed result', () => {
		const { getByText } = render(
			<ServerSpeedCard
				speed={null}
				answering={{ workingServers: [], failedServers: [host('20')] }}
			/>
		);
		expect(getByText('no recent speed test')).toBeTruthy();
		expect(getByText('Servers not answering (1)')).toBeTruthy();
		expect(getByText('20')).toBeTruthy();
	});
});
