import type { TvEpisodeFilter } from '@/utils/tvEpisodes';

/**
 * What a link opens: `stream` a video file, `embed` a web player, `file` and `folder` a file
 * host's page, `page` a page that lists further links.
 */
export type HttpStreamKind = 'stream' | 'embed' | 'file' | 'folder' | 'page';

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
};

export type HttpStreamGroup = 'watch' | 'download' | 'pages';

export const HTTP_STREAM_GROUPS: { key: HttpStreamGroup; label: string; title: string }[] = [
	{ key: 'watch', label: 'Watch', title: 'Opens a web player or the video itself' },
	{ key: 'download', label: 'Download', title: 'Opens the file on a file host' },
	{ key: 'pages', label: 'Link pages', title: 'Opens a page that lists the links' },
];

const GROUP_OF: Record<HttpStreamKind, HttpStreamGroup> = {
	stream: 'watch',
	embed: 'watch',
	file: 'download',
	folder: 'download',
	page: 'pages',
};

export const groupOf = (stream: HttpStream): HttpStreamGroup => GROUP_OF[stream.kind];

const KIND_ORDER: HttpStreamKind[] = ['stream', 'embed', 'file', 'folder', 'page'];

export const hostOf = (stream: HttpStream) => new URL(stream.url).hostname.replace(/^www\./, '');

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

const byUsefulness = (a: HttpStream, b: HttpStream) =>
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

/** Unknown seasons and episodes go last. */
const orLast = (value: number | null) => value ?? Number.MAX_SAFE_INTEGER;

/** One card per title and episode: in episode order, then what plays first, then most links. */
export function toCards(streams: HttpStream[]): HttpStreamCard[] {
	const cards = new Map<string, HttpStreamCard>();
	for (const stream of streams) {
		const { title, season, episode, episodeEnd } = stream;
		const key = [title.toLowerCase(), season, episode, episodeEnd].join('|');
		const card = cards.get(key);
		if (card) card.streams.push(stream);
		else cards.set(key, { key, title, season, episode, episodeEnd, streams: [stream] });
	}
	const list = [...cards.values()];
	for (const card of list) card.streams.sort(byUsefulness);
	return list.sort(
		(a, b) =>
			orLast(a.season) - orLast(b.season) ||
			orLast(a.episode) - orLast(b.episode) ||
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
