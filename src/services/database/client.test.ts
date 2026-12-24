import { afterEach, describe, expect, it, vi } from 'vitest';

const disconnect = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@prisma/client', () => ({
	PrismaClient: class {
		$disconnect = disconnect;
	},
}));

const EVENTS = ['SIGTERM', 'SIGINT', 'beforeExit'] as const;
const before = new Map(EVENTS.map((event) => [event, process.listeners(event as 'exit')]));

afterEach(() => {
	vi.unstubAllEnvs();
	for (const event of EVENTS)
		for (const listener of process.listeners(event as 'exit'))
			if (!before.get(event)!.includes(listener)) process.off(event, listener);
});

describe('DatabaseClient when its container is stopped', () => {
	it('stays connected for the requests Next still answers', async () => {
		vi.stubEnv('NODE_ENV', 'production');
		vi.stubEnv('NEXT_RUNTIME', 'nodejs');
		vi.resetModules();
		const { DatabaseClient } = await import('./client');
		new DatabaseClient();

		const added = (event: (typeof EVENTS)[number]) =>
			process.listeners(event as 'exit').filter((l) => !before.get(event)!.includes(l));
		for (const signal of ['SIGTERM', 'SIGINT'] as const)
			for (const listener of added(signal)) await (listener as () => unknown)();
		expect(disconnect).not.toHaveBeenCalled();

		// and lets go once nothing is left to do
		for (const listener of added('beforeExit')) await (listener as () => unknown)();
		expect(disconnect).toHaveBeenCalledOnce();
	});

	it('lets a script stopped by a signal finish what it is writing', async () => {
		vi.stubEnv('NODE_ENV', 'production');
		vi.stubEnv('NEXT_RUNTIME', '');
		vi.resetModules();
		const { DatabaseClient } = await import('./client');
		new DatabaseClient();
		// a process with a listener of its own is not ended by the signal
		for (const signal of ['SIGTERM', 'SIGINT'] as const)
			expect(process.listeners(signal).length).toBeGreaterThan(before.get(signal)!.length);
	});
});
