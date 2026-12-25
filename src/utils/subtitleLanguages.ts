// Subtitle languages of search results, read from the probes zurg has stored for
// each release (TorrentSnapshot) and filtered with the `subs:` search token.
//
// ffprobe reports a track's language as its container tagged it: the ISO 639-2
// bibliographic code (gre), the terminological one (ell), a two-letter ISO 639-1
// code (el), sometimes with a region (pt-BR). Every form is folded into the
// bibliographic code languageEmojis is keyed by, so `subs:el`, `subs:ell` and
// `subs:gre` all match the same tracks.

/** ISO 639-2/T codes that differ from their 639-2/B twin. */
const TERMINOLOGICAL_TO_BIBLIOGRAPHIC: Record<string, string> = {
	bod: 'tib',
	ces: 'cze',
	cym: 'wel',
	deu: 'ger',
	ell: 'gre',
	eus: 'baq',
	fas: 'per',
	fra: 'fre',
	hye: 'arm',
	isl: 'ice',
	kat: 'geo',
	mkd: 'mac',
	mri: 'mao',
	msa: 'may',
	mya: 'bur',
	nld: 'dut',
	ron: 'rum',
	slk: 'slo',
	sqi: 'alb',
	zho: 'chi',
};

/** ISO 639-1 codes to ISO 639-2/B. */
export const TWO_LETTER_TO_BIBLIOGRAPHIC: Record<string, string> = {
	af: 'afr',
	ak: 'aka',
	am: 'amh',
	ar: 'ara',
	as: 'asm',
	ay: 'aym',
	az: 'aze',
	be: 'bel',
	bg: 'bul',
	bm: 'bam',
	bn: 'ben',
	bo: 'tib',
	br: 'bre',
	bs: 'bos',
	ca: 'cat',
	co: 'cos',
	cs: 'cze',
	cy: 'wel',
	da: 'dan',
	de: 'ger',
	dv: 'div',
	ee: 'ewe',
	el: 'gre',
	en: 'eng',
	eo: 'epo',
	es: 'spa',
	et: 'est',
	eu: 'baq',
	fa: 'per',
	ff: 'ful',
	fi: 'fin',
	fil: 'tgl',
	fo: 'fao',
	fr: 'fre',
	fy: 'fry',
	ga: 'gle',
	gd: 'gla',
	gl: 'glg',
	gn: 'grn',
	gu: 'guj',
	ha: 'hau',
	he: 'heb',
	hi: 'hin',
	hr: 'hrv',
	ht: 'hat',
	hu: 'hun',
	hy: 'arm',
	id: 'ind',
	ig: 'ibo',
	// Withdrawn ISO 639-1 codes some muxers still write.
	in: 'ind',
	is: 'ice',
	it: 'ita',
	iw: 'heb',
	ja: 'jpn',
	ji: 'yid',
	jv: 'jav',
	ka: 'geo',
	kk: 'kaz',
	km: 'khm',
	kn: 'kan',
	ko: 'kor',
	ku: 'kur',
	ky: 'kir',
	la: 'lat',
	lb: 'ltz',
	lg: 'lug',
	ln: 'lin',
	lo: 'lao',
	lt: 'lit',
	lv: 'lav',
	mg: 'mlg',
	mi: 'mao',
	mk: 'mac',
	ml: 'mal',
	mn: 'mon',
	mr: 'mar',
	ms: 'may',
	mt: 'mlt',
	my: 'bur',
	nb: 'nob',
	ne: 'nep',
	nl: 'dut',
	nn: 'nno',
	no: 'nor',
	ny: 'nya',
	oc: 'oci',
	om: 'orm',
	or: 'ori',
	pa: 'pan',
	pl: 'pol',
	ps: 'pus',
	pt: 'por',
	qu: 'que',
	rm: 'roh',
	ro: 'rum',
	ru: 'rus',
	rw: 'kin',
	sa: 'san',
	sc: 'srd',
	sd: 'snd',
	se: 'sme',
	si: 'sin',
	sk: 'slo',
	sl: 'slv',
	sm: 'smo',
	sn: 'sna',
	so: 'som',
	sq: 'alb',
	sr: 'srp',
	st: 'sot',
	su: 'sun',
	sv: 'swe',
	sw: 'swa',
	ta: 'tam',
	te: 'tel',
	tg: 'tgk',
	th: 'tha',
	ti: 'tir',
	tk: 'tuk',
	tl: 'tgl',
	tn: 'tsn',
	tr: 'tur',
	ts: 'tso',
	tt: 'tat',
	ug: 'uig',
	uk: 'ukr',
	ur: 'urd',
	uz: 'uzb',
	vi: 'vie',
	wa: 'wln',
	wo: 'wol',
	xh: 'xho',
	yi: 'yid',
	yo: 'yor',
	za: 'zha',
	zh: 'chi',
	zu: 'zul',
};

/** Tags that say the track's language is not known. */
const UNTAGGED = new Set(['und', 'unk', 'mis', 'mul', 'zxx', 'xx', '']);

/**
 * A language tag as the ISO 639-2/B code languageEmojis uses, or null for a tag
 * that names no language (und, unknown) or is not a language code at all.
 */
export function normalizeLanguage(tag: string): string | null {
	const code = tag.trim().toLowerCase().split(/[-_]/)[0];
	if (UNTAGGED.has(code) || !/^[a-z]{2,3}$/.test(code)) return null;
	if (code.length === 2 || code === 'fil') return TWO_LETTER_TO_BIBLIOGRAPHIC[code] ?? null;
	return TERMINOLOGICAL_TO_BIBLIOGRAPHIC[code] ?? code;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Search needs one small record per video, never the download URL or raw probe. */
export interface TrackLanguages {
	languages: string[];
	untagged: boolean;
	// A null alongside a known variant means another track is unspecified.
	variants?: Record<string, (string | null)[]>;
	/** The one audio track carries neither a language nor a title that hints at a dub. */
	unlabelled?: true;
}

export interface SubtitleFile extends TrackLanguages {
	source?: 'remuxdb';
	/** The language was read off the title's original one; see `withOriginalAudio`. */
	assumed?: boolean;
	name: string;
	bytes: number;
	seconds: number;
	/** The audio tracks, commentary aside. Absent from an older replica's answer. */
	audio?: TrackLanguages;
}

// Track titles from stored probes. Matroska often exposes only the legacy
// three-letter language to ffprobe. Use the same regional cues as zurg, but
// never infer a subtitle variant from the release name, audio or disc source.
const variantCues: Record<string, Record<string, RegExp>> = {
	spa: {
		'es-419':
			/\b(?:lat(?:in[oa]?(?:am[eé]rican?[oa]?)?|am)?|m[eé]xico|es[-_ ]?(?:419|mx|la))\b/i,
		'es-ES': /\b(?:castilian|castellano|espa[ñn]a|spain|iberian|european|es[-_ ]?es)\b/i,
	},
	por: {
		'pt-BR': /\b(?:bra[sz]il(?:ian|eiro)?|pt[-_ ]?br)\b/i,
		'pt-PT': /\b(?:portugal|iberian|european|pt[-_ ]?pt)\b/i,
	},
	fre: {
		'fr-CA': /\b(?:canad(?:a|ian|ien)|qu[eé]bec|vfq|fr[-_ ]?ca)\b/i,
		'fr-FR': /\b(?:france|parisian|european|vff|fr[-_ ]?fr)\b/i,
	},
	chi: {
		'zh-Hans': /\b(?:simplified|chs|zh[-_ ]?hans)\b|[简簡]/i,
		'zh-Hant': /\b(?:traditional|cht|zh[-_ ]?hant)\b|繁/i,
	},
};

// Only read an unambiguous language label, never a partial word or a name
// buried in credits. SDH is a full caption track.
const titleLanguages: Record<string, string> = {
	english: 'eng',
	spanish: 'spa',
	portuguese: 'por',
	french: 'fre',
	chinese: 'chi',
	german: 'ger',
	japanese: 'jpn',
	italian: 'ita',
	korean: 'kor',
	russian: 'rus',
};
function languageFromTitle(title: string) {
	const label =
		/^([a-z]+)(?:\s+(?:\[?sdh\]?|\((?:sdh|castilian|latin american|brazilian|iberian|canadian|parisian|simplified|traditional)\)))?$/i.exec(
			title.trim()
		);
	const name = label?.[1].toLowerCase();
	return name && Object.hasOwn(titleLanguages, name) ? titleLanguages[name] : null;
}

export function subtitleQueryCode(language: string, tag: string) {
	const parts = tag.toLowerCase().split(/[-_]/);
	if (parts.length === 1) return language;
	return Object.keys(variantCues[language] ?? {}).find(
		(code) => code.split('-')[1].toLowerCase() === parts.slice(1).join('-')
	);
}

function trackVariant(language: string, tag: string, title: string) {
	const cues = variantCues[language];
	if (!cues) return null;
	const explicit = subtitleQueryCode(language, tag.split(/[-_]/).slice(0, 2).join('-'));
	const matches = Object.keys(cues).filter((code) => code === explicit || cues[code].test(title));
	return matches.length === 1 ? matches[0] : null;
}

// As in zurg's acquisition rules, the forced flag alone does not mean signs
// only. Some remuxes mark the full translation forced.
function limitedTrack(stream: Record<string, unknown>, tags: Record<string, unknown>) {
	const disposition = isRecord(stream.disposition) ? stream.disposition : {};
	return (
		disposition.comment === 1 ||
		/commentary|\b(?:forced|signs|songs|forzad\w*|forcé|forzat[ioae]|forçad[oa]s?|cartelli\b)|форс(?:ирован|ован|\.)|\((?:ASS )?Foreign\)/i.test(
			String(tags.title ?? '')
		)
	);
}

/** Commentary and narration for the blind: neither is the film's own audio. */
function sideAudio(stream: Record<string, unknown>, tags: Record<string, unknown>) {
	const disposition = isRecord(stream.disposition) ? stream.disposition : {};
	return (
		disposition.comment === 1 ||
		disposition.visual_impaired === 1 ||
		/commentary|audio descri|descriptive/i.test(String(tags.title ?? ''))
	);
}

/** A track title of codecs and channels only says nothing about the language. */
const TECHNICAL_WORDS =
	/\b(?:stereo|surround|mono|he|lc|aac|e?ac3|ddp?a?|dts|hd|ma|x|truehd|atmos|flac|opus|pcm|lpcm|ch|channels?|kbps|kb|khz|hz|audio|track|main|original|sound(?:handler)?)\b/gi;
const isTechnical = (title: string) =>
	!/\p{L}/u.test(
		title
			.replace(/e-?ac-?3|ac-?3|mp3|dts-?es/gi, '')
			.replace(/\d+(?:\.\d+)?/g, ' ')
			.replace(TECHNICAL_WORDS, '')
	);

function tracksOf(streams: unknown[], type: 'subtitle' | 'audio'): TrackLanguages {
	const languages = new Set<string>();
	const variants = new Map<string, Set<string | null>>();
	let untagged = false;
	let tracks = 0;
	let bare = false;
	for (const stream of streams) {
		if (!isRecord(stream) || stream.codec_type !== type) continue;
		const tags = isRecord(stream.tags) ? stream.tags : {};
		if (type === 'audio' ? sideAudio(stream, tags) : limitedTrack(stream, tags)) continue;
		tracks++;
		const tag = typeof tags.language === 'string' ? tags.language.trim() : '';
		const title = typeof tags.title === 'string' ? tags.title : '';
		const tagged = normalizeLanguage(tag);
		const named = languageFromTitle(title);
		const language = tagged ?? named;
		if (!language || (tagged && named && tagged !== named)) {
			untagged = true;
			bare = /^(?:und|unk)?$/i.test(tag) && isTechnical(title);
			continue;
		}
		languages.add(language);
		const seen = variants.get(language) ?? new Set<string | null>();
		seen.add(trackVariant(language, tag, title));
		variants.set(language, seen);
	}
	// A language with only unspecified tracks needs no extra wire data.
	const details = Object.fromEntries(
		[...variants]
			.filter(([, seen]) => seen.size > 1 || !seen.has(null))
			.map(([language, seen]) => [language, [...seen]])
	);
	return {
		languages: [...languages].sort(),
		...(Object.keys(details).length ? { variants: details } : {}),
		untagged,
		...(type === 'audio' && tracks === 1 && bare ? { unlabelled: true as const } : {}),
	};
}

export function subtitleFilesOfRelease(release: unknown): SubtitleFile[] {
	const videos: SubtitleFile[] = [];
	const files = isRecord(release) && isRecord(release.files) ? release.files : {};
	for (const file of Object.values(files)) {
		if (!isRecord(file) || !isRecord(file.MediaInfo)) continue;
		const { streams, format } = file.MediaInfo;
		if (!Array.isArray(streams)) continue;
		const video = streams.find(
			(s) =>
				isRecord(s) &&
				s.codec_type === 'video' &&
				!(isRecord(s.disposition) && s.disposition.attached_pic === 1)
		);
		if (!video) continue;
		videos.push({
			name: typeof file.path === 'string' ? (file.path.split(/[\\/]/).pop() ?? '') : '',
			bytes: typeof file.bytes === 'number' ? file.bytes : 0,
			seconds: Number(isRecord(format) && format.duration) || Number(video.duration) || 0,
			...tracksOf(streams, 'subtitle'),
			audio: tracksOf(streams, 'audio'),
		});
	}
	return videos;
}

/** `subs:` reads the embedded subtitles, `audio:` the audio tracks. */
export type TrackKind = 'subs' | 'audio';
const TRACK_TOKEN = { subs: /^-?subs:/i, audio: /^-?audio:/i };

/** Whether a search query holds a `subs:` or `audio:` term (negated or not). */
export function hasTrackToken(query: string, kind: TrackKind): boolean {
	return query.split(/\s+/).some((term) => TRACK_TOKEN[kind].test(term));
}

/** The query without its `subs:` and `audio:` terms, to count what the other terms leave. */
export function withoutTrackTokens(query: string): string {
	return query
		.split(/\s+/)
		.filter((term) => term && !TRACK_TOKEN.subs.test(term) && !TRACK_TOKEN.audio.test(term))
		.join(' ');
}
