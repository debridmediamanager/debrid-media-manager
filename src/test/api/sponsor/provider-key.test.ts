import handler from '@/pages/api/sponsor/provider-key';
import { repository } from '@/services/repository';
import { ProviderProbeError } from '@/services/torznab/providerCache';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { activeSponsor, sponsorshipLapsed } from '@/test/utils/sponsor';
import { format } from 'util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');

const { validateMock } = vi.hoisted(() => ({ validateMock: vi.fn() }));
vi.mock('@/services/torznab/providerCache', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/torznab/providerCache')>();
	return { ...actual, validateProviderKey: (...args: unknown[]) => validateMock(...args) };
});

vi.mock('@/services/rateLimit/withRateLimit', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/rateLimit/withRateLimit')>();
	return { ...actual, withIpRateLimit: (wrapped: unknown) => wrapped };
});

const SHORT_ID = 'ZP1M';
const TB_KEY = 'tb-' + 'k'.repeat(30);

/** Mints the token *and* seeds the live row it names — the gate needs both. */
function token() {
	return activeSponsor({ shortId: SHORT_ID });
}

/** `_getData` is whatever was handed to `json` or `send`. */
function json(res: ReturnType<typeof createMockResponse>): any {
	return res._getData() as any;
}

async function call(method: string, body?: unknown, { authed = true }: { authed?: boolean } = {}) {
	const req = createMockRequest({
		method,
		body,
		headers: authed ? { 'x-dmm-sponsor': token() } : {},
	});
	const res = createMockResponse();
	await handler(req as never, res as never);
	return res;
}

beforeEach(() => {
	process.env.DMM_SPONSOR_SECRET = 'test-sponsor-secret';
	vi.clearAllMocks();
	validateMock.mockResolvedValue(undefined);
	vi.mocked(repository.listSponsorProviderKeys).mockResolvedValue([]);
	vi.mocked(repository.setSponsorProviderKey).mockResolvedValue(undefined);
	vi.mocked(repository.removeSponsorProviderKey).mockResolvedValue(true);
	// clearAllMocks keeps implementations, so a key one test resolves would
	// otherwise stay resolvable in the next.
	vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValue(null);
	vi.mocked(repository.getResellerAccess).mockResolvedValue(null);
	activeSponsor({ shortId: SHORT_ID });
});

afterEach(() => {
	delete process.env.DMM_SPONSOR_SECRET;
});

describe('/api/sponsor/provider-key', () => {
	// The badge in localStorage is forgeable; the signature on the token is not.
	// Anything that stores a credential has to go through the signed one.
	it('refuses a caller with no sponsor token', async () => {
		const res = await call('GET', undefined, { authed: false });

		expect(res._getStatusCode()).toBe(401);
		expect(repository.listSponsorProviderKeys).not.toHaveBeenCalled();
	});

	it('lets a reseller member link their own provider key while their membership is active', async () => {
		const membershipKey = `dmr_${'a'.repeat(64)}`;
		const shortId = 'rm0123456789abcd';
		const access = vi.mocked(repository.getResellerAccess);
		access.mockResolvedValueOnce({ shortId, isSponsor: true });
		access.mockResolvedValueOnce({ shortId, isSponsor: false });
		const req = createMockRequest({
			method: 'POST',
			body: { service: 'tb', apiKey: TB_KEY },
			headers: { authorization: `Bearer ${membershipKey}` },
		});

		const linked = createMockResponse();
		await handler(req as never, linked as never);
		expect(linked._getStatusCode()).toBe(200);
		expect(access).toHaveBeenCalledWith({ dmmApiKey: membershipKey });
		expect(repository.setSponsorProviderKey).toHaveBeenCalledWith(shortId, 'tb', TB_KEY);

		const revoked = createMockResponse();
		await handler(req as never, revoked as never);
		expect(revoked._getStatusCode()).toBe(401);
		expect(repository.setSponsorProviderKey).toHaveBeenCalledTimes(1);
	});

	it('lists what this sponsor has linked, masked', async () => {
		vi.mocked(repository.listSponsorProviderKeys).mockResolvedValue([
			{ service: 'tb', hint: 'tb-k••••••••kkkk', updatedAt: new Date('2026-09-09') },
		]);

		const res = await call('GET');

		expect(res._getStatusCode()).toBe(200);
		const data = json(res);
		expect(data.linked).toEqual([
			{
				service: 'tb',
				label: 'TorBox',
				hint: 'tb-k••••••••kkkk',
				updatedAt: '2026-09-09T00:00:00.000Z',
			},
		]);
	});

	// The raw key is what a probe sends to the provider and nothing else. A
	// response that echoed it would put it in a browser's network log.
	it('never returns the stored key itself', async () => {
		const res = await call('POST', { service: 'tb', apiKey: TB_KEY });

		expect(JSON.stringify(json(res))).not.toContain(TB_KEY);
	});

	it('stores a key the provider accepts', async () => {
		const res = await call('POST', { service: 'tb', apiKey: TB_KEY });

		expect(res._getStatusCode()).toBe(200);
		expect(validateMock).toHaveBeenCalledWith('tb', TB_KEY);
		expect(repository.setSponsorProviderKey).toHaveBeenCalledWith(SHORT_ID, 'tb', TB_KEY);
	});

	// Checked before it is stored: a key that only fails at search time turns
	// into an empty feed, which reads as "no releases" rather than as a typo.
	it('refuses to store a key the provider rejects, and says why', async () => {
		validateMock.mockRejectedValue(new ProviderProbeError('tb', 'TorBox rejected that key'));

		const res = await call('POST', { service: 'tb', apiKey: 'wrong' });

		expect(res._getStatusCode()).toBe(400);
		expect(json(res).error).toBe('TorBox rejected that key');
		expect(repository.setSponsorProviderKey).not.toHaveBeenCalled();
	});

	// Real-Debrid and AllDebrid availability comes from DMM's own tables, so
	// there is nothing to link and the form must not pretend otherwise.
	it.each(['rd', 'ad', 'dl', 'nonsense'])('rejects %s as a linkable service', async (service) => {
		const res = await call('POST', { service, apiKey: TB_KEY });

		expect(res._getStatusCode()).toBe(400);
		expect(repository.setSponsorProviderKey).not.toHaveBeenCalled();
	});

	it('rejects an empty key without asking the provider', async () => {
		const res = await call('POST', { service: 'pm', apiKey: '   ' });

		expect(res._getStatusCode()).toBe(400);
		expect(validateMock).not.toHaveBeenCalled();
	});

	it('unlinks a service and answers with what is left', async () => {
		const res = await call('DELETE', { service: 'oc' });

		expect(res._getStatusCode()).toBe(200);
		expect(repository.removeSponsorProviderKey).toHaveBeenCalledWith(SHORT_ID, 'oc');
		expect(json(res).linked).toEqual([]);
	});

	it('turns away a method it does not implement', async () => {
		const res = await call('PUT', { service: 'tb', apiKey: TB_KEY });

		expect(res._getStatusCode()).toBe(405);
	});

	// The regression. A token minted while the pledge was live stays signed and
	// unexpired for up to SPONSOR_TOKEN_TTL_SECONDS after gatekeeper's sync zeroes
	// the row, so checking only the signature let a lapsed sponsor keep storing
	// provider credentials for a week after they stopped paying.
	it('refuses a caller whose sponsorship has lapsed since the token was minted', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { service: 'tb', apiKey: TB_KEY },
			headers: { 'x-dmm-sponsor': token() },
		});
		sponsorshipLapsed(SHORT_ID);

		const res = createMockResponse();
		await handler(req as never, res as never);

		expect(res._getStatusCode()).toBe(401);
		expect(json(res)).toEqual({ error: 'Sponsorship is no longer active' });
		expect(repository.setSponsorProviderKey).not.toHaveBeenCalled();
		expect(validateMock).not.toHaveBeenCalled();
	});

	// A lookup we could not perform is not a sponsorship that ended: telling an
	// active sponsor their pledge lapsed sends them back to gatekeeper for a key
	// that is already fine.
	it('answers 503 when the sponsorship cannot be read', async () => {
		const req = createMockRequest({
			method: 'GET',
			headers: { 'x-dmm-sponsor': token() },
		});
		vi.mocked(repository.getSponsorByShortId).mockRejectedValue(new Error('db down'));

		const res = createMockResponse();
		await handler(req as never, res as never);

		expect(res._getStatusCode()).toBe(503);
		expect(repository.listSponsorProviderKeys).not.toHaveBeenCalled();
	});

	// Tools that can send one secret per request (an Infuse search endpoint, an
	// MCP proxy) link the provider key with the DMM API key alone, the same key
	// the Torznab and Sponsor API endpoints take.
	describe('with a sponsor DMM API key instead of a sponsor token', () => {
		const DMM_KEY = 'a1'.repeat(32);
		const lookup = (isSponsor: boolean) => ({
			isSponsor,
			sources: ['github'] as ('github' | 'patreon')[],
			shortId: SHORT_ID,
			githubUsername: 'someone',
			keyVersion: 1,
		});

		async function keyed(
			method: string,
			headers: Record<string, string>,
			body?: unknown,
			query?: Record<string, string>
		) {
			const req = createMockRequest({ method, body, headers, query });
			const res = createMockResponse();
			await handler(req as never, res as never);
			return res;
		}

		it('links a provider key with the DMM key as a Bearer token', async () => {
			vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValue(lookup(true));

			const res = await keyed(
				'POST',
				{ authorization: `Bearer ${DMM_KEY}` },
				{ service: 'tb', apiKey: TB_KEY }
			);

			expect(res._getStatusCode()).toBe(200);
			expect(repository.getSponsorByDmmApiKey).toHaveBeenCalledWith(DMM_KEY);
			expect(validateMock).toHaveBeenCalledWith('tb', TB_KEY);
			expect(repository.setSponsorProviderKey).toHaveBeenCalledWith(SHORT_ID, 'tb', TB_KEY);
			expect(JSON.stringify(json(res))).not.toContain(TB_KEY);
			expect(JSON.stringify(json(res))).not.toContain(DMM_KEY);
		});

		it('lists and unlinks with the DMM key in x-api-key', async () => {
			vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValue(lookup(true));

			const listed = await keyed('GET', { 'x-api-key': DMM_KEY });
			expect(listed._getStatusCode()).toBe(200);
			expect(json(listed).linked).toEqual([]);
			expect(repository.listSponsorProviderKeys).toHaveBeenCalledWith(SHORT_ID);

			const removed = await keyed('DELETE', { 'x-api-key': DMM_KEY }, { service: 'pm' });
			expect(removed._getStatusCode()).toBe(200);
			expect(repository.removeSponsorProviderKey).toHaveBeenCalledWith(SHORT_ID, 'pm');
		});

		it('refuses a key whose sponsorship has lapsed', async () => {
			vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValue(lookup(false));

			const res = await keyed(
				'POST',
				{ authorization: `Bearer ${DMM_KEY}` },
				{ service: 'tb', apiKey: TB_KEY }
			);

			expect(res._getStatusCode()).toBe(401);
			expect(json(res)).toEqual({ error: 'Sponsorship is no longer active' });
			expect(validateMock).not.toHaveBeenCalled();
			expect(repository.setSponsorProviderKey).not.toHaveBeenCalled();
		});

		it('answers 401 for a key no sponsorship has, without echoing it', async () => {
			const res = await keyed('GET', { 'x-api-key': DMM_KEY });

			expect(res._getStatusCode()).toBe(401);
			expect(json(res)).toEqual({ error: 'Invalid API key' });
			expect(repository.listSponsorProviderKeys).not.toHaveBeenCalled();
		});

		it('answers 503 when the key cannot be looked up', async () => {
			vi.mocked(repository.getSponsorByDmmApiKey).mockRejectedValue(new Error('db down'));

			const res = await keyed('GET', { authorization: `Bearer ${DMM_KEY}` });

			expect(res._getStatusCode()).toBe(503);
			expect(repository.listSponsorProviderKeys).not.toHaveBeenCalled();
		});

		// A key in the URL is in every access log before the handler runs, so the
		// query string is never read as a credential here.
		it('does not take the DMM key from the query string', async () => {
			vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValue(lookup(true));

			const res = await keyed('GET', {}, undefined, { apikey: DMM_KEY });

			expect(res._getStatusCode()).toBe(401);
			expect(json(res)).toEqual({ error: 'Sponsors only' });
			expect(repository.getSponsorByDmmApiKey).not.toHaveBeenCalled();
		});

		// The web page sends only the signed token; a request carrying both is
		// answered by the token, exactly as before.
		it('lets the sponsor token decide when both are sent', async () => {
			vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValue(lookup(true));
			const signed = token();
			sponsorshipLapsed(SHORT_ID);

			const res = await keyed('GET', { 'x-dmm-sponsor': signed, 'x-api-key': DMM_KEY });

			expect(res._getStatusCode()).toBe(401);
			expect(repository.getSponsorByDmmApiKey).not.toHaveBeenCalled();
		});

		it('sends a reseller key in x-api-key down the reseller path', async () => {
			const membershipKey = `dmr_${'b'.repeat(64)}`;
			vi.mocked(repository.getResellerAccess).mockResolvedValue({
				shortId: 'rm0123456789abcd',
				isSponsor: true,
			});

			const res = await keyed('GET', { 'x-api-key': membershipKey });

			expect(res._getStatusCode()).toBe(200);
			expect(repository.getResellerAccess).toHaveBeenCalledWith({ dmmApiKey: membershipKey });
			expect(repository.getSponsorByDmmApiKey).not.toHaveBeenCalled();
			expect(repository.listSponsorProviderKeys).toHaveBeenCalledWith('rm0123456789abcd');
		});

		it('lets the sponsor token decide over a reseller key in x-api-key', async () => {
			vi.mocked(repository.getResellerAccess).mockResolvedValue({
				shortId: 'rm0123456789abcd',
				isSponsor: true,
			});

			const res = await keyed('GET', {
				'x-dmm-sponsor': token(),
				'x-api-key': `dmr_${'b'.repeat(64)}`,
			});

			expect(res._getStatusCode()).toBe(200);
			expect(repository.getResellerAccess).not.toHaveBeenCalled();
			expect(repository.listSponsorProviderKeys).toHaveBeenCalledWith(SHORT_ID);
		});

		it('writes neither key to the console', async () => {
			const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
				vi.spyOn(console, m).mockImplementation(() => {})
			);
			try {
				vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValueOnce(lookup(true));
				await keyed('POST', { 'x-api-key': DMM_KEY }, { service: 'tb', apiKey: TB_KEY });
				vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValueOnce(lookup(false));
				await keyed('POST', { 'x-api-key': DMM_KEY }, { service: 'tb', apiKey: TB_KEY });
				await keyed('POST', { 'x-api-key': DMM_KEY }, { service: 'tb', apiKey: TB_KEY });
				vi.mocked(repository.getSponsorByDmmApiKey).mockResolvedValueOnce(lookup(true));
				validateMock.mockRejectedValueOnce(
					new ProviderProbeError('tb', 'TorBox rejected that key')
				);
				await keyed('POST', { 'x-api-key': DMM_KEY }, { service: 'tb', apiKey: TB_KEY });
				vi.mocked(repository.getSponsorByDmmApiKey).mockRejectedValueOnce(
					new Error('db down')
				);
				await keyed('POST', { 'x-api-key': DMM_KEY }, { service: 'tb', apiKey: TB_KEY });

				// format() prints an Error's message and stack, which JSON.stringify drops.
				const printed = spies
					.flatMap((spy) => spy.mock.calls)
					.map((args) => format(...args))
					.join('\n');
				expect(printed).not.toContain(DMM_KEY);
				expect(printed).not.toContain(TB_KEY);
			} finally {
				spies.forEach((spy) => spy.mockRestore());
			}
		});
	});
});
