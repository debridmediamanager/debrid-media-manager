// @vitest-environment node
import { Prisma, PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
	GenericContainer,
	getContainerRuntimeClient,
	type StartedTestContainer,
	Wait,
} from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ContentRequestService } from './contentRequests';

const docker = await getContainerRuntimeClient().catch(() => null);

// In relationMode="prisma", updateMany can select matching IDs and then
// update by ID alone. Mocks of the delegate cannot reproduce that race.
describe.skipIf(!docker)('Request board contention on MySQL (Integration)', () => {
	let container: StartedTestContainer;
	let monitor: PrismaClient;
	let service: ContentRequestService;
	beforeAll(async () => {
		container = await new GenericContainer('mysql:8.0.36')
			.withEnvironment({ MYSQL_ROOT_PASSWORD: 'test', MYSQL_DATABASE: 'dmm_test' })
			.withExposedPorts(3306)
			.withTmpFs({ '/var/lib/mysql': 'rw' })
			.withWaitStrategy(Wait.forLogMessage(/ready for connections.*port: 3306 /))
			.withStartupTimeout(180_000)
			.start();
		const url = `mysql://root:test@${container.getHost()}:${container.getMappedPort(3306)}/dmm_test?connection_limit=12`;
		vi.stubEnv('DATABASE_URL', url);
		execFileSync(resolve('node_modules/.bin/prisma'), ['db', 'push', '--skip-generate'], {
			env: { ...process.env, DATABASE_URL: url },
		});
		monitor = new PrismaClient({ datasourceUrl: url });
		service = new ContentRequestService();
	}, 240_000);
	afterAll(async () => {
		vi.unstubAllEnvs();
		await service?.disconnect();
		await monitor?.$disconnect();
		await container?.stop();
	});

	const ask = (digit: string) =>
		service.createRequest({
			hash: digit.repeat(40),
			requesterId: 'asker',
			mediaType: 'movie',
			title: 'Signal',
			imdbId: 'tt1254207',
		});
	// Queue competing writes behind a row lock. This lets the old unlocked
	// SELECTs see the same state even on a machine that opens connections slowly.
	async function contended<T>(key: Prisma.Sql, run: () => Promise<T>): Promise<T> {
		let result!: Promise<T>;
		await monitor.$transaction(async (tx) => {
			await tx.$queryRaw`SELECT 1 FROM ${key} FOR UPDATE`;
			result = run();
			await delay(250);
		});
		return result;
	}
	const request = (id: string) => Prisma.sql`ContentRequest WHERE id = ${id}`;
	const race = <T>(key: Prisma.Sql, run: (i: number) => Promise<T>) =>
		contended(key, () => Promise.all(Array.from({ length: 6 }, (_, i) => run(i))));

	it('lets exactly one helper start a transfer and returns the owner to that helper', async () => {
		const { id } = await ask('1');
		const results = await race(request(id), (i) => service.claimRequest(id, 'helper-' + i));
		const winner = results.findIndex(Boolean);
		expect(results.filter(Boolean)).toHaveLength(1);
		expect(results[winner]?.fulfillerId).toBe('helper-' + winner);
		expect(await service.getRequest(id)).toMatchObject({
			status: 'claimed',
			fulfillerId: 'helper-' + winner,
		});
	});

	it('settles an attached job once and accepts thanks once', async () => {
		const { id } = await ask('2');
		await service.claimRequest(id, 'helper');
		await service.attachJob(id, 'job', 'example.invalid');
		const settled = await race(request(id), () => service.settleDelivered(id, 'job'));
		const thanked = await race(request(id), () => service.thankRequest(id, 'asker'));
		expect.soft(settled.filter(Boolean)).toEqual([true]);
		expect(thanked.filter(Boolean)).toEqual(['helper']);
	});

	it('lets a single recount advance the reward balance', async () => {
		const until = new Date();
		await service.payEarned('QA01', null, 1, until);
		const results = await race(Prisma.sql`SponsorEarned WHERE shortId = 'QA01'`, () =>
			service.payEarned('QA01', 1, 2, until)
		);
		expect(results.filter(Boolean)).toEqual([true]);
	});

	it('ignores a previous job between a fresh claim and its upload', async () => {
		const { id } = await ask('4');
		await service.claimRequest(id, 'first');
		await service.attachJob(id, 'old', 'example.invalid');
		await service.releaseRequest(id, 'failed', 'old');
		const next = await service.claimRequest(id, 'second');
		expect
			.soft(next)
			.toMatchObject({ fulfillerId: 'second', jobId: null, jobHost: null, tries: 1 });
		expect(await service.settleDelivered(id, 'old')).toBe(false);
		await service.attachJob(id, 'new', 'example.invalid');
		expect(await service.settleDelivered(id, 'new')).toBe(true);
	});

	// The expiry scan can lock a status index entry while the claim has
	// locked the primary key. Queue both behind a held row and vary which
	// arrives first. Either may win, but neither caller should see a deadlock.
	it.each(['3', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'])(
		'never expires a request another worker has claimed (%s)',
		async (digit) => {
			const { id } = await ask(digit);
			const [claim, expired] = await contended(request(id), () => {
				const claim = service.claimRequest(id, 'helper');
				const expiry = delay(parseInt(digit, 16) % 2 ? 25 : 0).then(() =>
					service.expireStale(new Date(Date.now() + 60_000))
				);
				return Promise.all([claim, expiry]);
			});
			expect(Number(Boolean(claim)) + expired).toBe(1);
			expect((await service.getRequest(id))?.status).toBe(claim ? 'claimed' : 'expired');
		}
	);
});
