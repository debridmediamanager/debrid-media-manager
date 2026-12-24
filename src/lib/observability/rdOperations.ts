// The Real-Debrid calls DMM counts, and which of them a request is. Kept apart from the
// Prisma service that stores the counts: the browser bundles this file too.

export type RealDebridOperation =
	| 'GET /user'
	| 'GET /torrents'
	| 'GET /torrents/info/{id}'
	| 'POST /torrents/addMagnet'
	| 'POST /torrents/selectFiles/{id}'
	| 'DELETE /torrents/delete/{id}'
	| 'POST /unrestrict/link';

export interface RdOperationStats {
	operation: RealDebridOperation;
	totalCount: number;
	successCount: number;
	failureCount: number;
	successRate: number;
}

export interface RdOverallStats {
	totalCount: number;
	successCount: number;
	failureCount: number;
	successRate: number;
	isDown: boolean;
	byOperation: Record<RealDebridOperation, RdOperationStats>;
	lastHour: Date | null;
}

export const MONITORED_OPERATIONS: RealDebridOperation[] = [
	'GET /user',
	'GET /torrents',
	'GET /torrents/info/{id}',
	'POST /torrents/addMagnet',
	'POST /torrents/selectFiles/{id}',
	'DELETE /torrents/delete/{id}',
	'POST /unrestrict/link',
];

const OPERATION_DEFINITIONS: Array<{
	operation: RealDebridOperation;
	method: string;
	test: (pathname: string) => boolean;
}> = [
	{
		operation: 'GET /user',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/user'),
	},
	{
		operation: 'GET /torrents',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/torrents'),
	},
	{
		operation: 'GET /torrents/info/{id}',
		method: 'GET',
		test: (pathname) => /\/torrents\/info(\/|$)/.test(pathname),
	},
	{
		operation: 'POST /torrents/addMagnet',
		method: 'POST',
		test: (pathname) => pathname.endsWith('/torrents/addMagnet'),
	},
	{
		operation: 'POST /torrents/selectFiles/{id}',
		method: 'POST',
		test: (pathname) => /\/torrents\/selectFiles(\/|$)/.test(pathname),
	},
	{
		operation: 'DELETE /torrents/delete/{id}',
		method: 'DELETE',
		test: (pathname) => /\/torrents\/delete(\/|$)/.test(pathname),
	},
	{
		operation: 'POST /unrestrict/link',
		method: 'POST',
		test: (pathname) => /\/unrestrict\/link(\/|$)/.test(pathname),
	},
];

export function resolveRealDebridOperation(
	method: string | undefined,
	pathname: string
): RealDebridOperation | null {
	if (!method) {
		return null;
	}

	const normalizedMethod = method.toUpperCase();
	const matcher = OPERATION_DEFINITIONS.find(
		(def) => def.method === normalizedMethod && def.test(pathname)
	);

	return matcher ? matcher.operation : null;
}
