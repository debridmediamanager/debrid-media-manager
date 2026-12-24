import { getLocalStorageBoolean, getLocalStorageItemOrDefault } from '@/utils/browserStorage';
import { saveCastProfile, type RdCastCredentialsInput } from '@/utils/castApiClient';
import { readHide4k } from '@/utils/castResolution';
import { isLegacyToken } from '@/utils/legacyCastToken';
import { defaultEpisodeSize, defaultMovieSize, defaultOtherStreamsLimit } from '@/utils/settings';
import { useEffect } from 'react';
import toast from 'react-hot-toast';
import useLocalStorage from './localStorage';

interface UseCastTokenOptions {
	/**
	 * Create the cast profile when there isn't one yet. Only the DMM Cast pages and
	 * /kodi should do this: the profile keeps the member's Real-Debrid login on our
	 * server. Everywhere else the hook resyncs an existing profile and nothing more.
	 */
	enroll?: boolean;
}

export function useCastToken({ enroll = false }: UseCastTokenOptions = {}) {
	const [clientId] = useLocalStorage<string>('rd:clientId');
	const [clientSecret] = useLocalStorage<string>('rd:clientSecret');
	const [refreshToken] = useLocalStorage<string>('rd:refreshToken');
	const [accessToken] = useLocalStorage<string>('rd:accessToken');
	const [dmmCastToken, setDmmCastToken] = useLocalStorage<string>('rd:castToken');

	// The device-code login stores the triple; a pasted API key stores only the
	// access token. Both are complete Real-Debrid sessions, so both get a cast
	// profile - `credentials` is null only when there is no session at all.
	const credentials: RdCastCredentialsInput | null =
		clientId && clientSecret && refreshToken
			? { clientId, clientSecret, refreshToken }
			: accessToken
				? { apiKey: accessToken }
				: null;

	// Sync credentials and settings when they change, for a member who has a profile
	useEffect(() => {
		if (!credentials || (!dmmCastToken && !enroll)) return;
		const movieMaxSize = Number(
			getLocalStorageItemOrDefault('settings:movieMaxSize', defaultMovieSize)
		);
		const episodeMaxSize = Number(
			getLocalStorageItemOrDefault('settings:episodeMaxSize', defaultEpisodeSize)
		);
		const otherStreamsLimit = Number(
			getLocalStorageItemOrDefault('settings:otherStreamsLimit', defaultOtherStreamsLimit)
		);
		const hideCastOption = getLocalStorageBoolean('settings:hideCastOption', false);
		saveCastProfile(
			credentials,
			movieMaxSize,
			episodeMaxSize,
			otherStreamsLimit,
			hideCastOption,
			readHide4k('rd')
		);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [clientId, clientSecret, refreshToken, accessToken, enroll]);

	useEffect(() => {
		// Only where enrolling is allowed, and only for a Real-Debrid session
		if (!accessToken || !enroll) return;

		// If we have a legacy 5-character token, clear it to trigger regeneration
		if (dmmCastToken && isLegacyToken(dmmCastToken)) {
			setDmmCastToken(''); // Clear the legacy token
			return; // Let the next render cycle handle regeneration
		}

		if (dmmCastToken) return;

		const fetchToken = async () => {
			try {
				// Header, not `?token=`: an API key never expires, and a query
				// parameter is written verbatim into every access log on the
				// way. `extractToken` reads the Bearer header first.
				const res = await fetch('/api/stremio/id', {
					headers: { Authorization: `Bearer ${accessToken}` },
				});
				const data = await res.json();
				if (data.status !== 'error' && data.id) {
					setDmmCastToken(data.id);
				} else {
					toast.error(`DMM Cast for Real-Debrid: ${data.errorMessage ?? data.error}`);
				}
			} catch (error) {
				toast.error('Failed to fetch DMM Cast token.');
			}
		};

		fetchToken();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [accessToken, clientId, clientSecret, refreshToken, dmmCastToken, enroll]);

	return dmmCastToken;
}
