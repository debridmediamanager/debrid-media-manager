import handler from '@/pages/api/browse/recent';
import { getMetadataCache } from '@/services/metadataCache';
import { repository } from '@/services/repository';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/metadataCache');
const mockRepository = vi.mocked(repository);

describe('/api/browse/recent', () => {
	it('returns the deduplicated list without the titles TMDB calls adult', async () => {
		mockRepository.getRecentlyUpdatedContent = vi
			.fn()
			.mockResolvedValue(['movie:tt1', 'tv:tt2', 'movie:tt1', 'movie:tt3']);
		const check = vi.fn().mockResolvedValue(new Set(['tt1', 'tt2']));
		vi.mocked(getMetadataCache).mockReturnValue({ idsTmdbDoesNotCallAdult: check } as any);
		const res = createMockResponse();

		await handler(createMockRequest(), res);

		expect(check).toHaveBeenCalledWith(['tt1', 'tt2', 'tt3']);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith(['movie:tt1', 'tv:tt2']);
	});
});
