import type { SubtitleLanguageMap } from '@/utils/subtitleCoverage';
import type { TrackKind } from '@/utils/subtitleLanguages';
import { chosenLanguage, languageOptions, withLanguage } from '@/utils/trackLanguageOptions';
import { useMemo } from 'react';

interface TrackLanguageSelectProps {
	kind: TrackKind;
	languages: SubtitleLanguageMap;
	// Told when the list is about to open, to look at every result and not just the first
	onOpen?: () => void;
	checking?: boolean;
	query: string;
	onQueryChange: (query: string) => void;
}

const TEXT = {
	audio: { label: 'Audio', title: 'Show only results with this audio language' },
	subs: { label: 'Subs', title: 'Show only results with subtitles in this language' },
};

/** A native list: the row it sits in scrolls sideways, which would clip a drawn one. */
export default function TrackLanguageSelect({
	kind,
	languages,
	onOpen,
	checking,
	query,
	onQueryChange,
}: TrackLanguageSelectProps) {
	const options = useMemo(() => languageOptions(languages), [languages]);
	const chosen = chosenLanguage(query, kind, options);
	const { label, title } = TEXT[kind];
	return (
		<select
			value={chosen}
			onChange={(e) => onQueryChange(withLanguage(query, kind, e.target.value))}
			onPointerDown={onOpen}
			onFocus={onOpen}
			title={title}
			aria-label={title}
			className={`field-sizing-content min-h-6 max-w-40 shrink-0 cursor-pointer rounded border border-teal-500 px-1 py-0.5 text-xs ${
				chosen ? 'bg-teal-400 text-black' : 'bg-teal-950 text-teal-100'
			}`}
		>
			<option value="">{chosen ? `Any ${label.toLowerCase()}` : label}</option>
			{chosen && !options.some(({ tag }) => tag === chosen) && (
				<option value={chosen}>{`${label}: ${chosen}`}</option>
			)}
			{options.map((option) => (
				<option key={option.tag} value={option.tag}>
					{option.tag === chosen ? `${label}: ${option.label}` : option.label}
				</option>
			))}
			{checking ? (
				<option disabled>Checking more results…</option>
			) : (
				!options.length && <option disabled>None known yet</option>
			)}
		</select>
	);
}
