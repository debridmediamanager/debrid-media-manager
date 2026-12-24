// Counts Real-Debrid API calls for the status page, for realDebrid.ts and the anticors proxy.

import type { RealDebridOperation } from './rdOperations';

export { resolveRealDebridOperation } from './rdOperations';
export type { RdOperationStats, RdOverallStats, RealDebridOperation } from './rdOperations';

/**
 * Records a Real-Debrid API operation event, on the server only. Fire-and-forget: a
 * failure is logged, never thrown.
 *
 * The repository is imported inside the `typeof window` branch, which the browser
 * build drops. A plain import put Prisma and every database service into the bundle
 * of every page, two thirds of `_app` (2026-12-24).
 */
export function recordRdOperationEvent(operation: RealDebridOperation, status: number): void {
	if (typeof window === 'undefined' || process.env.NODE_ENV === 'test') {
		import('@/services/repository')
			.then(({ repository }) => repository.recordRdOperation(operation, status))
			.catch((error) => {
				console.error('Failed to record RD operation:', error);
			});
	}
}
