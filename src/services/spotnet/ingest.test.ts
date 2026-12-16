import { identifyFilenames, type IdentifierResult } from '@/services/contentIdentifier';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/spots-2026-12-16.json';
import { prepareSpots } from './ingest';
import type { SpotIn } from './spots';

vi.mock('@/services/contentIdentifier', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/services/contentIdentifier')>();
	return { ...actual, identifyFilenames: vi.fn() };
});
const identify = vi.mocked(identifyFilenames);

const spots = fixture.spots as SpotIn[];
const spot = (title: string) => spots.find((s) => s.title.startsWith(title))!;

const sure = (
	imdbId: string,
	title: string,
	kind: 'movie' | 'tv',
	year: number | null = null
): IdentifierResult => ({
	kind,
	confident: true,
	parsedYear: year,
	matches: [{ imdbId, title, year, score: 1 }],
});
const unsure: IdentifierResult = { confident: false, matches: [] };

beforeEach(() => {
	identify.mockReset();
});

describe('prepareSpots', () => {
	it('keeps the films and series of the whole fixture and counts what it drops', async () => {
		identify.mockImplementation(async (names) => names.map(() => unsure));
		const { rows, dropped } = await prepareSpots(spots);
		expect(dropped).toEqual({
			erotic: 3,
			'not a film or series': 4,
			'not video': 2,
			'too small for a release': 7,
		});
		expect(rows).toHaveLength(spots.length - 16);
		expect(rows.every((r) => r.kind === 'movie' || r.kind === 'show')).toBe(true);
	});

	it("takes a spot's own IMDb link and asks the identifier only about the rest", async () => {
		const champs = spot('The.Champs.2026');
		const whiplash = spot('Whiplash.2014');
		identify.mockResolvedValue([sure('tt2582802', 'Whiplash', 'movie', 2014)]);
		const now = new Date('2026-12-16T12:00:00Z');
		const { rows } = await prepareSpots([champs, whiplash], now);

		expect(identify).toHaveBeenCalledTimes(1);
		expect(identify.mock.calls[0][0]).toEqual([whiplash.title]);
		expect(rows.map((r) => [r.title, r.imdbId, r.identifiedBy, r.category])).toEqual([
			[champs.title, 'tt39385923', 'website', '2045'],
			[whiplash.title, 'tt2582802', 'identifier', '2040'],
		]);
		expect(rows[0].identifiedAt).toEqual(now);
		expect(rows[0].postedAt).toEqual(new Date(champs.postedAt * 1000));
		expect(rows[0].size).toBe(BigInt(champs.size));
	});

	it('asks with Dutch season words in the forms the identifier reads', async () => {
		const creatures = spot('All Creatures Great and Small 2020 Seizoen 7 afl.5 1080p EN+NL');
		identify.mockResolvedValue([
			sure('tt10590066', 'All Creatures Great and Small', 'tv', 2020),
		]);
		const { rows } = await prepareSpots([creatures]);
		expect(identify.mock.calls[0][0][0]).toContain('Season 7 E05');
		expect(rows[0]).toMatchObject({
			kind: 'show',
			imdbId: 'tt10590066',
			season: 7,
			episode: 5,
		});
	});

	it('leaves a spot unidentified when the identifier names a film for a series spot', async () => {
		identify.mockResolvedValue([sure('tt0000001', 'Dexter', 'movie')]);
		const { rows } = await prepareSpots([spot('Dexter Resurrection S2 Afl 6-7')]);
		expect(rows[0]).toMatchObject({
			imdbId: null,
			identifiedBy: null,
			season: 2,
			episode: 6,
			episodeEnd: 7,
		});
	});

	it('keeps an unidentified spot for a later pass when the identifier is unreachable', async () => {
		identify.mockResolvedValue(null);
		const { rows, identifierReached } = await prepareSpots([
			spot('Whiplash.2014'),
			spot('The.Champs.2026'),
		]);
		expect(identifierReached).toBe(false);
		expect(rows.map((r) => [r.imdbId, r.identifiedAt === null])).toEqual([
			[null, true],
			['tt39385923', false],
		]);
	});

	it('drops an XXX-tagged film spot, but not a film titled xXx', async () => {
		const film = spot('Whiplash.2014');
		const tagged = {
			...film,
			messageId: 'tagged@spot.net',
			title: 'Some.Film.2026.XXX.1080p.WEB',
		};
		const xxx = { ...film, messageId: 'xxx@spot.net', title: 'xXx.2002.1080p.BluRay.x264' };
		identify.mockResolvedValue([unsure, sure('tt0295701', 'xXx', 'movie', 2002)]);
		const { rows, dropped } = await prepareSpots([tagged, xxx]);
		expect(dropped).toEqual({ adult: 1 });
		expect(rows.map((r) => r.imdbId)).toEqual(['tt0295701']);
	});
});
