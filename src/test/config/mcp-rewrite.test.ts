import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination';
import { describe, expect, it } from 'vitest';
import loadConfig from '../../../next.config.js';

/**
 * /mcp is two things at one address: the MCP endpoint clients are configured
 * with, and the page a person opens to learn how. Before this rewrite was
 * conditional, a browser got the endpoint's JSON-RPC 405 instead of a page.
 */
describe('/mcp rewrite', () => {
	async function mcpRewrite() {
		const config = await loadConfig();
		const rewrites = await config.rewrites!();
		if (Array.isArray(rewrites)) throw new Error('Expected phased rewrites');
		const rule = (rewrites.beforeFiles ?? []).find(
			(r: { source: string }) => r.source === '/mcp'
		);
		if (!rule) throw new Error('No /mcp rewrite');
		return rule as { destination: string; has?: any[]; missing?: any[] };
	}

	const reaches = async (accept: string | undefined) => {
		const rule = await mcpRewrite();
		const headers: Record<string, string> = accept === undefined ? {} : { accept };
		return matchHas({ headers } as any, {}, rule.has, rule.missing) !== false;
	};

	it('sends MCP clients to the endpoint', async () => {
		expect((await mcpRewrite()).destination).toBe('/api/mcp');
		expect(await reaches('application/json, text/event-stream')).toBe(true);
		expect(await reaches('text/event-stream')).toBe(true);
		expect(await reaches('*/*')).toBe(true);
	});

	// Next's client router evaluates rewrites itself, with only `host` and
	// `user-agent` for headers (resolve-rewrites.js). Matching there made it treat
	// /mcp as an API route and crash the page with "attempted to hard navigate to
	// the same URL". MCP clients must send Accept, so requiring one costs nothing.
	it("never matches in Next's client router", async () => {
		const rule = await mcpRewrite();
		const browserSide = {
			headers: { host: 'debridmediamanager.com', 'user-agent': 'Mozilla/5.0' },
		};
		expect(matchHas(browserSide as any, {}, rule.has, rule.missing)).toBe(false);
	});

	it('leaves a browser on the page', async () => {
		expect(
			await reaches(
				'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'
			)
		).toBe(false);
	});
});
