import EpisodeChips, { type EpisodeChipItem } from '@/components/EpisodeChips';
import { BUTTON_COLORS, CARD_BUTTON } from '@/components/usenetButtons';
import { useAllDebridApiKey, usePremiumizeCredential } from '@/hooks/auth';
import { getLocalStorageItemOrDefault } from '@/utils/browserStorage';
import {
	filterStreams,
	isStream,
	matchesEpisode,
	MAX_CHECKED,
	partOf,
	toButtons,
	toCards,
	toTiles,
	unlockServicesOf,
	watchVia,
	type HttpStream,
	type HttpStreamButton,
	type HttpStreamCard,
	type HttpStreamTile,
	type UnlockKeys,
} from '@/utils/httpStreams';
import { defaultPlayer } from '@/utils/settings';
import type { TvEpisodeFilter } from '@/utils/tvEpisodes';
import { openWatchWith, WATCH_SERVICE_LABEL } from '@/utils/watchService';
import { ChevronDown, ChevronUp, Download, Loader2, Play, RotateCcw, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

type HttpStreamsProps = {
	imdbId: string;
	/** The File Lockers tab instead of the HTTP Streams one. */
	lockers?: boolean;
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

/** Between two questions about the files on screen; a file host is asked every few seconds. */
const CHECK_MS = 5000;
/** A page left open stops asking after about five minutes. */
const CHECKS = 60;

const two = (n: number) => String(n).padStart(2, '0');

type Place = Pick<HttpStream, 'season' | 'episode' | 'episodeEnd'>;

function episodeLabel({ season, episode, episodeEnd }: Place): string {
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

type StreamTileProps = { tile: HttpStreamTile; place?: string; keys: UnlockKeys };

/** One stream: the whole tile is its Watch button. */
function StreamTile({ tile: { stream, name, facts }, place, keys }: StreamTileProps) {
	const detail = facts.join(' · ');
	return (
		<button
			type="button"
			data-testid="http-stream-tile"
			onClick={() => watch(stream, keys)}
			className={`haptic-sm flex min-w-0 flex-col justify-center rounded border-2 px-2 py-1 text-left transition-colors ${BUTTON_COLORS.watch}`}
			title={[stream.label, stream.url].filter(Boolean).join('\n')}
			aria-label={[place, name, stream.quality, detail].filter(Boolean).join(' · ')}
		>
			<span className="flex w-full items-center gap-1 text-sm">
				<Play className="h-3 w-3 shrink-0" />
				<span className="truncate font-bold">{name}</span>
				<span className="ml-auto shrink-0 text-xs tabular-nums">{stream.quality}</span>
			</span>
			{(place || detail) && (
				<span className="w-full truncate text-xs text-teal-100/70">
					{[place, detail].filter(Boolean).join(' · ')}
				</span>
			)}
		</button>
	);
}

type StreamLinkProps = { stream: HttpStream; text: string; keys: UnlockKeys };

function StreamLink({ stream, text, keys }: StreamLinkProps) {
	const via = watchVia(stream, keys);
	const title = [stream.label, stream.url].filter(Boolean).join('\n');
	if (via) {
		return (
			<span className="inline-flex max-w-full items-center gap-0.5">
				<button
					type="button"
					onClick={() => watch(stream, keys)}
					className={`${CARD_BUTTON} min-h-6 max-w-full min-w-0 ${BUTTON_COLORS.watch}`}
					title={title}
				>
					<Play className="mr-1 h-3 w-3 shrink-0" />
					<span className="truncate">{text}</span>
				</button>
				<a
					href={stream.url}
					target="_blank"
					rel="noopener noreferrer nofollow"
					className={`${CARD_BUTTON} min-h-6 shrink-0 ${BUTTON_COLORS.file}`}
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
			className={`${CARD_BUTTON} min-h-6 max-w-full ${BUTTON_COLORS.file}`}
			title={title}
		>
			<Download className="mr-1 h-3 w-3 shrink-0" />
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
				className={`${CARD_BUTTON} min-h-6 max-w-full ${BUTTON_COLORS.file}`}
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

type StreamCardProps = {
	card: HttpStreamCard;
	isShow: boolean;
	keys: UnlockKeys;
	/** Links shown: a show listed without episodes can hold thousands in one card. */
	limit: number;
	setLimit: (limit: number) => void;
};

function StreamCard({ card, isShow, keys, limit, setLimit }: StreamCardProps) {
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

/**
 * The links among `urls` found not to play. The resolver looks at those it does not know while
 * the page is open, so they come in one after the other.
 */
function useDeadFiles(urls: string[]) {
	const [dead, setDead] = useState<ReadonlySet<string>>(new Set());
	const [isChecking, setIsChecking] = useState(false);
	const asked = JSON.stringify(urls);
	useEffect(() => {
		const list: string[] = JSON.parse(asked);
		if (list.length === 0) return;
		const controller = new AbortController();
		const { signal } = controller;
		const check = async () => {
			let from = 0;
			for (let i = 0; i < CHECKS && !signal.aborted; i++) {
				if (!document.hidden) {
					const response = await fetch('/api/http-streams/check', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ urls: list.slice(from, from + MAX_CHECKED) }),
						signal,
					});
					if (!response.ok) return;
					const answer: { dead?: string[]; waiting?: number } = await response.json();
					if (signal.aborted) return;
					const found = answer.dead ?? [];
					setDead((known) =>
						found.every((url) => known.has(url)) ? known : new Set([...known, ...found])
					);
					if (!answer.waiting) {
						from += MAX_CHECKED;
						if (from >= list.length) return;
						continue;
					}
					setIsChecking(true);
				}
				await new Promise((done) => setTimeout(done, CHECK_MS));
			}
		};
		check()
			// Watch stays on them, and says so itself when a file does not play
			.catch(() => {})
			.finally(() => {
				if (!signal.aborted) setIsChecking(false);
			});
		return () => {
			controller.abort();
			setIsChecking(false);
		};
	}, [asked]);
	return { dead, isChecking };
}

type Answer = {
	key: string;
	streams: HttpStream[] | null;
	failed?: boolean;
	/** Whether the players can be asked for this title. */
	live?: boolean;
};
type LiveAnswer = { key: string; streams: HttpStream[] };

// Two tabs of a title: HTTP Streams, a tile for each video that plays as it is, and File Lockers,
// a card for each listing with its file hosts' links. Watch opens the viewer's player, on the
// video itself or on what the resolver or a debrid service makes of a file host's link. DMM
// neither carries nor checks any of it.
const HttpStreams = ({
	imdbId,
	lockers = false,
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
	const [onlyWatch, setOnlyWatch] = useState(false);
	const [limit, setLimit] = useState(CARDS);

	const key = `${imdbId}:${seasonNum ?? ''}`;
	useEffect(() => {
		// router.query is empty on the first client render
		if (!imdbId) return;
		const controller = new AbortController();
		const params = new URLSearchParams({ imdbId });
		if (seasonNum !== undefined) params.set('seasonNum', String(seasonNum));
		if (lockers) params.set('lockers', '1');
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
	}, [imdbId, seasonNum, lockers, key, attempt]);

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

	const [cardLimits, setCardLimits] = useState<Record<string, number>>({});
	const [onScreen, setOnScreen] = useState<string[]>([]);
	const { dead, isChecking } = useDeadFiles(onScreen);

	const all = useMemo(
		() =>
			[...(live?.streams ?? []), ...(current?.streams ?? [])].flatMap((stream) => {
				if (!dead.has(stream.url)) return [stream];
				// A stream that does not play is nothing; a file host's page may still say why
				return isStream(stream) ? [] : [{ ...stream, dead: true }];
			}),
		[current, live, dead]
	);
	const ofEpisode = useMemo(
		() => all.filter((stream) => !isShow || matchesEpisode(stream, episode)),
		[all, isShow, episode]
	);
	const matching = useMemo(() => filterStreams(query, ofEpisode), [query, ofEpisode]);
	const shown = useMemo(
		() => (onlyWatch ? matching.filter((stream) => watchVia(stream, keys)) : matching),
		[matching, onlyWatch, keys]
	);
	const cards = useMemo(() => (lockers ? toCards(shown, keys) : []), [lockers, shown, keys]);
	const tiles = useMemo(() => (lockers ? [] : toTiles(shown)), [lockers, shown]);
	useEffect(() => {
		const drawn = lockers
			? cards.slice(0, limit).flatMap((card) =>
					toButtons(card.streams)
						.slice(0, cardLimits[card.key] ?? LINKS)
						.flatMap((button) => button.streams)
				)
			: tiles.slice(0, limit).map((tile) => tile.stream);
		const urls = new Set(drawn.filter((s) => s.opens && !s.dead).map((s) => s.url));
		setOnScreen((before) => {
			const next = [...urls];
			// Fewer than before means some were judged; that is no new question
			return next.length > 0 && next.every((url) => before.includes(url)) ? before : next;
		});
	}, [lockers, cards, tiles, limit, cardLimits]);
	const playable = useMemo(
		() => matching.filter((s) => watchVia(s, keys)).length,
		[matching, keys]
	);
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
						setOnlyWatch(false);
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
					{lockers && (
						<button
							type="button"
							title="Plays in the video player set in Settings"
							aria-pressed={onlyWatch}
							disabled={playable === 0 && !onlyWatch}
							onClick={() => {
								setOnlyWatch(!onlyWatch);
								setLimit(CARDS);
							}}
							className={`${CARD_BUTTON} min-h-6 ${BUTTON_COLORS.watch} ${onlyWatch ? 'ring-2 ring-white/70' : ''}`}
						>
							<Play className="mr-1 h-3 w-3" />
							Watch ({playable})
						</button>
					)}
					<span className="text-xs text-gray-400">
						{canAskLive &&
							isShow &&
							liveKey === null &&
							'Pick an episode for live streams. '}
						{locked > 0 && `Sign in to AllDebrid to watch ${locked} more. `}
						{lockers
							? 'Links open file hosts, not run by DMM.'
							: 'Streams come from other sites, not run by DMM.'}{' '}
						Dead links are hidden once found.
						{isChecking && ' Checking which files still play...'}
					</span>
				</div>
			)}

			<div className="mx-2" role="status">
				{!current && <p className="px-2 py-3 text-sm text-gray-400">Loading links...</p>}
				{current?.failed && (
					<p className="px-2 py-3 text-sm text-red-300">
						Could not load {lockers ? 'file lockers' : 'HTTP streams'}.{' '}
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
								: lockers
									? 'No file locker links found.'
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
						<StreamCard
							key={card.key}
							card={card}
							isShow={isShow}
							keys={keys}
							limit={cardLimits[card.key] ?? LINKS}
							setLimit={(links) =>
								setCardLimits((limits) => ({ ...limits, [card.key]: links }))
							}
						/>
					))}
				</div>
			)}
			{tiles.length > 0 && (
				<div className="mx-1 my-1 grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-1.5">
					{tiles.slice(0, limit).map((tile) => (
						<StreamTile
							key={tile.stream.id}
							tile={tile}
							// Said once by the chip when one episode is picked
							place={
								isShow && typeof episode !== 'number'
									? episodeLabel(tile.stream)
									: undefined
							}
							keys={keys}
						/>
					))}
				</div>
			)}
			{Math.max(cards.length, tiles.length) > limit && (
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
