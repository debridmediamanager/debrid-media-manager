import { Clock } from 'lucide-react';

export interface NewestToggleState {
	on: boolean;
	onToggle: () => void;
}

/** Switches between the page's usual order and newest first. */
export default function NewestToggle({ on, onToggle }: NewestToggleState) {
	return (
		<button
			type="button"
			className={`haptic-sm inline-flex min-h-6 cursor-pointer items-center rounded px-2.5 py-0.5 text-xs font-medium ${
				on
					? 'bg-sky-500 text-black hover:bg-sky-400'
					: 'bg-sky-950 text-sky-200 hover:bg-sky-900'
			}`}
			aria-pressed={on}
			aria-label="Newest first"
			title="Newest first, by when DMM first saw each torrent. Torrents without an age come last."
			onClick={onToggle}
		>
			<Clock className="h-3 w-3" />
			<span className="ml-1 hidden sm:inline">Newest</span>
		</button>
	);
}
