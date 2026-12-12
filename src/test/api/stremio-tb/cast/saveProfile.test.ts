import handler from '@/pages/api/stremio-tb/cast/saveProfile';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockResolveUser, mockSaveCastProfile } = vi.hoisted(() => ({
	mockResolveUser: vi.fn(),
	mockSaveCastProfile: vi.fn(),
}));

vi.mock('@/utils/torboxCastApiHelpers', () => ({
	resolveTorBoxUser: mockResolveUser,
}));

vi.mock('@/services/repository', () => ({
	repository: {
		saveTorBoxCastProfile: mockSaveCastProfile,
		setCastSponsorGrant: vi.fn(),
	},
}));

describe('/api/stremio-tb/cast/saveProfile', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockResolveUser.mockResolvedValue({ valid: true, userId: 'tb-user-1' });
		mockSaveCastProfile.mockResolvedValue({
			userId: 'tb-user-1',
			movieMaxSize: 0,
			episodeMaxSize: 0,
			otherStreamsLimit: 5,
			hideCastOption: false,
		});
	});

	it('rejects non-POST methods', async () => {
		const req = createMockRequest({ method: 'GET' });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(405);
	});

	it('validates apiKey is present', async () => {
		const req = createMockRequest({ method: 'POST', body: {} });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(400);
	});

	it('rejects invalid API key', async () => {
		mockResolveUser.mockResolvedValue({ valid: false });
		const req = createMockRequest({ method: 'POST', body: { apiKey: 'bad' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(401);
	});

	it('saves profile without settings', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'tb-key' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockSaveCastProfile).toHaveBeenCalledWith(
			'tb-user-1',
			'tb-key',
			undefined,
			undefined,
			undefined,
			undefined,
			undefined
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('saves profile with all settings', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: {
				apiKey: 'tb-key',
				movieMaxSize: 15,
				episodeMaxSize: 3,
				otherStreamsLimit: 2,
				hideCastOption: true,
				hide4k: true,
			},
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockSaveCastProfile).toHaveBeenCalledWith(
			'tb-user-1',
			'tb-key',
			15,
			3,
			2,
			true,
			true
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it('returns hideCastOption in response', async () => {
		mockSaveCastProfile.mockResolvedValue({
			userId: 'tb-user-1',
			movieMaxSize: 15,
			episodeMaxSize: 3,
			otherStreamsLimit: 2,
			hideCastOption: true,
		});

		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'tb-key', hideCastOption: true },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.json).toHaveBeenCalledWith(
			expect.objectContaining({
				profile: expect.objectContaining({ hideCastOption: true }),
			})
		);
	});

	it('validates otherStreamsLimit range', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'tb-key', otherStreamsLimit: 11 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(400);
		expect(mockSaveCastProfile).not.toHaveBeenCalled();
	});

	it('rejects negative otherStreamsLimit', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'tb-key', otherStreamsLimit: -1 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(400);
	});

	it('rejects non-integer otherStreamsLimit', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'tb-key', otherStreamsLimit: 2.5 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(400);
	});

	it('accepts otherStreamsLimit of 0', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'tb-key', otherStreamsLimit: 0 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(mockSaveCastProfile).toHaveBeenCalledWith(
			'tb-user-1',
			'tb-key',
			undefined,
			undefined,
			0,
			undefined,
			undefined
		);
	});

	it('accepts otherStreamsLimit of 5', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { apiKey: 'tb-key', otherStreamsLimit: 5 },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(mockSaveCastProfile).toHaveBeenCalledWith(
			'tb-user-1',
			'tb-key',
			undefined,
			undefined,
			5,
			undefined,
			undefined
		);
	});
});
