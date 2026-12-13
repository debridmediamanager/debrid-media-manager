import adFiles from '@/test/fixtures/libraryAvailability/adfiles.json';
import adStatus from '@/test/fixtures/libraryAvailability/adstatus.json';
import dlTv from '@/test/fixtures/libraryAvailability/dl_tv.json';
import musicFiles from '@/test/fixtures/libraryAvailability/music_files.json';
import musicStatus from '@/test/fixtures/libraryAvailability/music_status.json';
import rdMovie from '@/test/fixtures/libraryAvailability/rdinfo_movie.json';
import rdTv from '@/test/fixtures/libraryAvailability/rdinfo_tv.json';
import { UserTorrentStatus } from '@/torrent/userTorrent';
import { describe, expect, it, vi } from 'vitest';
import { submitAvailabilityAd } from './availability';
import {
	cachedOn,
	reportLibraryAvailability,
	resetLibraryRefreshes,
	type LibraryItem,
	type ReportDeps,
} from './libraryAvailability';

// real responses (testacct123 and the AllDebrid test account, 2026-11-05), download links redacted
const rdItem = (info: typeof rdMovie, status = info.status): LibraryItem => ({
	id: `rd:${info.id}`,
	hash: info.hash,
	serviceStatus: status,
});
const adItem: LibraryItem = {
	id: `ad:${adStatus.id}`,
	hash: adStatus.hash,
	serviceStatus: `${adStatus.statusCode}`,
	adData: adStatus as any,
};
const named = (imdbId: string) => ({ imdbId, title: 'x', year: 2026, kind: 'movie' as const });

function deps(recorded: string[] = []): ReportDeps {
	const check = vi.fn(async (_k: string, _s: string, hashes: string[]) => ({
		available: hashes.filter((h) => recorded.includes(h)).map((hash) => ({ hash })),
	}));
	return {
		adFiles: vi.fn(async () => adFiles.data) as any,
		rdRecorded: check as any,
		adRecorded: check as any,
		// the route reads the torrent from RD; an id it does not know is refused
		rdSubmit: vi.fn(async (_k: string, _s: string, _key: string, id: string) => {
			if (![rdMovie.id, rdTv.id].includes(id)) throw new Error('502');
			return { success: true };
		}) as any,
		adSubmit: vi.fn(async () => ({ success: true })) as any,
		dlRecorded: check as any,
		dlRecord: vi.fn(async () => true) as any,
		refresh: vi.fn(async () => ({ refreshed: 0 })) as any,
		token: vi.fn(async () => ['key', 'solution'] as [string, string]),
		wait: vi.fn(async () => undefined),
	};
}

describe('cachedOn', () => {
	it('takes finished RD torrents and Ready AD magnets only', () => {
		expect(cachedOn(rdItem(rdMovie))).toBe('rd');
		expect(cachedOn(rdItem(rdMovie, 'downloading'))).toBeNull();
		expect(cachedOn(adItem)).toBe('ad');
		expect(cachedOn({ ...adItem, serviceStatus: '1' })).toBeNull();
		expect(cachedOn({ ...rdItem(rdMovie), id: `tb:1` })).toBeNull();
		expect(cachedOn({ ...rdItem(rdMovie), hash: 'Magnet' })).toBeNull();
	});
});

describe('reportLibraryAvailability', () => {
	it('sends each named, cached RD release DMM has no row for by its torrent id', async () => {
		const d = deps([rdTv.hash]);
		const unnamed = { ...rdItem(rdMovie), id: 'rd:UNNAMED', hash: 'a'.repeat(40) };
		await reportLibraryAvailability(
			[rdItem(rdMovie), rdItem(rdTv), unnamed],
			{ [`rd:${rdMovie.id}`]: named('tt28363783'), [`rd:${rdTv.id}`]: named('tt5626028') },
			{ rd: 'rdkey' },
			d
		);
		// the TV pack already has a row: never sent again, never rewritten
		expect(d.rdSubmit).toHaveBeenCalledTimes(1);
		expect(d.rdSubmit).toHaveBeenCalledWith(
			'key',
			'solution',
			'rdkey',
			rdMovie.id,
			'tt28363783'
		);
	});

	it('records a Ready AD magnet with its files flattened to full paths', async () => {
		const d = deps();
		await reportLibraryAvailability(
			[adItem],
			{ [adItem.id]: named('tt0000001') },
			{ ad: 'adkey' },
			d
		);
		expect(d.adFiles).toHaveBeenCalledWith('adkey', [adStatus.id]);
		const sent = (d.adSubmit as any).mock.calls[0][2];
		expect(sent).toMatchObject({
			hash: adStatus.hash,
			imdbId: 'tt0000001',
			filename: adStatus.filename,
			size: adStatus.size,
			status: 'Ready',
			statusCode: 4,
			completionDate: adStatus.completionDate,
		});
		expect(sent.files).toHaveLength(3);
		expect(sent.files[1].n).toBe(
			`${adStatus.filename}/The.Breadwinner.2026.MULTi.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.HEVC-KiT.mkv`
		);
	});

	it('sends nothing without a key, an IMDb id or a finished download', async () => {
		const d = deps();
		await reportLibraryAvailability(
			[rdItem(rdMovie), adItem, rdItem(rdTv, 'downloading')],
			{
				[`rd:${rdMovie.id}`]: named('tt28363783'),
				[adItem.id]: named('not-an-imdb-id'),
				[`rd:${rdTv.id}`]: named('tt5626028'),
			},
			{ ad: 'adkey' },
			d
		);
		expect(d.rdSubmit).not.toHaveBeenCalled();
		expect(d.adFiles).not.toHaveBeenCalled();
	});

	it('goes on past a release RD no longer answers for', async () => {
		const d = deps();
		const gone = { ...rdItem(rdTv), id: 'rd:GONE', hash: 'b'.repeat(40) };
		await reportLibraryAvailability(
			[gone, rdItem(rdMovie)],
			{ 'rd:GONE': named('tt1'), [`rd:${rdMovie.id}`]: named('tt28363783') },
			{ rd: 'rdkey' },
			d
		);
		expect(d.rdSubmit).toHaveBeenCalledTimes(2);
		expect(d.rdSubmit).toHaveBeenLastCalledWith(
			'key',
			'solution',
			'rdkey',
			rdMovie.id,
			'tt28363783'
		);
	});

	it('leaves out a release that is mostly not video, whatever title its name was given', async () => {
		// AD's "music" folder was named "Music (2021)" on 2026-11-05: 104 GB of audio and one bonus
		// .mpg, trimmed to the .mpg and audio twenty times its size
		const music: LibraryItem = {
			id: `ad:${musicStatus.id}`,
			hash: musicStatus.hash,
			serviceStatus: '4',
			adData: musicStatus as any,
		};
		const d = deps();
		d.adFiles = vi.fn(async () => musicFiles.data) as any;
		// (Real-Debrid's side of this rule is the route's: /api/availability reads the files)
		await reportLibraryAvailability(
			[music],
			{ [music.id]: named('tt7541720') },
			{ ad: 'adkey' },
			d
		);
		expect(d.adFiles).toHaveBeenCalled();
		expect(d.adSubmit).not.toHaveBeenCalled();
	});

	it('records AD without waiting for the paced RD run', async () => {
		// in a library with both, AD went unchecked for the two minutes RD took (2026-11-05)
		const d = deps();
		let adDone!: () => void;
		const adSent = new Promise<void>((resolve) => (adDone = resolve));
		d.adSubmit = vi.fn(async () => (adDone(), { success: true })) as any;
		d.rdSubmit = vi.fn(async () => (await adSent, { success: true })) as any;
		await reportLibraryAvailability(
			[rdItem(rdMovie), adItem],
			{ [`rd:${rdMovie.id}`]: named('tt28363783'), [adItem.id]: named('tt0000001') },
			{ rd: 'rdkey', ad: 'adkey' },
			d
		);
		expect(d.adSubmit).toHaveBeenCalledTimes(1);
		expect(d.rdSubmit).toHaveBeenCalledTimes(1);
	}, 1000);

	it('records a finished Debrid-Link release from its own fetch, which expands a ZIP', async () => {
		const d = deps();
		const finished: LibraryItem = {
			id: `dl:${dlTv.id}`,
			hash: dlTv.hashString,
			serviceStatus: '100',
			status: UserTorrentStatus.finished,
		};
		const downloading: LibraryItem = {
			...finished,
			id: 'dl:other',
			hash: 'c'.repeat(40),
			status: UserTorrentStatus.downloading,
		};
		await reportLibraryAvailability(
			[finished, downloading],
			{ [finished.id]: named('tt0108778'), 'dl:other': named('tt0108778') },
			{ dl: 'dlkey' },
			d
		);
		// DMM reads the release from Debrid-Link itself, so the page sends only its hash
		expect(vi.mocked(d.dlRecord).mock.calls).toEqual([['tt0108778', dlTv.hashString]]);
	});
});

// Cast offers a recorded release only while its row is fresh, and a visit skipped every release
// DMM already knew, so a member's own releases aged out of Cast. A visit now has DMM refresh
// them from the provider's own listing: once per provider per page session.
describe('library refresh', () => {
	it('asks DMM to refresh RD and Debrid-Link records once per key, AllDebrid never', async () => {
		resetLibraryRefreshes();
		const d = deps();
		for (let run = 0; run < 2; run++) {
			await reportLibraryAvailability([], {}, { rd: 'rdkey', ad: 'adkey', dl: 'dlkey' }, d);
		}
		expect(vi.mocked(d.refresh).mock.calls).toEqual([
			['key', 'solution', 'rd', 'rdkey'],
			['key', 'solution', 'dl', 'dlkey'],
		]);
	});
});

it('paces AD writes and stops sending through a 429', async () => {
	const d = deps();
	const rows = [0, 1, 2, 3].map((i) => ({
		...adItem,
		id: 'ad:' + (adStatus.id + i),
		hash: (i + 1).toString(16).padStart(40, '0'),
	}));
	d.adFiles = vi.fn(async () => ({
		magnets: rows.map((row) => ({ ...adFiles.data.magnets[0], id: row.id.slice(3) })),
	})) as any;
	d.adSubmit = submitAvailabilityAd;
	let elapsed = 0;
	d.wait = async (ms) => {
		elapsed += ms;
	};
	const times: number[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			times.push(elapsed);
			if (times.length === 2)
				return Response.json(
					{ error: 'Rate limit exceeded' },
					{ status: 429, headers: { 'Retry-After': '60' } }
				);
			return Response.json({ success: true });
		})
	);
	try {
		await reportLibraryAvailability(
			rows,
			Object.fromEntries(rows.map((row) => [row.id, named('tt1234567')])),
			{ ad: 'test' },
			d
		);
		expect(times.length).toBeGreaterThanOrEqual(2);
		expect(times[1] - times[0]).toBeGreaterThanOrEqual(1000);
		if (times.length > 2) expect(times[2] - times[1]).toBeGreaterThanOrEqual(60000);
	} finally {
		vi.unstubAllGlobals();
	}
});
