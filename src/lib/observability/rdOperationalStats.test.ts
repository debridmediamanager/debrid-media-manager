import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository', () => ({
	repository: {
		recordRdOperation: vi.fn(),
	},
}));

import { repository } from '@/services/repository';
import { recordRdOperationEvent } from './rdOperationalStats';

const mockRecordRdOperation = vi.mocked(repository.recordRdOperation);

beforeEach(() => {
	vi.clearAllMocks();
	mockRecordRdOperation.mockResolvedValue(undefined as any);
});

describe('recordRdOperationEvent', () => {
	it('calls repository.recordRdOperation', async () => {
		recordRdOperationEvent('unrestrict' as any, 200);

		await vi.waitFor(() =>
			expect(mockRecordRdOperation).toHaveBeenCalledWith('unrestrict', 200)
		);
	});

	it('catches and logs errors without throwing', async () => {
		const error = new Error('db error');
		mockRecordRdOperation.mockRejectedValue(error);

		expect(() => recordRdOperationEvent('unrestrict' as any, 500)).not.toThrow();

		await vi.waitFor(() => {
			expect(console.error).toHaveBeenCalled();
		});
	});

	// The status pages are drawn from these counts, and in the tests above NODE_ENV alone
	// lets a call through.
	it('records on a production server', async () => {
		vi.stubGlobal('window', undefined);
		vi.stubEnv('NODE_ENV', 'production');
		try {
			recordRdOperationEvent('GET /user', 200);
			await vi.waitFor(() =>
				expect(mockRecordRdOperation).toHaveBeenCalledWith('GET /user', 200)
			);
		} finally {
			vi.unstubAllGlobals();
			vi.unstubAllEnvs();
		}
	});

	it('is no-op in browser environment', async () => {
		const originalWindow = globalThis.window;
		const originalEnv = process.env.NODE_ENV;
		Object.defineProperty(globalThis, 'window', {
			value: {},
			writable: true,
			configurable: true,
		});
		(process.env as any).NODE_ENV = 'production';

		recordRdOperationEvent('unrestrict' as any, 200);
		await vi.dynamicImportSettled();

		expect(mockRecordRdOperation).not.toHaveBeenCalled();

		Object.defineProperty(globalThis, 'window', {
			value: originalWindow,
			writable: true,
			configurable: true,
		});
		(process.env as any).NODE_ENV = originalEnv;
	});
});
