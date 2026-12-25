import { SITE_NAME, SOCIAL_CARD } from '@/utils/siteMeta';
import lzString from 'lz-string';

/**
 * Where a shared hash list's data lives.
 *
 * A shared list used to travel whole in the iframe URL's #fragment. Chrome
 * refuses a URL over 2 MB and leaves the iframe at `about:blank#blocked`, a
 * white page: on 2026-09-30, 149 of the 14,930 lists in the hashlists repo
 * were over it, the largest at 11.6 MB. Firefox's cap is half that, 1,048,572
 * characters, past which the iframe stays at `about:blank` with nothing in
 * the console, so lists that opened in Chrome were blank in Firefox. A list
 * too long for that, whether it arrives as `data` or inside an old-form
 * `url`, is now stored beside its page as `lists/<id>.txt` (the same
 * lz-string text the fragment carried) and the fragment carries `id=<id>`.
 * One that fits stays in the fragment, the form other readers of the
 * hashlists repo parse. `=` is outside lz-string's URI-safe alphabet, so the two forms
 * cannot be mistaken for each other, and old links keep working unchanged.
 *
 * A list published before this was moved there whole: its old page, iframe
 * and all, became `lists/<id>.txt` unchanged, so the move added no copy of the
 * data to the repository. `storedListText` reads either shape.
 */
export const HASHLIST_HOST = 'https://hashlists.debridmediamanager.com';
export const HASHLIST_APP_URL = 'https://debridmediamanager.com/hashlist';

const ID_PREFIX = 'id=';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// lz-string's compressToEncodedURIComponent alphabet
const LZ_URI_SAFE = /^[A-Za-z0-9+\-$]+$/;

/** The longest URL Firefox 157 opens in an iframe; Chrome's cap is 2 MiB. */
export const MAX_IFRAME_URL_LENGTH = 1_048_572;

export const isHashlistId = (id: string) => UUID.test(id);
export const isLzUriSafe = (text: string) => LZ_URI_SAFE.test(text);
export const hashlistDataPath = (id: string) => `lists/${id}.txt`;
export const hashlistDataUrl = (id: string) => `${HASHLIST_HOST}/${hashlistDataPath(id)}`;
export const hashlistFragmentForId = (id: string) => `${ID_PREFIX}${id}`;
/** A published list page's file in the hashlists repo, by its file name. */
export const hashlistFileUrl = (name: string) =>
	`https://raw.githubusercontent.com/debridmediamanager/hashlists/main/${name}`;

/** The stored list's id, when the fragment (without `#`) names one. */
export function storedHashlistId(fragment: string): string | null {
	if (!fragment.startsWith(ID_PREFIX)) return null;
	const id = fragment.slice(ID_PREFIX.length);
	return isHashlistId(id) ? id : null;
}

/** The lz-string text in a stored list: the file itself, or an old page's fragment. */
export function storedListText(file: string): string {
	const text = file.trim();
	if (!text.startsWith('<')) return text;
	return text.match(/<iframe src="[^"#]*#([^"]+)"/)?.[1] ?? '';
}

/** GitHub Pages publishes a new file a minute or two after its commit. */
export class HashlistNotPublishedError extends Error {
	constructor(id: string) {
		super(`Hash list ${id} is not published yet`);
		this.name = 'HashlistNotPublishedError';
	}
}

/**
 * The JSON text of the list a fragment (without `#`) points at: fetched when
 * it names a stored list, decompressed in place when it carries the list.
 */
export async function readHashlistFragment(fragment: string): Promise<string> {
	if (!fragment) return '';
	const id = storedHashlistId(fragment);
	if (!id) return lzString.decompressFromEncodedURIComponent(fragment) ?? '';
	const response = await fetch(hashlistDataUrl(id));
	if (response.status === 404) throw new HashlistNotPublishedError(id);
	if (!response.ok) throw new Error(`Hash list ${id} answered ${response.status}`);
	return lzString.decompressFromEncodedURIComponent(storedListText(await response.text())) ?? '';
}

const ATTRIBUTE_ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'"': '&quot;',
	"'": '&#39;',
	'<': '&lt;',
	'>': '&gt;',
};

/** `value` as the text of a quoted HTML attribute: it cannot end the attribute or open a tag. */
const escapeAttribute = (value: string) =>
	value.replace(/[&"'<>]/g, (character) => ATTRIBUTE_ESCAPES[character]);

const HASHLIST_TITLE = 'Debrid Media Manager Hash List';
const HASHLIST_DESCRIPTION =
	'A shared library. Open it in Debrid Media Manager and add what you want to your own debrid account.';

/**
 * What Discord, Reddit and X show for a shared list. It says nothing about the
 * list itself: no titles and no counts. Search engines stay out (robots.txt there).
 */
const HASHLIST_PREVIEW = [
	`<meta name="description" content="${HASHLIST_DESCRIPTION}">`,
	`<meta property="og:type" content="website">`,
	`<meta property="og:site_name" content="${SITE_NAME}">`,
	`<meta property="og:title" content="${HASHLIST_TITLE}">`,
	`<meta property="og:description" content="${HASHLIST_DESCRIPTION}">`,
	`<meta property="og:image" content="${SOCIAL_CARD.url}">`,
	`<meta property="og:image:width" content="${SOCIAL_CARD.width}">`,
	`<meta property="og:image:height" content="${SOCIAL_CARD.height}">`,
	`<meta property="og:image:alt" content="${SOCIAL_CARD.alt}">`,
	`<meta name="twitter:card" content="summary_large_image">`,
].join('\n');

/**
 * The page hashlists.debridmediamanager.com serves for a list. The URL is
 * escaped whatever it holds; the app only ever writes its own `#id=` link,
 * which escaping leaves as it is.
 */
export const hashlistPageHtml = (iframeSrc: string) => `<!doctype html>
<html>
<head>
<meta charset=UTF-8>
<title>${HASHLIST_TITLE}</title>
${HASHLIST_PREVIEW}
<style>iframe{border:none;position:absolute;top:0;left:0;width:100%;height:100%}</style>
</head>
<body>
<iframe src="${escapeAttribute(iframeSrc)}"></iframe>
</body>
</html>`;
