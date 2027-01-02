import { createPublicKey, generateKeyPairSync, webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auto = vi.fn();
vi.mock('@geektr/acme-dns01', () => ({
	Client: vi.fn(function () {
		return { auto, api: { http: {} } };
	}),
	directory: { zerossl: { production: 'https://acme.zerossl.com/v2/DV90' } },
	// The package's own default, which aborts any single request after 30 s.
	settings: { timeout: 30_000, retryMaxAttempts: 5, retryDefaultDelay: 5 },
	crypto: {
		createPrivateEcdsaKey: vi.fn(async () => Buffer.from('KEY')),
		createCsr: vi.fn(async () => [Buffer.from('KEY'), Buffer.from('CSR')]),
		readCertificateInfo: vi.fn(() => ({ notAfter: new Date('2027-01-17T23:59:59Z') })),
	},
}));
vi.mock('@/utils/rexDirectDns', () => ({
	createRexDirectTxt: vi.fn(async () => 'rec1'),
	deleteRexDirectRecord: vi.fn(async () => undefined),
}));

// What answers the authoritative lookup, per attempt.
let answers: string[][][] = [];
const setServers = vi.fn();
vi.mock('dns', () => {
	const dns = {
		Resolver: vi.fn(function () {
			return {
				setServers,
				resolveTxt: (
					_name: string,
					callback: (error: Error | null, records: string[][]) => void
				) => {
					const next = answers.shift();
					next ? callback(null, next) : callback(new Error('ENOTFOUND'), []);
				},
			};
		}),
		promises: {
			resolveNs: vi.fn(async () => ['chan.ns.cloudflare.com']),
			resolve4: vi.fn(async () => ['173.245.58.82']),
		},
	};
	return { ...dns, default: dns };
});

describe('issueRexDirectCert', () => {
	beforeEach(() => {
		vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1000 });
		const { privateKey } = generateKeyPairSync('ec', {
			namedCurve: 'prime256v1',
			privateKeyEncoding: { format: 'pem', type: 'sec1' },
			publicKeyEncoding: { format: 'pem', type: 'spki' },
		});
		process.env.REXDIRECT_ACME_ACCOUNT_KEY_B64 = Buffer.from(privateKey).toString('base64');
		process.env.REXDIRECT_ACME_EAB_KID = 'kid';
		process.env.REXDIRECT_ACME_EAB_HMAC = 'hmac';
		process.env.REXDIRECT_ACME_EMAIL = 'ops@example.com';
		auto.mockImplementation(async (options: any) => {
			await options.challengeCreateFn(
				{ identifier: { value: 'h1.rex-direct.debridmediamanager.com' } },
				{},
				'KA'
			);
			return 'CHAIN';
		});
	});

	// 2026-10-19: the recursive check asked the system resolver the moment the
	// TXT was created and failed; a recursive miss can also be cached for 30 min.
	it("skips the recursive resolver check and waits for the zone's own nameservers", async () => {
		answers = [[], [], [['KA']]];
		const { issueRexDirectCert } = await import('@/utils/rexDirectAcme');
		const issued = await issueRexDirectCert('h1.rex-direct.debridmediamanager.com');
		expect(auto.mock.calls[0][0]).toMatchObject({
			skipChallengeVerification: true,
		});
		expect(setServers).toHaveBeenCalledWith(['173.245.58.82']);
		expect(answers).toEqual([]);
		expect(issued).toMatchObject({ certificate: 'CHAIN', privateKey: 'KEY' });
	});

	// 2026-10-19: a real 32-hex name is 66 characters, over a CommonName's 64, and
	// ZeroSSL refused the order at finalize ("The CSR and order identifiers differ").
	// The wildcard covers the server's LAN name, `lan.<hash>.rex-direct…`.
	it('orders the name and its wildcard, in the SAN only when longer than 64 characters', async () => {
		answers = [[['KA']]];
		// Load after this test's environment and hoisted factory state are initialized.
		const acme = await import('@geektr/acme-dns01');
		const { issueRexDirectCert } = await import('@/utils/rexDirectAcme');
		const long = `${'a'.repeat(32)}.rex-direct.debridmediamanager.com`;
		await issueRexDirectCert(long);
		expect(vi.mocked(acme.crypto.createCsr).mock.calls.at(-1)?.[0]).toEqual({
			altNames: [long, `*.${long}`],
		});
	});

	// A name and its wildcard are two authorizations for the same identifier, so
	// both challenge TXT records sit at one `_acme-challenge` name, validated at once.
	it('removes each challenge record by its own id when the wildcard shares the name', async () => {
		const dnsRecords = await import('@/utils/rexDirectDns');
		vi.mocked(dnsRecords.createRexDirectTxt)
			.mockResolvedValueOnce('recName')
			.mockResolvedValueOnce('recWildcard');
		vi.mocked(dnsRecords.deleteRexDirectRecord).mockClear();
		answers = [
			[['KA1'], ['KA2']],
			[['KA1'], ['KA2']],
		];
		auto.mockImplementation(async (options: any) => {
			const name = { identifier: { value: 'h1.rex-direct.debridmediamanager.com' } };
			const wildcard = { ...name, wildcard: true };
			await options.challengeCreateFn(name, {}, 'KA1');
			await options.challengeCreateFn(wildcard, {}, 'KA2');
			await options.challengeRemoveFn(name, {}, 'KA1');
			await options.challengeRemoveFn(wildcard, {}, 'KA2');
			return 'CHAIN';
		});
		const { issueRexDirectCert } = await import('@/utils/rexDirectAcme');
		await issueRexDirectCert('h1.rex-direct.debridmediamanager.com');
		expect(vi.mocked(dnsRecords.deleteRexDirectRecord).mock.calls).toEqual([
			['recName'],
			['recWildcard'],
		]);
	});

	it('preserves a traditional PEM account key identity in the Web Crypto client', async () => {
		answers = [[['KA']]];
		// Load after this test's generated account and factory state are initialized.
		const acme = await import('@geektr/acme-dns01');
		const { issueRexDirectCert } = await import('@/utils/rexDirectAcme');
		await issueRexDirectCert('h1.rex-direct.debridmediamanager.com');
		const passed = vi.mocked(acme.Client).mock.calls.at(-1)![0].accountKey;
		const der = Buffer.from(
			passed
				.toString()
				.replace(/-----[^-]+-----/g, '')
				.replace(/\s/g, ''),
			'base64'
		);
		await expect(
			webcrypto.subtle.importKey(
				'pkcs8',
				Uint8Array.from(der).buffer,
				{ name: 'ECDSA', namedCurve: 'P-256' },
				false,
				['sign']
			)
		).resolves.toBeDefined();
		const configured = Buffer.from(process.env.REXDIRECT_ACME_ACCOUNT_KEY_B64!, 'base64');
		expect(createPublicKey(passed).export({ format: 'der', type: 'spki' })).toEqual(
			createPublicKey(configured).export({ format: 'der', type: 'spki' })
		);
	});

	// acme-client sent through axios with no timeout. Its replacement aborts a ZeroSSL
	// request after 30 s and does not retry an abort, failing the whole ~400 s issuance.
	it('gives a single ACME request as long as acme-client did', async () => {
		const acme = await import('@geektr/acme-dns01');
		await import('@/utils/rexDirectAcme');
		expect(acme.settings.timeout).toBeGreaterThanOrEqual(120_000);
	});
});
