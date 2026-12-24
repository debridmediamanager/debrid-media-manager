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
});
