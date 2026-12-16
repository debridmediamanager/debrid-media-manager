import { useEasynewsResults } from '@/components/EasynewsResults';
import { ReleaseSection } from '@/components/ReleaseSection';
import { useUsenetResults } from '@/components/UsenetResults';
import type { UsenetResult } from '@/services/nzb2rd';
import type { TvEpisodeMatch } from '@/utils/tvEpisodes';
import { mergeReleases, type UsenetRelease } from '@/utils/usenetMerge';
import { useMemo } from 'react';

type UsenetReleasesProps = {
	imdbId: string;
	kind: 'movie' | 'show';
	/** The title searched for on Easynews, and a show's season-pack lookup. */
	title?: string;
	/** A film's year; absent for a show. */
	year?: string;
	/** Present for a show season, absent for a movie. */
	seasonNum?: number;
	/** A show's origin countries, so another country's version stays off Easynews. */
	countries?: string[];
	rdKey: string | null;
	torboxKey?: string | null;
	/** Hears the indexer results once a search lands, so the page can count them. */
	onResults?: (results: UsenetResult[]) => void;
	/** Keeps only the rows whose title passes, e.g. the season page's episode chip. */
	rowFilter?: (title: string) => boolean;
	episodeReader?: ((title: string) => TvEpisodeMatch) | null;
};

// The Usenet tab: the shared indexers' postings and the visitor's own Easynews search in
// one always-open table, one row per post. A post both carry gets the indexer's buttons
// (Real-Debrid, TorBox, NZB) and Easynews's (zurg, Watch, Cast) on one row; the indexer's
// clean NZB stands in for Easynews's there. Each source keeps its own search: the
// indexers once per title, Easynews with the visitor's login (Easynews forbids sharing one).
const UsenetReleases = ({
	imdbId,
	kind,
	title,
	year,
	seasonNum,
	countries,
	rdKey,
	torboxKey,
	onResults,
	rowFilter,
	episodeReader,
}: UsenetReleasesProps) => {
	const usenet = useUsenetResults({
		imdbId,
		seasonNum,
		title,
		rdKey,
		torboxKey,
		onResults,
		rowFilter,
		episodeReader,
		merged: true,
	});
	const easynews = useEasynewsResults({
		title,
		imdbId,
		kind,
		year,
		seasonNum,
		countries,
		rowFilter,
		merged: true,
	});

	const rows = useMemo(
		() => mergeReleases(usenet.rows, easynews.rows),
		[usenet.rows, easynews.rows]
	);
	// Every post found, before the season page's episode chip narrows them.
	const found = useMemo(
		() => mergeReleases(usenet.results ?? [], easynews.results ?? []).length,
		[usenet.results, easynews.results]
	);

	// Both pages read the id straight off router.query, which is undefined on the
	// first client render; searching then would ask for "undefined" and come back 400.
	if (!imdbId) return null;

	const searched = usenet.results !== null || easynews.results !== null;
	const isLoading = usenet.isLoading || easynews.isLoading;
	const settled = searched && !isLoading && !usenet.error && !easynews.error;

	return (
		<ReleaseSection
			heading="Usenet"
			count={
				// While a source is still searching, or reloading for another season, its old
				// results would make "of" wrong: count only what is on screen.
				!searched
					? null
					: isLoading
						? rows.length
							? `(${rows.length})`
							: null
						: rows.length !== found
							? `(${rows.length} of ${found})`
							: `(${found})`
			}
			isLoading={isLoading}
			help={usenet.help}
			status={
				<>
					{usenet.status}
					{easynews.prompt}
					{easynews.account && title && easynews.status}
					{settled && found === 0 && (
						<p className="px-2 py-3 text-sm text-gray-400">No Usenet results found.</p>
					)}
					{settled && found > 0 && rows.length === 0 && (
						<p className="px-2 py-3 text-sm text-gray-400">
							None of the {found} Usenet results match the episode picked above.
						</p>
					)}
				</>
			}
			rows={rows}
			rowKey={(row) => row.key}
			actions={(row: UsenetRelease) => (
				<div className="flex w-full flex-col gap-1">
					{row.indexer && usenet.actions(row.indexer)}
					{row.easynews && (
						<div className="flex w-full items-stretch gap-1 text-xs">
							{easynews.actions(row.easynews, !row.indexer)}
						</div>
					)}
				</div>
			)}
			note={(row) => (row.indexer ? usenet.note(row.indexer) : null)}
		/>
	);
};

export default UsenetReleases;
