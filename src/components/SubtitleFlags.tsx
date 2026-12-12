import { languageEmojis } from '@/components/showInfo/languages';
import type { SubtitleCoverage } from '@/utils/subtitleCoverage';

export default function SubtitleFlags({ coverage }: { coverage?: SubtitleCoverage }) {
	if (!coverage) return null;
	const { counts, total, unit, unknown } = coverage;
	const languages = Object.keys(counts).sort();
	if (!languages.length && !unknown) return null;
	return (
		<div className="flex flex-wrap gap-x-2 text-xs text-gray-300" data-testid="subtitle-flags">
			<span>{coverage.remux ? 'Subs (RemuxDB):' : 'Subs:'}</span>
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
}

export function SubtitleFilterSummary({
	matches,
	partial,
	unknown,
	checking,
	includePartial,
	onIncludePartial,
}: SubtitleFilterSummaryProps) {
	const complete = matches - (includePartial ? partial : 0);
	return (
		<div
			className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-300"
			data-testid="subtitle-filter-summary"
		>
			<span role="status">
				{complete} {complete === 1 ? 'match' : 'matches'}, {partial} partial, {unknown}{' '}
				unknown{checking && ' (checking subtitles…)'}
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
			<details>
				<summary className="cursor-pointer underline decoration-dotted">
					How are subtitles counted?
				</summary>
				<p className="mt-1 max-w-prose">
					Partial matches have the language on some videos. Missing scans and untagged
					tracks can leave a language unknown. External files, commentary and signs-only
					tracks do not count. Use a language such as <code>subs:es</code> for any region.
					For a specific region or script, use <code>es-419</code>, <code>es-ES</code>,{' '}
					<code>pt-BR</code>, <code>pt-PT</code>, <code>fr-CA</code>, <code>fr-FR</code>,{' '}
					<code>zh-Hans</code> or <code>zh-Hant</code> after <code>subs:</code>.
					Unspecified variants stay unknown.
				</p>
			</details>
		</div>
	);
}
