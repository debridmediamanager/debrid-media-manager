/**
 * Programs inside a torrent that should hold a film or an episode, judged from
 * its file list. Every rule here was measured on TorBox listings on 2026-12-25:
 * 12,000 releases on pages changed that day and 109 users had reported.
 *
 * A fake is a program named as the release itself, `The.Institute.2025.S02E07.
 * 720p.WEB.h264-CAKES.exe`. Some carry a decoy beside it (`readme/readme.mkv`,
 * 165 MB to 2 GB), so a video in the listing proves nothing. Real releases ship
 * programs too, never named as a release: `RARBG_DO_NOT_MIRROR.exe` (99 bytes, in
 * every RARBG torrent), a checksum tool, `Importante Leeme!.vbs`.
 */
export type ListedFile = { path: string; bytes?: number | null };

/** `fake`: the release is malware. Otherwise it holds a program next to its video. */
export type ProgramFinding = { name: string; fake: boolean };

const PROGRAM = /\.(exe|scr|msi|bat|cmd|lnk|vbs|pif)$/i;
/** Scripts and shortcuts are left out: `1080p.bat` or `Play 1080p.lnk` can be the encoder's own. */
const DISGUISE = /\.(exe|scr|msi|pif)$/i;
const RELEASE_NAME =
	/(?<![a-z0-9])(?:(?:480|576|720|1080|2160)[pi]|S\d{1,2}[ ._-]?E\d{1,3})(?![a-z0-9])/i;
const SIDE_FILE = /\.(txt|nfo|url|jpe?g|png|srt)$/i;
const RARBG_MARKER = /^RARBG_DO_NOT_MIRROR\.exe$/i;
/** The largest fake measured was 2.2 GB (see executableRelease). */
const LARGEST_FAKE_BYTES = 4 * 1024 ** 3;

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

export function findProgram(files: ListedFile[]): ProgramFinding | null {
	const programs = files.filter(
		(f) =>
			PROGRAM.test(f.path) &&
			!(RARBG_MARKER.test(nameOf(f.path)) && (f.bytes ?? 0) <= 1024) &&
			!((f.bytes ?? 0) >= LARGEST_FAKE_BYTES)
	);
	if (programs.length === 0) return null;
	const disguised = programs.find(
		(f) => DISGUISE.test(f.path) && RELEASE_NAME.test(nameOf(f.path))
	);
	const alone = files.every((f) => programs.includes(f) || SIDE_FILE.test(f.path));
	const shown = disguised ?? programs.reduce((a, b) => ((b.bytes ?? 0) > (a.bytes ?? 0) ? b : a));
	return { name: nameOf(shown.path), fake: Boolean(disguised) || alone };
}
