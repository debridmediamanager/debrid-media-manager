// @vitest-environment node
import odyssey from '@/test/fixtures/castOrder/odyssey-tb-2026-11-08.json';
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { GenericContainer, getContainerRuntimeClient, Wait } from 'testcontainers';
import { describe, expect, it, vi } from 'vitest';
import { TorBoxCastService } from './torboxCast';

const docker = await getContainerRuntimeClient().catch(() => null);

describe.skipIf(!docker)('Cast resolution preference on MySQL', () => {
	it('fills the other-stream budget from the recorded 1080p rows and keeps personal 4K casts', async () => {
		const container = await new GenericContainer('mysql:8.0.36')
			.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
			.withExposedPorts(3306)
			.withTmpFs({ '/var/lib/mysql': 'rw' })
			.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
			.withStartupTimeout(180_000)
			.start();
		const url = `mysql://root:test@${container.getHost()}:${container.getMappedPort(3306)}/dmm_test`;
		vi.stubEnv('DATABASE_URL', url);
		const db = new PrismaClient({ datasourceUrl: url });
		const service = new TorBoxCastService();
		try {
			execFileSync(resolve('node_modules/.bin/prisma'), ['db', 'push', '--skip-generate'], {
				env: { ...process.env, DATABASE_URL: url },
			});
			const imdbId = 'tt33764258';
			const rows = odyssey.otherCasts.map(({ url, hash, size }, index) => ({
				imdbId,
				userId: 'other',
				url,
				hash,
				size,
				link: 'https://example.test/movie',
				updatedAt: new Date(2026, 1, 6 - index),
			}));
			await db.torBoxCast.createMany({ data: [...rows, { ...rows[0], userId: 'viewer' }] });
			const all = await service.getOtherStreams(imdbId, 'viewer', 2);
			expect(all[0].filename).toBe(rows[0].url);
			const hd = await service.getOtherStreams(imdbId, 'viewer', 2, undefined, true);
			expect(hd.map((stream) => stream.filename)).toEqual(
				rows.slice(2, 4).map((row) => row.url)
			);
			expect((await service.getUserCastStreams(imdbId, 'viewer', 1))[0].filename).toBe(
				rows[0].url
			);
			await service.saveCastProfile(
				'viewer',
				'test',
				undefined,
				undefined,
				undefined,
				undefined,
				true
			);
			await service.saveCastProfile('viewer', 'test', 15);
			expect((await service.getCastProfile('viewer'))?.hide4k).toBe(true);
		} finally {
			await db.$disconnect();
			await service.disconnect();
			vi.unstubAllEnvs();
			await container.stop();
		}
	}, 360000);
});
