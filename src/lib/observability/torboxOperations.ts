// The TorBox calls DMM counts, and which of them a request is. Kept apart from the
// Prisma service that stores the counts: the browser bundles this file too.

export type TorBoxOperation =
	| 'GET /user/me'
	| 'GET /torrents/mylist'
	| 'GET /torrents/checkcached'
	| 'GET /torrents/requestdl'
	| 'GET /torrents/torrentinfo'
	| 'POST /torrents/torrentinfo'
	| 'POST /torrents/createtorrent'
	| 'POST /torrents/controltorrent'
	| 'GET /webdl/mylist'
	| 'GET /webdl/requestdl'
	| 'POST /webdl/createwebdownload'
	| 'POST /webdl/controlwebdownload';

export interface TorBoxOperationStats {
	operation: TorBoxOperation;
	totalCount: number;
	successCount: number;
	failureCount: number;
	successRate: number;
}

export interface TorBoxOverallStats {
	totalCount: number;
	successCount: number;
	failureCount: number;
	successRate: number;
	isDown: boolean;
	byOperation: Record<TorBoxOperation, TorBoxOperationStats>;
	lastHour: Date | null;
}

export const MONITORED_OPERATIONS: TorBoxOperation[] = [
	'GET /user/me',
	'GET /torrents/mylist',
	'GET /torrents/checkcached',
	'GET /torrents/requestdl',
	'GET /torrents/torrentinfo',
	'POST /torrents/torrentinfo',
	'POST /torrents/createtorrent',
	'POST /torrents/controltorrent',
	'GET /webdl/mylist',
	'GET /webdl/requestdl',
	'POST /webdl/createwebdownload',
	'POST /webdl/controlwebdownload',
];

// TorBox versions its API in the path (/v1/api/...), so every matcher tests the
// tail rather than the whole pathname - a future /v2 keeps reporting into the
// same buckets instead of silently going unrecorded.
const OPERATION_DEFINITIONS: Array<{
	operation: TorBoxOperation;
	method: string;
	test: (pathname: string) => boolean;
}> = [
	{
		operation: 'GET /user/me',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/user/me'),
	},
	{
		operation: 'GET /torrents/mylist',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/torrents/mylist'),
	},
	{
		operation: 'GET /torrents/checkcached',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/torrents/checkcached'),
	},
	{
		operation: 'GET /torrents/requestdl',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/torrents/requestdl'),
	},
	{
		operation: 'GET /torrents/torrentinfo',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/torrents/torrentinfo'),
	},
	{
		operation: 'POST /torrents/torrentinfo',
		method: 'POST',
		test: (pathname) => pathname.endsWith('/torrents/torrentinfo'),
	},
	{
		operation: 'POST /torrents/createtorrent',
		method: 'POST',
		test: (pathname) => pathname.endsWith('/torrents/createtorrent'),
	},
	{
		operation: 'POST /torrents/controltorrent',
		method: 'POST',
		test: (pathname) => pathname.endsWith('/torrents/controltorrent'),
	},
	{
		operation: 'GET /webdl/mylist',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/webdl/mylist'),
	},
	{
		operation: 'GET /webdl/requestdl',
		method: 'GET',
		test: (pathname) => pathname.endsWith('/webdl/requestdl'),
	},
	{
		operation: 'POST /webdl/createwebdownload',
		method: 'POST',
		test: (pathname) => pathname.endsWith('/webdl/createwebdownload'),
	},
	{
		operation: 'POST /webdl/controlwebdownload',
		method: 'POST',
		test: (pathname) => pathname.endsWith('/webdl/controlwebdownload'),
	},
];

export function resolveTorBoxOperation(
	method: string | undefined,
	pathname: string
): TorBoxOperation | null {
	if (!method) {
		return null;
	}

	const normalizedMethod = method.toUpperCase();
	const matcher = OPERATION_DEFINITIONS.find(
		(def) => def.method === normalizedMethod && def.test(pathname)
	);

	return matcher ? matcher.operation : null;
}
