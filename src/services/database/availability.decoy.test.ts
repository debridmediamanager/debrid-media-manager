import listings from '@/test/fixtures/programFiles/torbox-listings-2026-12-25.json';
import { expect, it, vi } from 'vitest';
import { AvailabilityService } from './availability';

vi.mock('./client', () => {
	const findMany = async ({ where }: any) =>
		where.hash.in.map((hash: string) => ({
			hash,
			files: ({ ...listings.fakes, ...listings.real } as any)[hash],
		}));
	return {
		DatabaseClient: class {
			prisma = {
				available: { findMany },
				availableAd: { findMany: async () => [] },
			};
		},
	};
});

// Until 2026-12-25 one video among the files kept a release listed, so an .exe
// named as the episode beside `readme/readme.mkv` stayed on the page.
it('hides cached fakes that carry a decoy video, and no real release', async () => {
	const all = [...Object.keys(listings.fakes), ...Object.keys(listings.real)];
	const hidden = await new AvailabilityService().filterExecutableOnlyHashes(all);
	expect([...hidden].sort()).toEqual(Object.keys(listings.fakes).sort());
});
