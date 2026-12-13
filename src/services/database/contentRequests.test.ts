import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentRequestService } from './contentRequests';

vi.mock('@prisma/client', async (importOriginal) => ({
	...(await importOriginal<typeof import('@prisma/client')>()),
	PrismaClient: vi.fn(function () {
		return {
			contentRequest: {
				upsert: vi.fn(),
				findUnique: vi.fn(),
				findFirst: vi.fn(),
				findMany: vi.fn(),
				updateMany: vi.fn(),
				groupBy: vi.fn(),
			},
			contentRequestAttempt: {
				create: vi.fn(),
				updateMany: vi.fn(),
				findMany: vi.fn(),
				count: vi.fn(),
			},
			fulfillerLink: { upsert: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
			sponsorEarned: { create: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
			$transaction: vi.fn(),
			$queryRaw: vi.fn(),
			$executeRaw: vi.fn(),
			$disconnect: vi.fn(),
		};
	}),
}));

const conflict = (code: string, mysql?: string) =>
	new Prisma.PrismaClientKnownRequestError('transaction aborted', {
		code,
		clientVersion: 'test',
		meta: mysql ? { code: mysql } : undefined,
	});

const HASH = 'a'.repeat(40);

const row = (over: Record<string, unknown> = {}) => ({
	id: 'req-1',
	hash: HASH,
	imdbId: 'tt1234567',
	title: 'Some Release',
	mediaType: 'movie',
	status: 'open',
	requesterId: 'asker',
	fulfillerId: null,
	jobId: null,
	createdAt: new Date('2026-08-30T00:00:00Z'),
	...over,
});

const input = {
	hash: HASH,
	imdbId: 'tt1234567',
	title: 'Some Release',
	mediaType: 'movie' as const,
	requesterId: 'asker',
};

describe('ContentRequestService', () => {
	let service: ContentRequestService;
	let prisma: any;

	beforeEach(() => {
		vi.clearAllMocks();
		service = new ContentRequestService();
		prisma = (service as any).prisma;
		prisma.$transaction.mockImplementation((arg: unknown) =>
			typeof arg === 'function' ? arg(prisma) : Promise.all(arg as Promise<unknown>[])
		);
	});

	describe('createRequest', () => {
		it('upserts on the release and the asker together', async () => {
			prisma.contentRequest.upsert.mockResolvedValue(row());
			await service.createRequest(input);
			expect(prisma.contentRequest.upsert).toHaveBeenCalledWith({
				where: { hash_requesterId: { hash: HASH, requesterId: 'asker' } },
				create: { ...input, sizeBytes: null },
				update: {},
			});
		});

		it('stores a size as the BigInt the column holds', async () => {
			prisma.contentRequest.upsert.mockResolvedValue(row());
			await service.createRequest({
				...input,
				sizeBytes: 4e9,
				returnPath: '/movie/tt1234567',
			});
			expect(prisma.contentRequest.upsert.mock.calls[0][0].create).toMatchObject({
				sizeBytes: BigInt(4e9),
				returnPath: '/movie/tt1234567',
			});
		});

		it.each(['open', 'failed', 'claimed', 'fulfilled'])(
			'leaves a %s row exactly as it found it',
			async (status) => {
				prisma.contentRequest.upsert.mockResolvedValue(row({ status }));
				const result = await service.createRequest(input);
				expect(result.status).toBe(status);
				// A claimed row dragged back to open would strand the transfer
				// already running against it.
				expect(prisma.contentRequest.updateMany).not.toHaveBeenCalled();
			}
		);

		it('puts a stalled row back on the board when its asker files it again', async () => {
			prisma.contentRequest.upsert.mockResolvedValue(row({ status: 'stalled' }));
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			prisma.contentRequest.findUnique.mockResolvedValue(row({ status: 'open' }));
			const result = await service.createRequest(input);
			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: { id: 'req-1', status: 'stalled' },
				data: { status: 'open', fulfillerId: null, error: null },
			});
			expect(result.status).toBe('open');
		});

		it('puts a withdrawn row back on the board when it is asked for again', async () => {
			prisma.contentRequest.upsert.mockResolvedValue(row({ status: 'cancelled' }));
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			prisma.contentRequest.findUnique.mockResolvedValue(row({ status: 'open' }));

			const result = await service.createRequest(input);

			// Without this the unique key makes a withdrawn ask permanent: it is the
			// only row that release can ever have for that person, so the second ask
			// would report success and change nothing.
			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: { id: 'req-1', status: 'cancelled' },
				data: { status: 'open', fulfillerId: null, error: null },
			});
			expect(result.status).toBe('open');
		});

		it('keeps the status in the reopen’s where clause, so a race cannot win twice', async () => {
			prisma.contentRequest.upsert.mockResolvedValue(row({ status: 'cancelled' }));
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 0 });

			const result = await service.createRequest(input);

			// Somebody else moved it between the upsert and the update; the row that
			// came back is returned rather than a second read pretending otherwise.
			expect(prisma.contentRequest.findUnique).not.toHaveBeenCalled();
			expect(result.status).toBe('cancelled');
		});
	});

	describe('request write conflicts', () => {
		it('locks and checks the status again after losing a claim to expiry', async () => {
			prisma.contentRequest.updateMany
				.mockRejectedValueOnce(conflict('P2034'))
				.mockResolvedValueOnce({ count: 0 });
			expect(await service.claimRequest('req-1', 'helper')).toBeNull();
			expect(prisma.$transaction).toHaveBeenCalledTimes(2);
			expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
			expect(prisma.contentRequest.findUnique).not.toHaveBeenCalled();
		});

		it('retries an aborted expiry with the same cutoff', async () => {
			const cutoff = new Date();
			prisma.$executeRaw
				.mockRejectedValueOnce(conflict('P2010', '1213'))
				.mockResolvedValueOnce(0);
			expect(await service.expireStale(cutoff)).toBe(0);
			expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
			expect(prisma.$executeRaw.mock.calls[1][2]).toBe(cutoff);
		});

		it('propagates persistent conflicts after three attempts', async () => {
			const deadlock = conflict('P2034');
			prisma.$transaction.mockRejectedValue(deadlock);
			await expect(service.claimRequest('req-1', 'helper')).rejects.toBe(deadlock);
			expect(prisma.$transaction).toHaveBeenCalledTimes(3);
		});

		it.each([conflict('P2010', '1062'), new Error('connection lost')])(
			'never repeats another failure (%s)',
			async (error) => {
				prisma.$transaction.mockRejectedValueOnce(error);
				await expect(service.claimRequest('req-1', 'helper')).rejects.toBe(error);
				expect(prisma.$transaction).toHaveBeenCalledTimes(1);
			}
		);
	});

	describe('claimRequest', () => {
		it('lets the database settle the race by putting the status in the where', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			prisma.contentRequest.findUnique.mockResolvedValue(row({ status: 'claimed' }));

			await service.claimRequest('req-1', 'helper');

			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: { id: 'req-1', status: { in: ['open', 'failed'] } },
				data: {
					status: 'claimed',
					fulfillerId: 'helper',
					error: null,
					jobId: null,
					jobHost: null,
				},
			});
		});

		it('returns null to the loser rather than a second claim', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 0 });
			expect(await service.claimRequest('req-1', 'helper')).toBeNull();
			expect(prisma.contentRequest.findUnique).not.toHaveBeenCalled();
		});
	});

	describe('attachJob', () => {
		// Marking the row `fulfilled` here is what hid 322 failed transfers: the
		// job is recorded, and the row waits for it to end.
		it('records the job, counts the try and leaves the request claimed', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			await service.attachJob('req-1', 'job-9', 'http://debrid02:3100');
			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: { id: 'req-1', status: 'claimed' },
				data: { jobId: 'job-9', jobHost: 'http://debrid02:3100', tries: { increment: 1 } },
			});
		});
	});

	describe('settleDelivered', () => {
		it('closes only the claim that job belongs to', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			expect(await service.settleDelivered('req-1', 'job-9')).toBe(true);
			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: { id: 'req-1', status: 'claimed', jobId: 'job-9' },
				data: { status: 'fulfilled', error: null, fulfilledAt: expect.any(Date) },
			});
		});
	});

	describe('releaseRequest', () => {
		it('clears the fulfiller with the failure, since the row is nobody’s again', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			await service.releaseRequest('req-1', 'uploader answered 500');
			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: { id: 'req-1', status: 'claimed' },
				data: { status: 'failed', fulfillerId: null, error: 'uploader answered 500' },
			});
		});

		it('scopes a job failure to that job, so it cannot reopen a later claim', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 0 });
			expect(await service.releaseRequest('req-1', 'uncached', 'job-old')).toBe(false);
			expect(prisma.contentRequest.updateMany.mock.calls[0][0].where).toEqual({
				id: 'req-1',
				status: 'claimed',
				jobId: 'job-old',
			});
		});

		it('truncates a long reason to what the column holds', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			await service.releaseRequest('req-1', 'x'.repeat(900));
			const { data } = prisma.contentRequest.updateMany.mock.calls[0][0];
			expect(data.error).toHaveLength(500);
		});
	});

	describe('stallRequest', () => {
		it('takes a claim off the board with the reason', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			await service.stallRequest('req-1', 'no credentials');
			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: { id: 'req-1', status: 'claimed' },
				data: { status: 'stalled', fulfillerId: null, error: 'no credentials' },
			});
		});
	});

	describe('returnClaim', () => {
		it('puts a claim back as open without recording a failure', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			await service.returnClaim('req-1');
			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: { id: 'req-1', status: 'claimed' },
				data: { status: 'open', fulfillerId: null },
			});
		});
	});

	describe('cancelRequest', () => {
		it('scopes the write to the requester, so an id alone cancels nothing', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			expect(await service.cancelRequest('req-1', 'asker')).toBe(true);
			expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
				where: {
					id: 'req-1',
					requesterId: 'asker',
					status: { in: ['open', 'failed', 'stalled'] },
				},
				data: { status: 'cancelled' },
			});
		});

		it('reports false when the row was somebody else’s or already taken', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 0 });
			expect(await service.cancelRequest('req-1', 'stranger')).toBe(false);
		});
	});

	describe('listing', () => {
		it('shows open and failed rows oldest first, tie-broken by id, so nothing starves', async () => {
			prisma.contentRequest.findMany.mockResolvedValue([]);
			await service.listOpenRequests(50);
			expect(prisma.contentRequest.findMany).toHaveBeenCalledWith({
				where: { status: { in: ['open', 'failed'] } },
				orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
				take: 50,
				skip: 0,
			});
		});

		it('skips by the offset the page passes, keeping the same order', async () => {
			prisma.contentRequest.findMany.mockResolvedValue([]);
			await service.listOpenRequests(25, 50);
			expect(prisma.contentRequest.findMany).toHaveBeenCalledWith({
				where: { status: { in: ['open', 'failed'] } },
				orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
				take: 25,
				skip: 50,
			});
		});

		it('shows one person their own asks newest first, in any state', async () => {
			prisma.contentRequest.findMany.mockResolvedValue([]);
			await service.listRequestsFor('asker', 20);
			expect(prisma.contentRequest.findMany).toHaveBeenCalledWith({
				where: { requesterId: 'asker' },
				orderBy: { createdAt: 'desc' },
				take: 20,
			});
		});
	});

	describe('listOpenBoard', () => {
		const H2 = 'b'.repeat(40);
		const boardRows = [
			row({ id: 'h2-oldest', hash: H2, requesterId: 'a1' }),
			row({ id: 'h2-viewer', hash: H2, requesterId: 'viewer' }),
			row({ id: 'h2-other', hash: H2, requesterId: 'a3' }),
			row({ id: 'h1', hash: HASH }),
		];

		beforeEach(() => {
			prisma.contentRequest.groupBy.mockResolvedValue([
				{ hash: H2, _count: { hash: 3 }, _min: { createdAt: new Date() } },
				{ hash: HASH, _count: { hash: 1 }, _min: { createdAt: new Date() } },
			]);
			// First read: who has a send on its way (nobody); then the board rows.
			prisma.contentRequest.findMany.mockResolvedValueOnce([]).mockResolvedValue(boardRows);
		});

		// A release somebody already tried is the one likeliest to fail again, and
		// oldest-first put exactly those on top (one took 94 tries by 59 people).
		// Among the untried, one send reaches every asker, so demand leads.
		it('orders releases never tried first, then by demand, then newest', async () => {
			await service.listOpenBoard(25, 50, null);
			expect(prisma.contentRequest.groupBy).toHaveBeenCalledWith(
				expect.objectContaining({
					by: ['hash'],
					where: { status: { in: ['open', 'failed'] } },
					orderBy: [
						{ _max: { tries: 'asc' } },
						{ _count: { hash: 'desc' } },
						{ _min: { createdAt: 'desc' } },
						{ hash: 'asc' },
					],
					take: 25,
					skip: 50,
				})
			);
		});

		it('shows each release once with its demand, as the oldest ask', async () => {
			const board = await service.listOpenBoard(25, 0, null);
			expect(board.map((r) => [r.id, r.wantedBy])).toEqual([
				['h2-oldest', 3],
				['h1', 1],
			]);
		});

		// So the board's cancel withdraws the viewer's own ask.
		it('stands the viewer’s own ask for a release they asked for', async () => {
			const board = await service.listOpenBoard(25, 0, 'viewer');
			expect(board[0].id).toBe('h2-viewer');
		});

		// The uploader takes one job per receiving Real-Debrid account, so a
		// fulfil for somebody with a send already queued failed "busy" for hours:
		// 306 of 2,044 open asks on 2026-11-04.
		it('leaves out asks from people who already have a send on its way', async () => {
			prisma.contentRequest.findMany
				.mockReset()
				.mockResolvedValueOnce([{ requesterId: 'a1' }, { requesterId: 'a3' }])
				.mockResolvedValue(boardRows);
			await service.listOpenBoard(25, 0, null);
			expect(prisma.contentRequest.findMany).toHaveBeenNthCalledWith(1, {
				where: { status: 'claimed' },
				select: { requesterId: true },
				distinct: ['requesterId'],
			});
			const busyOut = {
				status: { in: ['open', 'failed'] },
				requesterId: { notIn: ['a1', 'a3'] },
			};
			expect(prisma.contentRequest.groupBy).toHaveBeenCalledWith(
				expect.objectContaining({ where: busyOut })
			);
			expect(prisma.contentRequest.findMany).toHaveBeenLastCalledWith(
				expect.objectContaining({ where: { ...busyOut, hash: { in: [H2, HASH] } } })
			);
		});

		it('reads no rows for an empty page', async () => {
			prisma.contentRequest.groupBy.mockResolvedValue([]);
			expect(await service.listOpenBoard(25, 0, null)).toEqual([]);
			expect(prisma.contentRequest.findMany).toHaveBeenCalledTimes(1);
		});
	});

	describe('listSendsBy', () => {
		// Free deliveries and already-on-RD fulfils spent nobody's TorBox.
		it('counts only sends that ran a transfer', async () => {
			prisma.contentRequest.findMany.mockResolvedValue([]);
			await service.listSendsBy(['tb:abc']);
			expect(prisma.contentRequest.findMany.mock.calls[0][0].where).toEqual({
				fulfillerId: { in: ['tb:abc'] },
				status: 'fulfilled',
				jobId: { not: null },
			});
		});
	});

	describe('thankRequest', () => {
		it('thanks only the asker’s own sent row, once', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
			prisma.contentRequest.findUnique.mockResolvedValue(row({ fulfillerId: 'helper' }));
			expect(await service.thankRequest('req-1', 'asker')).toBe('helper');
			expect(prisma.contentRequest.updateMany.mock.calls[0][0].where).toEqual({
				id: 'req-1',
				requesterId: 'asker',
				status: 'fulfilled',
				fulfillerId: { not: null },
				thankedAt: null,
			});
		});

		it('answers null when nothing matched', async () => {
			prisma.contentRequest.updateMany.mockResolvedValue({ count: 0 });
			expect(await service.thankRequest('req-1', 'stranger')).toBeNull();
		});
	});

	describe('payEarned', () => {
		const until = new Date('2026-11-01T00:00:00Z');

		// Two settles in one tick must not both pay the same block.
		it('pays only if no one has paid since the count was read', async () => {
			prisma.$executeRaw.mockResolvedValue(0);
			expect(await service.payEarned('ZP1M', 1, 2, until)).toBe(false);
			expect(prisma.$executeRaw).toHaveBeenCalledWith(
				expect.any(Array),
				2,
				until,
				expect.any(Date),
				'ZP1M',
				1
			);
		});

		it('creates the first payment, and loses a race to create quietly', async () => {
			prisma.sponsorEarned.create.mockRejectedValue(new Error('duplicate'));
			expect(await service.payEarned('ZP1M', null, 1, until)).toBe(false);
		});
	});

	describe('linkFulfillers', () => {
		it('applies the name choice to every id of that sponsorship', async () => {
			await service.linkFulfillers(['tb:abc'], 'ZP1M', false);
			expect(prisma.fulfillerLink.updateMany).toHaveBeenCalledWith({
				where: { shortId: 'ZP1M' },
				data: { showName: false },
			});
		});
	});
});

describe('ContentRequestService attempts and expiry', () => {
	let service: ContentRequestService;
	let prisma: any;
	beforeEach(() => {
		vi.clearAllMocks();
		service = new ContentRequestService();
		prisma = (service as any).prisma;
		prisma.$transaction.mockImplementation((arg: unknown) =>
			typeof arg === 'function' ? arg(prisma) : Promise.all(arg as Promise<unknown>[])
		);
	});

	it('records a try from the moment its job exists', async () => {
		const attempt = {
			requestId: 'req-1',
			hash: HASH,
			fulfillerId: 'tb:1',
			jobId: 'job-9',
			jobHost: 'http://debrid02:3100',
		};
		await service.recordAttempt(attempt);
		expect(prisma.contentRequestAttempt.create).toHaveBeenCalledWith({ data: attempt });
	});

	// Matched on the job, so a verdict about an earlier try never closes a later one.
	it('ends only the try the job belongs to', async () => {
		prisma.contentRequestAttempt.updateMany.mockResolvedValue({ count: 1 });
		await service.endAttempt('req-1', 'job-9', 'failed', 'uncached');
		expect(prisma.contentRequestAttempt.updateMany).toHaveBeenCalledWith({
			where: { requestId: 'req-1', jobId: 'job-9', status: 'sending' },
			data: { status: 'failed', error: 'uncached', endedAt: expect.any(Date) },
		});
	});

	// One job's verdict is about the release, so every open ask for it moves.
	it('hides every open ask for an unservable release', async () => {
		prisma.contentRequest.updateMany.mockResolvedValue({ count: 2 });
		const until = new Date('2026-11-11T00:00:00Z');
		await service.markUnservable(HASH, until);
		expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
			where: { hash: HASH, status: { in: ['open', 'failed'] } },
			data: { tbUnservableUntil: until },
		});
	});

	it('lists a fulfiller’s latest tries with the release each was for', async () => {
		prisma.contentRequestAttempt.findMany.mockResolvedValue([
			{
				requestId: 'req-1',
				hash: HASH,
				status: 'failed',
				error: 'uncached',
				createdAt: new Date('2026-11-03T22:00:00Z'),
				endedAt: new Date('2026-11-03T22:01:00Z'),
			},
		]);
		prisma.contentRequest.findMany.mockResolvedValue([{ id: 'req-1', title: 'Some Release' }]);
		const tries = await service.listAttemptsBy(['tb:1'], 8);
		expect(tries).toEqual([
			expect.objectContaining({
				requestId: 'req-1',
				title: 'Some Release',
				status: 'failed',
			}),
		]);
		expect(prisma.contentRequestAttempt.findMany).toHaveBeenCalledWith({
			where: { fulfillerId: { in: ['tb:1'] } },
			orderBy: { createdAt: 'desc' },
			take: 8,
		});
	});

	it('asks nothing for nobody', async () => {
		expect(await service.listAttemptsBy([], 8)).toEqual([]);
		expect(await service.countSendingBy([])).toBe(0);
		expect(prisma.contentRequestAttempt.findMany).not.toHaveBeenCalled();
	});

	it('takes asks older than the cutoff off the board', async () => {
		prisma.$executeRaw.mockResolvedValue(1629);
		const before = new Date('2026-09-05T00:00:00Z');
		expect(await service.expireStale(before)).toBe(1629);
		expect(prisma.$executeRaw).toHaveBeenCalledWith(
			expect.any(Array),
			expect.any(Date),
			before
		);
	});

	// Asking again is the asker saying they still want it.
	it('puts an expired ask back on the board when it is asked again', async () => {
		prisma.contentRequest.upsert.mockResolvedValue(row({ status: 'expired' }));
		prisma.contentRequest.updateMany.mockResolvedValue({ count: 1 });
		prisma.contentRequest.findUnique.mockResolvedValue(row({ status: 'open' }));
		const result = await service.createRequest(input);
		expect(prisma.contentRequest.updateMany).toHaveBeenCalledWith({
			where: { id: 'req-1', status: 'expired' },
			data: { status: 'open', fulfillerId: null, error: null },
		});
		expect(result.status).toBe('open');
	});
});
