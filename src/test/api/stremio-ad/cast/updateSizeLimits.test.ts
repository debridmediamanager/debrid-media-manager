import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockHelpers = vi.hoisted(() => ({
	resolveAllDebridUser: vi.fn(),
}));

const mockDb = vi.hoisted(() => ({
	saveAllDebridCastProfile: vi.fn(),
	updateAllDebridCastSettings: vi.fn(),
	setCastSponsorGrant: vi.fn(),
}));

vi.mock('@/utils/allDebridCastApiHelpers', () => mockHelpers);
vi.mock('@/services/repository', () => ({ repository: mockDb }));

import handler from '@/pages/api/stremio-ad/cast/updateSizeLimits';
import { createMockRequest, createMockResponse } from '@/test/utils/api';

const validProfile = {
	userId: 'user-123',
	movieMaxSize: 5000,
	episodeMaxSize: 2000,
	otherStreamsLimit: 3,
	hideCastOption: false,
};

beforeEach(() => {
	vi.clearAllMocks();
});

describe('API /api/stremio-ad/cast/updateSizeLimits', () => {
	it('sets CORS header', async () => {
		const req = createMockRequest({ method: 'GET' });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.setHeader).toHaveBeenCalledWith('access-control-allow-origin', '*');
	});

	it('returns 405 for non-POST methods', async () => {
		const req = createMockRequest({ method: 'GET' });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.setHeader).toHaveBeenCalledWith('Allow', ['POST']);
		expect(res._getStatusCode()).toBe(405);
	});

	it('returns 400 when neither castToken nor apiKey is given', async () => {
		const req = createMockRequest({ method: 'POST', body: {} });
		const res = createMockResponse();

		await handler(req, res);

		expect(res._getStatusCode()).toBe(400);
		expect(res._getData()).toEqual({
			status: 'error',
			errorMessage: 'Missing or invalid "castToken" or "apiKey" in request body',
		});
	});

	it('returns 400 when otherStreamsLimit is negative', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'key', otherStreamsLimit: -1 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res._getStatusCode()).toBe(400);
		expect(res._getData()).toEqual({
			status: 'error',
			errorMessage: 'otherStreamsLimit must be an integer between 0 and 10',
		});
	});

	it('returns 400 when otherStreamsLimit exceeds 10', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'key', otherStreamsLimit: 11 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res._getStatusCode()).toBe(400);
	});

	it('returns 400 when otherStreamsLimit is not an integer', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'key', otherStreamsLimit: 2.5 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res._getStatusCode()).toBe(400);
		expect(res._getData()).toEqual({
			status: 'error',
			errorMessage: 'otherStreamsLimit must be an integer between 0 and 10',
		});
	});

	it('returns 401 when API key is invalid', async () => {
		mockHelpers.resolveAllDebridUser.mockResolvedValue({ valid: false });
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'bad-key' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res._getStatusCode()).toBe(401);
		expect(res._getData()).toEqual({
			status: 'error',
			errorMessage: 'Invalid AllDebrid API key',
		});
	});

	it('saves profile and returns success', async () => {
		mockHelpers.resolveAllDebridUser.mockResolvedValue({ valid: true, userId: 'user-123' });
		mockDb.saveAllDebridCastProfile.mockResolvedValue(validProfile);
		const req = createMockRequest({
			method: 'POST',
			body: {
				apiKey: 'valid-key',
				movieMaxSize: 5000,
				episodeMaxSize: 2000,
				otherStreamsLimit: 3,
				hideCastOption: false,
			},
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockDb.saveAllDebridCastProfile).toHaveBeenCalledWith(
			'user-123',
			'valid-key',
			5000,
			2000,
			3,
			false,
			undefined
		);
		expect(res._getStatusCode()).toBe(200);
		expect(res._getData()).toEqual({
			status: 'success',
			profile: validProfile,
		});
	});

	it('accepts otherStreamsLimit of 0', async () => {
		mockHelpers.resolveAllDebridUser.mockResolvedValue({ valid: true, userId: 'user-123' });
		mockDb.saveAllDebridCastProfile.mockResolvedValue({
			...validProfile,
			otherStreamsLimit: 0,
		});
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'valid-key', otherStreamsLimit: 0 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res._getStatusCode()).toBe(200);
	});

	describe('castToken path', () => {
		it('updates settings without ever calling AllDebrid', async () => {
			mockDb.updateAllDebridCastSettings.mockResolvedValue(true);
			const req = createMockRequest({
				method: 'POST',
				body: {
					castToken: 'cast-1',
					movieMaxSize: 5000,
					episodeMaxSize: 2000,
					otherStreamsLimit: 3,
					hideCastOption: true,
				},
			});
			const res = createMockResponse();

			await handler(req, res);

			expect(mockHelpers.resolveAllDebridUser).not.toHaveBeenCalled();
			expect(mockDb.saveAllDebridCastProfile).not.toHaveBeenCalled();
			expect(mockDb.updateAllDebridCastSettings).toHaveBeenCalledWith(
				'cast-1',
				5000,
				2000,
				3,
				true,
				undefined
			);
			expect(res._getStatusCode()).toBe(200);
		});

		it('prefers the token even when an apiKey is also supplied', async () => {
			mockDb.updateAllDebridCastSettings.mockResolvedValue(true);
			const req = createMockRequest({
				method: 'POST',
				body: { castToken: 'cast-1', apiKey: 'key', hideCastOption: true },
			});
			const res = createMockResponse();

			await handler(req, res);

			expect(mockHelpers.resolveAllDebridUser).not.toHaveBeenCalled();
			expect(res._getStatusCode()).toBe(200);
		});

		it('404s when the profile is gone so the client can fall back', async () => {
			mockDb.updateAllDebridCastSettings.mockResolvedValue(false);
			const req = createMockRequest({
				method: 'POST',
				body: { castToken: 'stale', hideCastOption: true },
			});
			const res = createMockResponse();

			await handler(req, res);

			expect(res._getStatusCode()).toBe(404);
			expect(res._getData()).toEqual({
				status: 'error',
				errorMessage: 'No AllDebrid cast profile for that token',
			});
		});

		it('still validates otherStreamsLimit', async () => {
			const req = createMockRequest({
				method: 'POST',
				body: { castToken: 'cast-1', otherStreamsLimit: 11 },
			});
			const res = createMockResponse();

			await handler(req, res);

			expect(res._getStatusCode()).toBe(400);
			expect(mockDb.updateAllDebridCastSettings).not.toHaveBeenCalled();
		});
	});

	it('returns 500 on error', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		mockHelpers.resolveAllDebridUser.mockRejectedValue(new Error('Service unavailable'));
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'valid-key' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res._getStatusCode()).toBe(500);
		expect(res._getData()).toEqual({
			status: 'error',
			errorMessage: 'Internal server error',
		});
	});
});
