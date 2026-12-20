import { DebridLinkError } from '@/services/debridLink';
import { repository } from '@/services/repository';
import invalidGrant from '@/test/fixtures/debridlink/oauth-refresh-invalid-grant-2026-12-21.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIBLING_RENEWAL_WAIT_MS, withDebridLinkCastToken } from './debridLinkCastToken';

vi.mock('@/services/repository');
const db = vi.mocked(repository);
const profile = { apiKey: 'expired', refreshToken: 'refresh' };
const response = (body: unknown) =>
	new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const fetchMock = vi.fn();

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('fetch', fetchMock);
	db.getDebridLinkCastProfile = vi.fn().mockResolvedValue(profile);
	db.saveDebridLinkCastProfile = vi.fn().mockResolvedValue({});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const expired = () => new DebridLinkError('Expired', 'badToken');
const operation = () =>
	vi.fn(async (token: string) => {
		if (token === 'expired') throw expired();
		return `playable:${token}`;
	});

describe('Cast credential renewal', () => {
	it('coalesces simultaneous expired plays and preserves a refresh token omitted by OAuth', async () => {
		fetchMock.mockResolvedValue(response({ access_token: 'fresh', expires_in: 86400 }));
		const [first, second] = await Promise.all([
			withDebridLinkCastToken('viewer', profile, operation()),
			withDebridLinkCastToken('viewer', profile, operation()),
		]);
		expect([first, second]).toEqual(['playable:fresh', 'playable:fresh']);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(db.saveDebridLinkCastProfile).toHaveBeenCalledTimes(1);
		expect(db.saveDebridLinkCastProfile.mock.calls[0].at(-1)).toBe('refresh');
	});

	it('reuses a token already renewed by another worker rather than spending a stale refresh token', async () => {
		db.getDebridLinkCastProfile = vi.fn().mockResolvedValue({ ...profile, apiKey: 'newer' });
		expect(await withDebridLinkCastToken('viewer', profile, operation())).toBe(
			'playable:newer'
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('does not retry unrelated refusals or a pasted API key', async () => {
		const quota = new DebridLinkError('Quota', 'maxTorrent');
		await expect(
			withDebridLinkCastToken('viewer', profile, vi.fn().mockRejectedValue(quota))
		).rejects.toBe(quota);
		await expect(
			withDebridLinkCastToken('viewer', { apiKey: 'expired' }, operation())
		).rejects.toMatchObject({ code: 'badToken' });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('stops after one refresh even when the replacement access token is rejected', async () => {
		fetchMock.mockResolvedValue(response({ access_token: 'fresh' }));
		const rejected = vi.fn().mockRejectedValue(expired());
		await expect(withDebridLinkCastToken('viewer', profile, rejected)).rejects.toMatchObject({
			code: 'badToken',
		});
		expect(rejected).toHaveBeenCalledTimes(2);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe('a refresh token Debrid-Link refuses', () => {
	/** Debrid-Link's recorded answer to a refresh token it no longer accepts. */
	const refused = () =>
		new Response(JSON.stringify(invalidGrant.body), {
			status: invalidGrant.status,
			headers: { 'Content-Type': invalidGrant.contentType },
		});

	it('reads as a refused key once no other worker renewed it', async () => {
		vi.useFakeTimers();
		fetchMock.mockImplementation(async () => refused());
		const pending = withDebridLinkCastToken('viewer', profile, operation());
		const outcome = expect(pending).rejects.toMatchObject({ code: 'badToken' });
		await vi.advanceTimersByTimeAsync(SIBLING_RENEWAL_WAIT_MS);
		await outcome;
		expect(db.saveDebridLinkCastProfile).not.toHaveBeenCalled();
	});

	// DMM runs several replicas. One that renewed a moment ago may have spent
	// the refresh token this one then sends.
	it('plays with the token another replica saved before the refusal', async () => {
		db.getDebridLinkCastProfile = vi
			.fn()
			.mockResolvedValueOnce(profile)
			.mockResolvedValue({ apiKey: 'sibling', refreshToken: 'sibling-refresh' });
		fetchMock.mockImplementation(async () => refused());

		expect(await withDebridLinkCastToken('viewer', profile, operation())).toBe(
			'playable:sibling'
		);
		expect(db.saveDebridLinkCastProfile).not.toHaveBeenCalled();
	});

	it('plays with the token another replica saves just after the refusal', async () => {
		vi.useFakeTimers();
		db.getDebridLinkCastProfile = vi
			.fn()
			.mockResolvedValueOnce(profile)
			.mockResolvedValueOnce(profile)
			.mockResolvedValue({ apiKey: 'sibling', refreshToken: 'sibling-refresh' });
		fetchMock.mockImplementation(async () => refused());

		const pending = withDebridLinkCastToken('viewer', profile, operation());
		await vi.advanceTimersByTimeAsync(SIBLING_RENEWAL_WAIT_MS);

		expect(await pending).toBe('playable:sibling');
	});

	it('answers a renewal that never reached Debrid-Link as a plain failure, not a refused key', async () => {
		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		const failure = await withDebridLinkCastToken('viewer', profile, operation()).catch(
			(error) => error
		);
		expect(failure).not.toBeInstanceOf(DebridLinkError);
	});

	it('reads a stored profile that lost its refresh token as a refused key', async () => {
		db.getDebridLinkCastProfile = vi.fn().mockResolvedValue({ apiKey: 'expired' });
		await expect(withDebridLinkCastToken('viewer', profile, operation())).rejects.toMatchObject(
			{ code: 'badToken' }
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
