import { forgetIdentifications } from '@/services/contentIdentifier';
import { titleKeyOf, type ScrapedVerdictService } from '@/services/database/scrapedVerdict';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/harry-potter-2026-12-25.json';
import { identifiedShowVerdicts } from './identified';
import { judgeShowPage } from './job';
import { classifyFilenames, type ModelAnswer } from './model';
import { countsMoreThanSeasons, isOtherMedia, type ShowFacts } from './otherMedia';

vi.mock('./model', async (importOriginal) => ({
	...(await importOriginal<typeof import('./model')>()),
	classifyFilenames: vi.fn(),
}));
vi.mock('@/services/database/client', () => ({ DatabaseClient: class {} }));
vi.mock('@/services/siteSettings', () => ({ getSiteSetting: async () => '' }));

type Stored = { hash: string; titleKey: string; verdict: string; rule: string; media: any };
const identifier = fixture.identifier as Record<string, unknown>;
const model = fixture.model as Record<string, ModelAnswer>;
const workTitles = fixture.workTitles as Record<string, string[]>;

function fakeDb(stored: Stored[], show: object = fixture.show) {
	return {
		getStoredPairs: vi.fn().mockResolvedValue({
			pairs: fixture.results,
			lastChanged: new Date('2026-12-25T13:00:10Z'),
		}),
		getCheckpoint: vi.fn().mockResolvedValue(null),
		acquireLock: vi.fn().mockResolvedValue(true),
		releaseLock: vi.fn().mockResolvedValue(undefined),
		getShowTitles: vi.fn().mockResolvedValue(show),
		getShowSeasons: vi.fn().mockResolvedValue(new Set(fixture.seasons)),
		getWorkTitles: vi.fn(async (id: string) => workTitles[id] ?? []),
		getFilmYears: vi.fn().mockResolvedValue(fixture.filmYears),
		getVerdicts: vi.fn().mockResolvedValue(stored),
		saveVerdicts: vi.fn().mockResolvedValue(undefined),
		updateVerdicts: vi.fn().mockResolvedValue(undefined),
		trashPairs: vi.fn().mockImplementation(async (_k, _s, pairs) => pairs.length),
		setCheckpoint: vi.fn().mockResolvedValue(undefined),
		getTokensSpent: vi.fn().mockResolvedValue(0),
		addTokensSpent: vi.fn().mockResolvedValue(undefined),
	} as unknown as ScrapedVerdictService & Record<string, ReturnType<typeof vi.fn>>;
}
const removed = (db: ReturnType<typeof fakeDb>) =>
	new Set(((db.trashPairs as any).mock.calls[0][2] as { title: string }[]).map((t) => t.title));
const visible = fixture.results.filter(
	(r) => r.source === 'ScrapedTrue' || !/^[А-Яа-яЁё]/.test(r.title)
);

describe("Harry Potter's first season, which shares its title with films, books and games", () => {
	beforeEach(() => {
		forgetIdentifications();
		vi.stubEnv('CONTENT_IDENTIFIER_URL', 'http://identifier.test');
		vi.stubEnv('OPENAI_VERDICTS_KEY', 'test-key');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				const { filenames } = JSON.parse(init.body as string) as { filenames: string[] };
				return new Response(
					JSON.stringify({ results: filenames.map((n) => identifier[n]) })
				);
			})
		);
		vi.mocked(classifyFilenames).mockReset();
		vi.mocked(classifyFilenames).mockImplementation(async (_key, _show, names) => ({
			answers: names.map((n) => model[n] ?? null),
			model: 'liquid/d1.3-ultra',
			tokens: 0,
		}));
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it('loses the music, games, books, film sets and the baking show, and none of its episodes', async () => {
		const db = fakeDb(fixture.stored);
		await judgeShowPage(fixture.imdbId, fixture.season, db);
		const gone = removed(db);
		expect(fixture.results.filter((r) => r.belongs && gone.has(r.title))).toEqual([]);
		const left = visible.filter((r) => !r.belongs && !gone.has(r.title)).map((r) => r.title);
		expect(left).toMatchInlineSnapshot(`
			[
			  "Harry potter (1-6) BrRip 720p - Mkv - 3.41 GB -by Yash",
			  "1. Harry Potter and The Philosopher's Stone [Dual Audio] by AniX.mkv",
			  "Harry Potter y las Reliquias de la Muerte-Parte 1 [4K UHDrip][2160p][HDR][AC3 5.1 Castellano DTS 5.…",
			  "Harry.Potter.BDRip.Rus.Eng.Sub.(1-6)",
			  "Harry Potter and the Philosopher's Stone (Extended Cut) mkv",
			  "Harry Potter and the Philosopher's Stone (Complete DVD) Eng/Span/Port br",
			  "Harry Potter And The Philosopher's Stone HD",
			  "Harry Potter and the Philosopher s Stone AKA Harry Potter and the",
			  "1   Harry Potter y la Piedra Filosofal / Harry Potter and the Philosopher&acu...",
			  "Harry Potter and the Philosopher's Stone avi",
			  "Ð¡ÐµÐ½Ñ-Ð¨Ð¿Ñ€Ð¾Ñ‚Ð¾Ð²-Ð¸-Ð¡Ð²ÑÑ‚Ð°Ñ-�..",
			  "Harry Potter and the Philosopher s Stone",
			  "Harry Potter - Gold colection",
			  "Harry Potter e la Pietra Filosofale - Harry Potter and the Philosopher's Ston...",
			  "1 HARRY POTTER AND THE PHILOSOPHER&#x27;S STONE.zip",
			  "Harry Potter and the Philosopher's Stone 7z",
			  "Harry Potter And The Philosopher's stone",
			  "(1) Harry Potter And The Philosopher's Stone avi",
			  "Harry Potter e la Pietra Filosofale - Harry Potter and the Philosopher's Ston...",
			  "Harry Potter [1] And The Philosopher&#x27;s Stone",
			  "Harry Potter and The Philosopher s Stone",
			  "Harry Potter and the Philosopher's Stone",
			  "Harry Potter and the Philosopher's Stone",
			  "01   Harry Potter and the Philosopher's Stone iso",
			  "01 - Harry Potter and the Philosopher&#x27;s Stone.iso",
			  "1 Harry Potter and the Philosopher&#x27;s Stone",
			  "1 HARRY POTTER AND THE PHILOSOPHER&amp;#039;S STONE",
			]
		`);
	});

	it('turns the keeps stored on earlier views into trash verdicts without asking again', async () => {
		const db = fakeDb(fixture.stored);
		await judgeShowPage(fixture.imdbId, fixture.season, db);
		const asked = vi.mocked(classifyFilenames).mock.calls.flatMap(([, , names]) => names);
		expect(new Set(asked)).toEqual(new Set(Object.keys(model)));
		const updates = (db.updateVerdicts as any).mock.calls[0][1] as any[];
		expect(
			updates.find((u) => u.title === 'LEGO Harry Potter Collection SKIDROW')
		).toMatchObject({ verdict: 'trash', rule: 'jev' });
	});

	it('leaves a release content-identifier named as the show, whatever the model answered', async () => {
		const title = 'LEGO Harry Potter Collection SKIDROW';
		const stored = fixture.stored.map((v) =>
			v.titleKey === titleKeyOf(title) ? { ...v, rule: 'identified' } : v
		);
		const db = fakeDb(stored);
		await judgeShowPage(fixture.imdbId, fixture.season, db);
		expect(removed(db).has(title)).toBe(false);
	});

	it('keeps episodes under a title of the show that a film goes by as well', async () => {
		// Harry Potter and the Philosopher's Stone is the show's title and the first film's
		const film = {
			confident: true,
			probability: 0.99,
			matches: [
				{ imdbId: 'tt0241527', title: "Harry Potter and the Sorcerer's Stone", year: 2001 },
			],
		};
		const names = [
			"Harry Potter and the Philosopher's Stone S01E01 1080p WEB",
			'Harry Potter and the Philosopher s Stone S01E01 1080p WEB',
		];
		for (const kind of ['movie', 'tv']) {
			forgetIdentifications();
			vi.stubGlobal(
				'fetch',
				vi.fn(async () => {
					const results = names.map(() => ({ ...film, kind }));
					return new Response(JSON.stringify({ results }));
				})
			);
			const got = await identifiedShowVerdicts(
				{ imdbId: fixture.imdbId, titles: fixture.show.titles },
				names,
				async () => ["Harry Potter and the Philosopher's Stone"]
			);
			expect([kind, [...got!.verdicts]]).toEqual([kind, []]);
		}
	});

	it("keeps a show's own packs the identifier names as the film cut from them", async () => {
		// the answer and the film's titles as captured from production on 2026-12-25
		const film = {
			confident: true,
			kind: 'movie',
			probability: 0.7408,
			matches: [
				{
					imdbId: 'tt8100900',
					title: 'Code Geass: Lelouch of the Rebellion I - Initiation',
					year: 2017,
				},
			],
		};
		const names = [
			'Code Geass-Lelouch of the Rebellion Season1 [Ep 01-17] DvDrip-soagg',
			// not captured: carries the film's `Episode I` title, which is not the show's
			'Code Geass Lelouch of the Rebellion Episode I The Day a New Demon Was Born 1080p',
		];
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(JSON.stringify({ results: names.map(() => film) })))
		);
		const got = await identifiedShowVerdicts(
			{
				imdbId: 'tt0994314',
				titles: ['Code Geass', 'Code Geass: Lelouch of the Rebellion'],
			},
			names,
			async () => [
				'CODE GEASS: Lelouch of the Rebellion',
				'CODE GEASS: Lelouch of the Rebellion Episode I',
				'CODE GEASS: Lelouch of the Rebellion 1 - Initiation',
			]
		);
		expect([...got!.verdicts]).toEqual([]);
	});

	it('keeps a name the model answered in two ways, whichever is read first', async () => {
		const title = 'LEGO Harry Potter Collection SKIDROW';
		const row = fixture.stored.find((v) => v.titleKey === titleKeyOf(title))!;
		const tv = { ...row, hash: 'f'.repeat(40), media: 'TV' };
		for (const stored of [
			[tv, ...fixture.stored],
			[...fixture.stored, tv],
		]) {
			const db = fakeDb(stored);
			await judgeShowPage(fixture.imdbId, fixture.season, db);
			expect(removed(db).has(title)).toBe(false);
		}
	});

	it("reads another work's titles once a pass", async () => {
		const db = fakeDb(fixture.stored);
		await judgeShowPage(fixture.imdbId, fixture.season, db);
		const ids = (db.getWorkTitles as any).mock.calls.map(([id]: [string]) => id);
		expect(ids.length).toBeGreaterThan(0);
		expect(ids).toEqual([...new Set(ids)]);
	});

	it('leaves a show IMDb lists as adult alone', async () => {
		const db = fakeDb(fixture.stored, { ...fixture.show, adult: true });
		await judgeShowPage(fixture.imdbId, fixture.season, db);
		expect(removed(db).has('LEGO Harry Potter Collection SKIDROW')).toBe(false);
	});
});

describe('isOtherMedia', () => {
	const show = (name: string, year: number, seasons: number, filmYears: number[] = []) =>
		({
			titles: [name],
			year,
			seasons: new Set(Array.from({ length: seasons }, (_, i) => i + 1)),
			filmYears,
		}) satisfies ShowFacts;

	// names on production pages and the model's answers for them, 2026-12-19 to 12-25
	it.each([
		[
			'GAME_SOFTWARE',
			'Dragon Ball Z BOX1 [LIMITED_EDITION][DVD][ISO][NTSC][R1][FULL][R',
			show('Dragon Ball Z', 1996, 16),
		],
		['AUDIO', 'Onegai Teacher [OP.ED][BDRemux]', show('Onegai Teacher', 2002, 1)],
		['GAME_SOFTWARE', 'Donkey Kong Country (1998)', show('Donkey Kong Country', 1997, 2)],
		['BOOK_IMAGES', 'LASSIE 526-528', show('Lassie', 1954, 19)],
		[
			'AUDIO',
			'Мажор [S01-04 + Мажор. Фильм + Мажор в Сочи + Мажор в Дубае] (2014-2025) WEB-DLRip-AVC',
			show('Мажор', 2014, 5),
		],
		['FILM', 'Spawn(1997) BDRip 720p.mkv', show('Spawn', 1997, 3, [1997])],
		['FILM', '[Hi10]_Inuyashiki_[BD_720p]', show('Inuyashiki', 2017, 1, [2018])],
		[
			'FILM',
			"Dragon Ball Z (1989) 30th Anniversary Collector's Edition 1080p BluRay x265 FiFUNPADA",
			show('Dragon Ball Z', 1996, 16),
		],
		[
			'FILM',
			'Happy Tree Friends 1999 Volume 1: First Blood GBR PAL DVD5 DD 2.0',
			show('Happy Tree Friends', 2001, 6),
		],
		['UNCLEAR', 'Harry Potter and The Philosopher s Stone', show('Harry Potter', 2026, 2)],
		[
			'FILM',
			'Fullmetal Alchemist Complete Series 1-51 plus Movie Eng Avi',
			show('Fullmetal Alchemist', 2003, 1),
		],
		[null, 'Celeste v1.2.6.1', show('Celeste', 2024, 2)],
		[
			'AUDIO',
			'[Netflix] Sex Education (2019) | Audio Español Latino',
			show('Sex Education', 2019, 4),
		],
		['AUDIO', 'Onegai_Teacher_OP.ED_BDRemux_1080p_x265', show('Onegai Teacher', 2002, 1)],
		['GAME_SOFTWARE', '24.2001.1080p.BluRay.x265', show('24', 2001, 9)],
		[
			'FILM',
			'The Beatles Anthology (1995) 1080p BluRay',
			show('The Beatles Anthology', 1995, 1),
		],
		['FILM', 'Erased Complete Series 1-12 1080p', show('Erased', 2016, 1)],
		['FILM', 'Chernobyl Series 1-4K UHD', show('Chernobyl', 2019, 1)],
		['FILM', 'Chernobyl.Series.1-10bit.1080p', show('Chernobyl', 2019, 1)],
		['FILM', 'Chernobyl Series 1 - 5.1 DD 1080p BluRay', show('Chernobyl', 2019, 1)],
		['FILM', 'Chernobyl Series 1-5.1 DD 1080p BluRay', show('Chernobyl', 2019, 1)],
		['FILM', 'Chernobyl Series 1 - 5 of 5 1080p', show('Chernobyl', 2019, 1)],
		[
			'FILM',
			'The X-Files Complete Series + 2 Movies 1080p BluRay',
			show('The X-Files', 1993, 11),
		],
		['FILM', 'The X-Files Collection and 2 Movies 1080p', show('The X-Files', 1993, 11)],
		[
			'FILM',
			'The World at War (1973) - 07 - On Our Way - U.S.A. (1939 - 1942) (1080p BluRay x265 Silence).mkv',
			show('The World at War', 1973, 1),
		],
		['GAME_SOFTWARE', 'V.2009.1080p.BluRay.x265', show('V', 2009, 2)],
		[
			'FILM',
			'Chernobyl (2019) Complete Mini-Series 1-5 1080p BluRay',
			show('Chernobyl', 2019, 1),
		],
		[
			'FILM',
			'The World at War - 07 - On Our Way - U.S.A. (1939 - 1942) (1080p BluRay x265).mkv',
			show('The World at War', 1973, 1),
		],
		[
			'AUDIO',
			'Doctor Who - 813 - Last Christmas - iPod Compatible',
			show('Doctor Who', 2005, 13),
		],
		['AUDIO', 'Harrow 1&#215;10', show('Harrow', 2018, 3)],
		['AUDIO', 'Harrow 1×10', show('Harrow', 2018, 3)],
	])('keeps %s %s', (media, title, facts) => {
		expect(isOtherMedia(title, media, facts)).toBe(false);
	});

	it.each([
		['GAME_SOFTWARE', 'Celeste v1.2.6.1', show('Celeste', 2024, 2)],
		['AUDIO', 'SHERLOCK OST [Collection] FLAC', show('Sherlock', 2010, 4)],
		['BOOK_IMAGES', 'Golden Boy (Manga)', show('Golden Boy', 1995, 1)],
		['FILM', 'Dreamland.2020.720p.BluRay.x264-WOW', show('Dreamland', 2023, 1, [2020])],
		['FILM', 'Back to the Future. Trilogy', show('Back to the Future', 1991, 2, [1985])],
		[
			'FILM',
			'Terminator 1-6(1984-2019) [1080p] [H264] [Lektor] SYRIX',
			show('Terminator', 2024, 1),
		],
		['FILM', 'Harry.Potter.8.Movie.Collection.1080p', show('Harry Potter', 2026, 2)],
		[
			'BOOK_IMAGES',
			'The Killing - 01 - The Killing - David Hewson epub',
			show('The Killing', 2011, 4),
		],
		['AUDIO', 'Rifftrax - 038 - Heroes (2006)', show('Heroes', 2006, 4)],
	])('removes %s %s', (media, title, facts) => {
		expect(isOtherMedia(title, media, facts)).toBe(true);
	});

	it('reads only `Series 1-N` as a count of films', () => {
		const seasons = new Set([1, 2]);
		expect(countsMoreThanSeasons('HARRY POTTER SERIES 1-7 1080p BluRay', seasons)).toBe(true);
		for (const own of [
			'[SubsPlease] Grand Blue S3 - 09 (1080p) [C4ED1F20].mkv',
			'[Erai-raws] Ore dake Level Up na Ken Season 2 - 07 [1080p CR WEB-DL AVC AAC]',
			'CSI.Crime.Scene.Investigation.S01-S16.NORDiC.1080p.WEB-DL.H.264.DD2.0-DBYTES',
			'Peep Show Series 1-3 DVDRip',
		])
			expect([own, countsMoreThanSeasons(own, seasons)]).toEqual([own, false]);
		expect(countsMoreThanSeasons('HARRY POTTER SERIES 1-7 1080p', new Set())).toBe(false);
	});
});
