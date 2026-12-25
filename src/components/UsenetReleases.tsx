import BestMatchToggle from '@/components/BestMatchToggle';
import { useEasynewsResults } from '@/components/EasynewsResults';
import { formatSize, sortResults } from '@/components/ReleaseSection';
import ReleaseSelects from '@/components/ReleaseSelects';
import ResolutionTokens from '@/components/ResolutionTokens';
import SearchTokens from '@/components/SearchTokens';
import { useUsenetResults } from '@/components/UsenetResults';
import { useBestMatch } from '@/hooks/useBestMatch';
import type { UsenetResult } from '@/services/nzb2rd';
import { bestMatchScores, byBestMatch } from '@/utils/bestMatch';
import type { TvEpisodeMatch } from '@/utils/tvEpisodes';
import { filterReleases, mergeReleases, type UsenetRelease } from '@/utils/usenetMerge';
import { Info, Loader2, Newspaper, RotateCcw, Search } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';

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

const bytesOf = (row: UsenetRelease) => row.size;

// The Usenet tab, laid out as the torrent tab is: a filter box over a grid of cards,
// biggest first. The shared indexers' postings and the visitor's own Easynews search are
// one list, one card per post. A post both carry gets the indexer's buttons (Real-Debrid,
// TorBox, NZB) and Easynews's (Watch, Cast, zurg); the indexer's clean NZB stands in for
// Easynews's there. Each source keeps its own search: the indexers once per title,
// Easynews with the visitor's login (Easynews forbids sharing one).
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
	const [query, setQuery] = useState('');
	const [showHelp, setShowHelp] = useState(false);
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
	const rowsFor = useCallback((q: string) => filterReleases(q, rows), [rows]);
	const { preference, on: bestFirst, setOn: setBestFirst } = useBestMatch();
	const scores = useMemo(
		() => (bestFirst ? bestMatchScores(preference, rows, filterReleases) : new Map()),
		[bestFirst, preference, rows]
	);
	const shown = useMemo(
		() => byBestMatch(sortResults(rowsFor(query), 'size', 'desc'), scores),
		[query, rowsFor, scores]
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
	const addToQuery = (term: string) => setQuery(query ? `${query} ${term}` : term);

	return (
		<>
			<div className="mx-2 flex flex-wrap items-center gap-2 border-b-2 border-gray-600 py-1 focus-within:border-blue-400">
				<Search className="h-4 w-4 shrink-0 text-gray-400" />
				<input
					className="min-w-0 flex-1 appearance-none border-none bg-transparent py-1 text-sm text-gray-100 focus:outline-hidden"
					type="text"
					aria-label="Filter results"
					placeholder="filter results, supports regex"
					value={query}
					onChange={(e) => setQuery(e.target.value.toLocaleLowerCase())}
				/>
				<button
					type="button"
					className="haptic-sm inline-flex min-h-6 cursor-pointer items-center rounded bg-yellow-900 px-2.5 py-0.5 text-xs font-medium text-yellow-300 hover:bg-yellow-800"
					onClick={() => setQuery('')}
					title="Reset search"
					aria-label="Reset search"
				>
					<RotateCcw className="h-3 w-3" />
					<span className="ml-1 hidden sm:inline">Reset</span>
				</button>
				<span
					className="text-xs text-gray-400 tabular-nums"
					title="Matching / all results"
					aria-label="Matching / all results"
				>
					{/* While a source is still searching, or reloading for another season,
					    its old results would make the total wrong: count what is shown. */}
					{isLoading ? shown.length : `${shown.length}/${found}`}
				</span>
				{preference && (
					<BestMatchToggle
						preference={preference}
						on={bestFirst}
						onToggle={() => setBestFirst(!bestFirst)}
					/>
				)}
				{isLoading && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
				{usenet.help && (
					<button
						type="button"
						className="haptic-sm ml-auto rounded p-1 text-cyan-300 hover:bg-gray-700"
						aria-expanded={showHelp}
						title="About Usenet actions"
						aria-label="About Usenet actions"
						onClick={() => setShowHelp(!showHelp)}
					>
						<Info className="h-4 w-4" />
					</button>
				)}
			</div>
			<div className="mx-2 mt-1 flex [scrollbar-width:thin] [scrollbar-color:var(--color-gray-600)_transparent] items-center gap-1.5 overflow-x-auto py-1">
				<SearchTokens
					title={title ?? ''}
					year={seasonNum !== undefined ? String(seasonNum) : (year ?? '')}
					isShow={kind === 'show'}
					onTokenClick={addToQuery}
				/>
				<ResolutionTokens
					query={query}
					onQueryChange={setQuery}
					countFor={rows.length ? (q) => rowsFor(q).length : undefined}
				/>
				<ReleaseSelects
					query={query}
					onQueryChange={setQuery}
					rowsFor={rowsFor}
					bytesOf={bytesOf}
				/>
			</div>

			<div className="mx-2">
				{showHelp && usenet.help}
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
				{rows.length > 0 && shown.length === 0 && (
					<p className="px-2 py-3 text-sm text-gray-400">Nothing matches the filter.</p>
				)}
			</div>

			{shown.length > 0 && (
				<div className="result-grid mx-1 my-1 grid gap-2">
					{shown.map((row) => (
						<div
							key={row.key}
							data-testid="usenet-card"
							className="overflow-hidden rounded-lg border-2 border-gray-700 bg-gray-800/30 shadow transition-shadow duration-200 ease-in hover:shadow-lg"
						>
							<div className="sibling-space-y-2 p-1">
								<h2 className="text-sm leading-tight font-bold [overflow-wrap:anywhere]">
									{row.isPack && (
										<span className="mr-2 rounded border border-amber-500 bg-amber-900/30 px-1.5 py-0.5 text-xs font-normal whitespace-nowrap text-amber-100">
											Season pack
										</span>
									)}
									{row.title}
								</h2>
								<div className="text-xs text-gray-300">
									<span
										className="inline-flex min-h-6 items-center rounded bg-gray-800/30 px-1.5 align-middle"
										title="Where this release was found"
									>
										<Newspaper className="mr-1 h-4 w-4" />
										{row.indexer && row.easynews
											? 'Indexer + Easynews'
											: row.indexer
												? 'Indexer'
												: 'Easynews'}
									</span>
									<span className="ml-2">{formatSize(row.size)}</span>
								</div>
								<div className="flex flex-wrap items-center gap-1">
									{row.indexer && usenet.actions(row.indexer)}
									{row.easynews && easynews.actions(row.easynews, !row.indexer)}
								</div>
							</div>
						</div>
					))}
				</div>
			)}
		</>
	);
};

export default UsenetReleases;
