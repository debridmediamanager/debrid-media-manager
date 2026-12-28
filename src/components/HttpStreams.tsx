import EpisodeChips, { type EpisodeChipItem } from '@/components/EpisodeChips';
import { BUTTON_COLORS, CARD_BUTTON } from '@/components/usenetButtons';
import { useAllDebridApiKey, usePremiumizeCredential } from '@/hooks/auth';
import { getLocalStorageItemOrDefault } from '@/utils/browserStorage';
import {
	filterStreams,
	groupOf,
	HTTP_STREAM_GROUPS,
	inGroup,
	matchesEpisode,
	partOf,
	toButtons,
	toCards,
	unlockServicesOf,
	watchVia,
	type HttpStream,
	type HttpStreamButton,
	type HttpStreamCard,
	type HttpStreamGroup,
	type UnlockKeys,
} from '@/utils/httpStreams';
import { defaultPlayer } from '@/utils/settings';
import type { TvEpisodeFilter } from '@/utils/tvEpisodes';
import { openWatchWith, WATCH_SERVICE_LABEL } from '@/utils/watchService';
import {
	ChevronDown,
	ChevronUp,
	Download,
	ExternalLink,
	Loader2,
	Play,
	RotateCcw,
	Search,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

type HttpStreamsProps = {
	imdbId: string;
	/** Present for a show season, absent for a movie. */
	seasonNum?: number;
	/** Episodes the season has, so one without links still gets its chip. */
	episodeCount?: number;
	/** The season page's `?episode=` chip. */
	episode?: TvEpisodeFilter | null;
	onEpisode?: (episode: TvEpisodeFilter | null) => void;
};

/** Cards drawn at a time, and the links a card shows before and after each "more". */
const CARDS = 60;
const LINKS = 8;
const MORE_LINKS = 48;

const ICONS: Record<HttpStreamGroup, typeof Play> = {
	watch: Play,
	download: Download,
	pages: ExternalLink,
};
const COLORS: Record<HttpStreamGroup, string> = {
	watch: BUTTON_COLORS.watch,
	download: BUTTON_COLORS.file,
	pages: BUTTON_COLORS.zurg,
};

const two = (n: number) => String(n).padStart(2, '0');

function episodeLabel({ season, episode, episodeEnd }: HttpStreamCard): string {
	const at =
		episode === null
			? ''
			: `E${two(episode)}${episodeEnd && episodeEnd > episode ? `-${two(episodeEnd)}` : ''}`;
	if (season === null) return at ? `${at}, season not stated` : 'Season not stated';
	return at ? `S${two(season)}${at}` : `Season ${season}`;
}

/** Opens the player set in Settings on the link's video. */
const watch = (stream: HttpStream, keys: UnlockKeys) => {
	const via = watchVia(stream, keys);
	const player = getLocalStorageItemOrDefault('settings:player', defaultPlayer);
	const label =
		!via || via === 'direct' || via === 'open' ? 'HTTP stream' : WATCH_SERVICE_LABEL[via];
	return openWatchWith(player, label, async () => {
		const response = await fetch('/api/http-streams/watch', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				url: stream.url,
				player,
				...(via === 'open' && { service: via }),
				...(via &&
					via !== 'direct' &&
					via !== 'open' && { service: via, token: keys[via] }),
			}),
		});
		const answer = await response.json().catch(() => null);
		if (!response.ok || !answer?.intent) {
			throw new Error(answer?.error || `Watch request failed (${response.status})`);
		}
		return answer.intent;
	});
};

type StreamLinkProps = { stream: HttpStream; text: string; keys: UnlockKeys };

function StreamLink({ stream, text, keys }: StreamLinkProps) {
	const via = watchVia(stream, keys);
	const group = groupOf(stream);
	const Icon = ICONS[group];
	const title = [stream.label, stream.url].filter(Boolean).join('\n');
	if (via) {
		const button = (
			<button
				type="button"
				onClick={() => watch(stream, keys)}
				className={`${CARD_BUTTON} min-h-6 max-w-full min-w-0 ${COLORS.watch}`}
				title={title}
			>
				<Play className="mr-1 h-3 w-3 shrink-0" />
				<span className="truncate">{text}</span>
			</button>
		);
		if (via === 'direct') return button;
		return (
			<span className="inline-flex max-w-full items-center gap-0.5">
				{button}
				<a
					href={stream.url}
					target="_blank"
					rel="noopener noreferrer nofollow"
					className={`${CARD_BUTTON} min-h-6 shrink-0 ${COLORS.download}`}
					title={`Open the file's page\n${stream.url}`}
					aria-label={`Open the file's page: ${text}`}
				>
					<Download className="h-3 w-3" />
				</a>
			</span>
		);
	}
	return (
		<a
			href={stream.url}
			target="_blank"
			rel="noopener noreferrer nofollow"
			className={`${CARD_BUTTON} min-h-6 max-w-full ${COLORS[group]}`}
			title={title}
		>
			<Icon className="mr-1 h-3 w-3 shrink-0" />
			<span className="truncate">{text}</span>
		</a>
	);
}

/** A split file: one button that opens the list of its parts. */
function PartsButton({ button, keys }: { button: HttpStreamButton; keys: UnlockKeys }) {
	const [open, setOpen] = useState(false);
	const Chevron = open ? ChevronUp : ChevronDown;
	return (
		<>
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className={`${CARD_BUTTON} min-h-6 max-w-full ${COLORS[groupOf(button.streams[0])]}`}
			>
				<Chevron className="mr-1 h-3 w-3 shrink-0" />
				<span className="truncate">{button.text}</span>
			</button>
			{open &&
				button.streams.map((stream) => (
					<StreamLink
						key={stream.id}
						stream={stream}
						text={`part ${partOf(stream)}`}
						keys={keys}
					/>
				))}
		</>
	);
}

type StreamCardProps = { card: HttpStreamCard; isShow: boolean; keys: UnlockKeys };

function StreamCard({ card, isShow, keys }: StreamCardProps) {
	// A show listed without episodes can hold thousands of links in one card
	const [limit, setLimit] = useState(LINKS);
	const buttons = useMemo(() => toButtons(card.streams), [card.streams]);
	const left = buttons.length - limit;
	return (
		<div
			data-testid="http-stream-card"
			className="overflow-hidden rounded-lg border-2 border-gray-700 bg-gray-800/30 shadow transition-shadow duration-200 ease-in hover:shadow-lg"
		>
			<div className="sibling-space-y-2 p-1">
				<h2 className="text-sm leading-tight font-bold [overflow-wrap:anywhere]">
					{isShow && (
						<span
							className={`mr-2 rounded border px-1.5 py-0.5 text-xs font-normal whitespace-nowrap ${card.season === null ? 'border-gray-500 bg-gray-800/60 text-gray-300' : 'border-amber-500 bg-amber-900/30 text-amber-100'}`}
						>
							{episodeLabel(card)}
						</span>
					)}
					{card.title}
				</h2>
				<div className="flex flex-wrap items-center gap-1">
					{buttons
						.slice(0, limit)
						.map((button) =>
							button.streams.length > 1 ? (
								<PartsButton
									key={button.streams[0].id}
									button={button}
									keys={keys}
								/>
							) : (
								<StreamLink
									key={button.streams[0].id}
									stream={button.streams[0]}
									text={button.text}
									keys={keys}
								/>
							)
						)}
					{buttons.length > LINKS && (
						<button
							type="button"
							className="haptic-sm min-h-6 px-1 text-xs text-cyan-300 underline"
							aria-expanded={limit > LINKS}
							onClick={() => setLimit(left > 0 ? limit + MORE_LINKS : LINKS)}
						>
							{left > 0 ? `${left} more` : 'Show fewer'}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

type Answer = {
	key: string;
	streams: HttpStream[] | null;
	failed?: boolean;
	/** Whether the players can be asked for this title. */
	live?: boolean;
};
type LiveAnswer = { key: string; streams: HttpStream[] };

// The HTTP Streams tab: videos, file hosts and link pages that other sites list for a title.
// Watch opens the viewer's player, on the video itself or on what their debrid service makes of
// the file host's link; the rest links out. DMM neither carries nor checks any of it.
const HttpStreams = ({
	imdbId,
	seasonNum,
	episodeCount = 0,
	episode = null,
	onEpisode,
}: HttpStreamsProps) => {
	const isShow = seasonNum !== undefined;
	const ad = useAllDebridApiKey();
	const pm = usePremiumizeCredential();
	const keys = useMemo<UnlockKeys>(() => ({ ad, pm }), [ad, pm]);
	const [answer, setAnswer] = useState<Answer | null>(null);
	const [attempt, setAttempt] = useState(0);
	const [query, setQuery] = useState('');
	const [group, setGroup] = useState<HttpStreamGroup | null>(null);
	const [limit, setLimit] = useState(CARDS);

	const key = `${imdbId}:${seasonNum ?? ''}`;
	useEffect(() => {
		// router.query is empty on the first client render
		if (!imdbId) return;
		const controller = new AbortController();
		const params = new URLSearchParams({ imdbId });
		if (seasonNum !== undefined) params.set('seasonNum', String(seasonNum));
		setAnswer(null);
		setLimit(CARDS);
		fetch(`/api/http-streams?${params}`, { signal: controller.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const { streams, live } = await response.json();
				setAnswer({ key, streams, live });
			})
			.catch((error) => {
				if (controller.signal.aborted) return;
				console.error('HTTP streams failed to load:', error);
				setAnswer({ key, streams: null, failed: true });
			});
		return () => controller.abort();
	}, [imdbId, seasonNum, key, attempt]);

	// Another season's answer never shows while this one's is on its way
	const current = answer?.key === key ? answer : null;

	// What plays right now, asked per episode: a season's worth would be dozens of lookups
	const [liveAnswer, setLiveAnswer] = useState<LiveAnswer | null>(null);
	const canAskLive = current?.live === true;
	const liveEpisode = typeof episode === 'number' ? episode : null;
	const liveKey =
		canAskLive && (!isShow || liveEpisode !== null) ? `${key}:${liveEpisode}` : null;
	useEffect(() => {
		// An address kept from an earlier visit to this episode may have run out
		setLiveAnswer(null);
		if (liveKey === null) return;
		const controller = new AbortController();
		const params = new URLSearchParams({ imdbId });
		if (seasonNum !== undefined) {
			params.set('seasonNum', String(seasonNum));
			params.set('episode', String(liveEpisode));
		}
		fetch(`/api/http-streams/live?${params}`, { signal: controller.signal })
			.then(async (response) => (response.ok ? (await response.json()).streams : []))
			// The saved links are still there without them
			.catch(() => [])
			.then((streams) => {
				if (!controller.signal.aborted) setLiveAnswer({ key: liveKey, streams });
			});
		return () => controller.abort();
	}, [liveKey, imdbId, seasonNum, liveEpisode]);
	const live = liveAnswer?.key === liveKey ? liveAnswer : null;
	const isAskingLive = liveKey !== null && !live;

	const all = useMemo(
		() => [...(live?.streams ?? []), ...(current?.streams ?? [])],
		[current, live]
	);
	const ofEpisode = useMemo(
		() => all.filter((stream) => !isShow || matchesEpisode(stream, episode)),
		[all, isShow, episode]
	);
	const matching = useMemo(() => filterStreams(query, ofEpisode), [query, ofEpisode]);
	const shown = useMemo(
		() => (group ? matching.filter((stream) => inGroup(stream, group, keys)) : matching),
		[matching, group, keys]
	);
	const cards = useMemo(() => toCards(shown, keys), [shown, keys]);
	const locked = useMemo(
		() => matching.filter((s) => !watchVia(s, keys) && unlockServicesOf(s).length > 0).length,
		[matching, keys]
	);

	const chips = useMemo(() => {
		if (!isShow || (all.length === 0 && !canAskLive)) return [];
		const numbered = new Set<number>();
		for (let n = 1; n <= episodeCount; n++) numbered.add(n);
		if (episodeCount === 0) {
			for (const s of all) {
				if (s.season === null || s.episode === null) continue;
				for (let n = s.episode; n <= (s.episodeEnd ?? s.episode); n++) numbered.add(n);
			}
		}
		if (typeof episode === 'number') numbered.add(episode);
		const chip = (filter: TvEpisodeFilter, label: string, title?: string) => {
			const count = all.filter((stream) => matchesEpisode(stream, filter)).length;
			// Any episode may have live streams, which are only known once it is picked
			const empty = count === 0 && !(canAskLive && typeof filter === 'number');
			return { filter, label, count, empty, title };
		};
		const items: EpisodeChipItem<TvEpisodeFilter>[] = [
			{ filter: null, label: 'All' },
			chip('packs', 'Whole season', 'Listed under the season, with no episode named'),
			...[...numbered].sort((a, b) => a - b).map((n) => chip(n, two(n))),
		];
		const other = chip('other', 'Not stated', 'The site does not say which season this is');
		if (!other.empty || episode === 'other') items.push(other);
		return items;
	}, [isShow, all, episodeCount, episode, canAskLive]);

	const canPickLive =
		canAskLive && liveKey === null && chips.some(({ filter }) => typeof filter === 'number');

	if (!imdbId) return null;

	return (
		<>
			{onEpisode && chips.length > 0 && (
				<div className="p-2">
					<EpisodeChips<TvEpisodeFilter>
						testId="http-episode-nav"
						items={chips}
						selected={episode}
						onSelect={onEpisode}
					/>
				</div>
			)}
			<div className="mx-2 flex flex-wrap items-center gap-2 border-b-2 border-gray-600 py-1 focus-within:border-blue-400">
				<Search className="h-4 w-4 shrink-0 text-gray-400" />
				<input
					className="min-w-0 flex-1 appearance-none border-none bg-transparent py-1 text-sm text-gray-100 focus:outline-hidden"
					type="text"
					aria-label="Filter links"
					placeholder="filter by name, site or quality"
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setLimit(CARDS);
					}}
				/>
				<button
					type="button"
					className="haptic-sm inline-flex min-h-6 cursor-pointer items-center rounded bg-yellow-900 px-2.5 py-0.5 text-xs font-medium text-yellow-300 hover:bg-yellow-800"
					onClick={() => {
						setQuery('');
						setGroup(null);
					}}
					title="Reset filters"
					aria-label="Reset filters"
				>
					<RotateCcw className="h-3 w-3" />
					<span className="ml-1 hidden sm:inline">Reset</span>
				</button>
				<span
					className="text-xs text-gray-400 tabular-nums"
					title="Matching / all links"
					aria-label="Matching / all links"
				>
					{shown.length}/{all.length}
				</span>
				{(!current || isAskingLive) && (
					<Loader2 className="h-4 w-4 animate-spin text-gray-400" />
				)}
			</div>
			{all.length > 0 && (
				<div className="mx-2 mt-1 flex flex-wrap items-center gap-1.5 py-1">
					{HTTP_STREAM_GROUPS.map(({ key: name, label, title }) => {
						const count = matching.filter((s) => inGroup(s, name, keys)).length;
						const Icon = ICONS[name];
						return (
							<button
								key={name}
								type="button"
								title={title}
								aria-pressed={group === name}
								disabled={count === 0 && group !== name}
								onClick={() => {
									setGroup(group === name ? null : name);
									setLimit(CARDS);
								}}
								className={`${CARD_BUTTON} min-h-6 ${COLORS[name]} ${group === name ? 'ring-2 ring-white/70' : ''}`}
							>
								<Icon className="mr-1 h-3 w-3" />
								{label} ({count})
							</button>
						);
					})}
					<span className="text-xs text-gray-400">
						{canAskLive &&
							isShow &&
							liveKey === null &&
							'Pick an episode for live streams. '}
						{locked > 0 && `Sign in to AllDebrid to watch ${locked} more. `}
						Download and Link pages open other sites, not run by DMM. Dead links are
						hidden once found.
					</span>
				</div>
			)}

			<div className="mx-2" role="status">
				{!current && <p className="px-2 py-3 text-sm text-gray-400">Loading links...</p>}
				{current?.failed && (
					<p className="px-2 py-3 text-sm text-red-300">
						Could not load HTTP streams.{' '}
						<button
							type="button"
							className="text-cyan-300 underline"
							onClick={() => setAttempt(attempt + 1)}
						>
							Try again
						</button>
					</p>
				)}
				{current?.streams && all.length === 0 && (
					<p className="px-2 py-3 text-sm text-gray-400">
						{isAskingLive
							? 'Looking for live streams...'
							: canPickLive
								? 'No saved links. Pick an episode to look for live streams.'
								: 'No HTTP streams found.'}
					</p>
				)}
				{all.length > 0 && shown.length === 0 && (
					<p className="px-2 py-3 text-sm text-gray-400">
						{isAskingLive
							? 'Looking for live streams...'
							: ofEpisode.length === 0
								? 'No links for the episode picked above.'
								: 'Nothing matches the filter.'}
					</p>
				)}
			</div>

			{cards.length > 0 && (
				<div className="result-grid mx-1 my-1 grid gap-2">
					{cards.slice(0, limit).map((card) => (
						<StreamCard key={card.key} card={card} isShow={isShow} keys={keys} />
					))}
				</div>
			)}
			{cards.length > limit && (
				<button
					type="button"
					className="haptic my-4 w-full rounded border-2 border-gray-500 bg-gray-800/30 px-4 py-2 font-medium text-gray-100 shadow-md transition-colors duration-200 hover:bg-gray-700/50 hover:shadow-lg"
					onClick={() => setLimit(limit + CARDS)}
				>
					Show More Results
				</button>
			)}
		</>
	);
};

export default HttpStreams;
