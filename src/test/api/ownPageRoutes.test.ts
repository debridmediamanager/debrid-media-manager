import rdWrite from '@/pages/api/availability';
import adWrite from '@/pages/api/availability/ad';
import adCheck from '@/pages/api/availability/ad/check';
import adCheck2 from '@/pages/api/availability/ad/check2';
import check from '@/pages/api/availability/check';
import check2 from '@/pages/api/availability/check2';
import dlWrite from '@/pages/api/availability/dl';
import dlCheck from '@/pages/api/availability/dl/check';
import dlRemove from '@/pages/api/availability/dl/remove';
import playable from '@/pages/api/availability/playable';
import refresh from '@/pages/api/availability/refresh';
import rdRemove from '@/pages/api/availability/remove';
import libraryIdentify from '@/pages/api/library/identify';
import sponsorIdentify from '@/pages/api/sponsor/identify';
import mediainfo from '@/pages/api/torrents/mediainfo';
import { validateDmmApiKeyHeader } from '@/pages/api/zurg/auth';
import { identifyFilenames } from '@/services/contentIdentifier';
import { probeDlRelease } from '@/services/debridLink';
import { getTorrentInfo } from '@/services/realDebrid';
import { repository } from '@/services/repository';
import dlMovie from '@/test/fixtures/libraryAvailability/dl_movie.json';
import rdMovie from '@/test/fixtures/libraryAvailability/rdinfo_movie.json';
import captured from '@/test/fixtures/publicRoutes/page-and-script-requests.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { validateProblemToken } from '@/utils/problemToken';
import type { NextApiHandler, NextApiRequest } from 'next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/contentIdentifier');
vi.mock('@/utils/problemToken');
vi.mock('@/services/realDebrid', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/realDebrid')>()),
	getTorrentInfo: vi.fn(),
}));
vi.mock('@/services/debridLink', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/debridLink')>()),
	probeDlRelease: vi.fn(),
	listAllSeedboxTorrents: vi.fn(async () => []),
}));
vi.mock('@/pages/api/zurg/auth');

const HASH = 'a'.repeat(40);
const token = { dmmProblemKey: 'key', solution: 'sig' };

// The routes DMM's pages call that answer what /api/sponsor/* sells.
const routes: [string, NextApiHandler, Partial<NextApiRequest>][] = [
	[
		'availability/check',
		check,
		{ method: 'POST', body: { ...token, imdbId: 'tt0133093', hashes: [HASH] } },
	],
	['availability/check2', check2, { method: 'POST', body: { ...token, hashes: [HASH] } }],
	[
		'availability/ad/check',
		adCheck,
		{ method: 'POST', body: { ...token, imdbId: 'tt0133093', hashes: [HASH] } },
	],
	['availability/ad/check2', adCheck2, { method: 'POST', body: { ...token, hashes: [HASH] } }],
	[
		'availability/dl/check',
		dlCheck,
		{ method: 'POST', body: { ...token, imdbId: 'tt0133093', hashes: [HASH] } },
	],
	[
		'availability/dl/check (by hash)',
		dlCheck,
		{ method: 'POST', body: { ...token, hashes: [HASH] } },
	],
	[
		'availability/playable',
		playable,
		{ method: 'POST', body: { ...token, service: 'rd', hashes: [HASH] } },
	],
	// the writes and removals: what a script could forge before 2026-11-05
	[
		'availability (RD write)',
		rdWrite,
		{
			method: 'POST',
			body: { ...token, rdKey: 'R'.repeat(52), torrentId: 'WRITE', imdbId: 'tt28363783' },
		},
	],
	[
		'availability/remove',
		rdRemove,
		{
			method: 'POST',
			body: { ...token, hash: rdMovie.hash, rdKey: 'R'.repeat(52), torrentId: 'REMOVE' },
		},
	],
	[
		'availability/ad (write)',
		adWrite,
		{
			method: 'POST',
			body: {
				...token,
				hash: HASH,
				imdbId: 'tt0133093',
				filename: 'The.Matrix.1999.mkv',
				size: 9,
				status: 'Ready',
				statusCode: 4,
				completionDate: 1,
				files: [{ n: 'The.Matrix.1999.mkv', s: 9, l: 'https://alldebrid.com/f/x' }],
			},
		},
	],
	[
		'availability/dl (write)',
		dlWrite,
		{
			method: 'POST',
			body: {
				...token,
				hash: dlMovie.hashString,
				imdbId: 'tt1375666',
			},
		},
	],
	['availability/dl/remove', dlRemove, { method: 'POST', body: { ...token, hash: HASH } }],
	[
		'availability/refresh',
		refresh,
		{ method: 'POST', body: { ...token, service: 'dl', key: 'dl-token' } },
	],
	['torrents/mediainfo', mediainfo, { method: 'GET', query: { hash: HASH } }],
	[
		'library/identify',
		libraryIdentify,
		{
			method: 'POST',
			body: { items: [{ filename: 'The.Matrix.1999.1080p.BluRay.x264', hash: HASH }] },
		},
	],
];

const call = async (handler: NextApiHandler, req: Partial<NextApiRequest>, headers: object) => {
	const res = createMockResponse();
	await handler(
		createMockRequest({ ...req, headers: headers as NextApiRequest['headers'] }),
		res
	);
	return res;
};

describe('routes that serve DMM pages only', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(validateProblemToken).mockReturnValue(true);
		vi.mocked(validateDmmApiKeyHeader).mockResolvedValue(true);
		vi.mocked(identifyFilenames).mockResolvedValue([]);
		vi.mocked(probeDlRelease).mockImplementation(async (hash) =>
			hash === dlMovie.hashString
				? { cached: true, torrent: dlMovie as any }
				: { cached: false }
		);
		Object.assign(repository, {
			checkAvailability: vi.fn().mockResolvedValue([]),
			checkAvailabilityByHashes: vi.fn().mockResolvedValue([]),
			checkAvailabilityAd: vi.fn().mockResolvedValue([]),
			checkAvailabilityAdByHashes: vi.fn().mockResolvedValue([]),
			checkAvailabilityDl: vi.fn().mockResolvedValue([]),
			filterPlayableCachedHashes: vi.fn().mockResolvedValue([]),
			filterPlayableCachedHashesAd: vi.fn().mockResolvedValue([]),
			getLatestTorrentSnapshot: vi.fn().mockResolvedValue(null),
			getFilenameIdentifications: vi.fn().mockResolvedValue([]),
			getHashTitleIds: vi.fn().mockResolvedValue(new Map()),
			saveFilenameIdentifications: vi.fn().mockResolvedValue(undefined),
			upsertAvailability: vi.fn().mockResolvedValue(undefined),
			upsertAvailabilityAd: vi.fn().mockResolvedValue(undefined),
			upsertAvailabilityDl: vi.fn().mockResolvedValue(undefined),
			titleToRecord: vi.fn(async (imdbId: string) => ({ imdbId })),
			removeAvailability: vi.fn().mockResolvedValue(undefined),
			removeAvailabilityDl: vi.fn().mockResolvedValue(undefined),
			refreshAvailabilityDl: vi.fn().mockResolvedValue(0),
		});
		// a real torrents/info answer: downloaded for the write, downloading for the removal
		vi.mocked(getTorrentInfo).mockImplementation(async (_key, id) =>
			id === 'REMOVE' ? ({ ...rdMovie, status: 'downloading' } as any) : (rdMovie as any)
		);
	});

	it.each(routes)(
		'%s refuses a script, even one sending a DMM Referer',
		async (_, handler, req) => {
			const res = await call(handler, req, captured.script);
			expect(res._getStatusCode()).toBe(403);
			expect(JSON.stringify(res._getData())).toContain('/api-docs');
		}
	);

	it.each(routes)('%s answers a DMM page', async (_, handler, req) => {
		const res = await call(handler, req, captured.page);
		expect([200, 404]).toContain(res._getStatusCode());
	});

	it.each(routes)('%s refuses another site calling from a browser', async (_, handler, req) => {
		const res = await call(handler, req, { ...captured.page, 'sec-fetch-site': 'cross-site' });
		expect(res._getStatusCode()).toBe(403);
	});

	// a self-hosted DMM on a LAN address: plain http, so the browser sends no Sec-Fetch-*
	it.each(routes)('%s answers a self-hosted page over plain http', async (_, handler, req) => {
		const {
			'sec-fetch-site': _s,
			'sec-fetch-mode': _m,
			'sec-fetch-dest': _d,
			...page
		} = captured.page;
		const res = await call(handler, req, { ...page, 'x-forwarded-proto': 'http' });
		expect([200, 404]).toContain(res._getStatusCode());
	});

	it('leaves /api/sponsor/identify to the sponsor key', async () => {
		const [, , req] = routes.find(([name]) => name === 'library/identify')!;
		const res = await call(sponsorIdentify, req, captured.script);
		expect(res._getStatusCode()).toBe(200);
	});
});
