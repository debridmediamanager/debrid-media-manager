// @vitest-environment node
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	GenericContainer,
	getContainerRuntimeClient,
	type StartedTestContainer,
	Wait,
} from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MdblistCacheService } from './mdblistCache';

const docker = await getContainerRuntimeClient().catch(() => null);

// A row of production's MdblistCache that a refresh at 2026-12-13 14:27 UTC rewrote
// with identical data (src/test/fixtures/metadata/README.md).
const SKINS_KEY = 'tvdb_series/174991/episodes/default?page=0';
const skins = () =>
	JSON.parse(
		readFileSync(
			resolve(
				'src/test/fixtures/metadata/tvdb-series-174991-skins-us-episodes-cached-2026-12-13.json'
			),
			'utf8'
		)
	);

/** The same value with every object's keys in reverse order, as a refetch may send them. */
function reordered(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(reordered);
	if (value && typeof value === 'object') {
		return Object.fromEntries(
			Object.entries(value)
				.reverse()
				.map(([k, v]) => [k, reordered(v)])
		);
	}
	return value;
}

// Production runs binlog_row_image=MINIMAL since 2026-12-13, so the binlog carries
// the columns a statement sets. Mocks cannot show what MySQL logs.
describe.skipIf(!docker)('MdblistCache binlog volume on MySQL (Integration)', () => {
	let container: StartedTestContainer;
	let monitor: PrismaClient;
	let service: MdblistCacheService;

	beforeAll(async () => {
		container = await new GenericContainer('mysql:8.0.36')
			.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
			.withCommand(['--binlog-row-image=MINIMAL'])
			.withExposedPorts(3306)
			.withTmpFs({ '/var/lib/mysql': 'rw' })
			.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
			.withStartupTimeout(180_000)
			.start();
		const url = `mysql://root:test@${container.getHost()}:${container.getMappedPort(3306)}/dmm_test?connection_limit=4`;
		vi.stubEnv('DATABASE_URL', url);
		execFileSync(resolve('node_modules/.bin/prisma'), ['db', 'push', '--skip-generate'], {
			env: { ...process.env, DATABASE_URL: url },
		});
		monitor = new PrismaClient({ datasourceUrl: url });
		service = new MdblistCacheService();
	}, 240_000);
	afterAll(async () => {
		vi.unstubAllEnvs();
		await service?.disconnect();
		await monitor?.$disconnect();
		await container?.stop();
	});

	const position = async () => {
		// File, Position, ...: Prisma names SHOW's columns f0, f1, ...
		const [status] =
			await monitor.$queryRawUnsafe<Record<string, unknown>[]>('SHOW MASTER STATUS');
		return Number(Object.values(status)[1]);
	};
	const binlogBytes = async (write: () => Promise<void>) => {
		const before = await position();
		await write();
		return (await position()) - before;
	};
	const row = (id: string) => monitor.mdblistCache.findUnique({ where: { id } });

	it('logs a refresh that fetched the same payload as a timestamp, not the payload', async () => {
		const payload = skins();
		const size = JSON.stringify(payload).length;
		const first = await binlogBytes(() => service.set(SKINS_KEY, 'tvdb', payload));
		expect(first).toBeGreaterThan(size / 2);
		const stored = await row(SKINS_KEY);

		await new Promise((r) => setTimeout(r, 5));
		const refresh = await binlogBytes(() => service.set(SKINS_KEY, 'tvdb', reordered(skins())));

		expect(refresh).toBeLessThan(1_000);
		const after = await row(SKINS_KEY);
		expect(after!.updatedAt.getTime()).toBeGreaterThan(stored!.updatedAt.getTime());
		expect(after!.data).toEqual(payload);
	});

	it('writes a payload that changed', async () => {
		const payload = skins();
		payload.data.episodes[0].name = 'Renamed upstream';
		await service.set(SKINS_KEY, 'tvdb', payload);
		expect(((await row(SKINS_KEY))!.data as any).data.episodes[0].name).toBe(
			'Renamed upstream'
		);
	});

	it('writes a payload whose array order changed', async () => {
		const payload = skins();
		payload.data.episodes.reverse();
		await service.set(SKINS_KEY, 'tvdb', payload);
		expect((await row(SKINS_KEY))!.data).toEqual(payload);
	});

	// Trakt stores null for a show with no next episode (32,655 such rows on 2026-12-13).
	it('touches an unchanged null as well', async () => {
		await service.set('trakt_next_episode:1', 'trakt_next_episode', null);
		const stored = await row('trakt_next_episode:1');
		await new Promise((r) => setTimeout(r, 5));
		const refresh = await binlogBytes(() =>
			service.set('trakt_next_episode:1', 'trakt_next_episode', null)
		);
		expect(refresh).toBeLessThan(1_000);
		expect((await row('trakt_next_episode:1'))!.updatedAt.getTime()).toBeGreaterThan(
			stored!.updatedAt.getTime()
		);
	});

	it('moves a row to a new type by writing it', async () => {
		await service.set(SKINS_KEY, 'tvdb_v2', skins());
		expect((await row(SKINS_KEY))!.type).toBe('tvdb_v2');
	});
});
