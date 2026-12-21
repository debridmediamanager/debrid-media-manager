import handler from '@/pages/api/stremio/[userid]/play/[link]';
import rdFixture from '@/test/fixtures/stremioNextEpisode/rd.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { AxiosError, AxiosHeaders } from 'axios';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rdErrorResponse = (error: string, status: number) =>
	new AxiosError('rd', 'ERR', undefined, undefined, {
		status,
		statusText: '',
		headers: new AxiosHeaders(),
		config: { headers: new AxiosHeaders() },
		data: { error },
	});

const { mockUnrestrictLink, mockGetToken, mockRepository } = vi.hoisted(() => ({
	mockUnrestrictLink: vi.fn(),
	mockGetToken: vi.fn(),
	mockRepository: {
		getCastProfile: vi.fn(),
		getHashByLink: vi.fn(),
		removeAvailability: vi.fn(),
		removeAvailableFileByLinkPrefix: vi.fn(),
		deleteCastsByLinkPrefix: vi.fn(),
		touchAvailabilityByLinkPrefix: vi.fn(),
	},
}));

vi.mock('@/services/realDebrid', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/realDebrid')>()),
	unrestrictLink: mockUnrestrictLink,
	getToken: mockGetToken,
}));

vi.mock('@/services/repository', () => ({
	repository: mockRepository,
}));

const notice = (name: string) => `https://debridmediamanager.com/noprecache/cast-play/${name}.mp4`;

describe('/api/stremio/[userid]/play/[link]', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockUnrestrictLink.mockResolvedValue({ download: 'https://rd/download' });
		mockGetToken.mockResolvedValue({ access_token: 'fresh-token' });
		mockRepository.getCastProfile.mockResolvedValue({
			clientId: 'client',
			clientSecret: 'secret',
			refreshToken: 'refresh',
		});
		mockRepository.getHashByLink.mockResolvedValue(null);
		mockRepository.removeAvailability.mockResolvedValue(undefined);
		mockRepository.removeAvailableFileByLinkPrefix.mockResolvedValue(0);
		mockRepository.deleteCastsByLinkPrefix.mockResolvedValue(0);
		mockRepository.touchAvailabilityByLinkPrefix.mockResolvedValue(undefined);
	});

	// Nothing refreshed a recorded release, so one viewers kept playing aged out of Cast like a
	// dead one. A play that unrestricted is proof it still serves.
	it('keeps the record of a link that played fresh, and only that', async () => {
		const play = async () => {
			const res = createMockResponse();
			await handler(
				createMockRequest({
					query: { userid: 'user', link: 'ABCDEFGHIJKLM' },
					headers: { 'x-real-ip': '127.0.0.1' },
				}),
				res
			);
		};
		await play();
		await vi.waitFor(() =>
			expect(mockRepository.touchAvailabilityByLinkPrefix).toHaveBeenCalledWith(
				'https://real-debrid.com/d/ABCDEFGHIJKLM'
			)
		);

		mockRepository.touchAvailabilityByLinkPrefix.mockClear();
		mockUnrestrictLink.mockRejectedValue(rdErrorResponse('hoster_unavailable', 503));
		await play();
		expect(mockRepository.touchAvailabilityByLinkPrefix).not.toHaveBeenCalled();
	});

	it('validates required query params', async () => {
		const req = createMockRequest({ query: { userid: 'user' } });
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith({
			status: 'error',
			errorMessage: 'Invalid "userid" or "link" query parameter',
		});
	});

	it('unrestricts the link and redirects to the download URL', async () => {
		const req = createMockRequest({
			query: { userid: 'user', link: 'abcdef1234567890' },
			headers: { 'x-real-ip': '127.0.0.1' },
		});
		const res = createMockResponse();
		(res.redirect as Mock).mockReturnValue(res);

		await handler(req, res);

		expect(mockGetToken).toHaveBeenCalledWith('client', 'secret', 'refresh', true);
		expect(mockUnrestrictLink).toHaveBeenCalledWith(
			'fresh-token',
			expect.stringContaining('https://real-debrid.com/d/abcdef123456'),
			'127.0.0.1',
			true
		);
		expect(res.redirect).toHaveBeenCalledWith('https://rd/download');
	});

	it('plays the set-up notice when the cast profile is not found', async () => {
		mockRepository.getCastProfile.mockResolvedValue(null);
		const req = createMockRequest({
			query: { userid: 'user', link: 'abcdef1234567890' },
			headers: { 'x-real-ip': '1.2.3.4' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.redirect).toHaveBeenCalledWith(307, notice('set-up-again-rd'));
	});

	it('plays the set-up notice when the profile yields no token', async () => {
		mockGetToken.mockResolvedValue(null);
		const req = createMockRequest({
			query: { userid: 'user', link: 'abcdef1234567890' },
			headers: { 'x-real-ip': '1.2.3.4' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.redirect).toHaveBeenCalledWith(307, notice('set-up-again-rd'));
	});

	it('answers 503 when the link cannot be unrestricted', async () => {
		mockUnrestrictLink.mockResolvedValue(null);
		const req = createMockRequest({
			query: { userid: 'user', link: 'abcdef1234567890' },
			headers: { 'x-real-ip': '127.0.0.1' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.json).toHaveBeenCalledWith({ error: 'Temporarily unavailable' });
	});

	it('answers 503 on an unexpected error', async () => {
		mockUnrestrictLink.mockRejectedValue(new Error('rd down'));
		const req = createMockRequest({
			query: { userid: 'user', link: 'abcdef1234567890' },
			headers: { 'x-real-ip': '1.2.3.4' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.json).toHaveBeenCalledWith({ error: 'Temporarily unavailable' });
	});

	it('reports an error when unrestrict returns null, without deleting anything', async () => {
		mockUnrestrictLink.mockResolvedValue(null);
		const req = createMockRequest({
			query: { userid: 'user', link: 'abcdef1234567890' },
			headers: { 'x-real-ip': '1.2.3.4' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockRepository.removeAvailableFileByLinkPrefix).not.toHaveBeenCalled();
		expect(mockRepository.deleteCastsByLinkPrefix).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(503);
	});

	// Regression: the cleanup used to key on the 13-char link while the table
	// stores the 16-char form, so it never matched and nothing was ever dropped -
	// and had it matched it would have deleted the whole torrent's availability
	// for every user, on any failure at all.
	it.each(['hoster_unavailable', 'unavailable_file'])(
		'drops just the dead link when RD says %s',
		async (rdError) => {
			mockUnrestrictLink.mockRejectedValue(rdErrorResponse(rdError, 503));
			const req = createMockRequest({
				query: { userid: 'user', link: 'abcdef1234567890' },
				headers: { 'x-real-ip': '1.2.3.4' },
			});
			const res = createMockResponse();

			await handler(req, res);

			expect(mockRepository.removeAvailableFileByLinkPrefix).toHaveBeenCalledWith(
				'https://real-debrid.com/d/abcdef1234567'
			);
			expect(mockRepository.deleteCastsByLinkPrefix).toHaveBeenCalledWith(
				'https://real-debrid.com/d/abcdef1234567'
			);
			expect(mockRepository.removeAvailability).not.toHaveBeenCalled();
			expect(res.redirect).toHaveBeenCalledWith(307, notice('file-unavailable'));
		}
	);

	// The play answers within its deadline, but a dead link Real-Debrid reports
	// after it is still forgotten, so it is not offered again.
	it('still drops a dead link Real-Debrid reports after the play answered', async () => {
		vi.useFakeTimers();
		try {
			mockUnrestrictLink.mockImplementation(
				() =>
					new Promise((_, reject) =>
						setTimeout(() => reject(rdErrorResponse('unavailable_file', 503)), 40_000)
					)
			);
			const res = createMockResponse();
			const pending = handler(
				createMockRequest({
					query: { userid: 'user', link: 'abcdef1234567890' },
					headers: { 'x-real-ip': '1.2.3.4' },
				}),
				res
			);

			await vi.advanceTimersByTimeAsync(25_100);
			expect(res.status).toHaveBeenCalledWith(503);
			expect(mockRepository.removeAvailableFileByLinkPrefix).not.toHaveBeenCalled();

			await pending;
			await vi.advanceTimersByTimeAsync(20_000);
			expect(mockRepository.removeAvailableFileByLinkPrefix).toHaveBeenCalledWith(
				'https://real-debrid.com/d/abcdef1234567'
			);
			expect(mockRepository.deleteCastsByLinkPrefix).toHaveBeenCalledWith(
				'https://real-debrid.com/d/abcdef1234567'
			);
			// The player already has its answer; nothing is sent twice.
			expect(res.status).toHaveBeenCalledTimes(1);
			expect(res.redirect).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	// The verdict is known once RD reports the link dead; a slow delete of its
	// records must not turn "file unavailable" into a timeout.
	it('answers a dead link without waiting for its records to be deleted', async () => {
		vi.useFakeTimers();
		try {
			mockUnrestrictLink.mockImplementation(
				() =>
					new Promise((_, reject) =>
						setTimeout(() => reject(rdErrorResponse('unavailable_file', 503)), 24_000)
					)
			);
			mockRepository.removeAvailableFileByLinkPrefix.mockImplementation(
				() => new Promise((resolve) => setTimeout(() => resolve(1), 5_000))
			);
			const res = createMockResponse();
			void handler(
				createMockRequest({
					query: { userid: 'user', link: 'abcdef1234567890' },
					headers: { 'x-real-ip': '1.2.3.4' },
				}),
				res
			);

			await vi.advanceTimersByTimeAsync(24_100);
			expect(res.redirect).toHaveBeenCalledWith(307, notice('file-unavailable'));
			expect(res.status).not.toHaveBeenCalledWith(503);
			await vi.advanceTimersByTimeAsync(10_000);
		} finally {
			vi.useRealTimers();
		}
	});

	// Next.js throws on a redirect to anything but a string.
	it('answers 503 when unrestrict returns a download that is not a link', async () => {
		mockUnrestrictLink.mockResolvedValue({ download: true });
		const res = createMockResponse();

		await handler(
			createMockRequest({
				query: { userid: 'user', link: 'abcdef1234567890' },
				headers: { 'x-real-ip': '1.2.3.4' },
			}),
			res
		);

		expect(res.status).toHaveBeenCalledWith(503);
		expect(res.redirect).not.toHaveBeenCalled();
	});

	// `/unrestrict/link` has its own tight throttle that answers error 34 after a
	// handful of calls seconds apart - which is what Stremio resolving several
	// streams at once looks like. Deleting on that throws away live content.
	it.each([
		['too_many_requests', 429],
		['infringing_file', 451],
		['internal_error', 500],
	])('keeps the row when RD answers %s', async (rdError, status) => {
		mockUnrestrictLink.mockRejectedValue(rdErrorResponse(rdError, status));
		const req = createMockRequest({
			query: { userid: 'user', link: 'abcdef1234567890' },
			headers: { 'x-real-ip': '1.2.3.4' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockRepository.removeAvailableFileByLinkPrefix).not.toHaveBeenCalled();
		expect(mockRepository.deleteCastsByLinkPrefix).not.toHaveBeenCalled();
		if (status === 451) {
			expect(res.redirect).toHaveBeenCalledWith(307, notice('file-unavailable'));
		} else {
			expect(res.status).toHaveBeenCalledWith(503);
		}
	});

	// Reject markers and short prefixes before any provider call or cleanup.
	// An alphanumeric id alone cannot identify the URL it originally came from;
	// stored-link consumers validate the canonical RD prefix before taking an id.
	it.each([
		[
			'a debridio marker',
			rdFixture.episodes[0].otherStreams.find((row) => row.link.startsWith('debridio:'))!
				.link,
		],
		['a short id', 'FIXTU'],
	])('refuses %s without asking RD or dropping anything', async (_label, link) => {
		mockUnrestrictLink.mockRejectedValue(rdErrorResponse('unavailable_file', 503));
		const req = createMockRequest({
			query: { userid: 'user', link },
			headers: { 'x-real-ip': '1.2.3.4' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockUnrestrictLink).not.toHaveBeenCalled();
		expect(mockRepository.removeAvailableFileByLinkPrefix).not.toHaveBeenCalled();
		expect(mockRepository.deleteCastsByLinkPrefix).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(400);
	});

	it('keeps the row when the request fails without an RD error body', async () => {
		mockUnrestrictLink.mockRejectedValue(new Error('socket hang up'));
		const req = createMockRequest({
			query: { userid: 'user', link: 'abcdef1234567890' },
			headers: { 'x-real-ip': '1.2.3.4' },
		});
		const res = createMockResponse();

		await handler(req, res);

		expect(mockRepository.removeAvailableFileByLinkPrefix).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(503);
	});
});
