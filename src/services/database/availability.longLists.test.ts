import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AvailabilityService } from './availability';

const asked = vi.hoisted(() => [] as number[]);
vi.mock('./client', () => {
	// holds every hash it is asked about
	const findMany = async ({ where }: any) => {
		asked.push(where.hash.in.length);
		return where.hash.in.map((hash: string) => ({
			hash,
			filename: 'a.mkv',
			originalFilename: 'a.mkv',
			files: [{ path: 'a.mkv', link: 'x' }],
		}));
	};
	return {
		DatabaseClient: class {
			prisma = {
				available: { findMany },
				availableAd: { findMany },
				availableDl: { findMany },
			};
		},
	};
});

// Production's MySQL 8.0.36, 2026-12-24: an `IN` list past about 1,450 hashes ran out of
// `range_optimizer_max_mem_size` and read all 1.45 million rows, 0.72 s against 0.03 s.
describe('availability of a long list of hashes', () => {
	const hashes = Array.from({ length: 2500 }, (_, i) => i.toString(16).padStart(40, '0'));
	const service = new AvailabilityService();
	beforeEach(() => void asked.splice(0));

	it.each([
		'getCachedRdNames',
		'filterCachedHashesAd',
		'filterCachedHashesDl',
		'filterPlayableCachedHashes',
		'filterPlayableCachedHashesAd',
		'filterPlayableCachedHashesDl',
	] as const)('%s asks in parts and answers for all of them', async (method) => {
		expect((await service[method](hashes)).size).toBe(2500);
		expect(asked).toEqual([1000, 1000, 500]);
	});

	it('filterExecutableOnlyHashes asks both services in parts', async () => {
		expect((await service.filterExecutableOnlyHashes(hashes)).size).toBe(0);
		expect(Math.max(...asked)).toBe(1000);
		expect(asked.reduce((sum, n) => sum + n)).toBe(5000);
	});
});
