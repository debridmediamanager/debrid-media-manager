import type { TvEpisodeFilter } from '@/utils/tvEpisodes';

/**
 * What a link opens: `stream` and `embed` a video, `file` and `folder` a file host's page. Pages
 * that only list further links are left out: the scraper reads those and saves what they list.
 */
export type HttpStreamKind = 'stream' | 'embed' | 'file' | 'folder';

/** One web link for a title, as `/api/http-streams` answers it. */
export type HttpStream = {
	id: number;
	title: string;
	kind: HttpStreamKind;
	url: string;
	label?: string;
	quality?: string;
	language?: string;
	/** Bytes. */
	size?: number;
	/** Null when the site does not say. */
	season: number | null;
	episode: number | null;
	episodeEnd: number | null;
	/** DMM can turn this page into the video. */
	opens?: boolean;
	/** Found not to play while the page was open. It keeps its place, without its Watch button. */
	dead?: boolean;
	/** Who plays it, when the address does not say. */
	source?: string;
};

/** A stream is on the HTTP Streams tab, a file host's page on the File Lockers one. */
export const isStream = ({ kind }: HttpStream) => kind === 'stream' || kind === 'embed';

/** The debrid services that turn a file host's page into the video. */
export type UnlockService = 'ad' | 'pm';
export type UnlockKeys = Partial<Record<UnlockService, string | null>>;

/**
 * File hosts whose links each service unlocked on 2026-12-28. The services' own lists are
 * longer, and most of what they add was dead, refused or no file at all. Real-Debrid refuses
 * files named like a release, so it is not here.
 */
const UNLOCKS: Record<UnlockService, readonly string[]> = {
	ad: ['rapidgator.net', 'rg.to', '1fichier.com'],
	pm: ['1fichier.com'],
};

/**
 * Whether an address is the video itself, so a player can open it as it is. Android's intents
 * are built for https only, and `/e/x/Film.mp4` is a web player's page,
 * as a file host's page can end in .mkv.
 */
export function isVideoUrl(address: string): boolean {
	if (!URL.canParse(address)) return false;
	const { protocol, pathname, hostname } = new URL(address);
	return (
		protocol === 'https:' &&
		/\.(?:mp4|mkv|m4v|webm|m3u8)$/i.test(pathname) &&
		!/^\/[ev]\//.test(pathname) &&
		!UNLOCKS.ad.includes(hostname.replace(/^www\./, ''))
	);
}

const ARCHIVE = /\.(?:rar|r\d\d|zip|7z|iso)(?![a-z0-9])/i;
const VIDEO_FILE = /\.(?:mkv|mp4|avi|m4v|webm)(?![a-z0-9])/i;

/** `Film.part2.rar`, or a bare "part 2"; `Film.Part2.mkv` is a film. */
const isArchive = (name: string) =>
	ARCHIVE.test(name) || (/part ?\d+/i.test(name) && !VIDEO_FILE.test(name));

/** The services that can play a file host's link, whether or not the viewer has them. */
export function unlockServicesOf({ url, kind, label }: HttpStream): UnlockService[] {
	if (kind !== 'file' || isArchive(`${url} ${label ?? ''}`)) return [];
	const host = new URL(url).hostname.replace(/^www\./, '');
	return (['ad', 'pm'] as const).filter((service) => UNLOCKS[service].includes(host));
}

/** `open`: DMM finds the video behind the page. */
export type WatchVia = 'direct' | 'open' | UnlockService;

/** How a link plays in the viewer's player: as it is, through a service, or not at all. */
export function watchVia(stream: HttpStream, keys: UnlockKeys): WatchVia | null {
	// "Part 2" of a player's page is still a video
	if (stream.dead) return null;
	if (stream.opens && (isStream(stream) || !isArchive(stream.label ?? ''))) return 'open';
	if (isStream(stream)) return 'direct';
	return unlockServicesOf(stream).find((service) => keys[service]) ?? null;
}

/** A link found dead does not move: the others would jump from under the pointer. */
const ranksAsPlaying = (stream: HttpStream, keys: UnlockKeys) =>
	Number(watchVia({ ...stream, dead: false }, keys) !== null);

/** Links one page may ask about at a time. */
export const MAX_CHECKED = 60;

const KIND_ORDER: HttpStreamKind[] = ['stream', 'embed', 'file', 'folder'];

export const hostOf = (stream: HttpStream) =>
	stream.source ?? new URL(stream.url).hostname.replace(/^www\./, '');

/** Percent-decoded, or as written when it is no valid UTF-8 (`%FF`). */
export const decoded = (text: string) => {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
};

const PART = /[._-]part(\d{1,3})\b/i;

/** "part06" of a file split over several links. */
export const partOf = (stream: HttpStream): number | null => {
	const match = PART.exec(`${stream.url} ${stream.label ?? ''}`);
	return match ? Number(match[1]) : null;
};

/** The links one title has for one episode, shown as one card. */
export type HttpStreamCard = {
	key: string;
	title: string;
	season: number | null;
	episode: number | null;
	episodeEnd: number | null;
	streams: HttpStream[];
};

const byUsefulness = (keys: UnlockKeys) => (a: HttpStream, b: HttpStream) =>
	ranksAsPlaying(b, keys) - ranksAsPlaying(a, keys) ||
	KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
	hostOf(a).localeCompare(hostOf(b)) ||
	(partOf(a) ?? 0) - (partOf(b) ?? 0) ||
	a.id - b.id;

/** A card's button: one link, or the parts of one split file. */
export type HttpStreamButton = { text: string; streams: HttpStream[] };

const nameOf = (stream: HttpStream, extra?: string) =>
	[
		hostOf(stream),
		stream.quality,
		stream.size && `${(stream.size / 1024 ** 3).toFixed(2)} GB`,
		stream.language,
		extra,
	]
		.filter(Boolean)
		.join(' · ');

/**
 * A card's links as buttons that can be told apart. The parts of a split file fold into one,
 * and links that would read alike get their site's label, else a number.
 */
export function toButtons(streams: HttpStream[]): HttpStreamButton[] {
	const sets = new Map<string, HttpStream[]>();
	for (const stream of streams) {
		const part = partOf(stream);
		// The piece of the address that names the part, wherever the host puts it, else the label
		const file = [...stream.url.split(/[/?&=#]/).map(decoded), stream.label ?? '']
			.find((piece) => PART.test(piece))
			?.toLowerCase()
			.replace(PART, '');
		// Not by size: the last part is smaller
		const { kind, quality, language } = stream;
		const key =
			part === null
				? `${stream.id}`
				: [kind, hostOf(stream), quality, language, file].join('|');
		sets.set(key, [...(sets.get(key) ?? []), stream]);
	}
	const buttons = [...sets.values()].map((set) => {
		const part = partOf(set[0]);
		const extra =
			set.length > 1 ? `${set.length} parts` : part === null ? undefined : `part ${part}`;
		const total = set.every((s) => s.size)
			? set.reduce((sum, s) => sum + s.size!, 0)
			: undefined;
		return { text: nameOf({ ...set[0], size: total }, extra), streams: set };
	});
	const apart = (texts: HttpStreamButton[], extraOf: (b: HttpStreamButton) => string) => {
		const uses = new Map<string, number>();
		for (const { text } of texts) uses.set(text, (uses.get(text) ?? 0) + 1);
		return texts.map((button) => {
			const extra = uses.get(button.text)! > 1 ? extraOf(button) : '';
			return extra ? { ...button, text: `${button.text} · ${extra}` } : button;
		});
	};
	const labelled = apart(buttons, ({ streams: [first] }) => first.label?.slice(0, 30) ?? '');
	const counts = new Map<string, number>();
	return apart(labelled, ({ text }) => {
		counts.set(text, (counts.get(text) ?? 0) + 1);
		return `#${counts.get(text)}`;
	});
}

/** One stream as its own tile. `facts` is what is left to tell two of them apart. */
export type HttpStreamTile = { stream: HttpStream; name: string; facts: string[] };

const linesOf = (stream: HttpStream) => {
	const words = stream.quality?.toLowerCase();
	if (words === '4k' || words === 'uhd') return 2160;
	return words === 'fhd' ? 1080 : Number.parseInt(words ?? '', 10) || 0;
};

/** Streams as tiles: in episode order, the best picture first, and like ones numbered. */
export function toTiles(streams: HttpStream[]): HttpStreamTile[] {
	const sorted = [...streams].sort(
		(a, b) =>
			orLast(a.season) - orLast(b.season) ||
			orLast(a.episode) - orLast(b.episode) ||
			linesOf(b) - linesOf(a) ||
			hostOf(a).localeCompare(hostOf(b)) ||
			a.id - b.id
	);
	const tiles = sorted.map((stream) => ({
		stream,
		name: hostOf(stream),
		facts: [
			stream.language,
			stream.size && `${(stream.size / 1024 ** 3).toFixed(2)} GB`,
			// A player's stream is the title itself; a saved one says which release it is
			stream.source ? undefined : (stream.label ?? stream.title),
		].filter((fact): fact is string => Boolean(fact)),
	}));
	const keyOf = ({ stream: s, name, facts }: HttpStreamTile) =>
		[s.season, s.episode, s.episodeEnd, name, s.quality, ...facts].join('|');
	const uses = new Map<string, number>();
	for (const tile of tiles) uses.set(keyOf(tile), (uses.get(keyOf(tile)) ?? 0) + 1);
	const seen = new Map<string, number>();
	return tiles.map((tile) => {
		const key = keyOf(tile);
		if (uses.get(key) === 1) return tile;
		seen.set(key, (seen.get(key) ?? 0) + 1);
		return { ...tile, facts: [...tile.facts, `#${seen.get(key)}`] };
	});
}

/** Unknown seasons and episodes go last. */
const orLast = (value: number | null) => value ?? Number.MAX_SAFE_INTEGER;

/** One card per title and episode: in episode order, then what plays first, then most links. */
export function toCards(streams: HttpStream[], keys: UnlockKeys = {}): HttpStreamCard[] {
	const cards = new Map<string, HttpStreamCard>();
	for (const stream of streams) {
		const { title, season, episode, episodeEnd } = stream;
		const key = [title.toLowerCase(), season, episode, episodeEnd].join('|');
		const card = cards.get(key);
		if (card) card.streams.push(stream);
		else cards.set(key, { key, title, season, episode, episodeEnd, streams: [stream] });
	}
	const list = [...cards.values()];
	const plays = (card: HttpStreamCard) => ranksAsPlaying(card.streams[0], keys);
	for (const card of list) card.streams.sort(byUsefulness(keys));
	return list.sort(
		(a, b) =>
			orLast(a.season) - orLast(b.season) ||
			orLast(a.episode) - orLast(b.episode) ||
			plays(b) - plays(a) ||
			KIND_ORDER.indexOf(a.streams[0].kind) - KIND_ORDER.indexOf(b.streams[0].kind) ||
			b.streams.length - a.streams.length ||
			a.title.localeCompare(b.title)
	);
}

/**
 * The season page's episode chip, read from what the site says rather than the name: a number
 * takes the runs of episodes covering it, `packs` what is filed under the season as a whole,
 * `other` what names no season. A season the site did not name never answers for an episode.
 */
export function matchesEpisode(stream: HttpStream, filter: TvEpisodeFilter | null): boolean {
	if (filter === null) return true;
	const { season, episode, episodeEnd } = stream;
	if (filter === 'other') return season === null;
	if (season === null) return false;
	if (filter === 'packs') return episode === null;
	return episode !== null && episode <= filter && filter <= (episodeEnd ?? episode);
}

/** Keeps the streams every word of the query is in, `-word` the ones it is not in. */
export function filterStreams(query: string, streams: HttpStream[]): HttpStream[] {
	const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (terms.length === 0) return streams;
	return streams.filter((s) => {
		const text = [s.title, s.label, s.quality, s.language, hostOf(s)].join(' ').toLowerCase();
		return terms.every((term) =>
			term.length > 1 && term.startsWith('-')
				? !text.includes(term.slice(1))
				: text.includes(term)
		);
	});
}
