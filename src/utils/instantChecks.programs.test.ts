import listings from '@/test/fixtures/programFiles/torbox-listings-2026-12-25.json';
import { expect, it, vi } from 'vitest';
import { checkDatabaseAvailabilityTb } from './instantChecks';
import { quickSearch } from './quickSearch';

vi.mock('@/services/torbox', () => ({
	checkCachedStatus: async ({ hash }: { hash: string[] }) => ({
		success: true,
		data: Object.fromEntries(
			hash.map((h) => [
				h,
				{
					files: ({ ...listings.fakes, ...listings.real } as any)[h].map(
						(f: any, id: number) => ({ id, name: f.path, size: f.bytes })
					),
				},
			])
		),
	}),
}));

it('drops the fakes a TorBox check lists, and marks a program beside a video', async () => {
	const real = Object.keys(listings.real);
	const hashes = [...Object.keys(listings.fakes), ...real];
	let rows = hashes.map((hash) => ({ hash, title: hash, files: [], fileSize: 1 })) as any[];
	await checkDatabaseAvailabilityTb(
		'key',
		hashes,
		(update: any) => (rows = typeof update === 'function' ? update(rows) : update),
		(r) => r
	);
	const shown = quickSearch('', rows);
	expect(shown.map((r) => r.hash).sort()).toEqual([...real].sort());
	expect(shown.filter((r) => r.program).map((r) => r.program?.name)).toEqual([
		'Importante Leeme!.vbs',
	]);
});
