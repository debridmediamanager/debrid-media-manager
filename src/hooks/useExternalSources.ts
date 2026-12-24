import { FileData, SearchResult, hasSubstantialTitle } from '@/services/mediasearch';
import { getLocalStorageBoolean } from '@/utils/browserStorage';
import { normalizeHash } from '@/utils/extractHashes';
import { generateTokenAndHash } from '@/utils/token';
import axios from 'axios';
import { useCallback, useRef } from 'react';

// Addons render size as "💾 4.5 GB", but units vary between decimal (GB) and
// binary (GiB), and some locales use a comma decimal separator. Returns MB.
export function parseSizeToMb(text?: string): number {
	if (!text) return 0;
	const match = text.match(/💾\s*([\d.,]+)\s*(T|G|M)i?B/i);
	if (!match) return 0;
	const raw = match[1];
	// "1,234.5" uses commas as thousand separators; "4,5" uses one as the decimal point
	const value = parseFloat(raw.includes('.') ? raw.replace(/,/g, '') : raw.replace(',', '.'));
	if (!isFinite(value)) return 0;
	const unit = match[2].toUpperCase();
	if (unit === 'T') return value * 1024 * 1024;
	if (unit === 'G') return value * 1024;
	return value;
}

// Only addons that need no key of the user's. Comet and TorrentsDB were sent the
// user's Real-Debrid key, which they can use from their own servers: a second IP
// on an account Real-Debrid allows on one.
export type ExternalSource =
	'torrentio' | 'mediafusion' | 'peerflix' | 'torrentio-tor' | 'mediafusion-tor' | 'peerflix-tor';

/** How long an addon may take. Its rows join the list whenever they arrive. */
const ADDON_TIMEOUT_MS = 10000;

/**
 * Single source of truth for which addons a search queries.
 * `defaultEnabled` must stay in step with the settings screen - the Tor variants
 * are opt-in there, so they are opt-in here.
 */
export const EXTERNAL_SOURCE_SETTINGS: {
	key: string;
	source: ExternalSource;
	defaultEnabled: boolean;
}[] = [
	{ key: 'settings:enableTorrentio', source: 'torrentio', defaultEnabled: true },
	// Off since 2026-12-24, when it answered every title with an empty list
	{ key: 'settings:enableMediaFusion', source: 'mediafusion', defaultEnabled: false },
	{ key: 'settings:enablePeerflix', source: 'peerflix', defaultEnabled: true },
	{ key: 'settings:enableTorrentioTor', source: 'torrentio-tor', defaultEnabled: false },
	{ key: 'settings:enableMediaFusionTor', source: 'mediafusion-tor', defaultEnabled: false },
	{ key: 'settings:enablePeerflixTor', source: 'peerflix-tor', defaultEnabled: false },
];

/**
 * One addon stream as a search row: the torrent name, its size, its hash and the
 * file the stream plays. Null for a stream with no hash or no usable title.
 */
export function transformExternalStream(stream: any, source: string): SearchResult | null {
	let cleanTitle = '';

	if (source === 'torrentio' || source === 'peerflix') {
		// Parse Torrentio/Peerflix format
		cleanTitle = stream.title || stream.name || '';
		const titleParts = cleanTitle.split('\n');
		if (titleParts.length > 1) {
			cleanTitle = titleParts[0].trim();
		}
	} else {
		// Parse MediaFusion format
		if (stream.description) {
			const lines = stream.description.split('\n');
			if (lines.length > 0) {
				cleanTitle = lines[0]
					.replace(/^\[TORRENT🧲\]\s*/, '')
					.replace(/^📂\s*/, '')
					.replace(/^📄\s*/, '')
					.trim();
			}
		}
		if (!cleanTitle) {
			cleanTitle = stream.behaviorHints?.filename || stream.name || '';
		}
	}

	// Prefer the exact byte count when the addon reports one, then fall back to
	// the 💾 field on either the title or the description. Addons are
	// inconsistent about which of the two carries it, and some (Peerflix on
	// non-cached results) omit it entirely - those land on 0 and get repaired
	// by the debrid availability check.
	const videoSize = stream.behaviorHints?.videoSize;
	const fileSize = videoSize
		? videoSize / (1024 * 1024)
		: parseSizeToMb(stream.title) || parseSizeToMb(stream.description);

	// Debrid-resolving addons drop infoHash and hand out an opaque playback
	// URL, but the hash is still recoverable from the URL path or bingeGroup.
	const hashFromUrl = stream.url?.match(/\/([a-fA-F0-9]{40})\//)?.[1];
	const hashFromBingeGroup = stream.behaviorHints?.bingeGroup?.match(/[a-fA-F0-9]{40}/)?.[0];
	const hash = normalizeHash(hashFromUrl || stream.infoHash || hashFromBingeGroup || '');

	if (!hash) return null;
	if (!hasSubstantialTitle(cleanTitle)) return null;

	const filename = stream.behaviorHints?.filename || cleanTitle;
	const files: FileData[] = [];
	if (filename) {
		files.push({
			fileId: stream.fileIdx || 0,
			filename: filename,
			filesize: stream.behaviorHints?.videoSize || fileSize * 1024 * 1024,
		});
	}

	return {
		title: cleanTitle,
		fileSize: fileSize,
		hash: hash,
		rdAvailable: false,
		adAvailable: false,
		tbAvailable: false,
		pmAvailable: false,
		ocAvailable: false,
		dlAvailable: false,
		files: files,
		noVideos: false,
		medianFileSize: fileSize,
		biggestFileSize: fileSize,
		videoCount: 1,
		imdbId: '',
	};
}

/** The key MediaFusion's URLs carry: its own encoding of the search settings, fetched once. */
async function loadMediafusionKey(): Promise<string> {
	const cacheKey = 'mediafusion_hash';
	const cachedData = localStorage.getItem(cacheKey);

	if (cachedData) {
		// Handle old format (JSON object) and new format (plain string)
		try {
			const parsed = JSON.parse(cachedData);
			if (parsed.hash) {
				// Old format - extract hash and update storage
				localStorage.setItem(cacheKey, parsed.hash);
				return parsed.hash;
			}
		} catch (e) {
			// Not JSON, assume it's already a plain string
			return cachedData;
		}
	}

	// Generate new hash
	try {
		const config = {
			streaming_provider: null,
			selected_catalogs: [],
			selected_resolutions: [
				'4k',
				'2160p',
				'1440p',
				'1080p',
				'720p',
				'576p',
				'480p',
				'360p',
				'240p',
				null,
			],
			enable_catalogs: true,
			enable_imdb_metadata: false,
			max_size: 'inf',
			// Must be a number - MediaFusion rejects the whole config with
			// "invalid type: string, expected u32" if this is quoted
			max_streams_per_resolution: 10,
			torrent_sorting_priority: [
				{ key: 'language', direction: 'desc' },
				{ key: 'cached', direction: 'desc' },
				{ key: 'resolution', direction: 'desc' },
				{ key: 'quality', direction: 'desc' },
				{ key: 'size', direction: 'desc' },
				{ key: 'seeders', direction: 'desc' },
				{ key: 'created_at', direction: 'desc' },
			],
			show_full_torrent_name: true,
			show_language_country_flag: false,
			nudity_filter: ['Disable'],
			certification_filter: ['Disable'],
			language_sorting: [
				'English',
				'Tamil',
				'Hindi',
				'Malayalam',
				'Kannada',
				'Telugu',
				'Chinese',
				'Russian',
				'Arabic',
				'Japanese',
				'Korean',
				'Taiwanese',
				'Latino',
				'French',
				'Spanish',
				'Portuguese',
				'Italian',
				'German',
				'Ukrainian',
				'Polish',
				'Czech',
				'Thai',
				'Indonesian',
				'Vietnamese',
				'Dutch',
				'Bengali',
				'Turkish',
				'Greek',
				'Swedish',
				'Romanian',
				'Hungarian',
				'Finnish',
				'Norwegian',
				'Danish',
				'Hebrew',
				'Lithuanian',
				'Punjabi',
				'Marathi',
				'Gujarati',
				'Bhojpuri',
				'Nepali',
				'Urdu',
				'Tagalog',
				'Filipino',
				'Malay',
				'Mongolian',
				'Armenian',
				'Georgian',
				null,
			],
			quality_filter: ['BluRay/UHD', 'WEB/HD', 'DVD/TV/SAT', 'CAM/Screener', 'Unknown'],
			api_password: null,
			mediaflow_config: null,
			rpdb_config: null,
			live_search_streams: false,
			contribution_streams: false,
			mdblist_config: null,
		};

		const response = await axios.post(
			'https://mediafusion.elfhosted.com/encrypt-user-data',
			config,
			{ headers: { 'content-type': 'application/json' }, timeout: ADDON_TIMEOUT_MS }
		);

		if (response.data?.encrypted_str) {
			// Cache the hash permanently
			localStorage.setItem(cacheKey, response.data.encrypted_str);
			return response.data.encrypted_str;
		}
	} catch (error) {
		console.error('Error generating MediaFusion hash:', error);
	}
	return '';
}

export function useExternalSources(
	rdKey: string | null,
	adKey?: string | null,
	tbKey?: string | null
) {
	const hasAnyDebridKey = !!(rdKey || adKey || tbKey);
	// A search waits for the key. Read from state instead, it was still empty on a
	// first visit, and MediaFusion was left out without a word.
	const mediafusionKey = useRef<Promise<string> | null>(null);
	const mediafusionKeyFailed = useRef(false);
	const getMediafusionKey = useCallback(async () => {
		mediafusionKey.current ??= loadMediafusionKey();
		const key = await mediafusionKey.current;
		mediafusionKeyFailed.current = !key;
		return key;
	}, []);

	// A failed request rejects: the page shows that source as failed, not as empty
	const fetchExternalSource = useCallback(
		async (url: string, source: string, imdbId: string): Promise<SearchResult[]> => {
			if (!hasAnyDebridKey) return [];

			let response;
			const isTorService = source.includes('-tor');

			if (isTorService) {
				// Use our proxy endpoint for Tor services. It only answers
				// callers carrying a token the server signed, so that the Tor
				// circuit it opens is spent on this site's own searches.
				const [dmmProblemKey, solution] = await generateTokenAndHash();
				response = await axios.get('/api/proxy/stream', {
					params: { url, service: source, dmmProblemKey, solution },
					timeout: 30000,
				});
			} else {
				// Direct request for non-Tor services
				response = await axios.get(url, { timeout: ADDON_TIMEOUT_MS });
			}

			if (response.data?.streams && response.data.streams.length > 0) {
				const transformedResults: SearchResult[] = response.data.streams
					.map((stream: any) => {
						const result = transformExternalStream(stream, source);
						if (result) {
							result.imdbId = imdbId;
						}
						return result;
					})
					.filter((r: SearchResult | null) => r !== null);

				return transformedResults;
			}
			return [];
		},
		[hasAnyDebridKey]
	);

	const fetchMovieFromExternalSource = useCallback(
		async (imdbId: string, source: ExternalSource): Promise<SearchResult[]> => {
			let url = '';

			switch (source) {
				case 'torrentio':
					url = `https://torrentio.strem.fun/realdebrid=real-debrid-key/stream/movie/${imdbId}.json`;
					break;
				case 'torrentio-tor':
					url = `https://torrentio.strem.fun/realdebrid=real-debrid-key/stream/movie/${imdbId}.json`;
					break;
				case 'mediafusion': {
					const mediafusionHash = await getMediafusionKey();
					if (!mediafusionHash) throw new Error('MediaFusion gave no key');
					url = `https://mediafusion.elfhosted.com/${mediafusionHash}/stream/movie/${imdbId}.json`;
					break;
				}
				case 'mediafusion-tor': {
					const mediafusionHash = await getMediafusionKey();
					if (!mediafusionHash) throw new Error('MediaFusion gave no key');
					url = `https://mediafusion.elfhosted.com/${mediafusionHash}/stream/movie/${imdbId}.json`;
					break;
				}
				case 'peerflix':
					url = `https://addon.peerflix.mov/realdebrid=real-debrid-key/stream/movie/${imdbId}.json`;
					break;
				case 'peerflix-tor':
					url = `https://addon.peerflix.mov/realdebrid=real-debrid-key/stream/movie/${imdbId}.json`;
					break;
			}

			return fetchExternalSource(url, source, imdbId);
		},
		[getMediafusionKey, fetchExternalSource]
	);

	const fetchEpisodeFromExternalSource = useCallback(
		async (
			imdbId: string,
			seasonNum: number,
			episodeNum: number,
			source: ExternalSource
		): Promise<SearchResult[]> => {
			let url = '';

			switch (source) {
				case 'torrentio':
					url = `https://torrentio.strem.fun/realdebrid=real-debrid-key/stream/series/${imdbId}:${seasonNum}:${episodeNum}.json`;
					break;
				case 'torrentio-tor':
					url = `https://torrentio.strem.fun/realdebrid=real-debrid-key/stream/series/${imdbId}:${seasonNum}:${episodeNum}.json`;
					break;
				case 'mediafusion': {
					const mediafusionHash = await getMediafusionKey();
					if (!mediafusionHash) throw new Error('MediaFusion gave no key');
					url = `https://mediafusion.elfhosted.com/${mediafusionHash}/stream/series/${imdbId}:${seasonNum}:${episodeNum}.json`;
					break;
				}
				case 'mediafusion-tor': {
					const mediafusionHash = await getMediafusionKey();
					if (!mediafusionHash) throw new Error('MediaFusion gave no key');
					url = `https://mediafusion.elfhosted.com/${mediafusionHash}/stream/series/${imdbId}:${seasonNum}:${episodeNum}.json`;
					break;
				}
				case 'peerflix':
					url = `https://addon.peerflix.mov/realdebrid=real-debrid-key/stream/series/${imdbId}:${seasonNum}:${episodeNum}.json`;
					break;
				case 'peerflix-tor':
					url = `https://addon.peerflix.mov/realdebrid=real-debrid-key/stream/series/${imdbId}:${seasonNum}:${episodeNum}.json`;
					break;
			}

			return fetchExternalSource(url, source, imdbId);
		},
		[getMediafusionKey, fetchExternalSource]
	);

	/** The sources of a search about to start. */
	const getEnabledSources = useCallback(() => {
		const sources: ExternalSource[] = [];
		// A key that failed is asked for again by the next search, not by the next
		// episode: a season would then go on without the episodes already asked.
		if (mediafusionKeyFailed.current) {
			mediafusionKeyFailed.current = false;
			mediafusionKey.current = null;
		}

		// Same helper and the same defaults the settings screen uses. These used to
		// be raw `getItem(...) !== 'false'` checks, which treats "never set" as
		// enabled - so the five Tor variants, which settings shows as off by
		// default, were being queried by anyone who had not explicitly toggled them.
		for (const { key, source, defaultEnabled } of EXTERNAL_SOURCE_SETTINGS) {
			if (getLocalStorageBoolean(key, defaultEnabled)) {
				sources.push(source);
			}
		}

		return sources;
	}, []);

	return {
		fetchMovieFromExternalSource,
		fetchEpisodeFromExternalSource,
		getEnabledSources,
	};
}
