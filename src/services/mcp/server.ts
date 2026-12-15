import { MCP_TOOLS, ToolError, type McpToolContext } from './tools';

/**
 * The JSON-RPC side of DMM's MCP endpoint: Streamable HTTP without sessions or
 * server-sent events. Every POST carries one message and is answered in its
 * response body, so any replica can take any request and nothing is kept
 * between them. Spec: https://modelcontextprotocol.io/specification
 */

/** Newest first. A client asking for one of these gets it back; any other gets the newest. */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
export const SERVER_INFO = {
	name: 'debrid-media-manager',
	title: 'Debrid Media Manager',
	version: '1.0.0',
};

const INSTRUCTIONS =
	"Debrid Media Manager (DMM): search DMM's release index, check which releases are cached, and manage the user's Real-Debrid, TorBox or AllDebrid library. Find a release with search_releases, add it with add_torrent, then read its files and links with get_torrent. Ask the user before delete_torrent.";

export const JSONRPC_PARSE_ERROR = -32700;
export const JSONRPC_INVALID_REQUEST = -32600;
export const JSONRPC_METHOD_NOT_FOUND = -32601;
export const JSONRPC_INVALID_PARAMS = -32602;
export const JSONRPC_INTERNAL_ERROR = -32603;

type Id = string | number | null;

export interface JsonRpcResponse {
	jsonrpc: '2.0';
	id: Id;
	result?: unknown;
	error?: { code: number; message: string };
}

export function rpcError(id: Id, code: number, message: string): JsonRpcResponse {
	return { jsonrpc: '2.0', id, error: { code, message } };
}

function isId(value: unknown): value is string | number {
	return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
}

/**
 * Answers one message. Null for a notification or a client's response, which
 * HTTP answers with 202 and no body.
 */
export async function handleMcpMessage(
	message: unknown,
	ctx: McpToolContext
): Promise<JsonRpcResponse | null> {
	if (!message || typeof message !== 'object' || Array.isArray(message)) {
		return rpcError(null, JSONRPC_INVALID_REQUEST, 'Expected one JSON-RPC message');
	}
	const { jsonrpc, id, method, params } = message as {
		jsonrpc?: unknown;
		id?: unknown;
		method?: unknown;
		params?: unknown;
	};
	if (jsonrpc !== '2.0')
		return rpcError(isId(id) ? id : null, JSONRPC_INVALID_REQUEST, 'jsonrpc must be "2.0"');
	// A response from the client to a request this server never sends, or a notification.
	if (typeof method !== 'string') return null;
	if (!isId(id)) return null;

	const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result });
	const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;

	switch (method) {
		case 'initialize': {
			const asked = p.protocolVersion;
			const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly unknown[]).includes(
				asked
			)
				? (asked as string)
				: SUPPORTED_PROTOCOL_VERSIONS[0];
			return ok({
				protocolVersion,
				capabilities: { tools: { listChanged: false } },
				serverInfo: SERVER_INFO,
				instructions: INSTRUCTIONS,
			});
		}
		case 'ping':
			return ok({});
		case 'tools/list':
			return ok({
				tools: MCP_TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
					name,
					title,
					description,
					inputSchema,
					annotations: { title, ...annotations },
				})),
			});
		case 'tools/call': {
			const tool = MCP_TOOLS.find((t) => t.name === p.name);
			if (!tool)
				return rpcError(id, JSONRPC_INVALID_PARAMS, `Unknown tool: ${String(p.name)}`);
			const args = p.arguments ?? {};
			if (typeof args !== 'object' || Array.isArray(args) || args === null) {
				return rpcError(id, JSONRPC_INVALID_PARAMS, 'arguments must be an object');
			}
			try {
				const data = await tool.run(args as Record<string, unknown>, ctx);
				return ok({
					content: [{ type: 'text', text: JSON.stringify(data) }],
					structuredContent: data,
				});
			} catch (error) {
				// A tool's failure goes back to the model as a result it can read and act on.
				const known = error instanceof ToolError;
				if (!known)
					console.error(
						`[mcp] ${tool.name} failed:`,
						error instanceof Error ? error.message : error
					);
				return ok({
					content: [
						{
							type: 'text',
							text: known
								? error.message
								: `${tool.name} failed unexpectedly; try again later`,
						},
					],
					isError: true,
				});
			}
		}
		default:
			return rpcError(id, JSONRPC_METHOD_NOT_FOUND, `Method not found: ${method}`);
	}
}
