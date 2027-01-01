// @vitest-environment node
import play from '@/pages/api/stremio/[userid]/play/[link]';
import { createMockRequest, createMockResponse } from '@/test/utils/api';
import { getDMMTorrent } from '@/utils/castCatalogHelper';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	info: vi.fn(),
	hash: vi.fn(),
	redeem: vi.fn(),
	touch: vi.fn(),
	profile: vi.fn(),
	token: vi.fn(),
	forgetToken: vi.fn(),
}));
const HASH = 'a'.repeat(40);
const BLOCKED = 'b'.repeat(40);
const KEY = 'ABCDEFGHIJKLM';
const LINK = `https://real-debrid.com/d/${KEY}`;

vi.mock('@/services/repository', () => ({
	repository: {
		getCastProfile: mocks.profile,
		getHashByLink: mocks.hash,
		touchAvailabilityByLinkPrefix: mocks.touch,
	},
}));
vi.mock('@/utils/castRdToken', () => ({
	castAccessToken: mocks.token,
	forgetCastAccessToken: mocks.forgetToken,
}));
vi.mock('@/services/realDebrid', () => ({
	getTorrentInfo: mocks.info,
	unrestrictLink: mocks.redeem,
}));
vi.mock('@/utils/castLibraryArt', () => ({ libraryArtFor: vi.fn(async () => ({})) }));
vi.mock('@/services/takedown/blocklist', () => ({
	setBlocklistForTests: vi.fn(),
	BLOCKED_MESSAGE: 'Blocked',
	getBlocklist: vi.fn(async () => ({ hashes: new Set([BLOCKED]) })),
	isHashBlockedIn: (list: { hashes: Set<string> }, hash: string) =>
		list.hashes.has(hash.toLowerCase()),
}));

const torrent = (count = 1) => ({
	id: 'fixtureTorrent',
	hash: HASH,
	status: 'downloaded',
	original_filename: 'SelfAuthored',
	original_bytes: 100,
	files: [
		{ id: 1, path: '/notes.txt', bytes: 1, selected: 0 },
		...Array.from({ length: count }, (_, i) => ({
			id: 7 + i * 3,
			path: `/SelfAuthored${i}.mkv`,
			bytes: 100,
			selected: 1,
		})),
	],
	links: Array.from({ length: count }, (_, i) =>
		i === 0 ? `${LINK}ABC` : 'https://real-debrid.com/d/NOPQRSTUVWXYZDEF'
	),
});

const requestPlay = async (query: Record<string, string | string[]> = {}) => {
	const res = createMockResponse();
	await play(
		createMockRequest({
			headers: { 'x-real-ip': '127.0.0.1' },
			query: { userid: 'fixture-user', link: KEY, ...query },
		}),
		res
	);
	return res;
};

beforeEach(() => {
	vi.clearAllMocks();
	for (const mock of Object.values(mocks)) mock.mockReset();
	mocks.profile.mockResolvedValue({ apiKey: 'fixture-key' });
	mocks.token.mockResolvedValue('fixture-key');
	mocks.forgetToken.mockReturnValue(false);
	mocks.hash.mockResolvedValue(null);
	mocks.info.mockResolvedValue(torrent());
	mocks.redeem.mockResolvedValue({ download: 'https://delivery.test/self-authored' });
	vi.stubEnv('DMM_ORIGIN', 'https://origin.test');
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

it.each([1, 2])(
	'plays a %i-video library torrent absent from shared availability with an unrelated takedown active',
	async (count) => {
		mocks.info.mockResolvedValue(torrent(count));
		const meta = await getDMMTorrent('fixture-user', 'fixtureTorrent', 'fixture-key');
		expect(meta.data?.meta.videos).toHaveLength(count);
		for (const video of meta.data!.meta.videos) {
			const url = new URL(video.streams[0].url);
			const res = await requestPlay({
				link: url.pathname.split('/').pop()!,
				...Object.fromEntries(url.searchParams),
			});
			expect(res.status).not.toHaveBeenCalledWith(451);
			expect(res.redirect).toHaveBeenCalledWith('https://delivery.test/self-authored');
		}
		expect(mocks.info).toHaveBeenLastCalledWith('fixture-key', 'fixtureTorrent', true);
		expect(mocks.redeem).toHaveBeenCalledTimes(count);
		expect(mocks.redeem).toHaveBeenNthCalledWith(1, 'fixture-key', LINK, '127.0.0.1', true);
	}
);

it('still plays an equivalent discovery link using shared attribution', async () => {
	mocks.hash.mockResolvedValue(HASH);
	const res = await requestPlay();
	expect(res.redirect).toHaveBeenCalledWith('https://delivery.test/self-authored');
	expect(mocks.info).not.toHaveBeenCalled();
});

it.each([
	['blocked hash', { ...torrent(), hash: BLOCKED }],
	['missing hash', { ...torrent(), hash: '' }],
	['malformed hash', { ...torrent(), hash: 'allowed' }],
	['different link', { ...torrent(), links: ['https://real-debrid.com/d/NOPQRSTUVWXYZ'] }],
])('does not redeem library attribution with %s', async (_, info) => {
	mocks.info.mockResolvedValue(info);
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.status).toHaveBeenCalledWith(451);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

it('does not trust a client-supplied hash without library context', async () => {
	const res = await requestPlay({ hash: HASH });
	expect(res.status).toHaveBeenCalledWith(451);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

it.each([['../other'], [['fixtureTorrent', 'other']]])(
	'rejects invalid torrent context %j',
	async (id) => {
		const res = await requestPlay({ torrentId: id });
		expect(res.status).toHaveBeenCalledWith(400);
		expect(mocks.info).not.toHaveBeenCalled();
		expect(mocks.redeem).not.toHaveBeenCalled();
	}
);

const rdError = (status: number, error: string, code: number) =>
	new AxiosError('provider failure', 'ERR_BAD_RESPONSE', undefined, undefined, {
		status,
		statusText: '',
		headers: new AxiosHeaders(),
		config: { headers: new AxiosHeaders() },
		data: { error, error_code: code },
	});

it.each([
	[401, 'bad_token', 8, 'sign-in-again-rd'],
	[403, 'permission_denied', 9, 'account-refused-rd'],
	[451, 'infringing_file', 35, 'file-unavailable'],
])('preserves a provider %i during library verification', async (status, error, code, notice) => {
	mocks.info.mockRejectedValue(rdError(status, error, code));
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.redirect).toHaveBeenCalledWith(
		307,
		`https://origin.test/noprecache/cast-play/${notice}.mp4`
	);
	expect(mocks.info).toHaveBeenCalledTimes(1);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

it.each([new Error('network failure'), rdError(503, 'service_unavailable', 0)])(
	'answers 503 when library verification is temporarily unavailable',
	async (error) => {
		mocks.info.mockRejectedValue(error);
		const res = await requestPlay({ torrentId: 'fixtureTorrent' });
		expect(res.status).toHaveBeenCalledWith(503);
		expect(mocks.redeem).not.toHaveBeenCalled();
	}
);

it('does not retry an unrestrict refusal after successful library verification', async () => {
	mocks.redeem.mockRejectedValue(rdError(451, 'infringing_file', 35));
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.redirect).toHaveBeenCalledWith(
		307,
		'https://origin.test/noprecache/cast-play/file-unavailable.mp4'
	);
	expect(mocks.redeem).toHaveBeenCalledTimes(1);
});

it('keeps the playback deadline when RD never answers the library verification', async () => {
	vi.useFakeTimers();
	mocks.info.mockImplementationOnce(() => new Promise(() => {}));
	const pending = requestPlay({ torrentId: 'fixtureTorrent' });
	await vi.advanceTimersByTimeAsync(26_000);
	const res = await pending;
	expect(res.status).toHaveBeenCalledWith(503);
	expect(mocks.info).toHaveBeenCalledTimes(1);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

const useOAuth = () => {
	const credentials = {
		clientId: 'fixture-client',
		clientSecret: 'fixture-secret',
		refreshToken: 'fixture-refresh',
	};
	mocks.profile.mockResolvedValue(credentials);
	mocks.token.mockResolvedValueOnce('stale-token').mockResolvedValue('fresh-token');
	mocks.forgetToken.mockReturnValue(true);
	return credentials;
};

it('recovers a stale OAuth token during verification and uses the fresh token to redeem', async () => {
	const credentials = useOAuth();
	mocks.info.mockRejectedValueOnce(rdError(401, 'bad_token', 8));
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.redirect).toHaveBeenCalledWith('https://delivery.test/self-authored');
	expect(mocks.info).toHaveBeenNthCalledWith(1, 'stale-token', 'fixtureTorrent', true);
	expect(mocks.info).toHaveBeenNthCalledWith(2, 'fresh-token', 'fixtureTorrent', true);
	expect(mocks.redeem).toHaveBeenCalledWith('fresh-token', LINK, '127.0.0.1', true);
	expect(mocks.forgetToken).toHaveBeenCalledExactlyOnceWith(credentials);
	expect(mocks.token).toHaveBeenCalledTimes(2);
});

it('keeps a second OAuth 401 during verification final', async () => {
	useOAuth();
	mocks.info.mockRejectedValue(rdError(401, 'bad_token', 8));
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.redirect).toHaveBeenCalledWith(
		307,
		'https://origin.test/noprecache/cast-play/sign-in-again-rd.mp4'
	);
	expect(mocks.info).toHaveBeenCalledTimes(2);
	expect(mocks.token).toHaveBeenCalledTimes(2);
	expect(mocks.forgetToken).toHaveBeenCalledTimes(1);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

it('does not renew a pasted API key after a verification 401', async () => {
	mocks.info.mockRejectedValue(rdError(401, 'bad_token', 8));
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.redirect).toHaveBeenCalledWith(
		307,
		'https://origin.test/noprecache/cast-play/sign-in-again-rd.mp4'
	);
	expect(mocks.info).toHaveBeenCalledTimes(1);
	expect(mocks.token).toHaveBeenCalledTimes(1);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

it('still recovers an OAuth token rejected only at unrestrict after verification succeeds', async () => {
	useOAuth();
	mocks.redeem.mockRejectedValueOnce(rdError(401, 'bad_token', 8));
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.redirect).toHaveBeenCalledWith('https://delivery.test/self-authored');
	expect(mocks.info).toHaveBeenCalledExactlyOnceWith('stale-token', 'fixtureTorrent', true);
	expect(mocks.redeem).toHaveBeenNthCalledWith(1, 'stale-token', LINK, '127.0.0.1', true);
	expect(mocks.redeem).toHaveBeenNthCalledWith(2, 'fresh-token', LINK, '127.0.0.1', true);
	expect(mocks.token).toHaveBeenCalledTimes(2);
});

it('does not renew again if unrestrict rejects the token refreshed during verification', async () => {
	useOAuth();
	mocks.info.mockRejectedValueOnce(rdError(401, 'bad_token', 8));
	mocks.redeem.mockRejectedValue(rdError(401, 'bad_token', 8));
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.redirect).toHaveBeenCalledWith(
		307,
		'https://origin.test/noprecache/cast-play/sign-in-again-rd.mp4'
	);
	expect(mocks.info).toHaveBeenCalledTimes(2);
	expect(mocks.redeem).toHaveBeenCalledExactlyOnceWith('fresh-token', LINK, '127.0.0.1', true);
	expect(mocks.token).toHaveBeenCalledTimes(2);
	expect(mocks.forgetToken).toHaveBeenCalledTimes(1);
});

it('still enforces hash takedowns after renewing an OAuth token', async () => {
	useOAuth();
	mocks.info
		.mockRejectedValueOnce(rdError(401, 'bad_token', 8))
		.mockResolvedValue({ ...torrent(), hash: BLOCKED });
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.status).toHaveBeenCalledWith(451);
	expect(mocks.info).toHaveBeenCalledTimes(2);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

it('retains a temporary error classification when OAuth renewal fails on the network', async () => {
	useOAuth();
	mocks.token.mockRejectedValue(new Error('network failure'));
	mocks.info.mockRejectedValueOnce(rdError(401, 'bad_token', 8));
	const res = await requestPlay({ torrentId: 'fixtureTorrent' });
	expect(res.status).toHaveBeenCalledWith(503);
	expect(mocks.token).toHaveBeenCalledTimes(2);
	expect(mocks.info).toHaveBeenCalledTimes(1);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

it('keeps OAuth renewal within the existing playback deadline', async () => {
	vi.useFakeTimers();
	useOAuth();
	mocks.token.mockImplementationOnce(() => new Promise(() => {}));
	mocks.info.mockRejectedValueOnce(rdError(401, 'bad_token', 8));
	const pending = requestPlay({ torrentId: 'fixtureTorrent' });
	await vi.advanceTimersByTimeAsync(26_000);
	const res = await pending;
	expect(res.status).toHaveBeenCalledWith(503);
	expect(mocks.token).toHaveBeenCalledTimes(2);
	expect(mocks.info).toHaveBeenCalledTimes(1);
	expect(mocks.redeem).not.toHaveBeenCalled();
});

it('does not start OAuth renewal after a verification 401 arrives past the deadline', async () => {
	vi.useFakeTimers();
	useOAuth();
	let rejectInfo!: (error: unknown) => void;
	mocks.info.mockImplementationOnce(
		() =>
			new Promise((_, reject) => {
				rejectInfo = reject;
			})
	);
	const pending = requestPlay({ torrentId: 'fixtureTorrent' });
	await vi.advanceTimersByTimeAsync(26_000);
	const res = await pending;
	expect(res.status).toHaveBeenCalledWith(503);
	rejectInfo(rdError(401, 'bad_token', 8));
	await vi.advanceTimersByTimeAsync(0);
	expect(mocks.token).toHaveBeenCalledTimes(1);
	expect(mocks.forgetToken).not.toHaveBeenCalled();
	expect(mocks.redeem).not.toHaveBeenCalled();
});
