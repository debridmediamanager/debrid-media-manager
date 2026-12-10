// The SABnzbd download-client surface, forwarded to nzb2rd.
//
// nzb2rd already speaks the whole SABnzbd protocol (its own `src/sabnzbd.ts`),
// so none of it is reimplemented here. This exists because of where the two
// services sit: nzb2rd's API answers on the Tailscale address only, and a
// Radarr/Sonarr instance runs on someone else's machine. DMM is already public
// and already holds the Tailscale link (`getNzb2rdUrl`), so it is the door.
//
// Nothing is interpreted on the way through. The SABnzbd `apikey` is the user's
// Real-Debrid key — it is both their credential and their identity over there,
// and it must never be logged or stored here.

import { RESELLER_KEY_PREFIX } from '@/utils/resellerAccess';

/** Everything under this path is proxied; the rest of DMM is untouched. */
export const SAB_PREFIX = '/api/sabnzbd';

/**
 * nzb2rd's daily Usenet allowance per Real-Debrid account (its OWNER_DAILY_BYTES
 * and SPONSOR_DAILY_BYTES defaults), shared by grabs from *arr and from DMM's own
 * pages. Stated on the setup pages; change them with nzb2rd's.
 */
export const SAB_DAILY = { normal: '300 GB', sponsor: '2 TB' };

/** Refuse a body larger than this rather than buffering it. An NZB for a big
 *  release runs to a few MB, so this is generous. */
export const MAX_NZB_BYTES = 32 * 1024 * 1024;

/**
 * SABnzbd's own error envelope, which it returns with **HTTP 200**.
 *
 * *arr shows `error` to the user verbatim, so a real sentence gets read. A 502
 * carrying Next.js's HTML error page surfaces instead as an unreadable transport
 * fault, which is the wrong story when the answer is "nzb2rd is down".
 */
export function sabError(message: string): { status: false; error: string } {
	return { status: false, error: message };
}

function splitQuery(url: string): [string, string] {
	const at = url.indexOf('?');
	return at === -1 ? [url, ''] : [url.slice(0, at), url.slice(at + 1)];
}

/**
 * The nzb2rd path to forward to, or null to refuse the request.
 *
 * **Only paths ending in `/api` are forwarded, and that is the whole reason
 * this proxy is safe to expose.** nzb2rd claims exactly those for its SABnzbd
 * surface and serves an unauthenticated management API on everything else —
 * `GET /jobs` lists every user's jobs, `DELETE /jobs/:id` removes any of them.
 * Forwarding anything but `/api` would republish that API to the internet.
 *
 * Whatever precedes the `/api` is nzb2rd's mount root, carried as *arr's URL
 * Base. So a Radarr with URL Base `api/sabnzbd/mnt/zurg/__all__` arrives here as
 * `/api/sabnzbd/mnt/zurg/__all__/api` and reaches nzb2rd as
 * `/mnt/zurg/__all__/api`, which is what makes the `storage` path in history
 * point at the user's own zurg mount. A Windows root comes the same way, as
 * `/D:/zurg/api` (`sabUrlBase`); the path is passed on undecoded and nzb2rd
 * decodes it.
 */
export function sabTargetPath(reqUrl: string | undefined): string | null {
	if (!reqUrl) return null;
	const [rawPath, query] = splitQuery(reqUrl);
	if (rawPath !== SAB_PREFIX && !rawPath.startsWith(`${SAB_PREFIX}/`)) return null;

	const path = rawPath.slice(SAB_PREFIX.length) || '/';
	// A `..` segment would climb back out from under the `/api` suffix check
	// below and reach an arbitrary nzb2rd route.
	if (path.includes('..')) return null;
	// nzb2rd excludes this first for the same reason: a release can contain a
	// file literally named `api`, and swallowing it would break RD's fetch.
	if (path.startsWith('/webseed/')) return null;
	if (!/\/api\/?$/.test(path)) return null;

	return query ? `${path}?${query}` : path;
}

/**
 * What a sponsor types between their Real-Debrid key and their DMM API key in
 * *arr's **API Key** field: `<Real-Debrid key>,<DMM API key>`.
 *
 * A comma, because no key nzb2rd takes contains one: RD keys are alphanumeric,
 * and the other services' keys arrive as `tb:<key>` and the like, so a colon
 * would be ambiguous. A query string carries it with or without escaping.
 */
export const SAB_KEY_SEPARATOR = ',';

/** A DMM API key is a sha256 hex digest (`getSponsorByDmmApiKey`). */
const DMM_API_KEY = /^[0-9a-f]{64}$/;

/**
 * Split *arr's API Key field into the Real-Debrid key nzb2rd gets and the DMM
 * API key that stays here, when it carries both.
 *
 * Radarr and Sonarr send `apikey` **or** `ma_username`/`ma_password`, never
 * both: with API Key set they skip Username and Password (SabnzbdProxy
 * `BuildRequest`, Radarr 7.0.3 and Sonarr develop, checked 2026-12-01). The
 * Password field this page once named never arrived from either, so every grab
 * through them ran in the normal tier, and the API Key field is the only one a
 * sponsor key can travel in.
 */
export function splitSabApiKey(apiKey: string): { rdKey: string; dmmKey: string | null } {
	const at = apiKey.lastIndexOf(SAB_KEY_SEPARATOR);
	const rdKey = apiKey.slice(0, at).trim();
	const dmmKey = apiKey.slice(at + 1).trim();
	if (
		at === -1 ||
		!rdKey ||
		(!DMM_API_KEY.test(dmmKey) && !dmmKey.startsWith(RESELLER_KEY_PREFIX))
	) {
		return { rdKey: apiKey, dmmKey: null };
	}
	return { rdKey, dmmKey };
}

/**
 * The nzb2rd target with the sponsor tier decided here, never by the caller.
 *
 * A sponsor adds their DMM API key to *arr's SABnzbd **API Key** field after
 * the Real-Debrid key (`splitSabApiKey`). It is cut off on **every** call, not
 * only `addfile`: nzb2rd files jobs under a hash of `apikey`, so a poll that
 * still carried it would show an empty queue and history. A client that sends
 * the key as `ma_password` (the SABnzbd password) is honoured too. On `addfile`
 * an active sponsor's key becomes `priority=1&sponsor=<Sponsorship ID>`, what
 * DMM's web page sends with its own submissions, so a grab through *arr gets
 * the same tier and daily allowance for as long as the sponsorship lasts
 * (nzb2rd asks about the id again before the job starts). The key itself never
 * reaches nzb2rd, and a `priority` or `sponsor` the caller sent is always
 * dropped: nzb2rd trusts both from whoever reaches it.
 *
 * `sponsorOfKey` answers the Sponsorship ID of an active sponsor's key, or null.
 * Reseller keys are checked even on polls. An inactive reseller key rejects the
 * request, while a regular sponsor key still falls back to the standard tier.
 */
export async function sabForwardPath(
	target: string,
	sponsorOfKey: (key: string) => Promise<string | null>
): Promise<string | null> {
	const [path, query] = splitQuery(target);
	const params = new URLSearchParams(query);
	const apiKey = params.get('apikey') ?? '';
	if (
		apiKey.trim().startsWith(RESELLER_KEY_PREFIX) ||
		apiKey.trim().startsWith(`,${RESELLER_KEY_PREFIX}`)
	) {
		return null;
	}
	const { rdKey, dmmKey } = splitSabApiKey(apiKey);
	if (!dmmKey && !['priority', 'sponsor', 'ma_password'].some((name) => params.has(name))) {
		return target;
	}
	const key = dmmKey ?? params.get('ma_password') ?? '';
	if (dmmKey) params.set('apikey', rdKey);
	params.delete('priority');
	params.delete('sponsor');
	params.delete('ma_password');
	const addfile = params.get('mode') === 'addfile';
	const reseller = key.startsWith(RESELLER_KEY_PREFIX);
	const sponsor = reseller
		? await sponsorOfKey(key)
		: addfile && key
			? await sponsorOfKey(key).catch(() => null)
			: null;
	if (reseller && !sponsor) return null;
	if (addfile && sponsor) {
		params.set('priority', '1');
		params.set('sponsor', sponsor);
	}
	const rest = params.toString();
	return rest ? `${path}?${rest}` : path;
}

/**
 * The `mode` of a SABnzbd call, for the one log line this proxy writes.
 *
 * Parsed out rather than logging the URL, because the query string also carries
 * the caller's Real-Debrid key and *arr polls `mode=queue` every few seconds —
 * logging the URL would write that key to disk thousands of times a day.
 */
export function sabMode(reqUrl: string | undefined): string {
	const query = splitQuery(reqUrl ?? '')[1];
	const mode = new URLSearchParams(query).get('mode') ?? '';
	return /^[a-z_]{1,32}$/.test(mode) ? mode : '-';
}

/**
 * Whether a mount root is a Windows network share (`\\nas\share`), the one
 * shape that cannot ride in *arr's URL Base: .NET sends its leading `\\` as
 * `//`, and a repeated slash in a URL path is not a reliable carrier. Map the
 * share to a drive letter instead.
 */
export function isUncMountRoot(mountRoot: string): boolean {
	return /^\\\\[^\\/]/.test(mountRoot.trim());
}

/**
 * The value to paste into *arr's "URL Base" for a given zurg/rclone mount root.
 *
 * The mount root rides in the URL because that is the only field SABnzbd offers
 * that reaches nzb2rd beside the API Key — see `sabTargetPath`. Radarr and
 * Sonarr send no Username once API Key is set (`splitSabApiKey`), so a Windows
 * root rides here too: written with forward slashes, which is what .NET sends
 * for its backslashes anyway (`D:\My Zurg` arrives as `/D:/My%20Zurg/api`, captured
 * from Radarr 6.3 and Sonarr 4.0 on 2026-12-01). nzb2rd decodes the path and
 * turns a drive-letter root back into `D:\My Zurg`.
 *
 * Spaces and non-ASCII are left as typed, since *arr escapes them itself. Only
 * `%`, `#` and `?` are escaped here: *arr sends a `%` that already starts an
 * escape as it is, cuts the path at a `#`, and starts the query at a `?`.
 */
export function sabUrlBase(mountRoot: string): string {
	const base = SAB_PREFIX.replace(/^\//, '');
	const value = mountRoot.trim();
	if (!value || isUncMountRoot(value)) return base;
	const cleaned = value
		.split(/[\\/]+/)
		.filter(Boolean)
		.map((segment) => segment.replace(/[%#?]/g, (c) => encodeURIComponent(c)))
		.join('/');
	return cleaned ? `${base}/${cleaned}` : base;
}

/**
 * The `__magic__` form of a zurg mount root that names `__all__`, or null when
 * there is nothing to suggest.
 *
 * zurg nightlies serve `__magic__`, where an import out of `__magic__/__all__`
 * into a root folder under `__magic__` is a rename that touches nothing on the
 * account. Out of plain `__all__` the import is still a rename, but *arr then
 * deletes its download folder there, and a delete in `__all__` deletes the
 * release from Real-Debrid. Measured on 2026-10-04 with Sonarr 4.0.20: the
 * release went 0.6 s after the import, taking the imported episode with it.
 * zurg a51d2fc1 refuses that delete; older builds do not.
 */
export function magicMountRoot(mountRoot: string): string | null {
	const value = mountRoot.trim();
	const match = /^(.*?)([\\/])__all__[\\/]?$/.exec(value);
	if (!match) return null;
	const [, parent, sep] = match;
	if (/[\\/]__magic__$/.test(parent) || parent === '__magic__') return null;
	return `${parent}${sep}__magic__${sep}__all__`;
}
