// @vitest-environment node
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
	GenericContainer,
	getContainerRuntimeClient,
	type StartedTestContainer,
	Wait,
} from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const docker = await getContainerRuntimeClient().catch(() => null);

const MACHINE = 'a'.repeat(40);
const LAST_CALL = new Date('2026-10-01T00:00:00.123Z');
const removed: string[] = [];
let onRemove: () => Promise<void> = async () => undefined;
vi.mock('@/utils/rexDirectDns', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/utils/rexDirectDns')>()),
	removeRexDirectRecords: vi.fn(async (name: string) => {
		await onRemove();
		removed.push(name);
	}),
}));

// The row's timestamps and the lock's script only behave as themselves on the real servers.
describe.skipIf(!docker)('Idle rex-direct sweep on MySQL and Redis (Integration)', () => {
	let mysql: StartedTestContainer;
	let redis: StartedTestContainer;
	let prisma: PrismaClient;
	let sweep: typeof import('./rexDirectDnsSweep').sweepIdleRexDirectRecords;
	let lock: typeof import('./rexDirectLock').withRexDirectLock;
	let db: typeof import('./repository').repository;

	beforeAll(async () => {
		[mysql, redis] = await Promise.all([
			new GenericContainer('mysql:8.0.36')
				.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
				.withExposedPorts(3306)
				.withTmpFs({ '/var/lib/mysql': 'rw' })
				.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
				.withStartupTimeout(180_000)
				.start(),
			new GenericContainer('redis:7-alpine').withExposedPorts(6379).start(),
		]);
		const url = `mysql://root:test@${mysql.getHost()}:${mysql.getMappedPort(3306)}/dmm_test`;
		vi.stubEnv('DATABASE_URL', url);
		vi.stubEnv('REDIS_URL', `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`);
		vi.stubEnv('REXDIRECT_CF_TOKEN', 'tok');
		vi.stubEnv('REXDIRECT_CF_ZONE', 'zone1');
		execFileSync(resolve('node_modules/.bin/prisma'), ['db', 'push', '--skip-generate'], {
			env: { ...process.env, DATABASE_URL: url },
		});
		prisma = new PrismaClient({ datasourceUrl: url });
		({ sweepIdleRexDirectRecords: sweep } = await import('./rexDirectDnsSweep'));
		({ withRexDirectLock: lock } = await import('./rexDirectLock'));
		({ repository: db } = await import('./repository'));
	}, 240_000);
	afterAll(async () => {
		vi.unstubAllEnvs();
		await prisma?.$disconnect();
		await Promise.all([mysql?.stop(), redis?.stop()]);
	});
	beforeEach(async () => {
		removed.length = 0;
		onRemove = async () => undefined;
		await prisma.rexDirectName.deleteMany();
		await prisma.rexDirectName.create({
			data: {
				machineIdentifier: MACHINE,
				hash: 'h1',
				plexAccountId: '1',
				lastIp: '203.0.113.7',
				lastLanIp: '192.168.1.20',
				updatedAt: LAST_CALL,
			},
		});
	});
	const row = () =>
		prisma.rexDirectName.findUniqueOrThrow({
			where: { machineIdentifier: MACHINE },
			select: { lastIp: true, lastLanIp: true, updatedAt: true },
		});

	it('forgets the IPs and keeps the last call to the millisecond', async () => {
		expect(await sweep()).toEqual({ removed: 1, failed: 0 });
		expect(removed).toHaveLength(3);
		expect(await row()).toEqual({ lastIp: null, lastLanIp: null, updatedAt: LAST_CALL });
		expect(await sweep()).toEqual({ removed: 0, failed: 0 });
	});

	it('holds a half-finished name, then takes it again', async () => {
		vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
		onRemove = async () => {
			if (removed.length === 1) throw new Error('Cloudflare is down');
		};
		expect(await sweep()).toEqual({ removed: 0, failed: 1 });
		expect(await row()).toEqual({ lastIp: '', lastLanIp: '', updatedAt: LAST_CALL });
		onRemove = async () => undefined;
		expect(await sweep()).toEqual({ removed: 0, failed: 0 });
		await redis.exec(['redis-cli', 'FLUSHALL']); // its lock's 3 minutes pass
		expect(await sweep()).toEqual({ removed: 1, failed: 0 });
	});

	it('holds off a server that calls meanwhile until the name is swept', async () => {
		const order: string[] = [];
		let call: Promise<unknown> | undefined;
		onRemove = async () => {
			call ??= lock(MACHINE, 3000, async () => {
				order.push(`call sees ${await db.rexDirectLastIp(MACHINE)}`);
			});
			await new Promise((done) => setTimeout(done, 100));
			order.push('remove');
		};
		await sweep();
		expect(await call).toMatchObject({ status: 'done' });
		expect(order).toEqual(['remove', 'remove', 'remove', 'call sees null']);
	});

	it('sweeps a name once when two replicas tick together, and leaves a held one', async () => {
		const both = await Promise.all([sweep(), sweep()]);
		expect(both.reduce((sum, r) => sum + r!.removed, 0)).toBe(1);
		expect(removed).toHaveLength(3);

		await prisma.rexDirectName.update({
			where: { machineIdentifier: MACHINE },
			data: { lastIp: '203.0.113.7', updatedAt: LAST_CALL },
		});
		await lock(MACHINE, 0, async () => {
			expect(await sweep()).toEqual({ removed: 0, failed: 0 });
		});
		expect(removed).toHaveLength(3);
	});
});
