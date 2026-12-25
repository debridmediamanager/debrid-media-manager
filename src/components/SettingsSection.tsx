import BestMatchPreference from '@/components/BestMatchPreference';
import { sponsorHeaders, useSponsor } from '@/hooks/useSponsor';
import { providerColors } from '@/utils/providerColors';
import { otherStreamsLimitChoices, otherStreamsLimitLabel } from '@/utils/sponsorLimits';
import { AlertTriangle, Check, Link2 } from 'lucide-react';
import { Fragment, useState } from 'react';
import toast from 'react-hot-toast';
import { syncAllDebridCastSettings } from '../utils/allDebridCastApiClient';
import {
	getLocalStorageBoolean,
	getLocalStorageItemOrDefault,
	getLocalStorageString,
	hideRdBlockedTorrentsDefault,
} from '../utils/browserStorage';
import { useGuestMode } from '../utils/guestMode';
import { RESULTS_TAB_SETTING } from '../utils/resultsTab';
import {
	defaultAvailabilityCheckLimit,
	defaultDownloadMagnets,
	defaultEpisodeSize,
	defaultHideRdBlockedTorrents,
	defaultMagnetHandlerEnabled,
	defaultMovieSize,
	defaultMovieYearFilter,
	defaultOtherStreamsLimit,
	defaultPlayer,
	defaultResultsTab,
	defaultShowCalendarAddButtonsApple,
	defaultShowCalendarAddButtonsGoogle,
	defaultShowSeasonFilter,
	defaultTorrentsFilter,
} from '../utils/settings';
import { updateTorBoxSizeLimits } from '../utils/torboxCastApiClient';
import { EasynewsAccountPanel } from './EasynewsAccountPanel';
import { SponsorPanel } from './SponsorPanel';
import { SyncAcrossDevicesPanel } from './SyncAcrossDevicesPanel';

export const SettingsSection = () => {
	const { isSponsor } = useSponsor();
	// A guest has no debrid account, so settings that only act through one are
	// left out; whatever still changes a guest's search results stays.
	const isGuest = useGuestMode();
	const [accountsOpen, setAccountsOpen] = useState(false);
	const [isMagnetHandlerEnabled, setIsMagnetHandlerEnabled] = useState(() =>
		getLocalStorageBoolean('settings:magnetHandlerEnabled', defaultMagnetHandlerEnabled)
	);

	const [storedPlayer, setStoredPlayer] = useState(() =>
		getLocalStorageItemOrDefault('settings:player', defaultPlayer)
	);
	const [movieMaxSize, setMovieMaxSize] = useState(() =>
		getLocalStorageItemOrDefault('settings:movieMaxSize', defaultMovieSize)
	);
	const [episodeMaxSize, setEpisodeMaxSize] = useState(() =>
		getLocalStorageItemOrDefault('settings:episodeMaxSize', defaultEpisodeSize)
	);
	const [otherStreamsLimit, setOtherStreamsLimit] = useState(() =>
		getLocalStorageItemOrDefault('settings:otherStreamsLimit', defaultOtherStreamsLimit)
	);
	const [onlyTrustedTorrents, setOnlyTrustedTorrents] = useState(() =>
		getLocalStorageBoolean('settings:onlyTrustedTorrents', false)
	);
	const [hideAnime, setHideAnime] = useState(() =>
		getLocalStorageBoolean('settings:hideAnime', false)
	);
	const [resultsTab, setResultsTab] = useState(() =>
		getLocalStorageItemOrDefault(RESULTS_TAB_SETTING, defaultResultsTab)
	);
	const [movieYearFilter, setMovieYearFilter] = useState(() =>
		getLocalStorageItemOrDefault('settings:movieYearFilter', defaultMovieYearFilter)
	);
	const [showSeasonFilter, setShowSeasonFilter] = useState(() =>
		getLocalStorageBoolean('settings:showSeasonFilter', defaultShowSeasonFilter)
	);
	const [defaultTorrentsFilterValue, setDefaultTorrentsFilterValue] = useState(() =>
		getLocalStorageItemOrDefault('settings:defaultTorrentsFilter', defaultTorrentsFilter)
	);
	const [downloadMagnets, setDownloadMagnets] = useState(() =>
		getLocalStorageBoolean('settings:downloadMagnets', defaultDownloadMagnets)
	);
	const [showMassReportButtons, setShowMassReportButtons] = useState(() =>
		getLocalStorageBoolean('settings:showMassReportButtons', false)
	);
	const [availabilityCheckLimit, setAvailabilityCheckLimit] = useState(() =>
		getLocalStorageItemOrDefault(
			'settings:availabilityCheckLimit',
			defaultAvailabilityCheckLimit
		)
	);
	const [includeTrackerStats, setIncludeTrackerStats] = useState(() =>
		getLocalStorageBoolean('settings:includeTrackerStats', false)
	);
	const [showCalendarAddButtonsGoogle, setShowCalendarAddButtonsGoogle] = useState(() =>
		getLocalStorageBoolean(
			'settings:showCalendarAddButtonsGoogle',
			defaultShowCalendarAddButtonsGoogle
		)
	);
	const [showCalendarAddButtonsApple, setShowCalendarAddButtonsApple] = useState(() =>
		getLocalStorageBoolean(
			'settings:showCalendarAddButtonsApple',
			defaultShowCalendarAddButtonsApple
		)
	);
	const [enableTorrentio, setEnableTorrentio] = useState(() =>
		getLocalStorageBoolean('settings:enableTorrentio', true)
	);
	const [enableMediaFusion, setEnableMediaFusion] = useState(() =>
		getLocalStorageBoolean('settings:enableMediaFusion', false)
	);
	const [enablePeerflix, setEnablePeerflix] = useState(() =>
		getLocalStorageBoolean('settings:enablePeerflix', true)
	);
	const [enableTorrentioTor, setEnableTorrentioTor] = useState(() =>
		getLocalStorageBoolean('settings:enableTorrentioTor', false)
	);
	const [enableMediaFusionTor, setEnableMediaFusionTor] = useState(() =>
		getLocalStorageBoolean('settings:enableMediaFusionTor', false)
	);
	const [enablePeerflixTor, setEnablePeerflixTor] = useState(() =>
		getLocalStorageBoolean('settings:enablePeerflixTor', false)
	);
	const [hideCastOption, setHideCastOption] = useState(() =>
		getLocalStorageBoolean('settings:hideCastOption', false)
	);
	const [hideRdBlockedTorrents, setHideRdBlockedTorrents] = useState(() =>
		hideRdBlockedTorrentsDefault(defaultHideRdBlockedTorrents)
	);

	const handlePlayerChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
		const value = e.target.value;
		setStoredPlayer(value);
		if (typeof localStorage !== 'undefined') localStorage.setItem('settings:player', value);
	};

	const updateCastSizeLimits = async (
		movieSize?: string,
		episodeSize?: string,
		streamsLimit?: string,
		hideCast?: boolean
	) => {
		if (typeof localStorage === 'undefined') return;

		const updatePromises: Promise<void>[] = [];

		// Update Real-Debrid cast settings
		const castToken = localStorage.getItem('rd:castToken');
		const clientIdRaw = localStorage.getItem('rd:clientId');
		const clientSecretRaw = localStorage.getItem('rd:clientSecret');
		const refreshTokenRaw = localStorage.getItem('rd:refreshToken');

		// A pasted API key stores only the access token, so gating on the OAuth
		// triple made this section a silent no-op for those members - the same
		// way it locked them out of the DMM Cast page.
		const accessToken = getLocalStorageString('rd:accessToken');
		const rdCredentials =
			clientIdRaw && clientSecretRaw
				? {
						clientId: JSON.parse(clientIdRaw),
						clientSecret: JSON.parse(clientSecretRaw),
						refreshToken: refreshTokenRaw ? JSON.parse(refreshTokenRaw) : null,
					}
				: accessToken
					? { apiKey: accessToken }
					: null;

		if (castToken && rdCredentials) {
			updatePromises.push(
				fetch('/api/stremio/cast/updateSizeLimits', {
					method: 'POST',
					// Same as the TorBox/AllDebrid/Premiumize clients: without the
					// sponsor token the server applies the non-sponsor ceiling and
					// rejects the raised limit this section just offered.
					headers: { 'Content-Type': 'application/json', ...sponsorHeaders() },
					body: JSON.stringify({
						...rdCredentials,
						movieMaxSize: movieSize !== undefined ? Number(movieSize) : undefined,
						episodeMaxSize: episodeSize !== undefined ? Number(episodeSize) : undefined,
						otherStreamsLimit:
							streamsLimit !== undefined ? Number(streamsLimit) : undefined,
						hideCastOption: hideCast,
					}),
				}).then((res) => {
					if (!res.ok) {
						toast.error('Failed to save Real-Debrid cast settings. Please try again.');
					}
				})
			);
		}

		// Update TorBox cast settings
		const tbApiKey = getLocalStorageString('tb:apiKey');
		if (tbApiKey) {
			updatePromises.push(
				updateTorBoxSizeLimits(
					tbApiKey,
					movieSize !== undefined ? Number(movieSize) : undefined,
					episodeSize !== undefined ? Number(episodeSize) : undefined,
					streamsLimit !== undefined ? Number(streamsLimit) : undefined,
					hideCast
				)
			);
		}

		// Update AllDebrid cast settings. Gated on the cast token like Real-Debrid
		// above: without one there is no profile to update, and the key-based call
		// would make AllDebrid flag our server as an unfamiliar IP for nothing.
		const adApiKey = getLocalStorageString('ad:apiKey');
		const adCastToken = getLocalStorageString('ad:castToken');
		if (adApiKey && adCastToken) {
			updatePromises.push(
				syncAllDebridCastSettings(adCastToken, adApiKey, {
					movieMaxSize: movieSize !== undefined ? Number(movieSize) : undefined,
					episodeMaxSize: episodeSize !== undefined ? Number(episodeSize) : undefined,
					otherStreamsLimit:
						streamsLimit !== undefined ? Number(streamsLimit) : undefined,
					hideCastOption: hideCast,
				}).then(() => undefined)
			);
		}

		try {
			await Promise.all(updatePromises);
		} catch (error) {
			console.error('Failed to update size limits on server:', error);
		}
	};

	const handleMovieSizeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
		const value = e.target.value;
		setMovieMaxSize(value);
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem('settings:movieMaxSize', value);
			updateCastSizeLimits(value, undefined, undefined);
		}
	};

	const handleEpisodeSizeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
		const value = e.target.value;
		setEpisodeMaxSize(value);
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem('settings:episodeMaxSize', value);
			updateCastSizeLimits(undefined, value, undefined);
		}
	};

	const handleOtherStreamsLimitChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
		const value = e.target.value;
		setOtherStreamsLimit(value);
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem('settings:otherStreamsLimit', value);
			updateCastSizeLimits(undefined, undefined, value);
		}
	};

	const handleTorrentsFilterChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const value = e.target.value;
		setDefaultTorrentsFilterValue(value);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:defaultTorrentsFilter', value);
	};

	const handleTrustedTorrentsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setOnlyTrustedTorrents(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:onlyTrustedTorrents', String(checked));
	};

	const handleHideAnimeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setHideAnime(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:hideAnime', String(checked));
	};

	const [showSubtitleFlags, setShowSubtitleFlags] = useState(() =>
		getLocalStorageBoolean('settings:showSubtitleFlags', false)
	);
	const [showAudioFlags, setShowAudioFlags] = useState(() =>
		getLocalStorageBoolean('settings:showAudioFlags', true)
	);
	const [remuxMovieSubtitles, setRemuxMovieSubtitles] = useState(() =>
		getLocalStorageBoolean('settings:remuxMovieSubtitles', false)
	);
	const saveSubtitleSetting =
		(key: string, set: (checked: boolean) => void) =>
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const checked = e.target.checked;
			// Show what was saved: a box ticked while the browser refused the write
			// would read as on until the next page load turned it back off.
			try {
				localStorage.setItem(key, String(checked));
			} catch {
				toast.error('Your browser did not save this setting.');
				return;
			}
			set(checked);
		};

	const [tbCacheOnly, setTbCacheOnly] = useState(() =>
		getLocalStorageBoolean('settings:tbCacheOnly', false)
	);
	const handleTbCacheOnlyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		// Show what was saved: the add reads the stored value, not this box.
		try {
			localStorage.setItem('settings:tbCacheOnly', String(checked));
		} catch {
			toast.error('Your browser did not save this setting.');
			return;
		}
		setTbCacheOnly(checked);
	};

	const handleHideRdBlockedTorrentsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setHideRdBlockedTorrents(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:hideRdBlockedTorrents', String(checked));
	};

	const handleResultsTabChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
		const value = e.target.value;
		setResultsTab(value);
		if (typeof localStorage !== 'undefined') localStorage.setItem(RESULTS_TAB_SETTING, value);
	};

	const handleMovieYearFilterChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
		const value = e.target.value;
		setMovieYearFilter(value);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:movieYearFilter', value);
	};

	const handleShowSeasonFilterChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setShowSeasonFilter(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:showSeasonFilter', String(checked));
	};

	const handleDownloadMagnetsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setDownloadMagnets(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:downloadMagnets', String(checked));
	};

	const handleMassReportButtonsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setShowMassReportButtons(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:showMassReportButtons', String(checked));
	};

	const handleShowCalendarAddButtonsGoogleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setShowCalendarAddButtonsGoogle(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:showCalendarAddButtonsGoogle', String(checked));
	};

	const handleShowCalendarAddButtonsAppleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setShowCalendarAddButtonsApple(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:showCalendarAddButtonsApple', String(checked));
	};

	const handleAvailabilityCheckLimitChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const value = e.target.value;
		// Only allow numbers
		if (value === '' || /^\d+$/.test(value)) {
			setAvailabilityCheckLimit(value);
			if (typeof localStorage !== 'undefined')
				localStorage.setItem('settings:availabilityCheckLimit', value);
		}
	};

	const handleIncludeTrackerStatsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setIncludeTrackerStats(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:includeTrackerStats', String(checked));
	};

	const handleEnableTorrentioChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setEnableTorrentio(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:enableTorrentio', String(checked));
	};

	const handleEnableMediaFusionChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setEnableMediaFusion(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:enableMediaFusion', String(checked));
	};

	const handleEnablePeerflixChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setEnablePeerflix(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:enablePeerflix', String(checked));
	};

	const handleEnableMediaFusionTorChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setEnableMediaFusionTor(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:enableMediaFusionTor', String(checked));
	};

	const handleEnablePeerflixTorChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setEnablePeerflixTor(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:enablePeerflixTor', String(checked));
	};

	const handleEnableTorrentioTorChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setEnableTorrentioTor(checked);
		if (typeof localStorage !== 'undefined')
			localStorage.setItem('settings:enableTorrentioTor', String(checked));
	};

	const handleHideCastOptionChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setHideCastOption(checked);
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem('settings:hideCastOption', String(checked));
			updateCastSizeLimits(undefined, undefined, undefined, checked);
		}
	};

	const externalSources = [
		{
			id: 'torrentio',
			name: 'Torrentio',
			on: enableTorrentio,
			onChange: handleEnableTorrentioChange,
			tor: enableTorrentioTor,
			onTorChange: handleEnableTorrentioTorChange,
		},
		{
			id: 'mediafusion',
			name: 'MediaFusion',
			on: enableMediaFusion,
			onChange: handleEnableMediaFusionChange,
			tor: enableMediaFusionTor,
			onTorChange: handleEnableMediaFusionTorChange,
		},
		{
			id: 'peerflix',
			name: 'Peerflix',
			on: enablePeerflix,
			onChange: handleEnablePeerflixChange,
			tor: enablePeerflixTor,
			onTorChange: handleEnablePeerflixTorChange,
		},
	];

	const getBrowserSettingsInfo = () => {
		if (typeof navigator === 'undefined') {
			return { text: 'Browser protocol handler settings:', url: '' };
		}
		const ua = navigator.userAgent;
		if (ua.includes('Chrome') && !ua.includes('Edg')) {
			return {
				text: 'Chrome protocol handler settings:',
				url: 'chrome://settings/handlers',
			};
		} else if (ua.includes('Firefox')) {
			return {
				text: 'Firefox protocol handler settings:',
				url: 'about:preferences#general',
			};
		} else if (ua.includes('Edg')) {
			return {
				text: 'Edge protocol handler settings:',
				url: 'edge://settings/content/handlers',
			};
		}
		return {
			text: 'Browser protocol handler settings:',
			url: '',
		};
	};

	return (
		<div className="w-full">
			<div className="text-sm text-gray-200">
				{/* One column on phones; two balanced columns from 1024px, each group kept whole. */}
				<div className="*:mb-4 *:break-inside-avoid lg:columns-2 lg:gap-4">
					<button
						type="button"
						aria-expanded={accountsOpen}
						onClick={() => setAccountsOpen(!accountsOpen)}
						className="flex w-full items-center justify-between rounded border border-gray-600 bg-gray-800 p-3 text-left lg:hidden"
					>
						<span>Accounts &amp; sync{isSponsor ? ' · Sponsor' : ''}</span>
						<span>{accountsOpen ? 'Hide' : 'Show'}</span>
					</button>
					<div
						className={
							accountsOpen
								? 'contents *:mb-4 *:break-inside-avoid'
								: 'hidden *:mb-4 *:break-inside-avoid lg:contents'
						}
					>
						<SponsorPanel />

						<SyncAcrossDevicesPanel />

						<EasynewsAccountPanel />
					</div>
					{!isGuest && (
						<div className="rounded border-2 border-gray-500/30 p-4">
							<div className="mb-2 text-sm font-semibold text-gray-200">Playback</div>

							<div className="flex flex-col gap-1">
								<label className="font-semibold">Video player</label>
								<select
									id="dmm-player"
									className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
									value={storedPlayer}
									onChange={handlePlayerChange}
								>
									<optgroup label="Web">
										<option value="web/rd">Real-Debrid Stream</option>
									</optgroup>
									<optgroup label="Android">
										<option value="android/chooser">App chooser</option>
										<option value="android/org.videolan.vlc">VLC</option>
										<option value="android/com.mxtech.videoplayer.ad">
											MX Player
										</option>
										<option value="android/com.mxtech.videoplayer.pro">
											MX Player Pro
										</option>
										<option value="android/com.brouken.player">
											JustPlayer
										</option>
										<option value="android/com.visionmpv.vision_mpv_mobile">
											VisionMPV
										</option>
										<option value="android/com.visionmpv.tv">
											VisionMPV (Android TV)
										</option>
									</optgroup>
									<optgroup label="iOS">
										<option value="ios2/open-vidhub">VidHub</option>
										<option value="ios/infuse">Infuse</option>
										<option value="ios/vlc">VLC</option>
										<option value="ios/outplayer">Outplayer</option>
										<option value="ios3/senplayer">SenPlayer</option>
										<option value="ios3/aether">Aether</option>
									</optgroup>
									<optgroup label="MacOS">
										<option value="mac4/open-vidhub">VidHub</option>
										<option value="mac/infuse">Infuse</option>
										<option value="mac2/iina">IINA</option>
										<option value="mac2/omniplayer">OmniPlayer</option>
										<option value="mac2/figplayer">Fig Player</option>
										<option value="mac3/nplayer-mac">nPlayer</option>
										<option value="mac5/senplayer">SenPlayer</option>
										<option value="mac5/aether">Aether</option>
										<option value="mac6/visionmpv">VisionMPV</option>
									</optgroup>
									<optgroup label="Windows">
										<option value="windows/vlc">VLC</option>
										<option value="windows/potplayer">PotPlayer</option>
										<option value="windows2/plush">Plush</option>
										<option value="windows2/visionmpv">VisionMPV</option>
									</optgroup>
								</select>
							</div>
						</div>
					)}
					<div className="rounded border-2 border-yellow-500/30 p-4">
						<div className="mb-4 flex items-center justify-center text-center text-sm font-medium text-yellow-200">
							<AlertTriangle className="mr-2 inline-block h-4 w-4 text-yellow-400" />
							Experiencing lag or buffering? Try smaller files
						</div>

						<div className="flex flex-col gap-4">
							<div className="text-center text-xs text-gray-400">
								Check your connection speed:{' '}
								<a
									href="https://real-debrid.com/speedtest"
									target="_blank"
									rel="noopener"
									className={`${providerColors.rd.accent} hover:underline`}
								>
									Real-Debrid
								</a>
								{' · '}
								<a
									href="https://alldebrid.com/speedtest"
									target="_blank"
									rel="noopener"
									className={`${providerColors.ad.accent} hover:underline`}
								>
									AllDebrid
								</a>
								{' · '}
								<a
									href="https://speedtest.torbox.app/"
									target="_blank"
									rel="noopener"
									className={`${providerColors.tb.accent} hover:underline`}
								>
									TorBox
								</a>
							</div>

							<div className="flex flex-col gap-1">
								<label className="font-semibold">Biggest movie size</label>
								<select
									id="dmm-movie-max-size"
									className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
									value={movieMaxSize}
									onChange={handleMovieSizeChange}
								>
									<option value="1">1 GB (~1.5 Mbps)</option>
									<option value="3">3 GB (~4.5 Mbps)</option>
									<option value="5">5 GB (~7.5 Mbps)</option>
									<option value="15">15 GB (~22 Mbps)</option>
									<option value="30">30 GB (~45 Mbps)</option>
									<option value="60">60 GB (~90 Mbps)</option>
									<option value="0">Biggest available</option>
								</select>
							</div>

							<div className="flex flex-col gap-1">
								<label className="font-semibold">Biggest episode size</label>
								<select
									id="dmm-episode-max-size"
									className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
									value={episodeMaxSize}
									onChange={handleEpisodeSizeChange}
								>
									<option value="0.1">100 MB (~0.7 Mbps)</option>
									<option value="0.3">300 MB (~2 Mbps)</option>
									<option value="0.5">500 MB (~3.5 Mbps)</option>
									<option value="1">1 GB (~7 Mbps)</option>
									<option value="3">3 GB (~21 Mbps)</option>
									<option value="5">5 GB (~35 Mbps)</option>
									<option value="0">Biggest available</option>
								</select>
								<p className="mt-1 text-xs text-gray-400">
									💡 These size limits also apply to the Stremio Cast addon stream
									selection
								</p>
							</div>
						</div>
					</div>

					{!isGuest && (
						<div className="rounded border-2 border-purple-500/30 p-4">
							<div className="mb-2 text-sm font-semibold text-purple-200">
								Stremio Cast Settings
							</div>

							<div className="flex flex-col gap-4">
								<div className="flex flex-col gap-1">
									<label className="font-semibold">Other streams limit</label>
									<select
										id="dmm-other-streams-limit"
										className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
										value={otherStreamsLimit}
										onChange={handleOtherStreamsLimitChange}
									>
										{otherStreamsLimitChoices(
											isSponsor,
											Number(otherStreamsLimit)
										).map((choice) => (
											<option
												key={choice.value}
												value={String(choice.value)}
												disabled={choice.sponsorOnly}
											>
												{otherStreamsLimitLabel(choice)}
											</option>
										))}
									</select>
									<p className="mt-1 text-xs text-gray-400">
										Limits streams from available files, torrents, and other
										users&apos; casts shown in the Stremio Cast addon
									</p>
								</div>

								<div className="flex items-center gap-2">
									<input
										id="dmm-hide-cast-option"
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={hideCastOption}
										onChange={handleHideCastOptionChange}
									/>
									<label htmlFor="dmm-hide-cast-option" className="font-semibold">
										Hide &quot;Cast a file inside a torrent&quot; option
									</label>
								</div>
								<p className="-mt-2 text-xs text-gray-400">
									When enabled, the cast option will not appear in Stremio streams
								</p>
							</div>
						</div>
					)}

					<div className="rounded border-2 border-gray-500/30 p-4">
						<div className="mb-2 text-sm font-semibold text-gray-200">
							Torrent Search &amp; Discovery
						</div>

						<div className="flex flex-col gap-4">
							<div className="flex flex-col gap-1">
								<label className="font-semibold">Default torrents filter</label>
								<input
									id="dmm-default-torrents-filter"
									type="text"
									className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
									placeholder="filter results, supports regex"
									value={defaultTorrentsFilterValue}
									onChange={handleTorrentsFilterChange}
								/>
							</div>

							<BestMatchPreference />

							<div className="flex items-center gap-2">
								<input
									id="dmm-only-trusted-torrents"
									type="checkbox"
									className="h-5 w-5 rounded border-gray-600 bg-gray-800"
									checked={onlyTrustedTorrents}
									onChange={handleTrustedTorrentsChange}
								/>
								<label className="font-semibold">Only trusted torrents</label>
							</div>

							<div className="flex items-center gap-2">
								<input
									id="dmm-hide-anime"
									type="checkbox"
									className="h-5 w-5 rounded border-gray-600 bg-gray-800"
									checked={hideAnime}
									onChange={handleHideAnimeChange}
								/>
								<label htmlFor="dmm-hide-anime" className="font-semibold">
									Hide anime in search and on the home page
								</label>
							</div>

							<div className="flex flex-col gap-1">
								<div className="flex items-center gap-2">
									<input
										id="dmm-hide-rd-blocked-torrents"
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={hideRdBlockedTorrents}
										onChange={handleHideRdBlockedTorrentsChange}
									/>
									<label
										htmlFor="dmm-hide-rd-blocked-torrents"
										className="font-semibold"
									>
										Hide Real-Debrid blocked torrents
									</label>
								</div>
								<p className="mt-1 text-xs text-gray-400">
									Hide torrents with filenames that Real-Debrid blocks (e.g.
									WEB-DL, WEB.H264, HDTV.x264).{' '}
									<a
										href="https://www.patreon.com/debridmediamanager/posts/complete-list-of-158388927"
										target="_blank"
										rel="noopener noreferrer"
										className="text-blue-400 hover:underline"
									>
										Learn more
									</a>
								</p>
							</div>

							<div className="flex flex-col gap-1">
								<label className="flex items-center gap-2 font-semibold">
									<input
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={showAudioFlags}
										onChange={saveSubtitleSetting(
											'settings:showAudioFlags',
											setShowAudioFlags
										)}
									/>
									Show audio languages on cached search results
								</label>
								<p className="mt-1 text-xs text-gray-400">
									Filter with <code>audio:en</code> for English audio or{' '}
									<code>-audio:ru</code> to leave out Russian.
								</p>
							</div>

							<div className="flex flex-col gap-1">
								<div className="flex items-center gap-2">
									<input
										id="dmm-show-subtitle-flags"
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={showSubtitleFlags}
										onChange={saveSubtitleSetting(
											'settings:showSubtitleFlags',
											setShowSubtitleFlags
										)}
									/>
									<label
										htmlFor="dmm-show-subtitle-flags"
										className="font-semibold"
									>
										Show embedded subtitle flags on search results
									</label>
								</div>
								<p className="mt-1 text-xs text-gray-400">
									Uses videos analyzed by zurg or contributing apps. Filter with{' '}
									<code>subs:el</code> for Greek, <code>subs:es-419</code> for
									Latin American Spanish or <code>subs:zh-Hant</code> for
									Traditional Chinese. Packs must match every episode in the
									selected season unless you include partial matches.
								</p>
								<label className="mt-2 flex items-center gap-2 font-semibold">
									<input
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={remuxMovieSubtitles}
										onChange={saveSubtitleSetting(
											'settings:remuxMovieSubtitles',
											setRemuxMovieSubtitles
										)}
									/>
									Check RemuxDB for missing movie subtitles and audio
								</label>
								<p className="mt-1 text-xs text-gray-400">
									When you use subtitle flags or filter by subtitles or audio and
									DMM lacks a scan, DMM may send the movie’s IMDb ID to RemuxDB.
									File matching stays on DMM.
								</p>
							</div>

							<div className="flex flex-col gap-1">
								<div className="flex items-center gap-2">
									<input
										id="dmm-tb-cache-only"
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={tbCacheOnly}
										onChange={handleTbCacheOnlyChange}
									/>
									<label htmlFor="dmm-tb-cache-only" className="font-semibold">
										TorBox: add only releases TorBox already has cached
									</label>
								</div>
								<p className="mt-1 text-xs text-gray-400">
									A release TorBox does not have is then not added at all, so
									nothing starts downloading on your TorBox account. Each refusal
									still counts toward TorBox&apos;s 60 uncached adds an hour.
								</p>
							</div>

							<div className="flex flex-col gap-1">
								<label htmlFor="dmm-results-tab" className="font-semibold">
									Show results on
								</label>
								<select
									id="dmm-results-tab"
									className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
									value={resultsTab}
									onChange={handleResultsTabChange}
								>
									<option value="torrents">Torrents tab</option>
									<option value="usenet">Usenet tab</option>
								</select>
								<p className="mt-1 text-xs text-gray-400">
									Which tab a movie or season opens on. The other tab is one click
									away.
								</p>
							</div>

							<div className="flex flex-col gap-1">
								<label className="font-semibold">Prefilter movies by year</label>
								<select
									id="dmm-movie-year-filter"
									className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
									value={movieYearFilter}
									onChange={handleMovieYearFilterChange}
								>
									<option value="off">Off</option>
									<option value="0">Exact year</option>
									<option value="1">&plusmn;1 year</option>
									<option value="2">&plusmn;2 years</option>
								</select>
								<p className="mt-1 text-xs text-gray-400">
									Automatically filter movie results by release year with optional
									tolerance for off-by-one metadata
								</p>
							</div>

							<div className="flex flex-col gap-1">
								<div className="flex items-center gap-2">
									<input
										id="dmm-show-season-filter"
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={showSeasonFilter}
										onChange={handleShowSeasonFilterChange}
									/>
									<label
										htmlFor="dmm-show-season-filter"
										className="font-semibold"
									>
										Prefilter shows by season
									</label>
								</div>
								<p className="mt-1 text-xs text-gray-400">
									Automatically filter TV show results by season number (e.g. S01,
									Season 1)
								</p>
							</div>

							{!isGuest && (
								<div className="flex flex-col gap-2 rounded border-2 border-blue-500/30 p-3">
									<div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 gap-y-2">
										<div className="text-sm font-semibold text-blue-200">
											External Sources
										</div>
										<div className="text-xs text-gray-400">On</div>
										<div
											className="text-xs text-gray-400"
											title="Through DMM's Tor proxy, which bypasses rate limits"
										>
											via Tor
										</div>
										{externalSources.map((src) => (
											<Fragment key={src.id}>
												<label
													htmlFor={`dmm-enable-${src.id}`}
													className="font-semibold"
												>
													{src.name}
												</label>
												<input
													id={`dmm-enable-${src.id}`}
													type="checkbox"
													aria-label={`Enable ${src.name}`}
													className="h-5 w-5 justify-self-center rounded border-gray-600 bg-gray-800"
													checked={src.on}
													onChange={src.onChange}
												/>
												<input
													id={`dmm-enable-${src.id}-tor`}
													type="checkbox"
													aria-label={`Enable ${src.name} (Tor)`}
													className="h-5 w-5 justify-self-center rounded border-gray-600 bg-gray-800"
													checked={src.tor}
													onChange={src.onTorChange}
												/>
											</Fragment>
										))}
									</div>

									<span className="text-xs text-gray-400">
										External sources provide additional cached torrents from
										Real-Debrid. Disable if you want to use only DMM&apos;s own
										search results. Tor bypasses their rate limits.
									</span>
								</div>
							)}
						</div>
					</div>

					<div className="rounded border-2 border-gray-500/30 p-4">
						<div className="mb-2 text-sm font-semibold text-gray-200">
							Torrent Management
						</div>

						<div className="flex flex-col gap-4">
							<div className="flex items-center gap-2">
								<input
									id="dmm-download-magnets"
									type="checkbox"
									className="h-5 w-5 rounded border-gray-600 bg-gray-800"
									checked={downloadMagnets}
									onChange={handleDownloadMagnetsChange}
								/>
								<label className="font-semibold">
									Download .magnet files instead of copy
								</label>
							</div>

							{!isGuest && (
								<>
									<div className="flex flex-col gap-1">
										<label className="font-semibold">Service check limit</label>
										<input
											id="dmm-availability-check-limit"
											type="number"
											min="0"
											className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
											placeholder="0 for no limit"
											value={availabilityCheckLimit}
											onChange={handleAvailabilityCheckLimitChange}
										/>
										<span className="text-xs text-gray-400">
											Maximum torrents to check when using &quot;Check All
											Services&quot; button (0 = no limit)
										</span>
									</div>

									<div className="flex flex-col gap-1">
										<div className="flex items-center gap-2">
											<input
												id="dmm-include-tracker-stats"
												type="checkbox"
												className="h-5 w-5 rounded border-gray-600 bg-gray-800"
												checked={includeTrackerStats}
												onChange={handleIncludeTrackerStatsChange}
											/>
											<label className="font-semibold">
												Include tracker stats in service check
											</label>
										</div>
										<span className="text-xs text-gray-400">
											Adds seeders and leechers; slower.
										</span>
									</div>
								</>
							)}
						</div>
					</div>

					<div className="rounded border-2 border-gray-500/30 p-4">
						<div className="mb-2 text-sm font-semibold text-gray-200">Advanced</div>

						<div className="flex flex-col gap-3">
							<div className="flex flex-col gap-2 rounded border border-cyan-500/30 p-3">
								<div className="text-sm font-semibold text-cyan-200">
									Episode Calendar buttons
								</div>
								<div className="flex items-center gap-2">
									<input
										id="dmm-show-calendar-add-buttons-google"
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={showCalendarAddButtonsGoogle}
										onChange={handleShowCalendarAddButtonsGoogleChange}
									/>
									<label className="font-semibold">
										Show Google Calendar button
									</label>
								</div>
								<div className="flex items-center gap-2">
									<input
										id="dmm-show-calendar-add-buttons-apple"
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={showCalendarAddButtonsApple}
										onChange={handleShowCalendarAddButtonsAppleChange}
									/>
									<label className="font-semibold">
										Show Apple / .ics button
									</label>
								</div>
								<span className="text-xs text-gray-400">
									Toggle quick-add actions on the calendar page. Changes apply
									immediately; default is hidden.
								</span>
							</div>

							{!isGuest && (
								<div className="flex items-center gap-2">
									<input
										id="dmm-show-mass-report-buttons"
										type="checkbox"
										className="h-5 w-5 rounded border-gray-600 bg-gray-800"
										checked={showMassReportButtons}
										onChange={handleMassReportButtonsChange}
									/>
									<label className="font-semibold">
										Show mass report buttons
									</label>
								</div>
							)}
						</div>
					</div>
				</div>

				{!isGuest && (
					<div className="mt-6 flex flex-col gap-2">
						<button
							id="dmm-default"
							className={`haptic-sm w-full rounded border-2 ${
								isMagnetHandlerEnabled
									? 'border-green-500 bg-green-900/30 text-green-100 hover:bg-green-800/50'
									: 'border-blue-500 bg-blue-900/30 text-blue-100 hover:bg-blue-800/50'
							} px-4 py-2 text-sm transition-colors`}
							onClick={() => {
								if (
									typeof navigator !== 'undefined' &&
									'registerProtocolHandler' in navigator
								) {
									try {
										navigator.registerProtocolHandler(
											'magnet',
											`${(typeof location !== 'undefined' && location.origin) || ''}/library?addMagnet=%s`
										);
										if (typeof localStorage !== 'undefined')
											localStorage.setItem(
												'settings:magnetHandlerEnabled',
												'true'
											);
										setIsMagnetHandlerEnabled(true);
									} catch (error) {
										console.error('Error registering protocol handler:', error);
									}
								}
							}}
						>
							{isMagnetHandlerEnabled ? (
								<>
									<Check className="mr-1 inline-block h-4 w-4 text-green-400" />
									DMM is your default magnet handler
								</>
							) : (
								<>
									<Link2 className="mr-1 inline-block h-4 w-4 text-blue-400" />
									Make DMM your default magnet handler
								</>
							)}
						</button>

						<div className="flex flex-col gap-2 text-xs text-gray-400">
							<div>{getBrowserSettingsInfo().text}</div>
							<input
								type="text"
								readOnly
								className="w-full rounded bg-gray-800 px-2 py-1.5 text-gray-200"
								value={getBrowserSettingsInfo().url}
								onClick={(e) => (e.target as HTMLInputElement).select()}
							/>
						</div>
					</div>
				)}
			</div>
		</div>
	);
};
