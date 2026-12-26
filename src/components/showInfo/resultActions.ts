export type ResultActionsOption = {
	/**
	 * Receives the empty element left in a search result's dialog for the
	 * release's own buttons. The results list draws them there itself, so they
	 * stay live; built as dialog HTML they would be stale after the first click.
	 */
	onActionsSlot?: (slot: HTMLElement) => void;
};

const SLOT_ID = 'result-actions';

export const resultActionsSlot = ({ onActionsSlot }: ResultActionsOption): string =>
	onActionsSlot ? `<div id="${SLOT_ID}" class="mb-3 text-left"></div>` : '';

/** Call once the dialog is on the page. */
export const reportResultActionsSlot = ({ onActionsSlot }: ResultActionsOption): void => {
	const slot = onActionsSlot && document.getElementById(SLOT_ID);
	if (slot) onActionsSlot(slot);
};
