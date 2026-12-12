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
export interface SubtitleFile {
	name: string;
	bytes: number;
	seconds: number;
	languages: string[];
	untagged: boolean;
}

// As in zurg's acquisition rules, the forced flag alone does not mean signs
// only. Some remuxes mark the full translation forced.
function limitedTrack(stream: Record<string, unknown>, tags: Record<string, unknown>) {
	const disposition = isRecord(stream.disposition) ? stream.disposition : {};
	return (
		disposition.comment === 1 ||
		/commentary|\b(forced|signs|songs|forzad\w*|forcé)/i.test(String(tags.title ?? ''))
	);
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
		const languages = new Set<string>();
		let untagged = false;
		for (const stream of streams) {
			if (!isRecord(stream) || stream.codec_type !== 'subtitle') continue;
			const tags = isRecord(stream.tags) ? stream.tags : {};
			if (limitedTrack(stream, tags)) continue;
			const language =
				typeof tags.language === 'string' ? normalizeLanguage(tags.language) : null;
			if (language) languages.add(language);
			else untagged = true;
		}
		videos.push({
			name: typeof file.path === 'string' ? (file.path.split(/[\\/]/).pop() ?? '') : '',
			bytes: typeof file.bytes === 'number' ? file.bytes : 0,
			seconds: Number(isRecord(format) && format.duration) || Number(video.duration) || 0,
			languages: [...languages].sort(),
			untagged,
		});
	}
	return videos;
}

const SUBS_TOKEN = /^-?subs:/i;

/** Whether a search query holds a `subs:` term (negated or not). */
export function hasSubsToken(query: string): boolean {
	return query.split(/\s+/).some((term) => SUBS_TOKEN.test(term));
}

/** The query without its `subs:` terms, to count what the other terms leave. */
export function withoutSubsTokens(query: string): string {
	return query
		.split(/\s+/)
		.filter((term) => term && !SUBS_TOKEN.test(term))
		.join(' ');
}
