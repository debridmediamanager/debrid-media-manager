import {
	chosenRelease,
	countedReleaseOptions,
	RELEASE_OPTIONS,
	withRelease,
	type ReleaseTermKind,
} from '@/utils/releaseTokens';
import { useMemo } from 'react';

interface ReleaseSelectsProps<T extends { title: string }> {
	query: string;
	onQueryChange: (query: string) => void;
	/** The rows a query would show, to count what each choice leaves. */
	rowsFor: (query: string) => T[];
	bytesOf: (row: T) => number;
}

const SELECTS: { kind: ReleaseTermKind; label: string; title: string }[] = [
	{ kind: 'size', label: 'Size', title: 'Show only results of this total size' },
	{ kind: 'quality', label: 'Quality', title: 'Show only results of this quality' },
	{ kind: 'codec', label: 'Codec', title: 'Show only results in this video codec' },
	{ kind: 'hdr', label: 'HDR', title: 'Show only HDR results' },
];

/** Native lists, as TrackLanguageSelect: the row they sit in would clip a drawn one. */
export default function ReleaseSelects<T extends { title: string }>({
	query,
	onQueryChange,
	rowsFor,
	bytesOf,
}: ReleaseSelectsProps<T>) {
	const selects = useMemo(() => {
		const found = new Map<string, T[]>();
		return SELECTS.map((select) => {
			const rest = withRelease(query, select.kind, '');
			let rows = found.get(rest);
			if (!rows) found.set(rest, (rows = rowsFor(rest)));
			return { ...select, options: countedReleaseOptions(select.kind, rows, bytesOf) };
		});
	}, [query, rowsFor, bytesOf]);

	return selects.map(({ kind, label, title, options }) => {
		const chosen = chosenRelease(query, kind);
		if (!chosen && !options.length) return null;
		const known = RELEASE_OPTIONS[kind].find(({ value }) => value === chosen);
		return (
			<select
				key={kind}
				value={chosen}
				onChange={(e) => onQueryChange(withRelease(query, kind, e.target.value))}
				title={title}
				aria-label={title}
				className={`field-sizing-content min-h-6 max-w-40 shrink-0 cursor-pointer rounded border border-amber-500 px-1 py-0.5 text-xs ${
					chosen ? 'bg-amber-400 text-black' : 'bg-amber-950 text-amber-100'
				}`}
			>
				<option value="">
					{chosen ? `Any ${label === 'HDR' ? label : label.toLowerCase()}` : label}
				</option>
				{chosen && !options.some(({ value }) => value === chosen) && (
					<option value={chosen}>{known?.label ?? `${label}: ${chosen}`}</option>
				)}
				{options.map((option) => (
					<option key={option.value} value={option.value}>
						{`${option.label} (${option.count})`}
					</option>
				))}
			</select>
		);
	});
}
