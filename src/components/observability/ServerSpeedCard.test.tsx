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
});
