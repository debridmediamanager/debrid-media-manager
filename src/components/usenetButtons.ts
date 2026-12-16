// The torrent result cards' buttons, so a Usenet card's buttons look like a torrent card's:
// outlined in the action's colour, labelled with text.
export const CARD_BUTTON =
	'haptic-sm inline-flex items-center rounded border-2 px-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60';

export const BUTTON_COLORS = {
	/** Starts a fetch into a library, as a torrent card's "DL with RD". */
	send: 'border-indigo-500 bg-indigo-900/30 text-indigo-100 hover:bg-indigo-800/50',
	/** Ready in a library, as a torrent card's "Instant RD". */
	ready: 'border-green-500 bg-green-900/30 text-green-100 hover:bg-green-800/50',
	failed: 'border-red-500 bg-red-900/30 text-red-100 hover:bg-red-800/50',
	/** A file to keep, as a torrent card's "Copy". */
	file: 'border-pink-500 bg-pink-900/30 text-pink-100 hover:bg-pink-800/50',
	watch: 'border-teal-500 bg-teal-900/30 text-teal-100 hover:bg-teal-800/50',
	cast: 'border-green-500 bg-green-900/30 text-green-100 hover:bg-green-800/50',
	zurg: 'border-blue-500 bg-blue-900/30 text-blue-100 hover:bg-blue-800/50',
} as const;
