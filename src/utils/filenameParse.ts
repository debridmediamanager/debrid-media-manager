import { filenameParse as parse } from '@ctrl/video-filename-parser';

// The parser reads a frame rate as an absolute episode (`...-4k-60fps` became E60), so drop
// its number; the bare `fps` keeps the token, which moving the rest around would not.
const FRAME_RATE = /\b\d{2,3}(?:[.,]\d{1,3})?\s?(?=fps\b)/gi;

const STAND_IN = 999;
// No file system takes a longer name, and it bounds what the patterns below can cost.
const LONGEST_NAME = 300;

/**
 * The episode of a fansub name from 1000 up, and where it stands. The parser's fansub patterns
 * stop at three digits, so `[SubsPlease] One Piece - 1141` fell through to scene numbering as
 * S11E41, or to E10 when the name also says 10bit. Only names that open with a [group]
 * qualify: a bare `Show.1141` really can be S11E41.
 */
const longEpisode = (name: string) => {
	const group = name.length <= LONGEST_NAME && /^\[[^\]\r\n]+\]/.exec(name)?.[0];
	if (!group) return null;
	// 1900 and up is left alone as a year.
	const found = /[-_. ](ep?)?(1[0-8]\d\d)(?:v\d)?(?![a-z\d])/i.exec(name.slice(group.length));
	if (!found) return null;
	const at = group.length + found.index + 1;
	const title = name.slice(group.length, at);
	const end = at + (found[1]?.length ?? 0) + found[2].length;
	const rest = name.slice(end).replace(/^v\d/i, '');
	const bare = title.replace(/[-_. ]+$/, '');

	if (!bare || /[[\]]/.test(title)) return null;
	// The name states its episode or season elsewhere, so the number is something else.
	if (/(?:^|[^a-z])(?:s\d+[-_. ]?)?ep?[-_. ]?\d|\dx\d|-[-_. ]*\d/i.test(bare)) return null;
	if (/(?:^|[^a-z])(?:s|season)[-_. ]?\d|\(\d{1,3}\)/i.test(bare)) return null;
	if (/(?:^|[^a-z\d])(?:s\d+[-_. ]?e\d|\d{1,2}x\d{1,2}(?!\d))/i.test(rest)) return null;
	// A range is not one episode: `001-1165`, `1100-1104`, `1165–1166`.
	if (/\d[_. ]*[-~–—][-_. ]*$/.test(title)) return null;
	if (/^[_. ]*[-~–—][-_. ]*\d{2,4}(?![\dpix]|[-_. ]?bit)/i.test(rest)) return null;
	// With neither a dash nor EP before it, it has to end the title and not be a resolution.
	if (!found[1] && !/-[-_. ]*$/.test(title)) {
		if (/[()]/.test(title) || /^(?:1080|1440)$/.test(found[2])) return null;
		if (!/^[_. ]*(?:[[(]|$|(?:mkv|mp4|avi)$)/i.test(rest)) return null;
	}
	return { before: group + bare, episode: Number(found[2]), after: name.slice(end) };
};

/**
 * `@ctrl/video-filename-parser`'s filenameParse, with frame rates hidden from its episode
 * patterns and four-digit fansub episodes read the way it reads three-digit ones.
 */
export const filenameParse: typeof parse = (name, isTv) => {
	if (!isTv) return parse(name, isTv);
	const plain = name.replace(FRAME_RATE, '');
	const long = longEpisode(plain);
	if (!long) return parse(plain, isTv);
	const info = parse(`${long.before} - ${STAND_IN}${long.after}`, isTv);
	if (!('episodeNumbers' in info) || !info.episodeNumbers.includes(STAND_IN))
		return parse(plain, isTv);
	return {
		...info,
		episodeNumbers: info.episodeNumbers.map((n) => (n === STAND_IN ? long.episode : n)),
	};
};
