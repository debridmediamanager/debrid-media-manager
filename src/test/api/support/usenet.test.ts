import handler from '@/pages/api/support/usenet';
import { repository } from '@/services/repository';
import {
	supportUsenetLookup,
	usenetNextStep,
	type Nzb2rdSponsorUsage,
	type SupportJob,
} from '@/services/supportUsenet';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/rateLimit/withRateLimit', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/rateLimit/withRateLimit')>();
	return { ...actual, withIpRateLimit: (wrapped: unknown) => wrapped };
});

type Body = { found: boolean; usenet: Record<string, unknown> | null; nextStep: string };
const DISCORD = '136543011268984833';
const sponsor = (isSponsor: boolean) => ({
	isSponsor,
	sources: isSponsor ? ['patreon' as const] : [],
	shortId: 'ZP1M',
	githubUsername: 'someone',
	keyVersion: 1,
});
const job = (over: Partial<SupportJob>): SupportJob => ({
	name: 'Some.Film.2024.1080p.nzb',
	status: 'completed',
	tier: 'sponsor',
	message: null,
	error: null,
	sizeBytes: 10e9,
	createdAt: '2026-11-30T10:00:00Z',
	startedAt: '2026-11-30T10:00:00Z',
	completedAt: '2026-11-30T11:00:00Z',
	...over,
});
const usage = (over: Partial<Nzb2rdSponsorUsage> = {}): Nzb2rdSponsorUsage => ({
	sponsor: 'ZP1M',
	days: 14,
	limits: { normalBytes: 300e9, sponsorBytes: 2e12, windowHours: 24 },
	sponsorTierJobs: 3,
	accounts: [],
	...over,
});

const call = async (query: Record<string, string>, authorization: string | null = 'Bearer k3y') => {
	const res = createMockResponse();
	await handler(
		createMockRequest({
			method: 'GET',
			query,
			headers: authorization ? { authorization } : {},
		}),
		res
	);
	return res;
};

describe('/api/support/usenet', () => {
	const original = process.env.SUPPORT_USENET_LOOKUP_KEY;
	const fetchSpy = vi.spyOn(globalThis, 'fetch');
	beforeEach(() => {
		vi.clearAllMocks();
		process.env.SUPPORT_USENET_LOOKUP_KEY = 'k3y';
	});
	afterEach(() => {
		if (original === undefined) delete process.env.SUPPORT_USENET_LOOKUP_KEY;
		else process.env.SUPPORT_USENET_LOOKUP_KEY = original;
	});

	it('answers like a missing route without the key, with a wrong one, or when unset', async () => {
		for (const auth of [null, 'Bearer nope', 'Bearer k3y4']) {
			const res = await call({ discord: DISCORD }, auth);
			expect(res._getStatusCode()).toBe(404);
		}
		delete process.env.SUPPORT_USENET_LOOKUP_KEY;
		expect((await call({ discord: DISCORD }))._getStatusCode()).toBe(404);
		expect(repository.getSponsorByDiscordUserId).not.toHaveBeenCalled();
	});

	it('refuses anything but a Discord id before any lookup', async () => {
		const res = await call({ discord: '12; DROP' });
		expect(res._getStatusCode()).toBe(400);
		expect(repository.getSponsorByDiscordUserId).not.toHaveBeenCalled();
	});

	it('the thread case: a live sponsor none of whose grabs arrived as a sponsor', async () => {
		// Discord 1576816234656436270: Radarr's API Key carried only the RD token.
		vi.mocked(repository.getSponsorByDiscordUserId).mockResolvedValue(sponsor(true));
		fetchSpy.mockResolvedValueOnce(
			new Response(JSON.stringify(usage({ sponsorTierJobs: 0 })), { status: 200 })
		);
		const res = await call({ discord: DISCORD });
		expect(repository.getSponsorByDiscordUserId).toHaveBeenCalledWith(DISCORD);
		expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/support\/sponsor\/ZP1M$/);
		expect(res._getStatusCode()).toBe(200);
		expect(res._getHeaders()['Cache-Control']).toBe('no-store');
		const body = res._getData() as Body;
		expect(body.found).toBe(true);
		expect(body.usenet?.sponsorTierJobs).toBe(0);
		expect(body.usenet).not.toHaveProperty('sponsor');
		expect(body.nextStep).toMatch(/normal tier/);
		expect(body.nextStep).toMatch(/<Real-Debrid token>,<DMM API key>/);
		expect(JSON.stringify(body)).not.toMatch(/ZP1M|someone/);
	});

	it('a Discord account with no sponsorship gets the honest answer and no nzb2rd call', async () => {
		vi.mocked(repository.getSponsorByDiscordUserId).mockResolvedValue(null);
		const res = await call({ discord: DISCORD });
		expect(res._getData() as Body).toEqual({
			found: false,
			nextStep: expect.stringMatching(/transfers/),
		});
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('a database failure is a 500, not a verdict', async () => {
		vi.mocked(repository.getSponsorByDiscordUserId).mockRejectedValue(new Error('db down'));
		expect((await call({ discord: DISCORD }))._getStatusCode()).toBe(500);
	});

	it('nzb2rd not answering leaves usenet null', async () => {
		vi.mocked(repository.getSponsorByDiscordUserId).mockResolvedValue(sponsor(true));
		fetchSpy.mockRejectedValueOnce(new Error('ECONNREFUSED'));
		const body = (await call({ discord: DISCORD }))._getData() as Body;
		expect(body.usenet).toBeNull();
		expect(body.nextStep).toMatch(/did not answer/);
	});
});

describe('usenetNextStep', () => {
	it('a lapsed sponsorship is the normal allowance', () => {
		expect(usenetNextStep(false, usage())).toMatch(/not active.*300 GB/);
	});

	it('names held jobs with the reading and when the next starts', () => {
		const step = usenetNextStep(
			true,
			usage({
				accounts: [
					{
						label: 'account 1',
						normalUsedBytes: 350e9,
						allUsedBytes: 450e9,
						normalFreesAt: '2026-12-05T14:00:00.000Z',
						sponsorFreesAt: null,
						waiting: 2,
						heldByAllowance: 2,
						jobs: [job({ tier: 'normal', status: 'pending' })],
					},
				],
			})
		);
		expect(step).toMatch(
			/2 job\(s\) on account 1 wait for the daily allowance \(350 GB of 300 GB normal/
		);
		expect(step).toMatch(/around 2026-12-05T14:00:00.000Z/);
		expect(step).toMatch(/1 recent job\(s\) on account 1 ran in the normal tier/);
	});

	it('says nothing is held when every grab ran as a sponsor and none waits', () => {
		const step = usenetNextStep(
			true,
			usage({
				accounts: [
					{
						label: 'account 1',
						normalUsedBytes: 0,
						allUsedBytes: 10e9,
						normalFreesAt: null,
						sponsorFreesAt: null,
						waiting: 0,
						heldByAllowance: 0,
						jobs: [job({})],
					},
				],
			})
		);
		expect(step).toMatch(/Nothing is held/);
	});
});

describe('supportUsenetLookup', () => {
	it('drops the Sponsorship ID from what the bot gets', async () => {
		const out = await supportUsenetLookup(sponsor(true), async () => usage());
		expect(out).toMatchObject({ found: true, sponsorshipLive: true });
		expect(JSON.stringify(out)).not.toContain('ZP1M');
	});
});
