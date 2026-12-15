import { sponsorOfDmmApiKeyHeader } from '@/pages/api/zurg/auth';
import { handleMcpMessage, JSONRPC_PARSE_ERROR, rpcError } from '@/services/mcp/server';
import { PROVIDER_KEY_HEADERS, PROVIDERS, type Provider } from '@/services/mcp/tools';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import { getClientIpFromRequest } from '@/utils/clientIp';
import { readBearerKey } from '@/utils/providerKeyHeader';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * DMM as a Model Context Protocol server, served at /mcp (a rewrite onto this
 * route). See docs/mcp.md.
 *
 * Sponsors only: the DMM API key goes in `x-api-key` (or `Authorization:
 * Bearer`), and each debrid key in its own header (`x-rd-key`, `x-tb-key`,
 * `x-ad-key`). Keys are never read from the URL or from tool arguments: a URL
 * lands in access logs, and arguments land in the model's transcript.
 */

// Query names a client might put a key under. Any of them is refused, not read.
const QUERY_KEY_NAMES = ['apikey', 'api_key', 'key', 'token', 'rdKey', 'tbKey', 'adKey'];

const ALLOWED_HEADERS = [
	'content-type',
	'accept',
	'authorization',
	'x-api-key',
	'mcp-protocol-version',
	'mcp-session-id',
	'last-event-id',
	...Object.values(PROVIDER_KEY_HEADERS),
].join(', ');

function header(req: NextApiRequest, name: string): string | undefined {
	const value = req.headers[name];
	const raw = Array.isArray(value) ? value[0] : value;
	return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
	// Keys travel in headers and no cookie is read, so a browser-based client is
	// welcome: a page cannot borrow anyone's credentials through this.
	res.setHeader('Access-Control-Allow-Origin', '*');
	res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
	res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
	res.setHeader('Cache-Control', 'no-store');

	if (req.method === 'OPTIONS') return res.status(204).end();
	if (req.method !== 'POST') {
		// No server-sent event stream to open with GET, and no session to DELETE.
		res.setHeader('Allow', 'POST, OPTIONS');
		return res
			.status(405)
			.json(rpcError(null, -32000, 'Method not allowed; POST JSON-RPC messages'));
	}

	if (QUERY_KEY_NAMES.some((name) => req.query[name] !== undefined)) {
		return res
			.status(400)
			.json(
				rpcError(
					null,
					-32000,
					'Send keys in headers (x-api-key, x-rd-key, ...), never in the URL'
				)
			);
	}

	// `sponsorOfDmmApiKeyHeader` reads `x-api-key`; a client that only sends a
	// bearer token has it copied there.
	const bearer = readBearerKey(req);
	if (!header(req, 'x-api-key') && bearer) req.headers['x-api-key'] = bearer;
	const sponsor = await sponsorOfDmmApiKeyHeader(req, res, { surface: 'sponsor-api' });
	if (!sponsor) return;

	let message: unknown = req.body;
	if (typeof message === 'string') {
		try {
			message = JSON.parse(message);
		} catch {
			return res.status(400).json(rpcError(null, JSONRPC_PARSE_ERROR, 'Body is not JSON'));
		}
	}
	if (Array.isArray(message)) {
		return res
			.status(400)
			.json(
				rpcError(null, -32600, 'Batches are not supported; send one message per request')
			);
	}

	const keys: Partial<Record<Provider, string>> = {};
	for (const provider of PROVIDERS) {
		const key = header(req, PROVIDER_KEY_HEADERS[provider]);
		if (key) keys[provider] = key;
	}

	const response = await handleMcpMessage(message, {
		shortId: sponsor.shortId,
		keys,
		clientIp: getClientIpFromRequest(req),
		res,
	});
	if (!response) return res.status(202).end();
	res.setHeader('Content-Type', 'application/json');
	return res.status(200).json(response);
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.mcp);
