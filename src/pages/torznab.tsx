import {
	ApiKeyField,
	BackToDashboard,
	Card,
	Field,
	GetKeySteps,
	SponsorStrip,
	SupportLine,
} from '@/components/IndexerSetup';
import { TorznabProviderPanel } from '@/components/TorznabProviderPanel';
import { useSponsor } from '@/hooks/useSponsor';
import { RATE_LIMIT_CONFIGS } from '@/services/rateLimit/configs';
import { toasterPosition } from '@/utils/toastOptions';
import { KeyRound, Zap } from 'lucide-react';
import Head from 'next/head';
import { useEffect, useState } from 'react';
import { Toaster } from 'react-hot-toast';

// Setup guide for pointing Prowlarr / Sonarr / Radarr at DMM's Torznab endpoint.
//
// The setup is shown to everyone. The real gate is `/api/torznab/api` itself,
// which verifies the DMM API key server-side on every request, so withholding
// the URL and the feed list only hid the feature from the people who might have
// sponsored for it. The sponsor check below decides whether to add the pitch
// above the guide, and nothing else.
//
// It is COSMETIC in any case: it reads the unverified sponsor token out of
// localStorage, which anyone can flip by hand. That reveals nothing, because
// the API key comes from `dmm:apiKey`, which is only written once a real key
// has been accepted in Settings, and an unlinked browser has none to show.

const PRODUCTION_ORIGIN = 'https://debridmediamanager.com';

/** The path segment an *arr appends to the indexer URL. */
const API_PATH = '/api';

const LIMITS = [
	// Read from the enforced config, like the Newznab guide's: this page's copy
	// is the only place a reader can learn the budget without tripping it.
	{
		label: `${RATE_LIMIT_CONFIGS.torznabSearch.rateLimit} searches`,
		per: 'per minute, per key',
	},
	{ label: 'No grab limit', per: 'grabs never come back to DMM' },
];

const CATEGORIES = [
	{ id: '2000', name: 'Movies' },
	{ id: '2030', name: 'Movies / SD' },
	{ id: '2040', name: 'Movies / HD' },
	{ id: '2045', name: 'Movies / UHD' },
	{ id: '5000', name: 'TV' },
	{ id: '5030', name: 'TV / SD' },
	{ id: '5040', name: 'TV / HD' },
	{ id: '5045', name: 'TV / UHD' },
	{ id: '3000', name: 'Audio' },
	{ id: '3030', name: 'Audio / Audiobook' },
];

const SEARCH_MODES = [
	{
		mode: 'search',
		what: 'Free-text search',
		detail: 'q= anything. With no query at all it lists what DMM most recently found cached on Real-Debrid or AllDebrid, newest first; the other feeds list what was scraped most recently.',
	},
	{
		mode: 'tvsearch',
		what: 'TV by series id',
		detail: 'imdbid= or tvdbid=, with season= and ep=. Sonarr sends this.',
	},
	{
		mode: 'movie',
		what: 'Movies by IMDb id',
		detail: 'imdbid=, with or without the tt prefix. Radarr sends this.',
	},
	{
		mode: 'book',
		what: 'Audiobooks by title and author',
		detail: 'title= and author=, or q=. Readarr and LazyLibrarian send this. A search with cat=3030 is an audiobook search too.',
	},
];

/** The path variants, and what each one changes about the feed. */
/**
 * The URL's first optional segment: whose cache decides a release's seeder
 * count, and so what `/cached` would filter on.
 *
 * RD, AD and Debrid-Link are read from DMM's own record of them. The last three have no
 * table in DMM and no anonymous way to be asked, so each needs that provider's own key
 * linked before its feeds answer at all.
 */
const CACHE_SOURCES = [
	{ segment: '', name: 'Real-Debrid or AllDebrid', note: 'the default — either one counts' },
	{ segment: '/rd', name: 'Real-Debrid', note: '' },
	{ segment: '/ad', name: 'AllDebrid', note: '' },
	{ segment: '/dl', name: 'Debrid-Link', note: '' },
	{ segment: '/tb', name: 'TorBox', note: 'needs your key linked' },
	{ segment: '/pm', name: 'Premiumize', note: 'needs your key linked' },
	{ segment: '/oc', name: 'Offcloud', note: 'needs your key linked' },
];

/**
 * Whole URLs, so the two optional parts can be read combined rather than
 * assembled in the reader's head.
 */
const FEED_EXAMPLES = [
	{ suffix: '', what: 'Everything DMM has, cached releases ranked first' },
	{ suffix: '/cached', what: 'Only what Real-Debrid or AllDebrid already holds' },
	{ suffix: '/rd', what: 'Everything, with only Real-Debrid deciding the ranking' },
	{ suffix: '/rd/cached', what: 'Only what Real-Debrid already holds' },
	{ suffix: '/ad/cached', what: 'Only what AllDebrid already holds' },
	{ suffix: '/dl/cached', what: 'Only what Debrid-Link already holds' },
	{ suffix: '/tb/cached', what: 'Only what TorBox already holds' },
	{ suffix: '/pm/cached', what: 'Only what Premiumize already holds' },
	{ suffix: '/oc/cached', what: 'Only what Offcloud already holds' },
	{
		suffix: '/rd/tb/cached',
		what: 'Only what Real-Debrid or TorBox already holds; name as many services as you use, each once',
	},
];

/**
 * `needsKeySource` is true only when this browser holds a sponsorship but no
 * key: the sponsor pitch is hidden then, so this note is the one place left to
 * say where a key comes from. A visitor already has that sentence in the pitch
 * above, and repeating it here said the same thing twice on one page.
 */
function SetupGuide({
	indexerUrl,
	apiKey,
	needsKeySource,
}: {
	indexerUrl: string;
	apiKey: string | null;
	needsKeySource: boolean;
}) {
	return (
		<>
			<Card title="1. Paste this into Prowlarr / Sonarr / Radarr">
				<p className="mb-3 text-gray-300">
					Prowlarr: Settings → Indexers → <strong>+</strong> → <strong>Torznab</strong>{' '}
					(the generic one). Sonarr and Radarr take the same three values under Settings →
					Indexers → <strong>+</strong> → <strong>Torznab</strong> if you would rather
					skip Prowlarr.
				</p>
				<div className="rounded bg-gray-900/60 px-3 py-1">
					<Field label="URL" value={indexerUrl} hint="this DMM instance" />
					<Field label="API Path" value={API_PATH} hint="appended to the URL above" />
					<ApiKeyField apiKey={apiKey} sponsorRef="torznab" />
				</div>
				{/* A visitor has no key yet: the strip above already says where one comes from */}
				{apiKey || needsKeySource ? (
					<div className="mt-3 flex gap-2 rounded border-2 border-yellow-500/30 p-3 text-xs text-gray-300">
						<KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-yellow-400" />
						<span>
							The same 64-character DMM API key works for the Usenet indexer too.{' '}
							{needsKeySource ? <GetKeySteps sponsorRef="torznab" /> : null}
						</span>
					</div>
				) : null}
			</Card>

			<Card title="2. What you can search for">
				<div className="rounded bg-gray-900/60 px-3 py-1">
					{SEARCH_MODES.map(({ mode, what, detail }) => (
						<div
							key={mode}
							data-testid={`mode-${mode}`}
							className="flex flex-col gap-1 border-b border-gray-700/60 py-2.5 last:border-b-0 sm:flex-row sm:items-baseline sm:gap-3"
						>
							<code className="w-28 shrink-0 font-mono text-sm text-cyan-300">
								t={mode}
							</code>
							<div className="min-w-0 flex-1">
								<div className="text-sm text-gray-200">{what}</div>
								<div className="text-xs text-gray-400">{detail}</div>
							</div>
						</div>
					))}
				</div>
				<p className="mt-3 text-sm text-gray-300">
					Sonarr rejects multi-season packs for automatic downloads. Choose a single
					season instead, or grab the full pack in DMM or Prowlarr and import the
					downloaded episodes manually in Sonarr.
				</p>
				<p className="mt-3 text-xs text-gray-400">
					A title nobody has looked up yet is scraped while your search waits, so an empty
					first answer is worth repeating once before blaming the indexer.
				</p>
			</Card>

			<Card title="3. Which cache, and whether to filter">
				<p className="mb-3 text-gray-300">
					Nothing here comes off a swarm, so <strong>seeders</strong> is repurposed: a
					release your debrid account can grab instantly comes back as 100 seeders, and
					everything else as 1. Prowlarr, Sonarr and Radarr rank on that number, so the
					plain URL already puts what you can actually grab at the top. Most people need
					nothing below this line.
				</p>
				<p className="mb-3 text-gray-300">
					If you want more than ranking, the URL takes two optional parts, in this order:
				</p>
				<div className="mb-4 overflow-x-auto rounded bg-gray-900/60 px-3 py-3">
					<code className="font-mono text-sm whitespace-nowrap text-gray-300">
						/api/torznab
						<span className="rounded bg-cyan-500/20 px-1 text-cyan-300">
							[/service]
						</span>
						<span className="rounded bg-purple-500/20 px-1 text-purple-300">
							[/cached]
						</span>
					</code>
				</div>

				<div className="mb-1 text-sm font-semibold text-cyan-300">
					/service — whose cache sets that seeder count
				</div>
				<div className="rounded bg-gray-900/60 px-3 py-1">
					{CACHE_SOURCES.map(({ segment, name, note }) => (
						<div
							key={segment || 'any'}
							data-testid={`source-${segment || 'any'}`}
							className="flex flex-col gap-1 border-b border-gray-700/60 py-2.5 last:border-b-0 sm:flex-row sm:items-baseline sm:gap-3"
						>
							<code className="w-28 shrink-0 font-mono text-sm text-cyan-300">
								{segment || '(nothing)'}
							</code>
							<div className="min-w-0 flex-1 text-sm text-gray-200">{name}</div>
							{note ? (
								<div className="text-xs text-gray-400 sm:w-48 sm:shrink-0">
									{note}
								</div>
							) : null}
						</div>
					))}
				</div>

				<div className="mt-4 mb-1 text-sm font-semibold text-purple-300">
					/cached — drop the rest instead of just ranking it lower
				</div>
				<p className="text-xs text-gray-400">
					Without it the feed carries everything and the seeder count does the sorting.
					With it, anything that cache does not already hold is left out of the feed
					entirely — use it when you would rather import nothing than wait on a download.
				</p>

				<div className="mt-4 mb-1 text-sm font-semibold text-gray-200">Put together</div>
				<div className="rounded bg-gray-900/60 px-3 py-1">
					{FEED_EXAMPLES.map(({ suffix, what }) => (
						<div
							key={suffix || 'plain'}
							data-testid={`feed-${suffix || 'plain'}`}
							className="flex flex-col gap-1 border-b border-gray-700/60 py-2.5 last:border-b-0 sm:flex-row sm:items-baseline sm:gap-3"
						>
							<code className="w-56 shrink-0 font-mono text-sm text-cyan-300">
								/api/torznab{suffix}
							</code>
							<div className="min-w-0 flex-1 text-xs text-gray-400">{what}</div>
						</div>
					))}
				</div>
				<p className="mt-3 text-xs text-gray-400">
					Remember an *arr appends <code className="text-cyan-300">/api</code> itself, so
					what you paste into the URL field is the line above and nothing more.
				</p>

				<div className="mt-4 flex gap-2 rounded border-2 border-yellow-500/30 p-3 text-xs text-gray-300">
					<Zap className="mt-0.5 h-4 w-4 shrink-0 text-yellow-400" />
					<span>
						Real-Debrid, AllDebrid and Debrid-Link are answered from DMM&apos;s own
						library, so those work the moment you paste the URL. TorBox, Premiumize and
						Offcloud have to be asked directly, so each needs a key of yours — linked
						below rather than put in this URL, which ends up in config files, forum
						posts and server logs. Those three answer a few hundred releases per search
						and remember what they learn, so a title with thousands fills in over the
						first few searches. For Debrid-Link that library is what DMM has seen
						complete on it, because its own check would add the torrent and spend your
						quota.
					</span>
				</div>

				<div className="mt-4">
					<TorznabProviderPanel />
				</div>
			</Card>

			<Card title="4. Categories it advertises">
				<div className="flex flex-wrap gap-2">
					{CATEGORIES.map(({ id, name }) => (
						<span
							key={id}
							className="rounded border border-gray-600 bg-gray-900/60 px-2 py-1 font-mono text-xs text-cyan-300"
						>
							{id}
							<span className="ml-1.5 font-sans text-gray-400">{name}</span>
						</span>
					))}
				</div>
				<p className="mt-3 text-xs text-gray-400">
					Map the parent categories rather than only the subcategories: a release whose
					name never states a resolution is labelled 2000 or 5000 and nothing else, so a
					HD-only mapping hides it.
				</p>
			</Card>

			<Card title="5. Limits, per key">
				<div className="grid gap-3 sm:grid-cols-2">
					{LIMITS.map(({ label, per }) => (
						<div
							key={label}
							className="rounded border-2 border-gray-600/50 px-3 py-2 text-center"
						>
							<div className="text-base font-semibold text-gray-100">{label}</div>
							<div className="text-xs text-gray-400">{per}</div>
						</div>
					))}
				</div>
				<p className="mt-3 text-xs text-gray-400">
					Counted against your DMM API key, not your IP, so several *arr instances behind
					one key share the budget. Cap Prowlarr&apos;s RSS sync interval rather than
					letting a full library search run unthrottled.
				</p>
			</Card>

			<Card title="6. Where the grabs go">
				<p className="text-gray-300">
					Every result is a magnet link, so point your *arr at any download client that
					adds magnets to your debrid account. DMM is not in that path at all — it hands
					over the infohash and your own account does the rest.
				</p>
				<div className="mt-3 flex gap-2 rounded border-2 border-green-500/30 p-3 text-xs text-gray-300">
					<Zap className="mt-0.5 h-4 w-4 shrink-0 text-green-400" />
					<span>
						Results come from DMM&apos;s own torrent library. If you want your *arr to
						only ever grab things that download instantly, use the{' '}
						<code className="text-cyan-300">/cached</code> variant above.
					</span>
				</div>
			</Card>
			<Card title="7. Audiobooks">
				<div data-testid="audiobook-feed">
					<p className="text-gray-300">
						The same URL also serves LazyLibrarian, Readarr and Shelfmark. A book search
						there finds the AudiobookBay audiobooks on the Books page by title, author
						or narrator, in category 3030 (Audio/Audiobook).
					</p>
					<p className="mt-3 text-xs text-gray-400">
						Each result is that audiobook&apos;s own magnet, trackers included. The
						provider in the URL decides what counts as cached, as in the table above.
						TorBox and Premiumize are read from DMM&apos;s daily check, Real-Debrid,
						AllDebrid and Debrid-Link from what DMM has seen them hold, and Offcloud
						from nothing, so on Offcloud none count. Ebooks are not in it: each one sits
						inside a collection torrent of thousands.
					</p>
				</div>
			</Card>
		</>
	);
}

export default function TorznabSetupPage() {
	const { isSponsor, apiKey } = useSponsor();

	// Rendered on the client: the host depends on where DMM is served from, so a
	// self-hosted or localhost instance gets its own URL rather than the public
	// one. Starts at production so the server-rendered markup matches the first
	// client render.
	const [origin, setOrigin] = useState(PRODUCTION_ORIGIN);
	useEffect(() => {
		if (typeof window !== 'undefined') setOrigin(window.location.origin);
	}, []);

	const indexerUrl = `${origin}/api/torznab`;

	return (
		<div className="flex min-h-screen flex-col items-center bg-gray-900 p-4">
			<Head>
				<title>Debrid Media Manager - Torrent indexer setup</title>
				<meta name="robots" content="noindex, nofollow" />
			</Head>
			<Toaster position={toasterPosition()} />

			<div className="flex w-full max-w-3xl flex-col gap-5 pb-16">
				<BackToDashboard />
				<header>
					<h1 className="flex items-center gap-2 text-2xl font-bold text-gray-100">
						Use DMM as a torrent indexer
					</h1>
					<p className="mt-2 text-sm text-gray-400">
						DMM answers as a Torznab indexer, so Prowlarr, Sonarr and Radarr can search
						its torrent library like any other tracker.
					</p>
				</header>

				{isSponsor ? null : <SponsorStrip sponsorRef="torznab" />}
				<SetupGuide
					indexerUrl={indexerUrl}
					apiKey={apiKey}
					needsKeySource={isSponsor && !apiKey}
				/>
				<SupportLine forum="dmm-support" />
			</div>
		</div>
	);
}
