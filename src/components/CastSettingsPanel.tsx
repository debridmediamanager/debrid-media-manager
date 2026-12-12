import { sponsorHeaders, useSponsor } from '@/hooks/useSponsor';
import { sponsorUrl } from '@/utils/gatekeeper';
import {
	SPONSOR_MAX_OTHER_STREAMS_LIMIT,
	otherStreamsLimitChoices,
	otherStreamsLimitLabel,
} from '@/utils/sponsorLimits';
import { Settings } from 'lucide-react';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { syncAllDebridCastSettings } from '../utils/allDebridCastApiClient';
import {
	getLocalStorageBoolean,
	getLocalStorageItemOrDefault,
	getLocalStorageString,
} from '../utils/browserStorage';
import {
	saveDebridLinkCastProfile,
	updateDebridLinkCastSettings,
} from '../utils/debridLinkCastApiClient';
import {
	saveEasynewsCastProfile,
	updateEasynewsCastSettings,
} from '../utils/easynewsCastApiClient';
import { easynewsCastKey } from '../utils/easynewsCastKey';
import {
	saveOffcloudCastProfile,
	updateOffcloudCastSettings,
} from '../utils/offcloudCastApiClient';
import {
	savePremiumizeCastProfile,
	updatePremiumizeCastSettings,
} from '../utils/premiumizeCastApiClient';
import { defaultEpisodeSize, defaultMovieSize, defaultOtherStreamsLimit } from '../utils/settings';
import { updateTorBoxSizeLimits } from '../utils/torboxCastApiClient';

interface CastSettingsPanelProps {
	service: 'rd' | 'ad' | 'tb' | 'pm' | 'oc' | 'dl' | 'en';
	accentColor: 'green' | 'yellow' | 'purple' | 'red' | 'orange' | 'sky' | 'blue';
}

export const CastSettingsPanel = ({ service, accentColor }: CastSettingsPanelProps) => {
	// Easynews Cast lists files from the member's own Easynews search, not torrents, and
	// its cast row is titled so in Stremio (stremio-en stream route).
	const streamSources =
		service === 'en' ? 'your Easynews search and' : 'available files, torrents, and';
	const castRowTitle =
		service === 'en' ? 'Cast a file from Easynews' : 'Cast a file inside a torrent';
	const { isSponsor } = useSponsor();
	const [movieMaxSize, setMovieMaxSize] = useState(() =>
		getLocalStorageItemOrDefault('settings:movieMaxSize', defaultMovieSize)
	);
	const [episodeMaxSize, setEpisodeMaxSize] = useState(() =>
		getLocalStorageItemOrDefault('settings:episodeMaxSize', defaultEpisodeSize)
	);
	const [otherStreamsLimit, setOtherStreamsLimit] = useState(() =>
		getLocalStorageItemOrDefault('settings:otherStreamsLimit', defaultOtherStreamsLimit)
	);
	const [hide4k, setHide4k] = useState(() =>
		getLocalStorageBoolean(`settings:hide4k:${service}`, false)
	);
	const [hideCastOption, setHideCastOption] = useState(() =>
		getLocalStorageBoolean('settings:hideCastOption', false)
	);

	const colorClasses = {
		green: {
			border: 'border-green-500/30',
			title: 'text-green-200',
			icon: 'text-green-400',
		},
		yellow: {
			border: 'border-yellow-500/30',
			title: 'text-yellow-200',
			icon: 'text-yellow-400',
		},
		purple: {
			border: 'border-purple-500/30',
			title: 'text-purple-200',
			icon: 'text-purple-400',
		},
		red: {
			border: 'border-red-500/30',
			title: 'text-red-200',
			icon: 'text-red-400',
		},
		orange: {
			border: 'border-orange-500/30',
			title: 'text-orange-200',
			icon: 'text-orange-400',
		},
		sky: {
			border: 'border-sky-500/30',
			title: 'text-sky-200',
			icon: 'text-sky-400',
		},
		blue: {
			border: 'border-blue-500/30',
			title: 'text-blue-200',
			icon: 'text-blue-400',
		},
	};

	const colors = colorClasses[accentColor];

	const updateCastSizeLimits = async (
		movieSize?: string,
		episodeSize?: string,
		streamsLimit?: string,
		hideCast?: boolean,
		hide4k?: boolean
	) => {
		if (typeof localStorage === 'undefined') return;

		try {
			if (service === 'rd') {
				const castToken = localStorage.getItem('rd:castToken');
				const clientIdRaw = localStorage.getItem('rd:clientId');
				const clientSecretRaw = localStorage.getItem('rd:clientSecret');
				const refreshTokenRaw = localStorage.getItem('rd:refreshToken');

				// An API-key session has no clientId to send, only the access
				// token - and gating on the triple made this panel a silent
				// no-op for those users.
				const accessToken = getLocalStorageString('rd:accessToken');
				const credentials =
					clientIdRaw && clientSecretRaw
						? {
								clientId: JSON.parse(clientIdRaw),
								clientSecret: JSON.parse(clientSecretRaw),
								refreshToken: refreshTokenRaw ? JSON.parse(refreshTokenRaw) : null,
							}
						: accessToken
							? { apiKey: accessToken }
							: null;

				if (castToken && credentials) {
					const res = await fetch('/api/stremio/cast/updateSizeLimits', {
						method: 'POST',
						// The sponsor token has to ride along or the server
						// validates against the non-sponsor ceiling and 400s the
						// very value this panel just offered a sponsor.
						headers: { 'Content-Type': 'application/json', ...sponsorHeaders() },
						body: JSON.stringify({
							...credentials,
							movieMaxSize: movieSize !== undefined ? Number(movieSize) : undefined,
							episodeMaxSize:
								episodeSize !== undefined ? Number(episodeSize) : undefined,
							otherStreamsLimit:
								streamsLimit !== undefined ? Number(streamsLimit) : undefined,
							hideCastOption: hideCast,
							hide4k,
						}),
					});
					if (!res.ok) {
						toast.error('Failed to save Real-Debrid cast settings. Please try again.');
					}
				}
			} else if (service === 'tb') {
				const tbApiKey = getLocalStorageString('tb:apiKey');
				if (tbApiKey) {
					await updateTorBoxSizeLimits(
						tbApiKey,
						movieSize !== undefined ? Number(movieSize) : undefined,
						episodeSize !== undefined ? Number(episodeSize) : undefined,
						streamsLimit !== undefined ? Number(streamsLimit) : undefined,
						hideCast,
						hide4k
					);
				}
			} else if (service === 'pm') {
				// Prefers the cast token, so changing a setting costs no
				// Premiumize call; the key is only the fallback for a profile
				// that no longer exists server-side.
				const pmCastToken = getLocalStorageString('pm:castToken');
				const settings = {
					movieMaxSize: movieSize !== undefined ? Number(movieSize) : undefined,
					episodeMaxSize: episodeSize !== undefined ? Number(episodeSize) : undefined,
					otherStreamsLimit:
						streamsLimit !== undefined ? Number(streamsLimit) : undefined,
					hideCastOption: hideCast,
					hide4k,
				};
				const saved =
					pmCastToken && (await updatePremiumizeCastSettings(pmCastToken, settings));
				if (!saved) {
					const pmKey =
						getLocalStorageString('pm:accessToken') ||
						getLocalStorageString('pm:apiKey');
					if (pmKey) await savePremiumizeCastProfile(pmKey, settings);
				}
			} else if (service === 'en') {
				// Prefers the cast token, so changing a setting costs no Easynews
				// call; the login is only the fallback for a profile that no longer
				// exists server-side.
				const enCastToken = getLocalStorageString('en:castToken');
				const settings = {
					movieMaxSize: movieSize !== undefined ? Number(movieSize) : undefined,
					episodeMaxSize: episodeSize !== undefined ? Number(episodeSize) : undefined,
					otherStreamsLimit:
						streamsLimit !== undefined ? Number(streamsLimit) : undefined,
					hideCastOption: hideCast,
					hide4k,
				};
				const saved =
					enCastToken && (await updateEasynewsCastSettings(enCastToken, settings));
				if (!saved) {
					const account = JSON.parse(localStorage.getItem('en:account') || 'null');
					if (account?.username && account?.password)
						await saveEasynewsCastProfile(easynewsCastKey(account), settings);
				}
			} else if (service === 'oc') {
				// Prefers the cast token, so changing a setting costs no
				// Offcloud call; the key is only the fallback for a profile
				// that no longer exists server-side.
				const ocCastToken = getLocalStorageString('oc:castToken');
				const settings = {
					movieMaxSize: movieSize !== undefined ? Number(movieSize) : undefined,
					episodeMaxSize: episodeSize !== undefined ? Number(episodeSize) : undefined,
					otherStreamsLimit:
						streamsLimit !== undefined ? Number(streamsLimit) : undefined,
					hideCastOption: hideCast,
					hide4k,
				};
				const saved =
					ocCastToken && (await updateOffcloudCastSettings(ocCastToken, settings));
				if (!saved) {
					const ocKey = getLocalStorageString('oc:apiKey');
					if (ocKey) await saveOffcloudCastProfile(ocKey, settings);
				}
			} else if (service === 'dl') {
				// Prefers the cast token, so changing a setting costs no
				// Debrid-Link call at all - which matters more here than for the
				// other providers, because a wasted request is a step towards an
				// hour-long lockout of the endpoint that made it.
				const dlCastToken = getLocalStorageString('dl:castToken');
				const settings = {
					movieMaxSize: movieSize !== undefined ? Number(movieSize) : undefined,
					episodeMaxSize: episodeSize !== undefined ? Number(episodeSize) : undefined,
					otherStreamsLimit:
						streamsLimit !== undefined ? Number(streamsLimit) : undefined,
					hideCastOption: hideCast,
					hide4k,
				};
				const saved =
					dlCastToken && (await updateDebridLinkCastSettings(dlCastToken, settings));
				if (!saved) {
					// Either credential authenticates the same Bearer header; the
					// OAuth token wins because it is the narrower one.
					const dlKey =
						getLocalStorageString('dl:accessToken') ||
						getLocalStorageString('dl:apiKey');
					if (dlKey)
						await saveDebridLinkCastProfile(
							dlKey,
							settings,
							getLocalStorageString('dl:refreshToken')
						);
				}
			} else if (service === 'ad') {
				const adApiKey = getLocalStorageString('ad:apiKey');
				if (adApiKey) {
					// Prefers the cast token, so changing a setting costs no
					// AllDebrid call; the key is only the fallback for a profile
					// that no longer exists server-side.
					await syncAllDebridCastSettings(
						getLocalStorageString('ad:castToken'),
						adApiKey,
						{
							movieMaxSize: movieSize !== undefined ? Number(movieSize) : undefined,
							episodeMaxSize:
								episodeSize !== undefined ? Number(episodeSize) : undefined,
							otherStreamsLimit:
								streamsLimit !== undefined ? Number(streamsLimit) : undefined,
							hideCastOption: hideCast,
							hide4k,
						}
					);
				}
			}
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

	const handleHideCastOptionChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const checked = e.target.checked;
		setHideCastOption(checked);
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem('settings:hideCastOption', String(checked));
			updateCastSizeLimits(undefined, undefined, undefined, checked);
		}
	};

	return (
		<div
			className={`mt-4 w-full max-w-md rounded-lg border ${colors.border} bg-gray-800/50 p-4`}
		>
			<div className="mb-3 flex items-center gap-2">
				<Settings className={`h-5 w-5 ${colors.icon}`} />
				<h2 className={`text-lg font-semibold ${colors.title}`}>Cast Settings</h2>
			</div>

			<div className="flex flex-col gap-4 text-sm text-gray-200">
				<div className="grid grid-cols-2 gap-2">
					<div className="flex min-w-0 flex-col gap-1">
						<label className="font-semibold">Max movie size</label>
						<select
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

					<div className="flex min-w-0 flex-col gap-1">
						<label className="font-semibold">Max episode size</label>
						<select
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
					</div>
				</div>

				<div className="flex flex-col gap-1">
					<label className="font-semibold">Other streams limit</label>
					<select
						className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
						value={otherStreamsLimit}
						onChange={handleOtherStreamsLimitChange}
					>
						{otherStreamsLimitChoices(isSponsor, Number(otherStreamsLimit)).map(
							(choice) => (
								<option
									key={choice.value}
									value={String(choice.value)}
									disabled={choice.sponsorOnly}
								>
									{otherStreamsLimitLabel(choice)}
								</option>
							)
						)}
					</select>
					<p className="mt-1 text-xs text-gray-400">
						Limits streams from {streamSources} other users&apos; casts
					</p>
					{!isSponsor && (
						<p className="text-xs text-gray-400">
							Sponsors can raise this to {SPONSOR_MAX_OTHER_STREAMS_LIMIT}. Get your
							DMM API key on{' '}
							<a
								href={sponsorUrl(`cast-${service}`)}
								target="_blank"
								rel="noopener noreferrer"
								className="text-blue-300 underline hover:text-blue-200"
							>
								gatekeeper
							</a>{' '}
							and paste it in Settings.
						</p>
					)}
				</div>

				<label className="flex items-center gap-2 font-semibold">
					<input
						type="checkbox"
						className="h-5 w-5 rounded border-gray-600 bg-gray-800"
						checked={hide4k}
						onChange={(event) => {
							const checked = event.target.checked;
							setHide4k(checked);
							localStorage.setItem(`settings:hide4k:${service}`, String(checked));
							void updateCastSizeLimits(
								undefined,
								undefined,
								undefined,
								undefined,
								checked
							);
						}}
					/>
					Hide 4K suggestions
				</label>
				<p className="-mt-2 text-xs text-gray-400">
					Hides suggestions labeled 4K, UHD or 2160p. Your own casts stay visible.
				</p>

				<div className="flex items-center gap-2">
					<input
						type="checkbox"
						className="h-5 w-5 rounded border-gray-600 bg-gray-800"
						id="hide-cast-option"
						checked={hideCastOption}
						onChange={handleHideCastOptionChange}
					/>
					<label htmlFor="hide-cast-option" className="font-semibold">
						Hide &quot;{castRowTitle}&quot; option
					</label>
				</div>
				<p className="-mt-2 text-xs text-gray-400">
					When enabled, the cast option will not appear in Stremio streams
				</p>
			</div>
		</div>
	);
};
