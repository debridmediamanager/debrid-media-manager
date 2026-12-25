import { providerColors } from '@/utils/providerColors';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/allDebridCastApiClient', () => ({
	syncAllDebridCastSettings: vi.fn().mockResolvedValue('cast-token'),
}));

vi.mock('../utils/torboxCastApiClient', () => ({
	updateTorBoxSizeLimits: vi.fn().mockResolvedValue(undefined),
}));

import { syncAllDebridCastSettings } from '../utils/allDebridCastApiClient';
import { updateTorBoxSizeLimits } from '../utils/torboxCastApiClient';
import { SettingsSection } from './SettingsSection';

describe('SettingsSection', () => {
	let userAgentSpy: ReturnType<typeof vi.spyOn> | undefined;
	let originalRegister: Navigator['registerProtocolHandler'] | undefined;

	beforeEach(() => {
		localStorage.clear();
		vi.clearAllMocks();
	});

	afterEach(() => {
		userAgentSpy?.mockRestore();
		userAgentSpy = undefined;
		if (originalRegister) {
			(
				navigator as Navigator & {
					registerProtocolHandler?: Navigator['registerProtocolHandler'];
				}
			).registerProtocolHandler = originalRegister;
		} else {
			Reflect.deleteProperty(
				navigator as Navigator & { registerProtocolHandler?: unknown },
				'registerProtocolHandler'
			);
		}
		originalRegister = undefined;
	});

	it('identifies each provider on the speed test links', () => {
		render(<SettingsSection />);
		const tb = screen.getByRole('link', { name: 'TorBox' });
		expect(tb).toHaveAttribute('href', 'https://speedtest.torbox.app/');
		expect(tb).toHaveClass(providerColors.tb.accent);
		expect(screen.getByRole('link', { name: 'Real-Debrid' })).toHaveClass(
			providerColors.rd.accent
		);
		expect(screen.getByRole('link', { name: 'AllDebrid' })).toHaveClass(
			providerColors.ad.accent
		);
	});

	// A guest has no debrid account, so settings that only act through one are
	// left out. What still changes a guest's search results stays: the size
	// limits feed the torrent search's maxSize, and a stored hide-RD-blocked
	// still filters results.
	describe('for a guest', () => {
		const debridOnly = [
			'dmm-other-streams-limit',
			'dmm-hide-cast-option',
			'dmm-player',
			'dmm-enable-torrentio',
			'dmm-availability-check-limit',
			'dmm-include-tracker-stats',
			'dmm-show-mass-report-buttons',
			'dmm-default',
		];
		const kept = [
			'dmm-movie-max-size',
			'dmm-episode-max-size',
			'dmm-default-torrents-filter',
			'dmm-only-trusted-torrents',
			'dmm-hide-rd-blocked-torrents',
			'dmm-results-tab',
			'dmm-download-magnets',
			'dmm-show-calendar-add-buttons-google',
		];

		it('leaves out settings that only act through a debrid account', () => {
			localStorage.setItem('dmm:guest', 'true');
			localStorage.setItem('dmm:sponsorToken', '"token"');
			render(<SettingsSection />);

			for (const id of debridOnly) expect(document.getElementById(id), id).toBeNull();
			for (const id of kept) expect(document.getElementById(id), id).not.toBeNull();
			expect(screen.queryByText('Stremio Cast Settings')).toBeNull();
			expect(screen.queryByText('External Sources')).toBeNull();
		});

		it('keeps them for everybody else', () => {
			render(<SettingsSection />);

			for (const id of [...debridOnly, ...kept])
				expect(document.getElementById(id), id).not.toBeNull();
		});
	});

	// The default only makes sense for someone who has nothing but Real-Debrid:
	// the filter hides releases RD refuses by name, which every other service
	// serves perfectly well. A Debrid-Link credential is one of those, in either
	// of the two shapes it can take.
	describe('the hide-RD-blocked default', () => {
		const checkbox = () =>
			document.getElementById('dmm-hide-rd-blocked-torrents') as HTMLInputElement;

		// The provider key form moved to /torznab, next to the feeds it configures.
		// Settings keeps the sponsorship box, which is what opens it.
		it('leaves the torznab provider keys to the page that explains them', () => {
			render(<SettingsSection />);

			expect(screen.queryByLabelText('TorBox API key')).toBeNull();
			expect(screen.queryByText('Link a provider key')).toBeNull();
		});

		it('defaults on for a Real-Debrid-only user', () => {
			localStorage.setItem('rd:accessToken', JSON.stringify('rd-token'));
			render(<SettingsSection />);
			expect(checkbox().checked).toBe(true);
		});

		it('defaults off when the user also holds a Debrid-Link OAuth token', () => {
			localStorage.setItem('rd:accessToken', JSON.stringify('rd-token'));
			localStorage.setItem('dl:accessToken', JSON.stringify('dl-token'));
			render(<SettingsSection />);
			expect(checkbox().checked).toBe(false);
		});

		it('defaults off when the user also holds a pasted Debrid-Link token', () => {
			localStorage.setItem('rd:accessToken', JSON.stringify('rd-token'));
			localStorage.setItem('dl:apiKey', JSON.stringify('dl-api-token'));
			render(<SettingsSection />);
			expect(checkbox().checked).toBe(false);
		});
	});

	it('saves which tab results open on, torrents until told otherwise', async () => {
		render(<SettingsSection />);
		const select = screen.getByLabelText('Show results on') as HTMLSelectElement;
		expect(select.value).toBe('torrents');

		await userEvent.setup().selectOptions(select, 'usenet');

		expect(localStorage.getItem('settings:defaultResultsTab')).toBe('usenet');
	});

	it('turns TorBox cache-only adds on, off by default', async () => {
		render(<SettingsSection />);
		const box = screen.getByLabelText(
			'TorBox: add only releases TorBox already has cached'
		) as HTMLInputElement;
		expect(box.checked).toBe(false);

		await userEvent.setup().click(box);

		expect(box.checked).toBe(true);
		expect(localStorage.getItem('settings:tbCacheOnly')).toBe('true');
	});

	it('keeps RemuxDB opt-in separate from local subtitle flags', async () => {
		render(<SettingsSection />);
		const box = screen.getByLabelText(
			'Check RemuxDB for missing movie subtitles and audio'
		) as HTMLInputElement;
		expect(box.checked).toBe(false);
		await userEvent.setup().click(box);
		expect(localStorage.getItem('settings:remuxMovieSubtitles')).toBe('true');
		expect(localStorage.getItem('settings:showSubtitleFlags')).toBeNull();
	});

	it('shows audio languages until they are turned off', async () => {
		render(<SettingsSection />);
		const box = screen.getByLabelText(
			'Show audio languages on cached search results'
		) as HTMLInputElement;
		expect(box.checked).toBe(true);
		await userEvent.setup().click(box);
		expect(localStorage.getItem('settings:showAudioFlags')).toBe('false');
	});

	it('leaves the subtitle-flags box unticked when the browser refuses to save it', async () => {
		render(<SettingsSection />);
		const box = screen.getByLabelText(
			'Show embedded subtitle flags on search results'
		) as HTMLInputElement;
		const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});
		try {
			await userEvent.setup().click(box);
		} finally {
			setItem.mockRestore();
		}

		expect(box.checked).toBe(false);
		expect(localStorage.getItem('settings:showSubtitleFlags')).toBeNull();
	});

	// Requested in #xmas-wishlist: SenPlayer is the iOS/tvOS player on a current
	// FFmpeg build, and it answers a different x-callback-url action than the
	// other two iOS entries, so the option carries its own os key.
	it('offers SenPlayer as an iOS player', async () => {
		render(<SettingsSection />);
		const user = userEvent.setup();

		const playerContainer = screen.getByText('Video player').closest('div')!;
		const playerSelect = within(playerContainer).getByRole('combobox');
		await user.selectOptions(playerSelect, 'ios3/senplayer');

		expect(localStorage.getItem('settings:player')).toBe('ios3/senplayer');
	});

	// The same app is on the Mac App Store, and it answers the same scheme there.
	it('offers SenPlayer as a macOS player', async () => {
		render(<SettingsSection />);
		const user = userEvent.setup();

		const playerContainer = screen.getByText('Video player').closest('div')!;
		const playerSelect = within(playerContainer).getByRole('combobox');
		await user.selectOptions(playerSelect, 'mac5/senplayer');

		expect(localStorage.getItem('settings:player')).toBe('mac5/senplayer');
	});

	// Aether (iOS, iPadOS, tvOS, macOS, visionOS) answers SenPlayer's
	// x-callback-url `play` action, so it shares SenPlayer's os keys.
	it.each(['ios3/aether', 'mac5/aether'])('offers Aether as %s', async (value) => {
		render(<SettingsSection />);
		const user = userEvent.setup();

		const playerContainer = screen.getByText('Video player').closest('div')!;
		const playerSelect = within(playerContainer).getByRole('combobox');
		await user.selectOptions(playerSelect, value);

		expect(localStorage.getItem('settings:player')).toBe(value);
	});

	it('offers Plush under Windows', async () => {
		render(<SettingsSection />);
		const user = userEvent.setup();

		const playerContainer = screen.getByText('Video player').closest('div')!;
		const playerSelect = within(playerContainer).getByRole('combobox');
		await user.selectOptions(playerSelect, 'windows2/plush');

		expect(localStorage.getItem('settings:player')).toBe('windows2/plush');
	});

	// Requested in #dmm-support. Android ships as two apps, one for phones and one for TVs.
	it.each([
		['android/com.visionmpv.vision_mpv_mobile', 'Android'],
		['android/com.visionmpv.tv', 'Android'],
		['mac6/visionmpv', 'MacOS'],
		['windows2/visionmpv', 'Windows'],
	])('offers VisionMPV as %s', async (value, group) => {
		render(<SettingsSection />);
		const user = userEvent.setup();

		const playerContainer = screen.getByText('Video player').closest('div')!;
		const playerSelect = within(playerContainer).getByRole('combobox');
		await user.selectOptions(playerSelect, value);

		expect(localStorage.getItem('settings:player')).toBe(value);
		expect(
			within(within(playerSelect).getByRole('group', { name: group })).getAllByRole(
				'option',
				{ name: /^VisionMPV/ }
			).length
		).toBeGreaterThan(0);
	});

	it('shows MediaFusion off until it is switched on, as searches treat it', () => {
		render(<SettingsSection />);
		expect(screen.getByLabelText('Enable MediaFusion')).not.toBeChecked();
		expect(screen.getByLabelText('Enable Torrentio')).toBeChecked();
	});

	it('loads persisted preferences and updates each toggle', async () => {
		localStorage.setItem('settings:player', 'ios/infuse');
		localStorage.setItem('settings:movieMaxSize', '15');
		localStorage.setItem('settings:episodeMaxSize', '5');
		localStorage.setItem('settings:onlyTrustedTorrents', 'true');
		localStorage.setItem('settings:defaultTorrentsFilter', 'hdr');
		localStorage.setItem('settings:downloadMagnets', 'true');
		localStorage.setItem('settings:showMassReportButtons', 'true');
		localStorage.setItem('settings:availabilityCheckLimit', '5');
		localStorage.setItem('settings:includeTrackerStats', 'true');
		localStorage.setItem('settings:enableTorrentio', 'false');
		localStorage.setItem('settings:enableMediaFusion', 'false');
		localStorage.setItem('settings:enablePeerflix', 'true');

		const { rerender } = render(<SettingsSection />);
		const user = userEvent.setup();

		const movieSizeContainer = screen.getByText('Biggest movie size').closest('div')!;
		const movieSize = within(movieSizeContainer).getByRole('combobox');
		expect(movieSize).toHaveValue('15');
		await user.selectOptions(movieSize, '5');
		expect(localStorage.getItem('settings:movieMaxSize')).toBe('5');

		const episodeContainer = screen.getByText('Biggest episode size').closest('div')!;
		const episodeSize = within(episodeContainer).getByRole('combobox');
		expect(episodeSize).toHaveValue('5');
		await user.selectOptions(episodeSize, '3');
		expect(localStorage.getItem('settings:episodeMaxSize')).toBe('3');

		const playerContainer = screen.getByText('Video player').closest('div')!;
		const playerSelect = within(playerContainer).getByRole('combobox');
		expect(playerSelect).toHaveValue('ios/infuse');
		await user.selectOptions(playerSelect, 'android/chooser');
		expect(localStorage.getItem('settings:player')).toBe('android/chooser');

		const filterContainer = screen.getByText('Default torrents filter').closest('div')!;
		const filterInput = within(filterContainer).getByRole('textbox');
		expect(filterInput).toHaveValue('hdr');
		await user.clear(filterInput);
		await user.type(filterInput, '1080p');
		expect(localStorage.getItem('settings:defaultTorrentsFilter')).toBe('1080p');

		const trustedContainer = screen.getByText('Only trusted torrents').closest('div')!;
		const trustedCheckbox = within(trustedContainer).getByRole('checkbox');
		expect(trustedCheckbox).toBeChecked();
		await user.click(trustedCheckbox);
		expect(trustedCheckbox).not.toBeChecked();
		expect(localStorage.getItem('settings:onlyTrustedTorrents')).toBe('false');

		const downloadContainer = screen
			.getByText('Download .magnet files instead of copy')
			.closest('div')!;
		const downloadCheckbox = within(downloadContainer).getByRole('checkbox');
		expect(downloadCheckbox).toBeChecked();
		await user.click(downloadCheckbox);
		expect(downloadCheckbox).not.toBeChecked();
		expect(localStorage.getItem('settings:downloadMagnets')).toBe('false');

		const reportContainer = screen.getByText('Show mass report buttons').closest('div')!;
		const reportCheckbox = within(reportContainer).getByRole('checkbox');
		expect(reportCheckbox).toBeChecked();
		await user.click(reportCheckbox);
		expect(reportCheckbox).not.toBeChecked();
		expect(localStorage.getItem('settings:showMassReportButtons')).toBe('false');

		const limitContainer = screen.getByText('Service check limit').closest('div')!;
		const limitInput = within(limitContainer).getByRole('spinbutton');
		expect(limitInput).toHaveValue(5);
		await user.clear(limitInput);
		await user.type(limitInput, '10');
		expect(localStorage.getItem('settings:availabilityCheckLimit')).toBe('10');

		const trackerContainer = screen
			.getByText('Include tracker stats in service check')
			.closest('div')!;
		const trackerCheckbox = within(trackerContainer).getByRole('checkbox');
		expect(trackerCheckbox).toBeChecked();
		await user.click(trackerCheckbox);
		expect(localStorage.getItem('settings:includeTrackerStats')).toBe('false');

		const torrentioCheckbox = screen.getByLabelText('Enable Torrentio');
		expect(torrentioCheckbox).not.toBeChecked();
		await user.click(torrentioCheckbox);
		expect(localStorage.getItem('settings:enableTorrentio')).toBe('true');

		const mediaFusionCheckbox = screen.getByLabelText('Enable MediaFusion');
		expect(mediaFusionCheckbox).not.toBeChecked();
		await user.click(mediaFusionCheckbox);
		expect(localStorage.getItem('settings:enableMediaFusion')).toBe('true');

		const peerflixCheckbox = screen.getByLabelText('Enable Peerflix');
		expect(peerflixCheckbox).toBeChecked();
		await user.click(peerflixCheckbox);
		expect(localStorage.getItem('settings:enablePeerflix')).toBe('false');

		// Each source's Tor route sits on the same row as the source.
		await user.click(screen.getByLabelText('Enable Peerflix (Tor)'));
		expect(localStorage.getItem('settings:enablePeerflixTor')).toBe('true');

		// Sources that would be sent the user's Real-Debrid key are not offered.
		expect(screen.queryByLabelText('Enable Comet')).toBeNull();
		expect(screen.queryByLabelText('Enable TorrentsDB')).toBeNull();
	});

	it('handles magnet handler registration and browser instructions for different agents', async () => {
		localStorage.setItem('settings:magnetHandlerEnabled', 'false');
		const registerSpy = vi
			.fn()
			.mockImplementationOnce(() => {
				throw new Error('register failed');
			})
			.mockImplementation(() => {});
		originalRegister = (
			navigator as Navigator & {
				registerProtocolHandler?: Navigator['registerProtocolHandler'];
			}
		).registerProtocolHandler;
		(
			navigator as Navigator & { registerProtocolHandler?: typeof registerSpy }
		).registerProtocolHandler = registerSpy;

		userAgentSpy = vi
			.spyOn(window.navigator, 'userAgent', 'get')
			.mockReturnValue('Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36');

		const { rerender } = render(<SettingsSection />);
		const user = userEvent.setup();

		const magnetButton = screen.getByRole('button', {
			name: /Make DMM your default magnet handler/i,
		});

		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			await user.click(magnetButton);
			expect(registerSpy).toHaveBeenCalledTimes(1);
			expect(errorSpy).toHaveBeenCalledWith(
				'Error registering protocol handler:',
				expect.any(Error)
			);
			expect(localStorage.getItem('settings:magnetHandlerEnabled')).toBe('false');
			expect(
				screen.getByRole('button', { name: /Make DMM your default magnet handler/i })
			).toBeInTheDocument();

			await user.click(
				screen.getByRole('button', { name: /Make DMM your default magnet handler/i })
			);
			expect(registerSpy).toHaveBeenCalledTimes(2);
			expect(localStorage.getItem('settings:magnetHandlerEnabled')).toBe('true');
			expect(
				screen.getByRole('button', { name: /DMM is your default magnet handler/i })
			).toBeInTheDocument();

			const chromeInstructions = await screen.findByText('Chrome protocol handler settings:');
			expect(chromeInstructions).toBeInTheDocument();
			expect(screen.getByDisplayValue('chrome://settings/handlers')).toBeInTheDocument();
			expect(screen.queryByRole('button', { name: /Hide instructions/i })).toBeNull();

			userAgentSpy.mockReturnValue('Mozilla/5.0 Edg/120.0.0.0');
			rerender(<SettingsSection />);
			const edgeInstructions = await screen.findByText('Edge protocol handler settings:');
			expect(edgeInstructions).toBeInTheDocument();
			expect(
				screen.getByDisplayValue('edge://settings/content/handlers')
			).toBeInTheDocument();

			userAgentSpy.mockReturnValue('Mozilla/5.0 Safari/17.0');
			rerender(<SettingsSection />);
			const genericInstructions = await screen.findByText(
				'Browser protocol handler settings:'
			);
			expect(genericInstructions).toBeInTheDocument();
			const instructionsWrapper = genericInstructions.parentElement as HTMLElement;
			expect(within(instructionsWrapper).getByDisplayValue('')).toBeInTheDocument();
		} finally {
			errorSpy.mockRestore();
		}
	});

	it('skips magnet handler registration when the API is unavailable', async () => {
		localStorage.setItem('settings:magnetHandlerEnabled', 'false');
		originalRegister = (
			navigator as Navigator & {
				registerProtocolHandler?: Navigator['registerProtocolHandler'];
			}
		).registerProtocolHandler;
		Reflect.deleteProperty(
			navigator as Navigator & { registerProtocolHandler?: unknown },
			'registerProtocolHandler'
		);

		render(<SettingsSection />);
		const user = userEvent.setup();

		const magnetButton = screen.getByRole('button', {
			name: /Make DMM your default magnet handler/i,
		});

		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			await user.click(magnetButton);
			expect(localStorage.getItem('settings:magnetHandlerEnabled')).not.toBe('true');
			expect(
				screen.getByRole('button', { name: /Make DMM your default magnet handler/i })
			).toBeInTheDocument();
			expect(errorSpy).not.toHaveBeenCalledWith(
				'Error registering protocol handler:',
				expect.any(Error)
			);
		} finally {
			errorSpy.mockRestore();
		}
	});

	it('updates TorBox cast profile using decoded api key from /settings', async () => {
		localStorage.setItem('tb:apiKey', JSON.stringify('tb-key'));

		render(<SettingsSection />);
		const user = userEvent.setup();

		const otherStreamsContainer = screen.getByText('Other streams limit').closest('div')!;
		const otherStreamsSelect = within(otherStreamsContainer).getByRole('combobox');
		await user.selectOptions(otherStreamsSelect, '0');

		expect(updateTorBoxSizeLimits).toHaveBeenCalledWith(
			'tb-key',
			undefined,
			undefined,
			0,
			undefined
		);
	});

	it('updates AllDebrid cast profile via the cast token from /settings', async () => {
		localStorage.setItem('ad:apiKey', JSON.stringify('ad-key'));
		localStorage.setItem('ad:castToken', JSON.stringify('cast-token'));

		render(<SettingsSection />);
		const user = userEvent.setup();

		const hideCastContainer = screen
			.getByText('Hide "Cast a file inside a torrent" option')
			.closest('div')!;
		const hideCastCheckbox = within(hideCastContainer).getByRole('checkbox');
		await user.click(hideCastCheckbox);

		expect(syncAllDebridCastSettings).toHaveBeenCalledWith('cast-token', 'ad-key', {
			movieMaxSize: undefined,
			episodeMaxSize: undefined,
			otherStreamsLimit: undefined,
			hideCastOption: true,
		});
	});

	// Real-Debrid is the only provider this section reaches with a raw fetch
	// rather than a cast API client, and it was the only one omitting the sponsor
	// token. The server then validated the raised limit against the non-sponsor
	// ceiling of 5 and rejected it, so the dropdown offered a sponsor a value
	// that could never save.
	it('sends the sponsor token with the Real-Debrid cast settings update', async () => {
		const claims = {
			shortId: 'ZP1M',
			githubUsername: 'someone',
			sources: ['github'],
			keyVersion: 1,
			exp: Date.now() + 3_600_000,
		};
		const token = `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
		localStorage.setItem('dmm:sponsorToken', JSON.stringify(token));
		localStorage.setItem('rd:castToken', 'cast-token');
		localStorage.setItem('rd:clientId', JSON.stringify('client-id'));
		localStorage.setItem('rd:clientSecret', JSON.stringify('client-secret'));

		const fetchMock = vi.fn().mockResolvedValue({ ok: true });
		vi.stubGlobal('fetch', fetchMock);

		try {
			render(<SettingsSection />);
			const user = userEvent.setup();

			const limitContainer = screen.getByText('Other streams limit').closest('div')!;
			const limitSelect = within(limitContainer).getByRole('combobox');
			// 10 is the sponsor-only ceiling, so it is only in the list at all
			// because the badge decoded; saving it is what the header unlocks.
			expect(within(limitSelect).getByRole('option', { name: '10 streams' })).toBeVisible();
			await user.selectOptions(limitSelect, '10');

			expect(fetchMock).toHaveBeenCalledWith(
				'/api/stremio/cast/updateSizeLimits',
				expect.objectContaining({
					headers: expect.objectContaining({ 'x-dmm-sponsor': token }),
				})
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	// The same gate that locked pasted-key members out of the DMM Cast page made
	// this section a silent no-op for them: no clientId, so nothing was sent.
	it('updates the Real-Debrid cast profile from a pasted API key', async () => {
		localStorage.setItem('rd:castToken', 'cast-token');
		localStorage.setItem('rd:accessToken', JSON.stringify('pasted-key'));

		const fetchMock = vi.fn().mockResolvedValue({ ok: true });
		vi.stubGlobal('fetch', fetchMock);

		try {
			render(<SettingsSection />);
			const user = userEvent.setup();

			const limitContainer = screen.getByText('Other streams limit').closest('div')!;
			await user.selectOptions(within(limitContainer).getByRole('combobox'), '3');

			const call = fetchMock.mock.calls.find(
				([url]) => url === '/api/stremio/cast/updateSizeLimits'
			);
			expect(call, 'no cast settings update was sent').toBeTruthy();
			const body = JSON.parse(call![1].body);
			expect(body.apiKey).toBe('pasted-key');
			// Sending an empty triple alongside would fail the server's own
			// "missing required fields" check.
			expect(body).not.toHaveProperty('clientId');
			expect(body.otherStreamsLimit).toBe(3);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('leaves AllDebrid alone when the member never enrolled in cast', async () => {
		localStorage.setItem('ad:apiKey', JSON.stringify('ad-key'));

		render(<SettingsSection />);
		const user = userEvent.setup();

		const hideCastContainer = screen
			.getByText('Hide "Cast a file inside a torrent" option')
			.closest('div')!;
		const hideCastCheckbox = within(hideCastContainer).getByRole('checkbox');
		await user.click(hideCastCheckbox);

		expect(syncAllDebridCastSettings).not.toHaveBeenCalled();
	});
});
