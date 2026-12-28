import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	modalFireMock: vi.fn(),
	modalShowLoadingMock: vi.fn(),
	axiosGetMock: vi.fn(),
	handleShareMock: vi.fn(),
	bindWatchButtonsMock: vi.fn(),
}));

vi.mock('../modals/modal', () => ({
	__esModule: true,
	default: {
		fire: mocks.modalFireMock,
		showLoading: mocks.modalShowLoadingMock,
		close: vi.fn(),
		showValidationMessage: vi.fn(),
		DismissReason: {},
	},
}));

vi.mock('axios', () => {
	const axiosMock: any = {
		get: mocks.axiosGetMock,
		post: vi.fn(),
		delete: vi.fn(),
	};
	axiosMock.create = vi.fn(() => axiosMock);
	axiosMock.interceptors = {
		request: { use: vi.fn(), eject: vi.fn() },
		response: { use: vi.fn(), eject: vi.fn() },
	};
	return {
		__esModule: true,
		default: axiosMock,
		get: axiosMock.get,
		post: axiosMock.post,
		delete: axiosMock.delete,
		create: axiosMock.create,
		interceptors: axiosMock.interceptors,
	};
});

vi.mock('../../utils/hashList', () => ({
	__esModule: true,
	handleShare: mocks.handleShareMock,
}));

vi.mock('./render', () => ({
	__esModule: true,
	renderTorrentInfo: vi.fn(() => '<tr></tr>'),
	renderTorrentInfoTB: vi.fn(() => '<tr></tr>'),
	renderTorrentInfoPM: vi.fn(() => '<tr></tr>'),
	renderTorrentInfoOC: vi.fn(() => '<tr></tr>'),
	renderTorrentInfoDL: vi.fn(() => '<tr></tr>'),
}));

vi.mock('./watchButtons', () => ({
	__esModule: true,
	bindWatchButtons: mocks.bindWatchButtonsMock,
}));

vi.mock('./utils', async () => {
	const actual = await vi.importActual<typeof import('./utils')>('./utils');
	return {
		__esModule: true,
		...actual,
		fetchMediaInfo: vi.fn(async () => null),
		getStreamInfo: vi.fn(() => []),
	};
});

import axios from 'axios';

import adFixture from '../../test/fixtures/alldebrid-library-magnet.json';
import restartRefused from '../../test/fixtures/alldebrid-restart-refused.json';
import Modal from '../modals/modal';
import {
	showInfoForAD,
	showInfoForDL,
	showInfoForOC,
	showInfoForPM,
	showInfoForRD,
	showInfoForTB,
} from './index';

beforeEach(() => {
	vi.clearAllMocks();
	mocks.modalFireMock.mockResolvedValue({ isConfirmed: false });
	mocks.axiosGetMock.mockResolvedValue({ data: {} });
	mocks.handleShareMock.mockResolvedValue('https://share');
});

afterEach(() => {
	document.body.innerHTML = '';
});

describe('torrent info modal buttons', () => {
	it('omits cancel button for Real-Debrid torrents', async () => {
		const rdInfo = {
			id: 1,
			hash: 'hash-1',
			filename: 'Example.mkv',
			bytes: 1024,
			original_filename: 'ExampleOriginal.mkv',
			original_bytes: 2048,
			progress: 100,
			speed: 0,
			seeders: 0,
			status: 'downloaded',
			fake: false,
			links: ['https://rd/link'],
			files: [{ id: 'file1', selected: 1, path: 'Example.mkv', bytes: 1024 }],
			added: new Date().toISOString(),
		};

		await showInfoForRD('app', 'rd-key', rdInfo, 'tt1234567', 'movie', false);

		expect(Modal.showLoading).toHaveBeenCalled();
		expect(mocks.modalShowLoadingMock).toHaveBeenCalled();
		expect(mocks.modalFireMock).toHaveBeenCalledTimes(1);
		const options = mocks.modalFireMock.mock.calls[0][0];
		expect(options.showCancelButton).toBe(false);
		expect(options.showConfirmButton).toBe(false);
	});

	it('wires file selection buttons and saves the chosen files', async () => {
		const rdInfo = {
			id: 1,
			hash: 'hash-1',
			filename: 'Example.mkv',
			bytes: 1024,
			original_filename: 'ExampleOriginal.mkv',
			original_bytes: 2048,
			progress: 100,
			speed: 0,
			seeders: 0,
			status: 'downloaded',
			fake: false,
			links: ['https://rd/link-1', 'https://rd/link-2'],
			files: [
				{ id: '1', selected: 1, path: 'movie.mkv', bytes: 1024 },
				{ id: '2', selected: 1, path: 'readme.txt', bytes: 512 },
				{ id: '3', selected: 0, path: 'clip.mkv', bytes: 256 },
			],
			added: new Date().toISOString(),
		};

		const onReinsertRd = vi.fn().mockResolvedValue(undefined);

		await showInfoForRD('app', 'rd-key', rdInfo, 'tt1234567', 'movie', false, {
			onReinsertRd,
		});

		const options = mocks.modalFireMock.mock.calls[0][0];
		document.body.innerHTML = options.html as string;

		const tbody = document.querySelector('tbody');
		expect(tbody).toBeTruthy();
		if (tbody) {
			tbody.innerHTML = rdInfo.files
				.map(
					(f) => `<tr>
						<td>
							<input type="checkbox" class="file-selector" data-file-id="${f.id}" data-file-path="${f.path}" ${f.selected ? 'checked' : ''}/>
						</td>
					</tr>`
				)
				.join('');
		}

		options.didOpen?.(document.body as any);

		const getCheckedIds = () =>
			Array.from(document.querySelectorAll<HTMLInputElement>('.file-selector'))
				.filter((cb) => cb.checked)
				.map((cb) => cb.dataset.fileId);
		const saveBtn = document.getElementById('btn-save-selection') as HTMLButtonElement;
		const resetBtn = document.getElementById('btn-reset-selection') as HTMLButtonElement;

		expect(document.getElementById('selection-count')?.textContent).toContain('2/3');
		expect(
			(document.getElementById('btn-toggle-selection') as HTMLButtonElement).textContent
		).toContain('Select All');
		expect(saveBtn.hidden).toBe(true);
		expect(resetBtn.hidden).toBe(true);

		(document.getElementById('btn-only-videos') as HTMLButtonElement).click();
		expect(getCheckedIds()).toEqual(['1', '3']);
		expect(document.getElementById('selection-count')?.textContent).toContain('2/3');
		expect(saveBtn.hidden).toBe(false);
		expect(resetBtn.hidden).toBe(false);

		(document.getElementById('btn-toggle-selection') as HTMLButtonElement).click();
		expect(getCheckedIds()).toEqual(['1', '2', '3']);
		expect(document.getElementById('selection-count')?.textContent).toContain('3/3');
		expect(
			(document.getElementById('btn-toggle-selection') as HTMLButtonElement).textContent
		).toContain('Unselect All');
		expect(saveBtn.hidden).toBe(false);
		expect(resetBtn.hidden).toBe(false);

		(document.getElementById('btn-toggle-selection') as HTMLButtonElement).click();
		expect(getCheckedIds()).toEqual([]);
		expect(document.getElementById('selection-count')?.textContent).toContain('0/3');
		expect(
			(document.getElementById('btn-toggle-selection') as HTMLButtonElement).textContent
		).toContain('Select All');
		expect(saveBtn.hidden).toBe(true);
		expect(resetBtn.hidden).toBe(false);

		(document.getElementById('btn-reset-selection') as HTMLButtonElement).click();
		expect(getCheckedIds()).toEqual(['1', '2']);
		expect(document.getElementById('selection-count')?.textContent).toContain('2/3');
		expect(
			(document.getElementById('btn-toggle-selection') as HTMLButtonElement).textContent
		).toContain('Select All');
		expect(saveBtn.hidden).toBe(true);
		expect(resetBtn.hidden).toBe(true);

		const file1 = document.querySelector<HTMLInputElement>('input[data-file-id="1"]')!;
		const file2 = document.querySelector<HTMLInputElement>('input[data-file-id="2"]')!;
		const file3 = document.querySelector<HTMLInputElement>('input[data-file-id="3"]')!;
		file1.checked = false;
		file1.dispatchEvent(new Event('change'));
		file2.checked = false;
		file2.dispatchEvent(new Event('change'));
		file3.checked = true;
		file3.dispatchEvent(new Event('change'));

		(document.getElementById('btn-save-selection') as HTMLButtonElement).click();

		await vi.waitFor(() => {
			expect(onReinsertRd).toHaveBeenCalledWith(
				'rd-key',
				{ id: 'rd:1', hash: 'hash-1' },
				true,
				['3']
			);
		});
	});

	it('includes a search button for the original filename', async () => {
		const rdInfo = {
			id: 1,
			hash: 'hash-1',
			filename: 'Example.mkv',
			bytes: 1024,
			original_filename: 'ExampleOriginal.mkv',
			original_bytes: 2048,
			progress: 100,
			speed: 0,
			seeders: 0,
			status: 'downloaded',
			fake: false,
			links: ['https://rd/link'],
			files: [{ id: 'file1', selected: 1, path: 'Example.mkv', bytes: 1024 }],
			added: new Date().toISOString(),
		};

		await showInfoForRD('app', 'rd-key', rdInfo, 'tt1234567', 'movie', false);

		const html = mocks.modalFireMock.mock.calls[0][0].html as string;
		expect(html).toContain('action="/search"');
		expect(html).toContain('name="query" value="ExampleOriginal.mkv"');
		expect(html).toContain('Search again');
		expect(html).toMatch(
			/Original filename<\/td>\s*<td[^>]*><span class="mr-2">ExampleOriginal\.mkv<\/span>\s*<form/
		);
	});

	it('hides search button when torrent info is fake', async () => {
		const rdInfo = {
			id: 1,
			hash: 'hash-1',
			filename: 'Example.mkv',
			bytes: 1024,
			original_filename: 'ExampleOriginal.mkv',
			original_bytes: 2048,
			progress: 100,
			speed: 0,
			seeders: 0,
			status: 'downloaded',
			fake: true,
			links: [],
			files: [{ id: 'file1', selected: 1, path: 'Example.mkv', bytes: 1024 }],
			added: new Date().toISOString(),
		};

		await showInfoForRD('app', 'rd-key', rdInfo, 'tt1234567', 'movie', false);

		const html = mocks.modalFireMock.mock.calls[0][0].html as string;
		expect(html).not.toContain('Search again');
		const matches = html.match(/Original filename<\/td>\s*<td[^>]*>(.*?)<\/td>/);
		expect(matches?.[1]).not.toContain('<form');
	});

	it('normalizes complex filenames for search queries', async () => {
		const rdInfo = {
			id: 1,
			hash: 'hash-1',
			filename: 'The.Grifters.1990.BDREMUX.2160p.HDR.DV.seleZen.mkv',
			bytes: 1024,
			original_filename: 'The.Grifters.1990.BDREMUX.2160p.HDR.DV.seleZen.mkv',
			original_bytes: 2048,
			progress: 100,
			speed: 0,
			seeders: 0,
			status: 'downloaded',
			fake: false,
			links: ['https://rd/link'],
			files: [{ id: 'file1', selected: 1, path: 'Example.mkv', bytes: 1024 }],
			added: new Date().toISOString(),
		};

		await showInfoForRD('app', 'rd-key', rdInfo, 'tt1234567', 'movie', false);

		const options = mocks.modalFireMock.mock.calls[0][0];
		expect(options.html).toContain('name="query" value="The Grifters 1990"');
	});

	it('searches an episode opened from the library by its show title', async () => {
		const name = 'How.To.With.John.Wilson.S02E06.1080p.10bit.DDP.5.1.x265.[HashMiner]';
		const rdInfo = {
			id: 'OKMFO56VLNQJC',
			hash: 'hash-1',
			filename: `${name}.mkv`,
			bytes: 916193280,
			original_filename: name,
			original_bytes: 916193280,
			progress: 100,
			speed: 0,
			seeders: 0,
			status: 'downloaded',
			fake: false,
			links: ['https://rd/link'],
			files: [{ id: 'file1', selected: 1, path: `/${name}.mkv`, bytes: 916193280 }],
			added: new Date().toISOString(),
		};

		// '' and 'movie' are what the library passes for every row
		await showInfoForRD('app', 'rd-key', rdInfo as any, '', 'movie', false);

		const html = mocks.modalFireMock.mock.calls[0][0].html as string;
		expect(html).toContain('name="query" value="How To With John Wilson"');
	});

	it('includes cast all button for library torrents', async () => {
		const rdInfo = {
			id: 1,
			hash: 'hash-1',
			filename: 'Example.mkv',
			bytes: 1024,
			original_filename: 'ExampleOriginal.mkv',
			original_bytes: 2048,
			progress: 100,
			speed: 0,
			seeders: 0,
			status: 'downloaded',
			fake: false,
			links: ['https://rd/link'],
			files: [{ id: 'file1', selected: 1, path: 'Example.mkv', bytes: 1024 }],
			added: new Date().toISOString(),
		};

		await showInfoForRD('app', 'rd-key', rdInfo, 'tt1234567', 'movie', false);

		const options = mocks.modalFireMock.mock.calls[0][0];
		expect(options.html).toContain('id="btn-cast-all"');
	});

	it('omits cancel button for AllDebrid torrents', async () => {
		const adInfo = {
			id: 2,
			hash: 'hash-2',
			filename: 'Example AD.mkv',
			size: 4096,
			status: 'ready',
			statusCode: 4,
			uploadDate: Date.now() / 1000,
			links: [{ link: 'https://ad/link', filename: 'Example AD.mkv', size: 4096 }],
		};

		await showInfoForAD('app', 'ad-key', adInfo, 'tt7654321', false);

		expect(mocks.modalFireMock).toHaveBeenCalledTimes(1);
		const options = mocks.modalFireMock.mock.calls[0][0];
		expect(options.showCancelButton).toBe(false);
		expect(options.showConfirmButton).toBe(false);
	});
});

describe('watch button binding', () => {
	const adInfo = {
		id: 'ad-1',
		hash: 'hash-ad',
		filename: 'Example.mkv',
		size: 1024,
		status: 'Ready',
		statusCode: 4,
		uploadDate: 1700000000,
		links: [{ filename: 'Example.mkv', link: 'https://alldebrid.com/f/abc', size: 1024 }],
	};

	const tbInfo = {
		id: 7,
		hash: 'hash-tb',
		name: 'Example.mkv',
		size: 1024,
		download_state: 'downloaded',
		download_finished: true,
		download_present: true,
		progress: 1,
		created_at: new Date().toISOString(),
		files: [{ id: 1, name: 'Example.mkv', size: 1024 }],
	} as any;

	const openModal = async (fire: () => Promise<void>) => {
		await fire();
		const options = mocks.modalFireMock.mock.calls[0][0];
		document.body.innerHTML = options.html as string;
		options.didOpen?.();
		return mocks.bindWatchButtonsMock.mock.calls[0][0];
	};

	it('binds Real-Debrid rows to the account that owns them', async () => {
		const bound = await openModal(() =>
			showInfoForRD(
				'windows/vlc',
				'rd-key',
				{
					id: 1,
					hash: 'hash-rd',
					filename: 'Example.mkv',
					bytes: 1024,
					original_filename: 'Example.mkv',
					original_bytes: 1024,
					progress: 100,
					speed: 0,
					seeders: 0,
					status: 'downloaded',
					fake: false,
					links: ['https://rd/link'],
					files: [{ id: 1, selected: 1, path: 'Example.mkv', bytes: 1024 }],
					added: new Date().toISOString(),
				},
				'tt1',
				'movie',
				false
			)
		);

		expect(bound).toMatchObject({
			service: 'rd',
			hash: 'hash-rd',
			player: 'windows/vlc',
			keys: { rdKey: 'rd-key' },
		});
	});

	// A library magnet must survive being watched; only one prepared for a search
	// result gets removed again.
	it('keeps an AllDebrid library magnet out of the cleanup path', async () => {
		const bound = await openModal(() => showInfoForAD('windows/vlc', 'ad-key', adInfo));

		expect(bound.service).toBe('ad');
		expect(bound.adInLibrary()).toBe(true);
	});

	it('cleans up an AllDebrid magnet prepared for a search result', async () => {
		const bound = await openModal(() =>
			showInfoForAD('windows/vlc', 'ad-key', { ...adInfo, fake: true })
		);

		expect(bound.service).toBe('ad');
		expect(bound.adInLibrary()).toBe(false);
	});

	// The upload dedupes onto whatever the account already holds, so cleaning up
	// after a search result would delete the user's own magnet.
	it('spares a search result the user already has in their AllDebrid library', async () => {
		const bound = await openModal(() =>
			showInfoForAD('windows/vlc', 'ad-key', {
				...adInfo,
				fake: true,
				adInLibrary: () => true,
			})
		);

		expect(bound.service).toBe('ad');
		expect(bound.adInLibrary()).toBe(true);
	});

	// A search result has no AllDebrid id to delete or reinsert, and no links to
	// export - the modal used to render those buttons anyway.
	it('leaves the library actions out of a fake AllDebrid modal', async () => {
		await showInfoForAD('windows/vlc', 'ad-key', { ...adInfo, fake: true });

		const html = mocks.modalFireMock.mock.calls[0][0].html as string;
		expect(html).not.toContain('btn-delete-ad');
		expect(html).not.toContain('btn-restart-ad');
		expect(html).not.toContain('Invalid Date');
	});

	// The search result modal from the 2026-10-02 report: TorBox's modal ignored
	// `fake`, so it printed the placeholder id 0, `Invalid Date` and a Delete
	// button for a release that was never in the user's TorBox list.
	it('leaves the library actions out of a fake TorBox modal', async () => {
		const bound = await openModal(() =>
			showInfoForTB(
				'windows/vlc',
				'tb-key',
				{ ...tbInfo, id: 0, created_at: '', updated_at: '', fake: true },
				false
			)
		);

		const html = mocks.modalFireMock.mock.calls[0][0].html as string;
		expect(html).not.toContain('btn-delete-tb');
		expect(html).not.toContain('btn-cast-all');
		expect(html).not.toContain('btn-export-links');
		expect(html).not.toContain('Invalid Date');
		expect(html).not.toMatch(/>ID</);
		expect(html).toContain('Size');
		// The Watch rows are what the modal is for, so they stay.
		expect(bound).toMatchObject({ service: 'tb', keys: { torboxKey: 'tb-key' } });
	});

	it('binds a TorBox torrent to the torrent namespace', async () => {
		const bound = await openModal(() => showInfoForTB('windows/vlc', 'tb-key', tbInfo, false));

		expect(bound).toMatchObject({ service: 'tb', keys: { torboxKey: 'tb-key' } });
	});

	// A web download is not a torrent - it lives in TorBox's separate webdl
	// namespace and cannot be resolved as one.
	it('binds a TorBox web download to the webdl namespace', async () => {
		const bound = await openModal(() =>
			showInfoForTB('windows/vlc', 'tb-key', tbInfo, false, {}, true)
		);

		expect(bound).toMatchObject({ service: 'tbw' });
	});
});

describe('AllDebrid popup Reinsert', () => {
	const readyMagnet = { ...adFixture.listStatusMagnet, links: [] };

	const open = async (info: object) => {
		mocks.modalFireMock.mockClear();
		await showInfoForAD('app', 'ad-key', info);
		const options = mocks.modalFireMock.mock.calls[0][0];
		document.body.innerHTML = options.html as string;
		options.didOpen?.();
	};

	it('offers no Reinsert on a magnet AllDebrid will not restart', async () => {
		await open(readyMagnet);

		expect(document.getElementById('btn-restart-ad')).toBeNull();
	});

	// A refused restart rejected inside the click handler, which nothing
	// caught: an unhandled rejection on every MAGNET_PROCESSING answer.
	it('handles a restart AllDebrid refuses', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);
		const post = vi.mocked(axios.post).mockResolvedValue({ data: restartRefused.response });
		await open({ ...readyMagnet, status: 'No peer after 30 minutes', statusCode: 7 });

		document.getElementById('btn-restart-ad')!.click();
		await vi.waitFor(() => expect(post).toHaveBeenCalled());
		await new Promise((resolve) => setTimeout(resolve, 20));

		process.off('unhandledRejection', unhandled);
		expect(unhandled).not.toHaveBeenCalled();
	});

	// The popup passed the bare id to a restart that strips an `ad:` prefix,
	// so magnet 813291548 went to AllDebrid as 291548.
	it('restarts a failed magnet by its own id', async () => {
		const post = vi
			.mocked(axios.post)
			.mockResolvedValue({ data: { status: 'success', data: { message: 'ok' } } });
		await open({ ...readyMagnet, status: 'No peer after 30 minutes', statusCode: 7 });

		document.getElementById('btn-restart-ad')!.click();

		await vi.waitFor(() => expect(post).toHaveBeenCalled());
		const [url, body] = post.mock.calls.at(-1)!;
		expect(url).toContain('/magnet/restart');
		expect(String(body)).toBe('id=813291548');
	});
});

// Card 692: a release name comes from whoever made the torrent, and the dialog
// renders it as HTML, so a name holding markup ran script that could read every
// token in localStorage.
describe('release names in the details dialogs', () => {
	const evil = '<img src=x onerror=alert(1)>';
	const added = new Date('2026-11-01T00:00:00Z');
	const providerRow = {
		hash: 'a'.repeat(40),
		filename: evil,
		title: evil,
		bytes: 1024,
		serviceStatus: 'finished',
		progress: 100,
		added,
	};

	const dialogs: Array<[string, () => Promise<void>]> = [
		[
			'Real-Debrid',
			() =>
				showInfoForRD(
					'app',
					'rd-key',
					{
						id: 1,
						hash: 'hash-1',
						filename: evil,
						bytes: 1024,
						original_filename: evil,
						original_bytes: 1024,
						progress: 100,
						speed: 0,
						seeders: 0,
						status: 'downloaded',
						fake: false,
						links: [],
						files: [],
						added: added.toISOString(),
					} as any,
					'tt1234567',
					'movie',
					false
				),
		],
		[
			'Real-Debrid search result',
			() =>
				showInfoForRD(
					'app',
					'rd-key',
					{
						id: 1,
						hash: 'hash-1',
						filename: evil,
						bytes: 1024,
						original_filename: evil,
						original_bytes: 1024,
						progress: 100,
						speed: 0,
						seeders: 0,
						status: 'downloaded',
						fake: true,
						links: [],
						files: [],
						added: added.toISOString(),
					} as any,
					'',
					'movie',
					false
				),
		],
		[
			'AllDebrid',
			() =>
				showInfoForAD('app', 'ad-key', {
					id: 'ad-1',
					hash: 'hash-ad',
					filename: evil,
					size: 1024,
					status: 'Ready',
					statusCode: 4,
					uploadDate: 1700000000,
					links: [],
				} as any),
		],
		[
			'TorBox',
			() =>
				showInfoForTB(
					'app',
					'tb-key',
					{
						id: 7,
						hash: 'hash-tb',
						name: evil,
						size: 1024,
						download_state: 'downloaded',
						download_finished: true,
						download_present: true,
						progress: 1,
						created_at: added.toISOString(),
						files: [],
					} as any,
					false
				),
		],
		[
			'Premiumize',
			() => showInfoForPM('app', 'pm-key', { ...providerRow, id: 'pm:1', selectedFiles: [] }),
		],
		['Offcloud', () => showInfoForOC('app', 'oc-key', { ...providerRow, id: 'oc:abc' })],
		['Debrid-Link', () => showInfoForDL('app', 'dl-key', { ...providerRow, id: 'dl:abc' })],
	];

	it.each(dialogs)('%s shows the name as text, never as markup', async (_, open) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await open();

		const html = mocks.modalFireMock.mock.calls.at(-1)![0].html as string;
		expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
		expect(html).not.toContain('<img src=x');
	});
});
