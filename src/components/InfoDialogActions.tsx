import { SearchResult } from '@/services/mediasearch';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** What an open info dialog needs from the results list it was opened from. */
type InfoDialogLink = {
	/** Hands back the element the release's buttons go in. */
	onActionsSlot: (slot: HTMLElement) => void;
	/** Whether the user holds, or is adding, the release's AllDebrid magnet right now. */
	adInLibrary: () => boolean;
};

export type ShowInfoHandler = (result: SearchResult, dialog: InfoDialogLink) => void;

/**
 * Tracks the release whose info dialog is open, so its buttons can be drawn there too.
 *
 * Results re-sort and drop out of the list as checks land, which lost the card
 * someone had opened the dialog from. The release is followed by hash through
 * everything found, filtered out or not, to keep the buttons current.
 */
export function useInfoDialogActions({
	filteredResults,
	searchResults,
	keepsAdMagnet,
	open,
}: {
	filteredResults: SearchResult[];
	searchResults?: SearchResult[];
	keepsAdMagnet: (hash: string) => boolean;
	open: ShowInfoHandler;
}) {
	// Set together, once the dialog is up: another release's dialog can be asked
	// for while this one's details load, and the slot must not get its buttons.
	const [info, setInfo] = useState<{ result: SearchResult; slot: HTMLElement } | null>(null);

	const keepsMagnet = useRef(keepsAdMagnet);
	useEffect(() => {
		keepsMagnet.current = keepsAdMagnet;
	});

	const isOpen = (r: SearchResult) => r.hash === info?.result.hash;
	const current = info && (filteredResults?.find(isOpen) ?? searchResults?.find(isOpen));
	// A closed dialog takes its slot off the page.
	if (info && !info.slot.isConnected) setInfo(null);
	else if (current && current !== info.result) setInfo({ ...info, result: current });

	const showInfo = (result: SearchResult) =>
		open(result, {
			onActionsSlot: (slot) => setInfo({ result, slot }),
			adInLibrary: () => keepsMagnet.current(result.hash),
		});

	return { showInfo, infoResult: current ?? info?.result, infoSlot: info?.slot };
}

export function InfoDialogActions({ slot, children }: { slot?: HTMLElement; children: ReactNode }) {
	return slot ? createPortal(children, slot) : null;
}
