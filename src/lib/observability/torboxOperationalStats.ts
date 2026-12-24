// Counts TorBox API calls for the status page, for torbox.ts and the anticors proxy.

import type { TorBoxOperation } from './torboxOperations';

export { resolveTorBoxOperation } from './torboxOperations';
export type { TorBoxOperation, TorBoxOperationStats, TorBoxOverallStats } from './torboxOperations';

/**
 * Records a TorBox API operation event, on the server only. Fire-and-forget: a
 * failure is logged, never thrown.
 *
 * The repository is imported inside the `typeof window` branch, which the browser
 * build drops. A plain import put Prisma and every database service into the bundle
 * of every page, two thirds of `_app` (2026-12-24).
 */
export function recordTorBoxOperationEvent(operation: TorBoxOperation, status: number): void {
	if (typeof window === 'undefined' || process.env.NODE_ENV === 'test') {
		import('@/services/repository')
			.then(({ repository }) => repository.recordTorBoxOperation(operation, status))
			.catch((error) => {
				console.error('Failed to record TorBox operation:', error);
			});
	}
}
