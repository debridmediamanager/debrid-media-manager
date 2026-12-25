import type { BestMatchToggleState } from '@/hooks/useBestMatch';
import { ArrowDownWideNarrow } from 'lucide-react';

/** Switches between the viewer's best match order and biggest first, for this page. */
export default function BestMatchToggle({ preference, on, onToggle }: BestMatchToggleState) {
	return (
		<button
			type="button"
			className={`haptic-sm inline-flex min-h-6 cursor-pointer items-center rounded px-2.5 py-0.5 text-xs font-medium ${
				on
					? 'bg-violet-500 text-black hover:bg-violet-400'
					: 'bg-violet-950 text-violet-200 hover:bg-violet-900'
			}`}
			aria-pressed={on}
			aria-label="Best match first"
			title={`Best match first: ${preference}. Change it in Settings.`}
			onClick={onToggle}
		>
			<ArrowDownWideNarrow className="h-3 w-3" />
			<span className="ml-1 hidden sm:inline">Best match</span>
		</button>
	);
}
