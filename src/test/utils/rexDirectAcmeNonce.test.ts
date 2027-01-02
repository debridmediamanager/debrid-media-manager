// @vitest-environment node
import { issueRexDirectCert } from '@/utils/rexDirectAcme';
import * as acme from '@geektr/acme-dns01';
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import recorded from '../fixtures/rexDirect/zerossl-new-nonce-2027-01-02.json';

/**
 * The real ACME package against ZeroSSL's recorded newNonce answers. From 2027-01-01
 * 20:36 UTC HEAD got 504 and GET a nonce, and every order failed with "Failed to get
 * nonce from ACME provider" while rex servers were told 202 over and over. The CA here
 * stops the order at newAccount, the first request that has to carry a nonce.
 */
let server: Server;
const noncesSent: string[] = [];
const retryDelay = acme.settings.retryDefaultDelay;

beforeEach(async () => {
	noncesSent.length = 0;
	acme.settings.retryDefaultDelay = 0;
	server = createServer((req, res) => {
		const base = `http://${req.headers.host}`;
		if (req.url === '/newNonce') {
			const answer = req.method === 'HEAD' ? recorded.head : recorded.get;
			res.writeHead(answer.status, answer.headers).end();
			return;
		}
		if (req.url === '/newAccount') {
			let body = '';
			req.on('data', (chunk) => (body += chunk));
			req.on('end', () => {
				const header = Buffer.from(JSON.parse(body).protected, 'base64url').toString();
				noncesSent.push(JSON.parse(header).nonce);
				res.writeHead(403, { 'content-type': 'application/problem+json' }).end(
					JSON.stringify({ detail: 'stopped after the nonce' })
				);
			});
			return;
		}
		res.writeHead(200, { 'content-type': 'application/json' }).end(
			JSON.stringify({
				newNonce: `${base}/newNonce`,
				newAccount: `${base}/newAccount`,
				newOrder: `${base}/newOrder`,
			})
		);
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

	const { privateKey } = generateKeyPairSync('ec', {
		namedCurve: 'prime256v1',
		privateKeyEncoding: { format: 'pem', type: 'sec1' },
		publicKeyEncoding: { format: 'pem', type: 'spki' },
	});
	const { port } = server.address() as AddressInfo;
	vi.stubEnv('REXDIRECT_ACME_DIRECTORY', `http://127.0.0.1:${port}/directory`);
	vi.stubEnv('REXDIRECT_ACME_ACCOUNT_KEY_B64', Buffer.from(privateKey).toString('base64'));
	vi.stubEnv('REXDIRECT_ACME_EAB_KID', 'kid');
	vi.stubEnv('REXDIRECT_ACME_EAB_HMAC', 'aG1hYw');
	vi.stubEnv('REXDIRECT_ACME_EMAIL', 'ops@example.com');
});

afterEach(async () => {
	acme.settings.retryDefaultDelay = retryDelay;
	vi.unstubAllEnvs();
	await new Promise((resolve) => server.close(resolve));
});

it('starts an order while ZeroSSL answers HEAD newNonce with 504', async () => {
	await expect(issueRexDirectCert('h1.rex-direct.debridmediamanager.com')).rejects.toThrow(
		'stopped after the nonce'
	);
	expect(noncesSent).toEqual([recorded.get.headers['replay-nonce']]);
});
