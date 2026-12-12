export interface EpisodeChipItem<F extends string | number> {
	/** What picking the chip filters to; null is "All". */
	filter: F | null;
	label: string;
	/** Releases behind the chip. "All" has none. */
	count?: number;
	/** Nothing to show: dimmed, and only clickable while it is the one selected. */
	empty?: boolean;
	/** Not aired yet: a dashed border. */
	unaired?: boolean;
	title?: string;
}

interface EpisodeChipsProps<F extends string | number> {
	items: EpisodeChipItem<F>[];
	selected: F | null;
	/** Called with null when the selected chip is picked again. */
	onSelect: (filter: F | null) => void;
	testId: string;
}

const SELECTED = 'border-blue-400 bg-blue-900/60 text-white';
const IDLE = 'border-transparent bg-gray-800 text-gray-200 hover:bg-gray-700';
const EMPTY = 'border-gray-700 text-gray-400';

/**
 * The episode row the anime and season pages share: All, the packs, one chip
 * per episode and whatever the names do not place. It scrolls sideways inside
 * itself, so a season of fifty episodes never widens the page.
 */
export default function EpisodeChips<F extends string | number>({
	items,
	selected,
	onSelect,
	testId,
}: EpisodeChipsProps<F>) {
	return (
		<div
			className="flex [scrollbar-width:thin] [scrollbar-color:var(--color-gray-600)_transparent] items-center gap-1 overflow-x-auto py-1"
			data-testid={testId}
		>
			<span className="mr-1 shrink-0 text-xs text-gray-300">Episodes:</span>
			{items.map(({ filter, label, count, empty, unaired, title }) => {
				const isSelected = selected === filter;
				const disabled = !!empty && !isSelected;
				const base = isSelected ? SELECTED : disabled ? EMPTY : IDLE;
				return (
					<button
						key={String(filter)}
						type="button"
						onClick={() => onSelect(isSelected ? null : filter)}
						aria-pressed={isSelected}
						disabled={disabled}
						title={title}
						className={`relative min-h-8 rounded-md border px-2 text-xs whitespace-nowrap ${base} ${unaired ? 'border-dashed' : ''}`}
					>
						{label}
						{count !== undefined && (
							<>
								{' '}
								<span className={count ? 'opacity-75' : 'sr-only'}>({count})</span>
							</>
						)}
					</button>
				);
			})}
		</div>
	);
}
