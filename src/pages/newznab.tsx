import {
	ApiKeyField,
	BackToDashboard,
	Card,
	Field,
	GetKeySteps,
	SponsorStrip,
	SupportLine,
} from '@/components/IndexerSetup';
import { sponsorHeaders, useSponsor } from '@/hooks/useSponsor';
import { MAX_LIMIT } from '@/services/newznab/xml';
import { RATE_LIMIT_CONFIGS } from '@/services/rateLimit/configs';
import { toasterPosition } from '@/utils/toastOptions';
import { KeyRound, ShieldCheck } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Toaster } from 'react-hot-toast';

// Setup guide for pointing Prowlarr / Sonarr / Radarr at DMM's Newznab endpoint.
//
// The setup is shown to everyone. The real gate is `/api/newznab/api` itself,
// which verifies the DMM API key server-side on every request, so withholding
// the URL and the category list only hid the feature from the people who might
// have sponsored for it. The sponsor check below decides whether to add the
// pitch above the guide, and nothing else.
//
// It is COSMETIC in any case: it reads the unverified sponsor token out of
// localStorage, which anyone can flip by hand. That reveals nothing, because
// the API key comes from `dmm:apiKey`, which is only written once a real key
// has been accepted in Settings, and an unlinked browser has none to show.

const PRODUCTION_ORIGIN = 'https://debridmediamanager.com';

/** The path segment *arr appends to the indexer URL. */
const API_PATH = '/api';

/**
 * Per-key limits enforced by the endpoint, stated here so nobody has to find
 * them by tripping them.
 *
 * Read from the configs the endpoint actually enforces rather than written out:
 * the budgets are tuned against measured load and the numbers on this page had
 * already drifted a full revision behind them once.
 */
const LIMITS = [
	{ label: `${RATE_LIMIT_CONFIGS.newznabSearch.rateLimit} searches`, per: 'per minute' },
	{ label: `${RATE_LIMIT_CONFIGS.newznabGrab.rateLimit} grabs`, per: 'per minute' },
	// Only grabs that delivered an NZB count against the day; see configs.ts.
	{
		label: `${RATE_LIMIT_CONFIGS.newznabGrabDay.rateLimit} grabs`,
		per: 'per day, failed grabs not counted',
	},
];

const CATEGORIES = [
	{ id: '2000', name: 'Movies' },
	{ id: '2040', name: 'Movies / HD' },
	{ id: '2045', name: 'Movies / UHD' },
	{ id: '5000', name: 'TV' },
	{ id: '5030', name: 'TV / SD' },
	{ id: '5040', name: 'TV / HD' },
	{ id: '5045', name: 'TV / UHD' },
	{ id: '5070', name: 'TV / Anime' },
];

const SEARCH_MODES = [
	{
		mode: 'search',
		what: 'Free-text search',
		detail: 'q= anything. What Prowlarr uses for a manual search.',
	},
	{
		mode: 'tvsearch',
		what: 'TV by series id',
		detail: 'tvdbid= with optional season= and ep=. Sonarr sends this.',
	},
	{
		mode: 'movie',
		what: 'Movies by IMDb id',
		detail: 'imdbid= as bare digits, no tt prefix. Radarr sends this.',
	},
];

interface GrabUsage {
	used: number;
	limit: number;
	freesAt: number | null;
}

/**
 * How much of the day's grab budget this sponsorship has spent, from the counter
 * the endpoint enforces. The window rolls, so a full budget says when the next
 * grab frees up rather than pointing at midnight.
 *
 * Says nothing when the count cannot be read: it is a convenience on a setup
 * guide, and an error box there would only suggest the indexer is broken.
 */
function GrabCounter() {
	const [data, setUsage] = useState<{
		grabs: GrabUsage;
		burst?: GrabUsage;
		failed?: GrabUsage;
	} | null>(null);

	useEffect(() => {
		let cancelled = false;
		fetch('/api/newznab/usage', { headers: sponsorHeaders() })
			.then((res) => (res.ok ? res.json() : null))
			.then((data) => {
				if (!cancelled && data?.grabs) setUsage(data);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, []);

	if (!data) return null;
	const { grabs: usage, burst, failed } = data;
	const dailyFull = usage.used >= usage.limit;
	const burstFull = burst && burst.used >= burst.limit;
	const failedFull = failed && failed.used >= failed.limit;
	const blocked = dailyFull || burstFull || failedFull;
	const retry =
		(dailyFull && !usage.freesAt) ||
		(burstFull && !burst?.freesAt) ||
		(failedFull && !failed?.freesAt)
			? null
			: Math.max(
					dailyFull ? (usage.freesAt ?? 0) : 0,
					burstFull ? (burst?.freesAt ?? 0) : 0,
					failedFull ? (failed?.freesAt ?? 0) : 0
				);

	// A budget that counts refused grabs can read over its limit; the overflow
	// is retries, not downloads, so it is not shown as such.
	const used = Math.min(usage.used, usage.limit);
	return (
		<p data-testid="grab-counter" className="mt-3 text-sm text-gray-200">
			<strong>
				{used} of {usage.limit}
			</strong>{' '}
			grabs used in the last 24 hours.{' '}
			{burst && (
				<>
					<strong>
						{Math.min(burst.used, burst.limit)} of {burst.limit}
					</strong>{' '}
					in the last minute.{' '}
				</>
			)}
			{failed && failed.used > 0 && (
				<>
					<strong>
						{Math.min(failed.used, failed.limit)} of {failed.limit}
					</strong>{' '}
					failed grabs that reached an indexer.{' '}
				</>
			)}
			{blocked && (
				<span className="block text-amber-200">
					{failedFull
						? 'DMM failed-grab limit reached.'
						: dailyFull && burstFull
							? 'Both DMM limits reached.'
							: dailyFull
								? 'DMM daily limit reached.'
								: 'DMM minute limit reached.'}{' '}
					{retry ? (
						<>
							The next one frees up at{' '}
							<time dateTime={new Date(retry).toISOString()}>
								{new Date(retry).toLocaleString(undefined, {
									weekday: 'short',
									hour: '2-digit',
									minute: '2-digit',
									second: '2-digit',
								})}
							</time>{' '}
							if no more requests arrive.
						</>
					) : (
						'Retry time unknown.'
					)}
				</span>
			)}
			<span className="block text-gray-400">
				Stored NZBs still count against DMM limits. They skip the upstream download. Failed
				grabs do not count against the daily limit, and asking again for a release that just
				failed gets the same answer for a few minutes without trying again. Upstream limits
				are separate and their remaining quota is unknown.
			</span>
		</p>
	);
}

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
	isSponsor,
}: {
	indexerUrl: string;
	apiKey: string | null;
	needsKeySource: boolean;
	isSponsor: boolean;
}) {
	return (
		<>
			<Card title="1. Paste this into Prowlarr / Sonarr / Radarr">
				<p className="mb-3 text-gray-300">
					Prowlarr: Settings → Indexers → <strong>+</strong> → <strong>Newznab</strong>{' '}
					(the generic one). Sonarr and Radarr take the same three values under Settings →
					Indexers → <strong>+</strong> → <strong>Newznab</strong> if you would rather
					skip Prowlarr.
				</p>
				<div className="rounded bg-gray-900/60 px-3 py-1">
					<Field label="URL" value={indexerUrl} hint="this DMM instance" />
					<Field label="API Path" value={API_PATH} hint="appended to the URL above" />
					<ApiKeyField apiKey={apiKey} sponsorRef="newznab" />
				</div>
				{/* A visitor has no key yet: the strip above already says where one comes from */}
				{apiKey || needsKeySource ? (
					<div className="mt-3 flex gap-2 rounded border-2 border-yellow-500/30 p-3 text-xs text-gray-300">
						<KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-yellow-400" />
						<span>
							The same 64-character DMM API key works for the torrent indexer too.{' '}
							{needsKeySource ? <GetKeySteps sponsorRef="newznab" /> : null}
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
				<p className="mt-3 text-xs text-gray-400">
					An id search that comes back empty is not proof the release is missing — fall
					back to a free-text query before blaming the indexer.
				</p>
			</Card>

			<Card title="3. Categories it advertises">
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
					Anything outside these is not served, so leave the rest unticked in Prowlarr —
					mapping a category DMM does not advertise just produces empty searches.
				</p>
			</Card>

			<Card title="4. Limits, per key">
				<div className="grid gap-3 sm:grid-cols-3">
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
				{isSponsor ? <GrabCounter /> : null}
				<p className="mt-3 text-xs text-gray-400">
					They are counted against your DMM API key, not your IP, so several *arr
					instances behind one key share the same budget. A search storm is the usual way
					to hit them: cap Prowlarr&apos;s RSS sync interval rather than letting a full
					library search run unthrottled.
				</p>
			</Card>

			<Card title="5. Where the grabs go">
				<p className="text-gray-300">
					Prowlarr only finds releases; something has to fetch them. Pair this with DMM as
					a{' '}
					<Link href="/sabnzbd" className="underline decoration-dotted">
						SABnzbd download client
					</Link>
					, and a grab is pulled off Usenet, rebuilt as a torrent and added to your own
					Real-Debrid account.
				</p>
				<div className="mt-3 flex gap-2 rounded border-2 border-green-500/30 p-3 text-xs text-gray-300">
					<ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-400" />
					<span>
						NZBs are cleaned server-side before they leave DMM: no indexer identity and
						no per-download watermark reaches the client.
					</span>
				</div>
			</Card>

			<Card title="6. Using it from AIOStreams">
				<p className="mb-3 text-gray-300">
					Addons → Marketplace → <strong>Newznab</strong>. Set{' '}
					<strong>Newznab URL</strong> to <strong>Custom</strong> and paste the line
					below; <strong>API Key</strong> takes the same DMM API key as above.
				</p>
				<div className="rounded bg-gray-900/60 px-3 py-1">
					<Field
						label="Newznab URL"
						value={`${indexerUrl}${API_PATH}`}
						hint="URL and API path in one"
					/>
				</div>
				<p className="mt-3 text-xs text-gray-400">
					AIOStreams asks for one page of {MAX_LIMIT} results and stops there. Switch to
					Advanced mode and turn on <strong>Paginate Results</strong> in the addon to get
					the rest: it then fetches up to five pages on a default AIOStreams instance, and
					each page counts as one of the searches per minute above.
				</p>
			</Card>
		</>
	);
}

export default function NewznabSetupPage() {
	const { isSponsor, apiKey } = useSponsor();

	// Rendered on the client: the host depends on where DMM is served from, so a
	// self-hosted or localhost instance gets its own URL rather than the public
	// one. Starts at production so the server-rendered markup matches the first
	// client render.
	const [origin, setOrigin] = useState(PRODUCTION_ORIGIN);
	useEffect(() => {
		if (typeof window !== 'undefined') setOrigin(window.location.origin);
	}, []);

	const indexerUrl = `${origin}/api/newznab`;

	return (
		<div className="flex min-h-screen flex-col items-center bg-gray-900 p-4">
			<Head>
				<title>Debrid Media Manager - Usenet indexer setup</title>
				<meta name="robots" content="noindex, nofollow" />
			</Head>
			<Toaster position={toasterPosition()} />

			<div className="flex w-full max-w-3xl flex-col gap-5 pb-16">
				<BackToDashboard />
				<header>
					<h1 className="flex items-center gap-2 text-2xl font-bold text-gray-100">
						Use DMM as a Usenet indexer
					</h1>
					<p className="mt-2 text-sm text-gray-400">
						DMM answers as a Newznab indexer, so Prowlarr, Sonarr and Radarr can search
						it like any other and grab what they find.
					</p>
				</header>

				{isSponsor ? null : <SponsorStrip sponsorRef="newznab" />}
				<SetupGuide
					indexerUrl={indexerUrl}
					apiKey={apiKey}
					needsKeySource={isSponsor && !apiKey}
					isSponsor={isSponsor}
				/>
				<SupportLine forum="dmm-support" />
			</div>
		</div>
	);
}
