import handler from '@/pages/api/nzb2rd/download';
import { _resetTokenSecretForTest, encryptReleaseId } from '@/services/newznab/opaqueId';
import { fetchNzb } from '@/services/nzb2rd';
import { repository } from '@/services/repository';
import recordedMarkers from '@/test/fixtures/transfers/failed-marker-polls-2026-10-07.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/nzb2rd', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/nzb2rd')>();
	return { ...actual, fetchNzb: vi.fn() };
});

// Passed through, and recorded: it is the first thing the route does once the
// NZB has been cleaned.
const blocklistCheck = vi.hoisted(() => ({ onCall: () => {} }));
vi.mock('@/services/takedown/blocklist', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/takedown/blocklist')>();
	return {
		...actual,
		isNzbBlocked: (...args: Parameters<typeof actual.isNzbBlocked>) => {
			blocklistCheck.onCall();
			return actual.isNzbBlocked(...args);
		},
	};
});

const mockFetchNzb = vi.mocked(fetchNzb);

/** As DrunkenSlug serves it: watermarked head, DOCTYPE, poster and date. */
const RAW = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE nzb PUBLIC "-//newzBin//DTD NZB 1.1//EN" "http://www.newzbin.com/DTD/nzb/nzb-1.1.dtd">
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
	<head><meta type="tag">0a624180.27889905291</meta></head>
	<file poster="JWPKEi710Ds54@9WtdHEzo.2h0" date="1788097954" subject="[1/1] - &quot;My.File.mkv&quot; yEnc (1/1)">
		<groups><group>alt.binaries.test</group></groups>
		<segments><segment bytes="739000" number="1">part1@news</segment></segments>
	</file>
</nzb>`;

const run = async (query: Record<string, string>, method = 'GET') => {
	const req = createMockRequest({ method, query });
	const res = createMockResponse();
	await handler(req as any, res as any);
	return res;
};

beforeEach(() => {
	vi.stubEnv('NEWZNAB_TOKEN_SECRET', 'a'.repeat(64));
	_resetTokenSecretForTest();
	vi.clearAllMocks();
	mockFetchNzb.mockResolvedValue(RAW);
	vi.mocked(repository).getUsenetCopies = vi.fn().mockResolvedValue([]);
	vi.mocked(repository).getNzb2rdTransfers = vi.fn().mockResolvedValue([]);
	vi.mocked(repository).getUsenetDead = vi.fn().mockResolvedValue([]);
});

afterAll(() => {
	vi.unstubAllEnvs();
	_resetTokenSecretForTest();
});

describe('GET /api/nzb2rd/download', () => {
	it('serves the release with the indexer watermark gone', async () => {
		const res = await run({ id: 'ds:abc123', title: 'My.Release.1080p' });

		expect(res.status).toHaveBeenCalledWith(200);
		const body = res._getData() as string;
		expect(body).not.toContain('0a624180.27889905291');
		expect(body).not.toContain('poster=');
		expect(body).not.toMatch(/DOCTYPE/i);
		// The articles are what makes it the same download.
		expect(body).toContain('<segment bytes="739000" number="1">part1@news</segment>');
		expect(body).toContain('<groups>');
		expect(mockFetchNzb).toHaveBeenCalledWith('ds:abc123');
	});

	it('names the file after the release and says what came off', async () => {
		const res = await run({ id: 'ds:abc123', title: 'My.Release.1080p' });

		const headers = res._getHeaders();
		expect(headers['Content-Type']).toBe('application/x-nzb; charset=utf-8');
		expect(headers['Content-Disposition']).toContain('filename="My.Release.1080p.nzb"');
		expect(headers['Content-Disposition']).toContain("filename*=UTF-8''My.Release.1080p.nzb");
		// Which metas, comments or DOCTYPE came off tells one server's NZBs from another's.
		expect(headers['X-Nzb-Removed']).toBe('identifying metadata');
	});

	it('falls back to the release id when no title is given', async () => {
		const res = await run({ id: 'ds:abc123' });

		expect(res._getHeaders()['Content-Disposition']).toContain(
			`filename="${encryptReleaseId('ds', 'abc123')}.nzb"`
		);
	});

	// A colon is illegal in a filename on Windows and is what separates the
	// indexer prefix from the native id, so it cannot simply be passed through.
	it('keeps a quote or a control character out of the header', async () => {
		const res = await run({ id: 'ds:abc123', title: 'Quote".And\\Slash' });

		const disposition = res._getHeaders()['Content-Disposition'];
		expect(disposition).toContain('filename="Quote.AndSlash.nzb"');
		// A quote or backslash inside the value would end the parameter early and
		// leave the rest of the header to be read as syntax.
		expect(/filename="([^"]*)"/.exec(disposition)?.[1]).not.toMatch(/["\\]/);
	});

	// For ten minutes: a swap for a copy, or a changed meta, must not be served stale
	// for an hour.
	it('lets the edge cache it briefly, since every caller gets the same bytes', async () => {
		const res = await run({ id: 'ds:abc123' });

		expect(res._getHeaders()['Cache-Control']).toBe(
			'public, s-maxage=600, stale-while-revalidate=86400'
		);
	});

	it('rejects anything that is not an indexer result id', async () => {
		for (const id of ['', 'has spaces', 'x'.repeat(129), 'semi;colon']) {
			const res = await run({ id });
			expect(res.status).toHaveBeenCalledWith(400);
		}
		expect(mockFetchNzb).not.toHaveBeenCalled();
	});

	it('rejects a method other than GET', async () => {
		const res = await run({ id: 'ds:abc123' }, 'POST');

		expect(res.status).toHaveBeenCalledWith(405);
		expect(mockFetchNzb).not.toHaveBeenCalled();
	});

	it('reports an indexer that would not serve the NZB', async () => {
		mockFetchNzb.mockRejectedValue(new Error('DrunkenSlug refused the NZB: No such item'));

		const res = await run({ id: 'ds:abc123' });

		expect(res.status).toHaveBeenCalledWith(502);
		expect(res._getData()).toEqual({
			error: 'Could not download the NZB from the indexer',
		});
	});

	// Both readers reject an NZB with no articles in it, so it is better refused
	// here than saved and opened in SABnzbd.
	it('refuses to serve a document with nothing to download', async () => {
		mockFetchNzb.mockResolvedValue('<nzb></nzb>');

		const res = await run({ id: 'ds:abc123' });

		expect(res.status).toHaveBeenCalledWith(502);
		expect(String((res._getData() as { error: string }).error)).toContain('not an NZB');
	});

	it('lets other requests run while it cleans a large NZB', async () => {
		// On 2026-10-04 dmm_web replicas missed their health probe and were shut
		// down while cleaning big NZBs: a 70 MB one held the event loop for over a
		// second. This one is RAW's shape at ~12 MB: 40 rar volumes and one
		// single-file post of a large video.
		const segment = (n: number) =>
			`<segment bytes="739000" number="${n}">${n}.JWPKEi710Ds54@9WtdHEzo.2h0</segment>`;
		const file = (subject: string, count: number) =>
			`<file poster="JWPKEi710Ds54@9WtdHEzo.2h0" date="1788097954" subject="${subject}">
		<groups><group>alt.binaries.test</group></groups>
		<segments>${Array.from({ length: count }, (_, i) => segment(i + 1)).join('')}</segments>
	</file>`;
		const files = Array.from({ length: 40 }, (_, i) =>
			file(`[${i + 1}/41] - &quot;Big.Release.part${i + 1}.rar&quot; yEnc (1/1000)`, 1000)
		);
		files.push(file('[41/41] - &quot;Big.Release.mkv&quot; yEnc (1/60000)', 60000));
		const big = RAW.replace(/<file[\s\S]*<\/file>/, files.join('\n'));

		let turns = 0;
		let ticking = true;
		const tick = () => {
			turns++;
			if (ticking) setImmediate(tick);
		};
		let turnsWhileCleaning = -1;
		let turnsAtFetch = 0;
		mockFetchNzb.mockImplementation(async () => {
			turnsAtFetch = turns;
			return big;
		});
		blocklistCheck.onCall = () => {
			turnsWhileCleaning = turns - turnsAtFetch;
		};
		setImmediate(tick);
		try {
			const res = await run({ id: 'ds:abc123', title: 'Big.Release' });
			expect(res.status).toHaveBeenCalledWith(200);
		} finally {
			ticking = false;
			blocklistCheck.onCall = () => {};
		}

		expect(turnsWhileCleaning).toBeGreaterThan(1);
	});
});

// nzb2rd fetches a release's next copy here when one's articles are gone. A copy
// an earlier job already found dead (the marker as production wrote it on
// 2026-10-07) is swapped for one that is not.
describe('GET /api/nzb2rd/download of a posting known dead', () => {
	it('serves its first copy not known dead', async () => {
		const mockRepo = vi.mocked(repository);
		mockRepo.getUsenetCopies = vi.fn().mockResolvedValue(['ah:b', 'ds:c']);
		mockRepo.getNzb2rdTransfers = vi
			.fn()
			.mockResolvedValue([{ ...recordedMarkers.markers[2], releaseId: 'ds:abc123' }]);

		const res = await run({ id: 'ds:abc123', title: 'My.Release.1080p' });

		expect(res.status).toHaveBeenCalledWith(200);
		expect(mockFetchNzb).toHaveBeenCalledWith('ah:b');
		expect(res._getHeaders()['Content-Disposition']).toContain(
			'filename="My.Release.1080p.nzb"'
		);
		// The rest for nzb2rd to fall back to, the dead one last.
		expect(res._getData()).toContain(
			`<meta type="x-dmm-alternates">${encryptReleaseId('ds', 'c')},${encryptReleaseId('ds', 'abc123')}</meta>`
		);
		// Named as what it is, so a report of it marks the copy.
		expect(res._getData()).toContain(
			`<meta type="x-dmm-id">${encryptReleaseId('ah', 'b')}</meta>`
		);
	});
});

describe('GET /api/nzb2rd/download naming the other postings', () => {
	const mockRepo = vi.mocked(repository);

	it('lists them in a <head> it adds to the NZB', async () => {
		mockRepo.getUsenetCopies = vi.fn().mockResolvedValue(['ah:b', 'ds:c']);

		const res = await run({ id: 'ds:abc123', title: 'My.Release.1080p' });

		expect(res._getData()).toMatch(
			/<nzb [^>]*>\n\t<head>\n\t\t<meta type="x-dmm-id">[\w-]+<\/meta>\n\t\t<meta type="x-dmm-alternates">[\w-]+,[\w-]+<\/meta>\n\t<\/head>\n\t<file /
		);
	});

	it('names only the posting itself for a release posted once', async () => {
		const res = await run({ id: 'ds:abc123', title: 'My.Release.1080p' });
		expect(res._getData()).toContain(
			`<meta type="x-dmm-id">${encryptReleaseId('ds', 'abc123')}</meta>`
		);
		expect(res._getData()).not.toContain('x-dmm-alternates');
	});

	// The meta and the file name reach whoever is handed the NZB, and `ds:` names a server.
	it('leaves the ids out when no secret is set to hide them with', async () => {
		vi.stubEnv('NEWZNAB_TOKEN_SECRET', '');
		_resetTokenSecretForTest();
		const res = await run({ id: 'ds:abc123' });

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res._getData()).not.toMatch(/x-dmm|abc123/);
		expect(res._getHeaders()['Content-Disposition']).toContain('filename="release.nzb"');
	});

	it('names no indexer prefix in what a title page downloads, title or none', async () => {
		mockRepo.getUsenetCopies = vi.fn().mockResolvedValue(['ah:b']);

		const res = await run({ id: 'ds:abc123' });
		expect(res._getData()).toContain(
			`<meta type="x-dmm-id">${encryptReleaseId('ds', 'abc123')}</meta>`
		);
		expect(res._getData()).toContain(
			`<meta type="x-dmm-alternates">${encryptReleaseId('ah', 'b')}</meta>`
		);
		expect(res._getData()).not.toMatch(/ds:|ah:|abc123/);
		expect(res._getHeaders()['Content-Disposition']).not.toMatch(/ds|abc123/);
	});

	// The copies a Newznab grab lists are tokens, and nzb2rd fetches them back here.
	it('takes a Newznab token, and answers with tokens', async () => {
		mockRepo.getUsenetCopies = vi.fn().mockResolvedValue(['ah:b']);

		const res = await run({ id: encryptReleaseId('ds', 'abc123'), title: 'My.Release.1080p' });

		expect(mockRepo.getUsenetCopies).toHaveBeenCalledWith('ds:abc123');
		expect(mockFetchNzb).toHaveBeenCalledWith('ds:abc123');
		expect(res._getData()).toContain(
			`<meta type="x-dmm-alternates">${encryptReleaseId('ah', 'b')}</meta>`
		);
		expect(res._getData()).toContain(
			`<meta type="x-dmm-id">${encryptReleaseId('ds', 'abc123')}</meta>`
		);
		expect(res._getData()).not.toContain('ah:b');
		expect(res._getData()).not.toContain('ds:abc123');
	});
});
