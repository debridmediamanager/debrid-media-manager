import { languageEmojis } from '@/components/showInfo/languages';
import type { SubtitleCoverage } from '@/utils/subtitleCoverage';
import type { TrackKind } from '@/utils/subtitleLanguages';

/** Keeps a dotted file name, one long word, from dropping to the line below its flags. */
const NO_BREAK = '\u2060';

/** The audio languages of a release as flags, drawn at the start of its title. */
export function AudioFlags({ coverage }: { coverage?: SubtitleCoverage }) {
	if (!coverage) return null;
	const { counts, total, unit } = coverage;
	const languages = Object.keys(counts).sort();
	// A region (`fr-CA`) comes with its language, which carries the flag.
	const flags = [...new Set(languages.flatMap((code) => languageEmojis[code] ?? []))];
	if (!flags.length) return null;
	const list = languages.map((code) =>
		total > 1 ? `${code} in ${counts[code]} of ${total} ${unit}s` : code
	);
	const description =
		`Audio: ${list.join(', ')}` +
		(coverage.assumed ? ' (original language, the track has no tag)' : '');
	return (
		<span
			className="mr-1.5 font-normal select-none"
			role="img"
			title={description}
			aria-label={description}
			data-testid="audio-flags"
		>
			{flags.join('\u00a0') + NO_BREAK}
		</span>
	);
}

export default function SubtitleFlags({ coverage }: { coverage?: SubtitleCoverage }) {
	if (!coverage) return null;
	const { counts, total, unit, unknown } = coverage;
	const languages = Object.keys(counts).sort();
	if (!languages.length && !unknown) return null;
	return (
		<div className="flex flex-wrap gap-x-2 text-xs text-gray-300" data-testid="subtitle-flags">
			<span>Subs{coverage.remux && ' (RemuxDB)'}:</span>
			{languages.map((code) => {
				const description =
					total > 1 ? `${code} in ${counts[code]} of ${total} ${unit}s` : code;
				return (
					<span key={code} title={description} aria-label={description}>
						{languageEmojis[code] ?? code}
						{total > 1 && ' ' + counts[code] + '/' + total}
					</span>
				);
			})}
			{!!unknown && (
				<span title="Missing video probes or untagged subtitle tracks">
					{unknown} uncertain
				</span>
			)}
		</div>
	);
}

interface SubtitleFilterSummaryProps {
	matches: number;
	partial: number;
	unknown: number;
	checking: boolean;
	includePartial: boolean;
	onIncludePartial: (value: boolean) => void;
	includeUnknown: boolean;
	onIncludeUnknown: (value: boolean) => void;
	kind?: TrackKind;
}

export function SubtitleFilterSummary({
	matches,
	partial,
	unknown,
	checking,
	includePartial,
	onIncludePartial,
	includeUnknown,
	onIncludeUnknown,
	kind = 'subs',
}: SubtitleFilterSummaryProps) {
	const complete = matches - (includePartial ? partial : 0) - (includeUnknown ? unknown : 0);
	return (
		<div
			className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-300"
			data-testid={kind === 'subs' ? 'subtitle-filter-summary' : 'audio-filter-summary'}
		>
			<span role="status">
				{complete} {complete === 1 ? 'match' : 'matches'}, {partial} partial, {unknown}{' '}
				unknown
				{checking && ' (checking ' + (kind === 'subs' ? 'subtitles' : 'audio') + '…)'}
			</span>
			{(partial > 0 || includePartial) && (
				<label className="flex cursor-pointer items-center gap-1">
					<input
						type="checkbox"
						checked={includePartial}
						onChange={(event) => onIncludePartial(event.target.checked)}
					/>
					Include partial matches
				</label>
			)}
			{(unknown > 0 || includeUnknown) && (
				<label className="flex cursor-pointer items-center gap-1">
					<input
						type="checkbox"
						checked={includeUnknown}
						onChange={(event) => onIncludeUnknown(event.target.checked)}
					/>
					Include unknown
				</label>
			)}
			{kind === 'audio' ? (
				<span>Unknown means nobody has scanned that release yet.</span>
			) : (
				<details>
					<summary className="cursor-pointer underline decoration-dotted">
						How are subtitles counted?
					</summary>
					<p className="mt-1 max-w-prose">
						Partial matches have the language on some videos. Missing scans and untagged
						tracks can leave a language unknown. External files, commentary and
						signs-only tracks do not count. Use a language such as <code>subs:es</code>{' '}
						for any region. For a specific region or script, use <code>es-419</code>,{' '}
						<code>es-ES</code>, <code>pt-BR</code>, <code>pt-PT</code>,{' '}
						<code>fr-CA</code>, <code>fr-FR</code>, <code>zh-Hans</code> or{' '}
						<code>zh-Hant</code> after <code>subs:</code>. Unspecified variants stay
						unknown.
					</p>
				</details>
			)}
		</div>
	);
}
