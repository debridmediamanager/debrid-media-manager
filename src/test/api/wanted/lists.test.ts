import handler from '@/pages/api/wanted/lists';
import { checkRateLimitFor } from '@/services/rateLimit/withRateLimit';
import { repository } from '@/services/repository';
import { SimklError } from '@/services/simkl';
import { adoptSimklTokens, endListSession } from '@/services/simklSession';
import {
	ListUnreadable,
	SIMKL_SIGN_IN_FIRST,
	SimklAccountRefused,
	SimklSignInNeeded,
	syncWantedList,
} from '@/services/wantedLists';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { activeSponsor } from '@/test/utils/sponsor';
import { SPONSOR_HEADER } from '@/utils/requireSponsor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/rateLimit/withRateLimit', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/rateLimit/withRateLimit')>()),
	checkRateLimitFor: vi.fn(),
}));
// Reads Trakt, MDBList, TMDB and Simkl; `wantedLists.test.ts` drives the real one from recorded pages.
vi.mock('@/services/wantedLists', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/wantedLists')>()),
	syncWantedList: vi.fn(),
}));

vi.mock('@/services/simklSession', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/simklSession')>()),
	adoptSimklTokens: vi.fn(),
	endListSession: vi.fn(),
}));

const mockRepository = vi.mocked(repository);

const stored = {
	id: 'list-1',
	shortId: 'ZP1M',
	url: 'https://trakt.tv/users/giladg/lists/latest-4k-releases',
	name: "giladg's latest-4k-releases",
	seen: [] as string[],
	added: 0,
	createdAt: new Date('2026-10-29T10:00:00Z'),
	syncedAt: null,
	error: null,
	simklSession: null,
};

describe('/api/wanted/lists', () => {
	let token: string;
	beforeEach(() => {
		process.env.DMM_SPONSOR_SECRET = 'test-sponsor-secret';
		token = activeSponsor();
		vi.mocked(checkRateLimitFor).mockResolvedValue(true);
		mockRepository.followWantedList = vi.fn().mockResolvedValue({ row: stored, created: true });
		mockRepository.unfollowWantedList = vi.fn().mockResolvedValue(true);
		mockRepository.listWantedLists = vi.fn().mockResolvedValue([
			{
				...stored,
				name: 'Latest 4K Releases',
				seen: ['tt38504402'],
				added: 1,
				syncedAt: new Date('2026-10-29T10:00:05Z'),
			},
		]);
	});
	afterEach(() => {
		vi.clearAllMocks();
		delete process.env.DMM_SPONSOR_SECRET;
	});

	const call = (
		method: string,
		extra: { body?: unknown; query?: Record<string, string>; cookie?: string } = {}
	) =>
		createMockRequest({
			method,
			headers: {
				[SPONSOR_HEADER]: token,
				...(extra.cookie ? { cookie: extra.cookie } : {}),
			},
			...(extra.body !== undefined ? { body: extra.body } : {}),
			...(extra.query ? { query: extra.query } : {}),
		});

	const SIMKL_LIST = 'https://simkl.com/8199460/list/216324/my-list';
	const SESSION = 'a'.repeat(43);

	it('follows a Simkl list through the Simkl sign-in its cookie names', async () => {
		vi.mocked(syncWantedList).mockResolvedValue({
			name: 'My list',
			count: 1,
			added: 1,
			alreadyWanted: 0,
			overCap: 0,
			noImdbId: 0,
		});
		const res = createMockResponse();
		await handler(
			call('POST', {
				body: { url: SIMKL_LIST },
				cookie: `theme=dark; dmm_simkl_session=${SESSION}`,
			}),
			res
		);
		expect(mockRepository.followWantedList).toHaveBeenCalledWith(
			'ZP1M',
			'https://simkl.com/8199460/list/216324',
			'Simkl list 216324',
			SESSION
		);
		expect(res.status).toHaveBeenCalledWith(200);
		// The sign-in is a credential: it never goes back out in the answer.
		expect(JSON.stringify(vi.mocked(res.json).mock.calls)).not.toContain(SESSION);
	});

	it('does not keep a new Simkl list followed without a Simkl sign-in', async () => {
		// The real read refuses a Simkl list with no sign-in; see wantedLists.test.ts.
		vi.mocked(syncWantedList).mockRejectedValue(new SimklSignInNeeded(SIMKL_SIGN_IN_FIRST));
		const res = createMockResponse();
		await handler(call('POST', { body: { url: SIMKL_LIST } }), res);
		expect(mockRepository.followWantedList).toHaveBeenCalledWith(
			'ZP1M',
			'https://simkl.com/8199460/list/216324',
			'Simkl list 216324',
			null
		);
		expect(mockRepository.unfollowWantedList).toHaveBeenCalledWith('ZP1M', 'list-1');
		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith({
			error: SIMKL_SIGN_IN_FIRST,
			simklSignIn: true,
		});
	});

	const TOKENS = {
		access_token: 'AT',
		refresh_token: 'RT',
		token_type: 'Bearer',
		expires_in: 604800,
	};
	const read = { name: 'My list', count: 1, added: 1, alreadyWanted: 0, overCap: 0, noImdbId: 0 };
	const followedWith = () => vi.mocked(mockRepository.followWantedList).mock.calls[0]?.[3];

	it('follows a Simkl list with the Simkl link an app sends, and never answers with it', async () => {
		vi.mocked(adoptSimklTokens).mockResolvedValue(SESSION);
		vi.mocked(syncWantedList).mockResolvedValue(read);
		const res = createMockResponse();
		await handler(call('POST', { body: { url: SIMKL_LIST, simkl: TOKENS } }), res);
		expect(adoptSimklTokens).toHaveBeenCalledWith(TOKENS);
		expect(followedWith()).toBe(SESSION);
		expect(endListSession).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
		const said = JSON.stringify(vi.mocked(res.json).mock.calls);
		expect(said).not.toContain(SESSION);
		expect(said).not.toContain('RT');
	});

	it('ends the link an app sent for a list that is not kept', async () => {
		vi.mocked(adoptSimklTokens).mockResolvedValue(SESSION);
		vi.mocked(syncWantedList).mockRejectedValue(
			new ListUnreadable('That Simkl list is private')
		);
		const res = createMockResponse();
		await handler(call('POST', { body: { url: SIMKL_LIST, simkl: TOKENS } }), res);
		expect(endListSession).toHaveBeenCalledWith(SESSION);
		expect(res.json).toHaveBeenCalledWith({ error: 'That Simkl list is private' });
	});

	it('follows nothing with a link Simkl does not accept', async () => {
		vi.mocked(adoptSimklTokens).mockRejectedValue(
			new SimklError('user_token_required', 'no', 401)
		);
		const res = createMockResponse();
		await handler(call('POST', { body: { url: SIMKL_LIST, simkl: TOKENS } }), res);
		expect(res.status).toHaveBeenCalledWith(400);
		expect(mockRepository.followWantedList).not.toHaveBeenCalled();
	});

	it('takes no Simkl link for a list of another site', async () => {
		vi.mocked(syncWantedList).mockResolvedValue(read);
		await handler(
			call('POST', { body: { url: stored.url, simkl: TOKENS } }),
			createMockResponse()
		);
		expect(adoptSimklTokens).not.toHaveBeenCalled();
	});

	it('reads another Simkl list with the sign-in of one already followed, but not a failed one', async () => {
		vi.mocked(syncWantedList).mockResolvedValue(read);
		const other = { ...stored, url: 'https://simkl.com/8199460/list/1', simklSession: SESSION };
		mockRepository.listWantedLists = vi.fn().mockResolvedValue([other]);
		await handler(call('POST', { body: { url: SIMKL_LIST } }), createMockResponse());
		expect(followedWith()).toBe(SESSION);
		vi.mocked(mockRepository.followWantedList).mockClear();
		mockRepository.listWantedLists = vi
			.fn()
			.mockResolvedValue([{ ...other, error: 'Your Simkl sign-in on DMM has ended.' }]);
		await handler(call('POST', { body: { url: SIMKL_LIST } }), createMockResponse());
		expect(followedWith()).toBeNull();
	});

	describe('the sign-in made for followed lists', () => {
		const simklRow = (id: string, over = {}) => ({
			...stored,
			id,
			url: `https://simkl.com/8199460/list/${id}`,
			simklSession: SESSION,
			...over,
		});
		const now = (...rows: ReturnType<typeof simklRow>[]) =>
			vi.mocked(mockRepository.listWantedLists).mockResolvedValueOnce(rows as never);

		it('outlives a failed follow while another list is read with it', async () => {
			vi.mocked(adoptSimklTokens).mockResolvedValue(SESSION);
			vi.mocked(syncWantedList).mockRejectedValue(new ListUnreadable('Simkl is down'));
			now();
			now(simklRow('9'));
			const body = { url: SIMKL_LIST, simkl: TOKENS };
			await handler(call('POST', { body }), createMockResponse());
			expect(mockRepository.unfollowWantedList).toHaveBeenCalled();
			expect(endListSession).not.toHaveBeenCalled();
		});

		it('ends with the last list read with it, not before', async () => {
			now(simklRow('1'), simklRow('2'));
			now(simklRow('2'));
			await handler(call('DELETE', { query: { id: '1' } }), createMockResponse());
			expect(endListSession).not.toHaveBeenCalled();
			now(simklRow('2'));
			now();
			await handler(call('DELETE', { query: { id: '2' } }), createMockResponse());
			expect(endListSession).toHaveBeenCalledWith(SESSION);
		});

		it('ends when the list could not be stored, or moves to a newer one', async () => {
			vi.mocked(adoptSimklTokens).mockResolvedValue(SESSION);
			now();
			now();
			mockRepository.followWantedList = vi.fn().mockRejectedValue(new Error('database'));
			const res = createMockResponse();
			const body = { url: SIMKL_LIST, simkl: TOKENS };
			await handler(call('POST', { body }), res);
			expect(res.status).toHaveBeenCalledWith(500);
			expect(endListSession).toHaveBeenLastCalledWith(SESSION);

			const old = 'o'.repeat(43);
			vi.mocked(syncWantedList).mockResolvedValue(read);
			mockRepository.followWantedList = vi
				.fn()
				.mockResolvedValue({ row: simklRow('216324'), created: false });
			now(simklRow('216324', { simklSession: old }));
			now(simklRow('216324'));
			await handler(call('POST', { body }), createMockResponse());
			expect(endListSession).toHaveBeenLastCalledWith(old);
		});

		it('asks for another account when the one of another list may not read this', async () => {
			vi.mocked(syncWantedList).mockRejectedValue(new SimklAccountRefused('private'));
			now(simklRow('1'));
			const res = createMockResponse();
			await handler(call('POST', { body: { url: SIMKL_LIST } }), res);
			expect(res.json).toHaveBeenCalledWith({ error: 'private', simklSignIn: true });
			// Its own account was refused: asking again would go round in circles.
			vi.mocked(adoptSimklTokens).mockResolvedValue(SESSION);
			now(simklRow('1'));
			const again = createMockResponse();
			await handler(call('POST', { body: { url: SIMKL_LIST, simkl: TOKENS } }), again);
			expect(again.json).toHaveBeenCalledWith({ error: 'private' });
		});
	});

	it('follows a pasted list page, reads it at once and answers with what that did', async () => {
		vi.mocked(syncWantedList).mockResolvedValue({
			name: 'Latest 4K Releases',
			count: 1,
			added: 1,
			alreadyWanted: 0,
			overCap: 0,
			noImdbId: 0,
		});
		const res = createMockResponse();
		await handler(
			call('POST', {
				body: { url: 'https://app.trakt.tv/users/giladg/lists/latest-4k-releases/' },
			}),
			res
		);
		expect(mockRepository.followWantedList).toHaveBeenCalledWith(
			'ZP1M',
			'https://trakt.tv/users/giladg/lists/latest-4k-releases',
			"giladg's latest-4k-releases",
			null
		);
		expect(syncWantedList).toHaveBeenCalledWith(stored);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			name: 'Latest 4K Releases',
			count: 1,
			added: 1,
			alreadyWanted: 0,
			overCap: 0,
			noImdbId: 0,
			list: {
				id: 'list-1',
				url: 'https://trakt.tv/users/giladg/lists/latest-4k-releases',
				name: 'Latest 4K Releases',
				count: 1,
				added: 1,
				createdAt: '2026-10-29T10:00:00.000Z',
				syncedAt: '2026-10-29T10:00:05.000Z',
				error: null,
			},
		});
	});

	it('refuses a page that is not a list, naming the ones it takes', async () => {
		const res = createMockResponse();
		await handler(
			call('POST', { body: { url: 'https://www.imdb.com/list/ls055592025/' } }),
			res
		);
		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith({
			error: expect.stringContaining('mdblist.com/lists/'),
		});
		expect(mockRepository.followWantedList).not.toHaveBeenCalled();
	});

	it('does not keep following a list it could not read', async () => {
		vi.mocked(syncWantedList).mockRejectedValue(
			new ListUnreadable('Trakt has no such list or user')
		);
		const res = createMockResponse();
		await handler(
			call('POST', { body: { url: 'https://trakt.tv/users/nobody/lists/nothing' } }),
			res
		);
		expect(mockRepository.unfollowWantedList).toHaveBeenCalledWith('ZP1M', 'list-1');
		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith({ error: 'Trakt has no such list or user' });
	});

	it('keeps a list already followed when reading it again fails', async () => {
		mockRepository.followWantedList = vi
			.fn()
			.mockResolvedValue({ row: stored, created: false });
		vi.mocked(syncWantedList).mockRejectedValue(
			new ListUnreadable('Trakt could not be read (503)')
		);
		const res = createMockResponse();
		await handler(call('POST', { body: { url: stored.url } }), res);
		expect(mockRepository.unfollowWantedList).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(502);
	});

	it('unfollows by id', async () => {
		const res = createMockResponse();
		await handler(call('DELETE', { query: { id: 'list-1' } }), res);
		expect(mockRepository.unfollowWantedList).toHaveBeenCalledWith('ZP1M', 'list-1');
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('is for sponsors', async () => {
		const res = createMockResponse();
		await handler(createMockRequest({ method: 'GET' }), res);
		expect(res.status).toHaveBeenCalledWith(401);
	});
});
