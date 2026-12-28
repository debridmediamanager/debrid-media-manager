import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getMock: vi.fn(),
}));

vi.mock('axios', () => ({
	__esModule: true,
	default: {
		get: mocks.getMock,
		create: vi.fn(() => ({
			get: mocks.getMock,
			post: vi.fn(),
			interceptors: {
				request: { use: vi.fn(), eject: vi.fn() },
				response: { use: vi.fn(), eject: vi.fn() },
			},
		})),
	},
	get: mocks.getMock,
}));

import * as utils from './utils';

const axiosGetMock = mocks.getMock;

const sampleMediaInfo = {
	SelectedFiles: {
		'0': {
			MediaInfo: {
				streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080 }],
				format: { duration: '3600' },
			},
		},
	},
} as const;

describe('fetchMediaInfo', () => {
	const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
	const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

	beforeEach(() => {
		axiosGetMock.mockReset();
		infoSpy.mockClear();
		errorSpy.mockClear();
	});

	it('returns snapshot media info when available', async () => {
		axiosGetMock.mockResolvedValueOnce({ data: sampleMediaInfo });

		const result = await utils.fetchMediaInfo('abcdef1234567890abcdef1234567890abcdef12');

		expect(result).toEqual(sampleMediaInfo);
		expect(axiosGetMock).toHaveBeenCalledTimes(1);
		expect(axiosGetMock).toHaveBeenCalledWith('/api/torrents/mediainfo', {
			params: { hash: 'abcdef1234567890abcdef1234567890abcdef12' },
		});
	});

	it('returns null when snapshot lacks media info', async () => {
		axiosGetMock.mockResolvedValueOnce({ data: { SelectedFiles: {} } });
		const hash = 'abcdef1234567890abcdef1234567890abcdef12';

		const result = await utils.fetchMediaInfo(hash);

		expect(result).toBeNull();
		expect(axiosGetMock).toHaveBeenCalledTimes(1);
	});

	it('returns null when snapshot request fails', async () => {
		axiosGetMock.mockRejectedValue(new Error('network error'));
		const hash = 'abcdef1234567890abcdef1234567890abcdef12';

		const result = await utils.fetchMediaInfo(hash);

		expect(result).toBeNull();
		expect(axiosGetMock).toHaveBeenCalledTimes(1);
	});

	afterAll(() => {
		infoSpy.mockRestore();
		errorSpy.mockRestore();
	});
});
