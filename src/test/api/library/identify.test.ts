import handler, { MAX_ITEMS } from '@/pages/api/library/identify';
import { identifyFilenames, type IdentifierResult } from '@/services/contentIdentifier';
import { cachedSources } from '@/services/placement';
import { repository } from '@/services/repository';
import dateRange from '@/test/fixtures/contentIdentifier/date-range-2026-11-05.json';
import languageTag from '@/test/fixtures/contentIdentifier/language-tag-2026-12-14.json';
import guards from '@/test/fixtures/contentIdentifier/library-guards-2026-10-12.json';
import sameTitle from '@/test/fixtures/contentIdentifier/same-title-2026-10-18.json';
import onePiece from '@/test/fixtures/contentIdentifier/same-title-one-piece-2026-10-18.json';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { createHash } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/repository');
vi.mock('@/services/contentIdentifier', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/services/contentIdentifier')>()),
	identifyFilenames: vi.fn(),
}));

vi.mock('@/services/placement', () => ({ cachedSources: { find: vi.fn(), show: vi.fn() } }));

const mockRepository = vi.mocked(repository);
const mockFind = vi.mocked(cachedSources.find);
const mockShow = vi.mocked(cachedSources.show);
const mockIdentify = vi.mocked(identifyFilenames);

// real library names; the second is a sequel DMM users had filed under the original
const MAD_MAX =
	'Mad.Max.Fury.Road.2015.2160p.BluRay.x265.10bit.SDR.DTS-HD.MA.TrueHD.7.1.Atmos-SWTYBLZ';
const QUANTUMANIA = 'Ant-Man.and.the.Wasp.Quantumania.2023.2160p.MA.WEB-DL.DDP5.1.Atmos.DV.HDR10';
const SAMPLE = '00000';
// from ymsita's RD library (2026-10-11): an episode the library filed as a movie, and a
// Russian title the identifier ranked right but not confidently (p 0.46), which
// AvailableAd maps to the same film by hash
const TOWER = '[SubsPlease] Tower of God S2 - 01 (1080p) [D0A6D666].mkv';
const DURACKAJA = 'Eta-durackaja-ljubov.2011.MPEG-4-AVC.BluRay-Remux(1080p).mkv';
const DURACKAJA_HASH = '71aaba52718e52ca9f9b3744291a7f1c28cf93a2';
const H1 = 'a'.repeat(40);
const H2 = 'B'.repeat(40);
const key = (name: string) => createHash('sha1').update(`auto4:${name}`).digest('hex');

const confident = (
	imdbId: string,
	title: string,
	year: number,
	kind: 'movie' | 'tv' = 'movie'
) => ({
	kind,
	probability: 0.97,
	confident: true,
	matches: [{ imdbId, title, year, score: 4.2 }],
});

async function call(body: unknown) {
	const req = createMockRequest({ method: 'POST', body });
	const res = createMockResponse();
	await handler(req, res);
	return res;
}

const storedMadMax = {
	hash: H1,
	titleKey: key(MAD_MAX),
	filename: MAD_MAX,
	kind: 'movie',
	imdbId: 'tt1392190',
	title: 'Mad Max: Fury Road',
	year: 2015,
	score: 0.99,
	confident: true,
};

describe('/api/library/identify', () => {
	beforeEach(() => {
		mockRepository.getFilenameIdentifications = vi.fn().mockResolvedValue([]);
		mockRepository.saveFilenameIdentifications = vi.fn().mockResolvedValue(1);
		mockRepository.getHashTitleIds = vi.fn().mockResolvedValue(new Map());
		mockRepository.confirmFilenameIdentifications = vi.fn().mockResolvedValue(undefined);
		mockFind.mockResolvedValue(null);
		mockShow.mockResolvedValue(null);
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	it('refuses bodies that are not 1-500 named items', async () => {
		expect((await call({})).status).toHaveBeenCalledWith(400);
		expect((await call({ items: [] })).status).toHaveBeenCalledWith(400);
		expect((await call({ items: [{ hash: H1 }] })).status).toHaveBeenCalledWith(400);
		expect(
			(await call({ items: [{ filename: MAD_MAX, kind: 'music' }] })).status
		).toHaveBeenCalledWith(400);
		const tooMany = Array.from({ length: MAX_ITEMS + 1 }, () => ({ filename: MAD_MAX }));
		expect((await call({ items: tooMany })).status).toHaveBeenCalledWith(400);
		expect(mockIdentify).not.toHaveBeenCalled();
	});

	it('answers stored releases without asking the identifier', async () => {
		mockRepository.getFilenameIdentifications = vi.fn().mockResolvedValue([storedMadMax]);
		// an older page still sends its guess; it changes nothing
		const res = await call({ items: [{ hash: H1, filename: MAD_MAX, kind: 'movie' }] });

		expect(mockRepository.getFilenameIdentifications).toHaveBeenCalledWith([
			{ hash: H1, titleKey: key(MAD_MAX) },
		]);
		expect(mockIdentify).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			results: [
				{ imdbId: 'tt1392190', title: 'Mad Max: Fury Road', year: 2015, kind: 'movie' },
			],
			complete: true,
		});
	});

	// Before short films joined the identifier's titles (content-identifier 65c8930, 2026-11-14)
	// it named this real release "Saint" (tt1167675) and was sure of it; DMM kept serving that.
	it('asks again about answers stored before short films could be named', async () => {
		const SINTEL = 'Sintel.2010.4K.DMRip.x264.DD.DTS.SRT-MaLLIeHbKa.mkv';
		const stale = {
			...storedMadMax,
			titleKey: createHash('sha1').update(`auto3:${SINTEL}`).digest('hex'),
			filename: SINTEL,
			imdbId: 'tt1167675',
			title: 'Saint',
			year: 2010,
		};
		// the table answers only the keys it is asked for
		mockRepository.getFilenameIdentifications = vi.fn(async (keys) =>
			keys.some((k: { titleKey: string }) => k.titleKey === stale.titleKey) ? [stale] : []
		);
		mockIdentify.mockResolvedValue([confident('tt1727587', 'Sintel', 2010)]);

		const res = await call({ items: [{ hash: H1, filename: SINTEL }] });

		expect(mockIdentify).toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith(
			expect.objectContaining({
				results: [expect.objectContaining({ imdbId: 'tt1727587', title: 'Sintel' })],
			})
		);
	});

	it("reads a stored show's seasons from the name it was asked under", async () => {
		const name =
			'This Is Us (2016) Season 1-6 S01-S06 (1080p AMZN WEB-DL x265 HEVC 10bit EAC3 5.1 Silence)';
		mockRepository.getFilenameIdentifications = vi.fn().mockResolvedValue([
			{
				...storedMadMax,
				titleKey: key(name),
				filename: name,
				kind: 'tv',
				imdbId: 'tt5555260',
				title: 'This Is Us',
				year: 2016,
			},
		]);
		const res = await call({ items: [{ hash: H1, filename: name }] });

		expect(mockIdentify).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			results: [
				{
					imdbId: 'tt5555260',
					title: 'This Is Us',
					year: 2016,
					kind: 'tv',
					seasons: [1, 2, 3, 4, 5, 6],
				},
			],
			complete: true,
		});
	});

	it('asks once for movies and shows alike and returns the kind the service found', async () => {
		mockIdentify.mockResolvedValue([
			confident('tt10954600', 'Ant-Man and the Wasp: Quantumania', 2023),
			confident('tt12057106', 'Tower of God', 2020, 'tv'),
			{
				kind: 'movie',
				probability: 0.01,
				confident: false,
				matches: [{ imdbId: 'tt0000001', title: 'Le Million', year: 1931, score: 0.1 }],
			},
		]);
		const res = await call({
			items: [
				{ hash: H2, filename: QUANTUMANIA },
				{ hash: H1, filename: TOWER },
				{ filename: SAMPLE }, // hashless (Premiumize): answered, not stored
				{ filename: QUANTUMANIA },
			],
		});

		// one question per distinct filename
		expect(mockIdentify).toHaveBeenCalledExactlyOnceWith([QUANTUMANIA, TOWER, SAMPLE]);
		const quantumania = {
			imdbId: 'tt10954600',
			title: 'Ant-Man and the Wasp: Quantumania',
			year: 2023,
			kind: 'movie',
		};
		expect(res.json).toHaveBeenCalledWith({
			results: [
				quantumania,
				// a fansub's `S2 - 01` is season 2 alone, not seasons 1 to 2
				{
					imdbId: 'tt12057106',
					title: 'Tower of God',
					year: 2020,
					kind: 'tv',
					seasons: [2],
				},
				null,
				quantumania,
			],
			complete: true,
		});
		expect(mockRepository.saveFilenameIdentifications).toHaveBeenCalledWith([
			expect.objectContaining({
				hash: H2.toLowerCase(),
				titleKey: key(QUANTUMANIA),
				kind: 'movie',
				imdbId: 'tt10954600',
				score: 0.97,
				confident: true,
			}),
			expect.objectContaining({
				hash: H1,
				kind: 'tv',
				imdbId: 'tt12057106',
				confident: true,
			}),
		]);
	});

	it('names a release the service ranked first but doubted when DMM maps its hash there', async () => {
		const doubted = (imdbId: string, title: string) => ({
			kind: 'movie' as const,
			probability: 0.46,
			confident: false,
			matches: [{ imdbId, title, year: 2011, score: -0.02 }],
		});
		mockIdentify.mockResolvedValue([
			doubted('tt1570728', 'Crazy, Stupid, Love.'),
			doubted('tt0000002', 'Someone Else'),
		]);
		mockRepository.getHashTitleIds = vi.fn().mockResolvedValue(
			new Map([
				[DURACKAJA_HASH, new Set(['tt1541874', 'tt1570728'])],
				[H1, new Set(['tt9999999'])],
			])
		);
		const res = await call({
			items: [
				{ hash: DURACKAJA_HASH, filename: DURACKAJA },
				{ hash: H1, filename: 'Some.Other.2011' },
			],
		});

		expect(mockRepository.getHashTitleIds).toHaveBeenCalledWith([DURACKAJA_HASH, H1]);
		expect(res.json).toHaveBeenCalledWith({
			results: [
				{ imdbId: 'tt1570728', title: 'Crazy, Stupid, Love.', year: 2011, kind: 'movie' },
				null,
			],
			complete: true,
		});
		expect(mockRepository.saveFilenameIdentifications).toHaveBeenCalledWith([
			expect.objectContaining({ hash: DURACKAJA_HASH, confident: true }),
			expect.objectContaining({ hash: H1, confident: false }),
		]);
	});

	it('does not take an agreement the filename year contradicts', async () => {
		// the service ranked the 1992 sequel first; a mis-filed Available row agrees with it
		const PET =
			'Pet.Sematary.2019.PROPER.2160p.BluRay.REMUX.HEVC.DTS-HD.MA.TrueHD.7.1.Atmos-FGT.mkv';
		const PET_HASH = '40f606ca3aa415cd4b94905012f167823274b8fe';
		mockIdentify.mockResolvedValue([
			{
				kind: 'movie',
				probability: 0.04,
				parsedYear: 2019,
				confident: false,
				matches: [
					{ imdbId: 'tt0105128', title: 'Pet Sematary II', year: 1992, score: 3.44 },
				],
			},
		]);
		mockRepository.getHashTitleIds = vi
			.fn()
			.mockResolvedValue(
				new Map([[PET_HASH, new Set(['tt0837563', 'tt0105128', 'tt0098084'])]])
			);
		const res = await call({ items: [{ hash: PET_HASH, filename: PET }] });
		expect(res.json).toHaveBeenCalledWith({ results: [null], complete: true });
	});

	// one zurg's library listed a release twice, and every placement of it answered 500, 107 times
	// in 30 hours (2026-12-24): the second copy was read as already stale
	it('takes a backed doubt listed twice in one call', async () => {
		const name = 'Some.Show.S01E01.1080p';
		mockRepository.getFilenameIdentifications = vi.fn().mockResolvedValue([
			{
				hash: H1,
				titleKey: key(name),
				filename: name,
				kind: 'tv',
				imdbId: 'tt0000009',
				title: 'Some Show',
				year: 2024,
				score: 0.5,
				confident: false,
			},
		]);
		mockRepository.getHashTitleIds = vi
			.fn()
			.mockResolvedValue(new Map([[H1, new Set(['tt0000009'])]]));
		mockIdentify.mockResolvedValue([
			{
				kind: 'tv',
				probability: 0.5,
				parsedYear: null,
				confident: false,
				matches: [{ imdbId: 'tt0000009', title: 'Some Show', year: 2024, score: 1 }],
			},
		]);

		const item = { hash: H1, filename: name };
		const res = await call({ items: [item, item] });
		const named = expect.objectContaining({ imdbId: 'tt0000009', kind: 'tv' });
		expect(res.json).toHaveBeenCalledWith({ results: [named, named], complete: true });
	});

	// ymsita's library, 2026-10-12: a One Piece Log episode stored as doubted the day
	// before TorrentSnapshot joined the hash map; without a second look it stayed unnamed
	it('asks again about a doubted stored answer the hash map has come to back', async () => {
		const LOG = '[SubsPlease] One Piece Log - Fish-Man Island Saga - 03 (1080p) [B9C6C448].mkv';
		const LOG_HASH = '6ca1db218506e01169db19d971dfb7b967c1182a';
		const doubtedRow = (hash: string, filename: string, imdbId: string) => ({
			hash,
			titleKey: key(filename),
			filename,
			kind: 'tv',
			imdbId,
			title: 'One Piece Log: Fish-Man Island Saga',
			year: 2024,
			score: 0.57,
			confident: false,
		});
		mockRepository.getFilenameIdentifications = vi
			.fn()
			.mockResolvedValue([
				doubtedRow(LOG_HASH, LOG, 'tt33992229'),
				doubtedRow(H1, 'Unbacked.S01', 'tt0000009'),
			]);
		mockRepository.getHashTitleIds = vi
			.fn()
			.mockResolvedValue(new Map([[LOG_HASH, new Set(['tt0388629', 'tt33992229'])]]));
		mockIdentify.mockResolvedValue([
			{
				kind: 'tv',
				probability: 0.57,
				parsedYear: null,
				confident: false,
				matches: [
					{
						imdbId: 'tt33992229',
						title: 'One Piece Log: Fish-Man Island Saga',
						year: 2024,
						score: 1,
					},
				],
			},
		]);

		const res = await call({
			items: [
				{ hash: LOG_HASH, filename: LOG },
				{ hash: H1, filename: 'Unbacked.S01' },
			],
		});

		// only the backed row is asked again; the other stays a stored doubt
		expect(mockIdentify).toHaveBeenCalledExactlyOnceWith([LOG]);
		expect(res.json).toHaveBeenCalledWith({
			results: [
				{
					imdbId: 'tt33992229',
					title: 'One Piece Log: Fish-Man Island Saga',
					year: 2024,
					kind: 'tv',
					// an arc and an episode name no season page
					seasons: [],
				},
				null,
			],
			complete: true,
		});
		expect(mockRepository.confirmFilenameIdentifications).toHaveBeenCalledWith([
			expect.objectContaining({ hash: LOG_HASH, titleKey: key(LOG), confident: true }),
		]);
	});

	// a library lists one hash under two names when providers name it differently
	// (production holds 403 such hashes); asking one again must leave the other alone
	it('asks again only the stored name the hash map backs, not every name of its hash', async () => {
		const RD_NAME = 'The.Hobbit.The.Desolation.of.Smaug.2013.EXTENDED.2160p.BluRay.REMUX';
		const AD_NAME = 'Kolekcja Hobbit 2012-2014 [10Bit EXTENDED] [2160p.BluRay.H265]';
		mockRepository.getFilenameIdentifications = vi.fn().mockResolvedValue([
			{
				hash: H1,
				titleKey: key(RD_NAME),
				filename: RD_NAME,
				kind: 'movie',
				imdbId: 'tt1170358',
				title: 'The Hobbit: The Desolation of Smaug',
				year: 2013,
				score: 0.6,
				confident: false,
			},
		]);
		mockRepository.getHashTitleIds = vi
			.fn()
			.mockResolvedValue(new Map([[H1, new Set(['tt1170358'])]]));
		mockIdentify.mockResolvedValue([
			{
				...confident('tt1170358', 'The Hobbit: The Desolation of Smaug', 2013),
				parsedYear: 2013,
			},
			confident('tt0903624', 'The Hobbit: An Unexpected Journey', 2012),
		]);

		await call({
			items: [
				{ hash: H1, filename: RD_NAME },
				{ hash: H1, filename: AD_NAME },
			],
		});

		// the new name is stored as new; only the stored one is overwritten
		expect(mockRepository.saveFilenameIdentifications).toHaveBeenCalledWith([
			expect.objectContaining({ titleKey: key(AD_NAME) }),
		]);
		expect(mockRepository.confirmFilenameIdentifications).toHaveBeenCalledWith([
			expect.objectContaining({ titleKey: key(RD_NAME), confident: true }),
		]);
	});

	// the service's real answers for names production stored as confident and wrong
	// (a remake decades off the filename's year, a box set named as one of its films,
	// an album named as the band's concert film, a JAV code), and for names that must
	// keep their title: festival-year gaps, xXx, THX-1138, a Criterion Collection
	it('names only the releases the guards let through, from real service answers', async () => {
		mockIdentify.mockResolvedValue(guards.cases.map((c) => c.response as IdentifierResult));
		const res = await call({ items: guards.cases.map((c) => ({ filename: c.filename })) });

		const { results } = vi.mocked(res.json).mock.calls[0][0];
		const titled = guards.cases.map((c, n) => [c.filename, results[n] !== null]);
		expect(titled).toEqual(guards.cases.map((c) => [c.filename, c.titled]));
	});

	// a shared hashlist's `Frolicme.com 2016-2017 1080p` came back confident as the film
	// 2016: the service read the year range as the title; films titled by a year keep theirs
	it('does not take a year range in the name for a film titled by one of its years', async () => {
		mockIdentify.mockResolvedValue(dateRange.cases.map((c) => c.response as IdentifierResult));
		const res = await call({ items: dateRange.cases.map((c) => ({ filename: c.filename })) });

		const { results } = vi.mocked(res.json).mock.calls[0][0];
		const titled = dateRange.cases.map((c, n) => [c.filename, results[n] !== null]);
		expect(titled).toEqual(dateRange.cases.map((c) => [c.filename, c.titled]));
	});

	it('does not let the hash map name a box set as one of its films', async () => {
		const DIRTY_HARRY = guards.cases.find((c) => c.filename.startsWith('The Dirty Harry'))!;
		mockIdentify.mockResolvedValue([
			{ ...(DIRTY_HARRY.response as IdentifierResult), confident: false },
		]);
		mockRepository.getHashTitleIds = vi
			.fn()
			.mockResolvedValue(new Map([[H1, new Set([DIRTY_HARRY.response.matches[0].imdbId])]]));
		const res = await call({ items: [{ hash: H1, filename: DIRTY_HARRY.filename }] });
		expect(res.json).toHaveBeenCalledWith({ results: [null], complete: true });
	});

	// production, 2026-10-12: a misspelt box set the hash map agreed was The Matrix
	it('refuses a box set spelt Triology', async () => {
		const MATRIX = guards.cases.find((c) => c.filename.startsWith('The.Matrix.Triology'))!;
		mockIdentify.mockResolvedValue([MATRIX.response as IdentifierResult]);
		mockRepository.getHashTitleIds = vi
			.fn()
			.mockResolvedValue(new Map([[H1, new Set([MATRIX.response.matches[0].imdbId])]]));
		const res = await call({ items: [{ hash: H1, filename: MATRIX.filename }] });
		expect(res.json).toHaveBeenCalledWith({ results: [null], complete: true });
	});

	it('still serves stored answers when the identifier is down', async () => {
		mockRepository.getFilenameIdentifications = vi.fn().mockResolvedValue([storedMadMax]);
		mockIdentify.mockResolvedValue(null);
		const res = await call({
			items: [
				{ hash: H1, filename: MAD_MAX },
				{ hash: H2, filename: QUANTUMANIA },
			],
		});

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			results: [
				{ imdbId: 'tt1392190', title: 'Mad Max: Fury Road', year: 2015, kind: 'movie' },
				null,
			],
			complete: false,
		});
		expect(mockRepository.saveFilenameIdentifications).toHaveBeenCalledWith([]);
	});

	// zurg-usenet on fun, 2026-10-18: IMDb lists Dragon Ball Z twice (1989 and its 1996 dub),
	// so the service doubts both, and for the S04 pack ranks the dub first. TMDB knows only
	// the 1989 show, which is the one to take.
	it('takes the one title TMDB knows when IMDb lists the name twice', async () => {
		mockIdentify.mockResolvedValue(sameTitle.cases.map((c) => c.response as IdentifierResult));
		const finds = sameTitle.find as Record<string, unknown>;
		mockFind.mockImplementation(async (imdbId) => finds[imdbId] ?? null);
		const res = await call({
			items: sameTitle.cases.map((c, n) => ({ hash: n ? H2 : null, filename: c.filename })),
		});

		const dbz = { imdbId: 'tt0121220', title: 'Dragon Ball Z', year: 1989, kind: 'tv' };
		expect(res.json).toHaveBeenCalledWith({
			results: [
				{ ...dbz, seasons: [1] },
				{ ...dbz, seasons: [4] },
			],
			complete: true,
		});
		expect(mockRepository.saveFilenameIdentifications).toHaveBeenCalledWith([
			expect.objectContaining({
				hash: H2.toLowerCase(),
				imdbId: 'tt0121220',
				confident: true,
			}),
		]);
	});

	// Mazepa topic titles, 2026-12-14: the service read `... Ukr/Eng` as a path ending in `Eng`,
	// and knownTwin took E.N.G. (1989), the one of E.N.G. and Eng that TMDB knows, for every one
	it('does not take a language list read as a path for the title', async () => {
		mockIdentify.mockResolvedValue(
			languageTag.items.map((i) => i.answer as unknown as IdentifierResult)
		);
		const finds = languageTag.find as Record<string, unknown>;
		mockFind.mockImplementation(async (imdbId) => finds[imdbId] ?? null);
		const res = await call({ items: languageTag.items.map((i) => ({ filename: i.filename })) });

		const { results } = vi.mocked(res.json).mock.calls[0][0];
		expect(results.slice(0, 11)).toEqual(Array(11).fill(null));
		expect(results.some((r: { imdbId?: string } | null) => r?.imdbId === 'tt0098784')).toBe(
			false
		);
		// the controls: the language tag alone, a Cyrillic name, a tag before the title, the film Eng
		expect(results[11]).toMatchObject({ imdbId: 'tt0117738', kind: 'movie' });
		expect(results[12]).toMatchObject({ imdbId: 'tt31510819', kind: 'tv', seasons: [2] });
		expect(results[13]).toMatchObject({ imdbId: 'tt31289994', kind: 'tv' });
	});

	// zurg-usenet on fun, 2026-10-18: TMDB has both the 1999 anime and the 2023 live action,
	// and only the anime has a season 22
	it('takes the twice-listed title whose TMDB show has the season the name names', async () => {
		mockIdentify.mockResolvedValue([onePiece.case.response as IdentifierResult]);
		const finds = onePiece.find as Record<string, unknown>;
		const shows = onePiece.show as Record<string, unknown>;
		mockFind.mockImplementation(async (imdbId) => finds[imdbId] ?? null);
		mockShow.mockImplementation(async (tmdbId) => shows[tmdbId] ?? null);
		const res = await call({ items: [{ filename: onePiece.case.filename }] });

		expect(res.json).toHaveBeenCalledWith({
			results: [
				{ imdbId: 'tt0388629', title: 'One Piece', year: 1999, kind: 'tv', seasons: [22] },
			],
			complete: true,
		});
	});

	it('stays unsure of twins TMDB both knows when the name names no season', async () => {
		const response = onePiece.case.response as IdentifierResult;
		mockIdentify.mockResolvedValue([response]);
		const finds = onePiece.find as Record<string, unknown>;
		const shows = onePiece.show as Record<string, unknown>;
		mockFind.mockImplementation(async (imdbId) => finds[imdbId] ?? null);
		mockShow.mockImplementation(async (tmdbId) => shows[tmdbId] ?? null);
		const res = await call({ items: [{ filename: 'One.Piece.1080p.WEB-DL' }] });
		expect(res.json).toHaveBeenCalledWith({ results: [null], complete: true });
	});

	it('stays unsure of a twice-listed name when TMDB cannot be asked', async () => {
		mockIdentify.mockResolvedValue([sameTitle.cases[0].response as IdentifierResult]);
		const res = await call({ items: [{ filename: sameTitle.cases[0].filename }] });
		expect(res.json).toHaveBeenCalledWith({ results: [null], complete: true });
	});

	it('does not fail the answer when storing fails', async () => {
		mockIdentify.mockResolvedValue([confident('tt1392190', 'Mad Max: Fury Road', 2015)]);
		mockRepository.saveFilenameIdentifications = vi
			.fn()
			.mockRejectedValue(new Error('deadlock'));
		const res = await call({ items: [{ hash: H1, filename: MAD_MAX }] });
		expect(res.status).toHaveBeenCalledWith(200);
	});
});
