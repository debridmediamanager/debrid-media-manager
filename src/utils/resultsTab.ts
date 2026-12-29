import { getLocalStorageItemOrDefault } from '@/utils/browserStorage';
import { hasDebridAccount } from '@/utils/guestMode';
import { defaultResultsTab } from '@/utils/settings';
import type { ParsedUrlQuery } from 'querystring';

export const RESULTS_TAB_SETTING = 'settings:defaultResultsTab';

export type ResultsTab = 'torrents' | 'usenet' | 'http' | 'lockers';

/** The tab a title page's route shows: the torrent page's own plus `/usenet`, `/http` or `/lockers`. */
export function resultsTabOf(pathname: string | undefined): ResultsTab {
	if (pathname?.endsWith('/usenet')) return 'usenet';
	if (pathname?.endsWith('/http')) return 'http';
	if (pathname?.endsWith('/lockers')) return 'lockers';
	return 'torrents';
}

/**
 * Whether a title's torrent page should open its Usenet tab instead: the viewer
 * chose Usenet as the tab results open on, and did not just ask for torrents
 * with the Torrents tab (`?tab=torrents`), which would otherwise bounce back.
 * Without a debrid account (Easynews or a DMM key alone) there are no torrent
 * results to act on, so Usenet is the only tab.
 */
export function opensOnUsenet(query: ParsedUrlQuery): boolean {
	if (!hasDebridAccount()) return true;
	return (
		query.tab !== 'torrents' &&
		getLocalStorageItemOrDefault(RESULTS_TAB_SETTING, defaultResultsTab) === 'usenet'
	);
}

/** The Usenet route for a torrent page's query, keeping everything but `tab`. */
export function usenetRouteFor(pathname: string, query: ParsedUrlQuery) {
	const { tab: _tab, ...rest } = query;
	return { pathname: `${pathname}/usenet`, query: rest };
}
