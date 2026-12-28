/**
 * Turns what a claimant pastes into the things DMM can block. The uploaders
 * (debrid, nzb2rd, rd-uploader) implement normalizeReleaseName byte for byte:
 * change it here and there together, or a blocked release reaches them under a
 * name they do not recognise.
 */
export const normalizeReleaseName = (name: string): string =>
	name
		.toLowerCase()
		.replace(/\.nzb$/, '')
		.replace(/[^a-z0-9]+/g, '.')
		.replace(/^\.+|\.+$/g, '');

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** A magnet may carry its BTIH as 32 base32 characters instead of 40 hex. */
export const base32ToHex = (input: string): string | null => {
	const s = input.toLowerCase();
	if (!/^[a-z2-7]{32}$/.test(s)) return null;
	let bits = '';
	for (const c of s) bits += BASE32.indexOf(c).toString(2).padStart(5, '0');
	let hex = '';
	for (let i = 0; i < 160; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
	return hex;
};

// Word boundaries alone would take 40 hex characters out of a longer hex run,
// such as a SHA-256, and block an unrelated torrent.
const HEX_HASH = /(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/gi;
const MAGNET_BASE32 = /urn:btih:([a-z2-7]{32})(?![a-z2-7])/gi;
const HASHLIST_URL =
	/hashlists\.debridmediamanager\.com\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

export const MAX_NOTICE_ITEMS = 5000;

export type ParsedLocations = {
	hashes: string[];
	releases: string[];
	hashlistIds: string[];
};

export const parseNoticeLocations = (locations: string, releaseNames: string): ParsedLocations => {
	const hashes = new Set<string>();
	for (const match of locations.matchAll(HEX_HASH)) hashes.add(match[0].toLowerCase());
	for (const match of locations.matchAll(MAGNET_BASE32)) {
		const hex = base32ToHex(match[1]);
		if (hex) hashes.add(hex);
	}

	const hashlistIds = new Set<string>();
	for (const match of locations.matchAll(HASHLIST_URL)) hashlistIds.add(match[1].toLowerCase());

	const releases = new Set<string>();
	for (const line of releaseNames.split(/\r?\n/)) {
		const name = normalizeReleaseName(line.trim());
		// A bare word ("movie") would block every release sharing it once
		// normalized; a release name has at least a title and a tag.
		if (name.includes('.') && name.length <= 191) releases.add(name);
	}

	return {
		hashes: [...hashes],
		releases: [...releases],
		hashlistIds: [...hashlistIds],
	};
};

const OWN_HOST = /(?:^|\.)debridmediamanager\.com$/;

const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/^www\.|\.$/g, '');

/** Decoded except for what would change the address: an escaped slash or % stays escaped. */
const readable = (text: string) => {
	try {
		return decodeURI(text.replace(/%25/g, '%2525')).replace(/%[\da-f]{2}/gi, (escaped) =>
			escaped.toUpperCase()
		);
	} catch {
		return text;
	}
};

/** A web address in the one form two spellings of it share: no scheme, `www.` or last slash. */
export const normalizeAddress = (raw: string): string | null => {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	const path = readable(url.pathname.replace(/\/+$/, '') + url.search);
	// Some file hosts keep the file's id behind the # of their front page
	return hostOf(url) + (path || (url.hash.length > 1 ? `/${url.hash}` : ''));
};

export type ParsedAddresses = {
	/** Normalized addresses of single links or pages. */
	links: string[];
	/** Hosts named by their front page: everything on them and below them. */
	sites: string[];
};

/** The web addresses a notice names. DMM's own are its share pages, which are read above. */
export const parseNoticeAddresses = (text: string): ParsedAddresses => {
	const links = new Set<string>();
	const sites = new Set<string>();
	// Only where an address starts: a magnet's trackers are inside one
	const found = text
		.replace(/[,;|](?=https?:\/\/)/gi, '\n')
		.matchAll(/(?<![^\s"'<>([{*])https?:\/\/[^\s"'<>]+/gi);
	for (const [match] of found) {
		let raw = match.replace(/[.,;:!?*]+$/, '');
		// The bracket that closes the sentence's, not one of the address
		while (/[)\]}]$/.test(raw) && !/[([{]/.test(raw)) raw = raw.slice(0, -1);
		const address = normalizeAddress(raw);
		if (!address) continue;
		const [host] = address.split(/[/?]/);
		if (!host.includes('.') || OWN_HOST.test(host)) continue;
		(address === host ? sites : links).add(address);
	}
	return { links: [...links], sites: [...sites] };
};
