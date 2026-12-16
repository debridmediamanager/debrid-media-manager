import handler from '@/pages/api/newznab/spots';
import { identifyFilenames } from '@/services/contentIdentifier';
import fixture from '@/services/spotnet/__fixtures__/spots-2026-12-16.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const table = vi.hoisted(() => ({
	added: [] as { messageId: string }[],
	removed: [] as string[],
	spotters: [] as string[],
}));
vi.mock('@/services/database/usenetSpots', () => ({
	UsenetSpotService: class {
		async addSpots(rows: { messageId: string }[]) {
			table.added.push(...rows);
			return rows.length;
		}
		async removeSpots(ids: string[]) {
			table.removed.push(...ids);
			return ids.length;
		}
		async removeSpotters(keys: string[]) {
			table.spotters.push(...keys);
			return 0;
		}
	},
}));
vi.mock('@/services/contentIdentifier', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/contentIdentifier')>();
	return { ...actual, identifyFilenames: vi.fn() };
});

const SECRET = 's'.repeat(40);

async function post(body: unknown, auth = `Bearer ${SECRET}`) {
	const req = createMockRequest({ method: 'POST', body, headers: { authorization: auth } });
	const res = createMockResponse();
	await handler(req as never, res as never);
	return res;
}

beforeEach(() => {
	process.env.SPOTNET_INGEST_SECRET = SECRET;
	table.added = [];
	table.removed = [];
	table.spotters = [];
	vi.mocked(identifyFilenames).mockImplementation(async (names) =>
		names.map(() => ({ confident: false, matches: [] }))
	);
});
afterEach(() => {
	delete process.env.SPOTNET_INGEST_SECRET;
});

describe('POST /api/newznab/spots', () => {
	it('refuses a caller without the secret, and everyone while it is unset', async () => {
		expect((await post({ spots: [] }, 'Bearer wrong'))._getStatusCode()).toBe(401);
		delete process.env.SPOTNET_INGEST_SECRET;
		expect((await post({ spots: [] }))._getStatusCode()).toBe(401);
	});

	it('stores the films and series of a batch of real spots and removes withdrawn ones', async () => {
		const spots = fixture.spots.map(({ case: _case, number: _number, ...spot }) => spot);
		const res = await post({
			spots,
			disposals: fixture.disposals.map((d) => d.target),
			blacklist: ['somekey'],
		});
		expect(res._getStatusCode()).toBe(200);
		const answer = res._getData() as { identified: number };
		expect(answer).toMatchObject({
			received: spots.length,
			kept: spots.length - 16,
			added: spots.length - 16,
			dropped: {
				erotic: 3,
				'not a film or series': 4,
				'not video': 2,
				'too small for a release': 7,
			},
			identifierReached: true,
		});
		expect(answer.identified).toBeGreaterThan(0);
		expect(table.removed).toEqual(fixture.disposals.map((d) => d.target));
		expect(table.spotters).toEqual(['somekey']);
	});

	it('rejects a malformed spot before storing anything', async () => {
		const [first] = fixture.spots;
		const res = await post({ spots: [{ ...first, nzbSegments: ['<bad id>'] }] });
		expect(res._getStatusCode()).toBe(400);
		expect(table.added).toEqual([]);
	});
});
