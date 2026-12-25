import { hasResolutionToken, RESOLUTIONS, toggleResolutionToken } from '@/utils/resolutionTokens';

interface ResolutionTokensProps {
	query: string;
	onQueryChange: (query: string) => void;
	// How many results a query would show; each button shows the count it filters to
	countFor?: (query: string) => number;
}

export default function ResolutionTokens({
	query,
	onQueryChange,
	countFor,
}: ResolutionTokensProps) {
	const buttons = RESOLUTIONS.flatMap((resolution) => {
		const active = hasResolutionToken(query, resolution);
		const next = toggleResolutionToken(query, resolution);
		const count = countFor?.(active ? query : next);
		return active || count !== 0 ? [{ resolution, active, next, count }] : [];
	});
	if (!buttons.length) return null;
	return (
		<div className="flex shrink-0 gap-1">
			{buttons.map(({ resolution, active, next, count }) => (
				<button
					type="button"
					key={resolution}
					onClick={() => onQueryChange(next)}
					title={`Show only ${resolution} results`}
					aria-pressed={active}
					className={`min-h-6 cursor-pointer rounded border border-fuchsia-500 px-2 py-0.5 text-xs whitespace-nowrap transition-colors ${
						active
							? 'bg-fuchsia-500 text-black'
							: 'bg-fuchsia-900/30 text-fuchsia-100 hover:bg-fuchsia-800/50'
					}`}
				>
					{resolution}
					{count !== undefined && <span className="ml-1 opacity-70">{count}</span>}
				</button>
			))}
		</div>
	);
}
