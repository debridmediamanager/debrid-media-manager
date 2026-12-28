import AvailabilityTokens from '@/components/AvailabilityTokens';
import BestMatchToggle from '@/components/BestMatchToggle';
import NewestToggle, { type NewestToggleState } from '@/components/NewestToggle';
import ReleaseSelects from '@/components/ReleaseSelects';
import ResolutionTokens from '@/components/ResolutionTokens';
import SearchTokens from '@/components/SearchTokens';
import TrackLanguageSelect from '@/components/TrackLanguageSelect';
import type { BestMatchToggleState } from '@/hooks/useBestMatch';
import type { SearchResult } from '@/services/mediasearch';
import { episodeChipClasses, withVideosQuery } from '@/utils/episodeUtils';
import { canReportWith } from '@/utils/reporterId';
import { torrentBytes } from '@/utils/results';
import type { SubtitleLanguageMap } from '@/utils/subtitleCoverage';
import { RotateCcw, Search } from 'lucide-react';
import React from 'react';

interface SearchControlsProps {
	query: string;
	onQueryChange: (query: string) => void;
	filteredCount: number;
	totalCount: number;
	showMassReportButtons?: boolean;
	episodeNav?: React.ReactNode;
	progress?: React.ReactNode;
	rdKey: string | null;
	adKey?: string | null;
	torboxKey?: string | null;
	premiumizeKey?: string | null;
	offcloudKey?: string | null;
	debridLinkKey?: string | null;
	onMassReport?: (type: 'porn' | 'wrong_imdb' | 'wrong_season') => void;
	mediaType: 'movie' | 'tv';
	title: string;
	year: string;
	isShow?: boolean;
	colorScales?: Array<{ threshold: number; color: string; label: string }>;
	getQueryForScale?: (threshold: number) => string;
	extraTokens?: Array<{ label: string; query: string }>;
	// How many results a query would show; filter chips show the count they filter to
	countFor?: (query: string) => number;
	// The rows a query would show, to offer sizes, qualities and codecs with their counts
	rowsFor?: (query: string) => SearchResult[];
	// Given once a best match is saved in Settings
	bestMatch?: BestMatchToggleState;
	// Given where some results have a first-seen date
	newest?: NewestToggleState;
	// The probed tracks, on pages whose results can be filtered with audio: and subs:
	audioLanguages?: SubtitleLanguageMap;
	subtitleLanguages?: SubtitleLanguageMap;
	onLanguagesOpen?: () => void;
	checkingLanguages?: boolean;
}

const SearchControls: React.FC<SearchControlsProps> = ({
	query,
	onQueryChange,
	filteredCount,
	totalCount,
	showMassReportButtons,
	episodeNav,
	progress,
	rdKey,
	adKey,
	torboxKey,
	premiumizeKey,
	offcloudKey,
	debridLinkKey,
	onMassReport,
	mediaType,
	title,
	year,
	isShow,
	colorScales,
	getQueryForScale,
	extraTokens,
	countFor,
	rowsFor,
	bestMatch,
	newest,
	audioLanguages,
	subtitleLanguages,
	onLanguagesOpen,
	checkingLanguages,
}) => {
	return (
		<>
			<div className="mx-2 flex flex-wrap items-center gap-2 border-b-2 border-gray-600 py-1 focus-within:border-blue-400">
				<Search className="h-4 w-4 shrink-0 text-gray-400" />
				<input
					className="min-w-0 flex-1 appearance-none border-none bg-transparent py-1 text-sm text-gray-100 focus:outline-hidden"
					type="text"
					id="query"
					aria-label="Filter results"
					placeholder="filter results, supports regex"
					value={query}
					onChange={(e) => onQueryChange(e.target.value.toLocaleLowerCase())}
				/>
				<button
					type="button"
					className="haptic-sm inline-flex min-h-6 cursor-pointer items-center rounded bg-yellow-900 px-2.5 py-0.5 text-xs font-medium text-yellow-300 hover:bg-yellow-800"
					onClick={() => onQueryChange('')}
					title="Reset search"
					aria-label="Reset search"
				>
					<RotateCcw className="h-3 w-3" />
					<span className="ml-1 hidden sm:inline">Reset</span>
				</button>
				<span
					className="text-xs text-gray-400 tabular-nums"
					title="Cached / matching results"
				>
					{filteredCount}/{totalCount}
				</span>
				{bestMatch && <BestMatchToggle {...bestMatch} />}
				{newest && <NewestToggle {...newest} />}
				{progress && <div className="ml-auto">{progress}</div>}
				{query &&
					totalCount > 0 &&
					canReportWith({
						rdKey,
						adKey,
						torboxKey,
						premiumizeKey,
						offcloudKey,
						debridLinkKey,
					}) &&
					showMassReportButtons &&
					onMassReport && (
						<div className="flex basis-full flex-wrap gap-2">
							<button
								type="button"
								className="min-h-6 cursor-pointer rounded border border-red-500 bg-red-900/30 px-2 py-0.5 text-xs whitespace-nowrap text-red-100 transition-colors hover:bg-red-800/50"
								onClick={() => onMassReport('porn')}
								title="Report all filtered torrents as pornographic content"
							>
								Report as Porn ({totalCount})
							</button>
							<button
								type="button"
								className="min-h-6 cursor-pointer rounded border border-red-500 bg-red-900/30 px-2 py-0.5 text-xs whitespace-nowrap text-red-100 transition-colors hover:bg-red-800/50"
								onClick={() => onMassReport('wrong_imdb')}
								title="Report all filtered torrents as wrong IMDB ID"
							>
								Report Wrong IMDB ({totalCount})
							</button>
							{mediaType === 'tv' && (
								<button
									type="button"
									className="min-h-6 cursor-pointer rounded border border-red-500 bg-red-900/30 px-2 py-0.5 text-xs whitespace-nowrap text-red-100 transition-colors hover:bg-red-800/50"
									onClick={() => onMassReport('wrong_season')}
									title="Report all filtered torrents as wrong season"
								>
									Report Wrong Season ({totalCount})
								</button>
							)}
						</div>
					)}
			</div>

			<div className="mx-2 mt-1 min-w-0">
				{episodeNav}
				<div className="flex [scrollbar-width:thin] [scrollbar-color:var(--color-gray-600)_transparent] items-center gap-1.5 overflow-x-auto py-1">
					<SearchTokens
						title={title}
						year={year}
						isShow={isShow}
						onTokenClick={(token) => onQueryChange(query ? `${query} ${token}` : token)}
					/>
					<ResolutionTokens
						query={query}
						onQueryChange={onQueryChange}
						countFor={countFor}
					/>
					{audioLanguages && (
						<TrackLanguageSelect
							kind="audio"
							languages={audioLanguages}
							onOpen={onLanguagesOpen}
							checking={checkingLanguages}
							query={query}
							onQueryChange={onQueryChange}
						/>
					)}
					{subtitleLanguages && (
						<TrackLanguageSelect
							kind="subs"
							languages={subtitleLanguages}
							onOpen={onLanguagesOpen}
							checking={checkingLanguages}
							query={query}
							onQueryChange={onQueryChange}
						/>
					)}
					{rowsFor && (
						<ReleaseSelects
							query={query}
							onQueryChange={onQueryChange}
							rowsFor={rowsFor}
							bytesOf={torrentBytes}
						/>
					)}
					{colorScales &&
						getQueryForScale &&
						colorScales.map((scale) => {
							const next = withVideosQuery(query, getQueryForScale(scale.threshold));
							const count = countFor?.(next);
							if (count === 0) return null;
							return (
								<button
									type="button"
									key={scale.label}
									className={`${episodeChipClasses[scale.color]} cursor-pointer rounded px-2 py-1 text-xs whitespace-nowrap text-gray-100`}
									onClick={() => onQueryChange(next)}
								>
									{scale.label}
									{count !== undefined && (
										<span className="ml-1 opacity-70">{count}</span>
									)}
								</button>
							);
						})}
					{extraTokens?.map((token) => (
						<button
							type="button"
							key={token.label}
							className="cursor-pointer rounded bg-emerald-900 px-2 py-1 text-xs whitespace-nowrap text-emerald-100"
							onClick={() => {
								const nextQuery = query ? `${query} ${token.query}` : token.query;
								onQueryChange(nextQuery);
							}}
						>
							{token.label}
						</button>
					))}
					<AvailabilityTokens
						query={query}
						onQueryChange={onQueryChange}
						rdKey={rdKey}
						adKey={adKey}
						torboxKey={torboxKey}
						premiumizeKey={premiumizeKey}
						offcloudKey={offcloudKey}
						debridLinkKey={debridLinkKey}
						countFor={countFor}
					/>
				</div>
			</div>
		</>
	);
};

export default SearchControls;
