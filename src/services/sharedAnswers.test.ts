import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetSharedAnswersForTest, sharedAnswer } from './sharedAnswers';

describe('sharedAnswer', () => {
	beforeEach(() => _resetSharedAnswersForTest());

	it('asks once for callers together and later ones', async () => {
		const load = vi.fn(async () => [1, 2]);
		const together = await Promise.all([
			sharedAnswer('k', 60, load),
			sharedAnswer('k', 60, load),
		]);
		expect(together).toEqual([
			[1, 2],
			[1, 2],
		]);
		expect(await sharedAnswer('k', 60, load)).toEqual([1, 2]);
		expect(load).toHaveBeenCalledTimes(1);
	});

	it('keeps neither a failure nor an answer it is told not to', async () => {
		const load = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue([]);
		await expect(sharedAnswer('k', 60, load)).rejects.toThrow('down');
		await sharedAnswer<number[]>('k', 60, load, (ids) => ids.length > 0);
		await sharedAnswer<number[]>('k', 60, load, (ids) => ids.length > 0);
		expect(load).toHaveBeenCalledTimes(3);
	});
});
