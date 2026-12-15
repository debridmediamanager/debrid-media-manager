import {
	ApiKeyField,
	BackToDashboard,
	Card,
	CopyButton,
	Field,
	maskApiKey,
	SponsorStrip,
	SupportLine,
} from '@/components/IndexerSetup';
import { useSponsor } from '@/hooks/useSponsor';
import { RATE_LIMIT_CONFIGS } from '@/services/rateLimit/configs';
import { toasterPosition } from '@/utils/toastOptions';
import {
	Bot,
	Download,
	Eye,
	FileText,
	Library,
	ListChecks,
	Plus,
	Search,
	ShieldCheck,
	Sparkles,
	Trash2,
} from 'lucide-react';
import Head from 'next/head';
import { useEffect, useState } from 'react';
import { Toaster } from 'react-hot-toast';

// The page a browser gets at /mcp. MCP clients POST to the same address and
// reach `/api/mcp` instead: next.config.js rewrites /mcp there for every request
// that does not ask for HTML. Like the indexer guides, everything here is shown
// to everyone; the endpoint checks the key on every request.

const PRODUCTION_ORIGIN = 'https://debridmediamanager.com';
const DOCS_URL = 'https://github.com/debridmediamanager/debrid-media-manager/blob/main/docs/mcp.md';

const EXAMPLES = [
	'Find a cached 4K remux of Dune: Part Two and add it to my Real-Debrid',
	'What did I add to TorBox this week? Remove the duplicates',
	'From this season pack, keep only episodes 1 to 3',
	'Is anything from this list of hashes cached on AllDebrid?',
	'Give me a direct link to the film I just added',
];

type Kind = 'read' | 'change' | 'remove';

const TOOLS: { name: string; icon: typeof Search; what: string; kind: Kind }[] = [
	{
		name: 'search_releases',
		icon: Search,
		what: "Search DMM's index by title or IMDb id, films or shows, by season and episode, ranked cached first",
		kind: 'read',
	},
	{
		name: 'check_availability',
		icon: Eye,
		what: 'Which of up to 100 hashes DMM users have found cached on Real-Debrid, AllDebrid or Debrid-Link',
		kind: 'read',
	},
	{
		name: 'list_library',
		icon: Library,
		what: 'Your library, newest first, a page at a time',
		kind: 'read',
	},
	{
		name: 'get_torrent',
		icon: FileText,
		what: "One torrent's status, files and links",
		kind: 'read',
	},
	{
		name: 'add_torrent',
		icon: Plus,
		what: 'Add a hash or magnet. On Real-Debrid it picks the video files, as the site does',
		kind: 'change',
	},
	{
		name: 'select_files',
		icon: ListChecks,
		what: 'Real-Debrid: keep only the files you name. A finished torrent is never traded for a download',
		kind: 'remove',
	},
	{
		name: 'delete_torrent',
		icon: Trash2,
		what: 'Remove one torrent. There is no bulk delete',
		kind: 'remove',
	},
	{
		name: 'get_download_link',
		icon: Download,
		what: 'A direct link to one file, for your own address',
		kind: 'read',
	},
];

const KIND_BADGE: Record<Kind, { label: string; className: string }> = {
	read: { label: 'reads', className: 'border-gray-500 text-gray-300' },
	change: { label: 'adds', className: 'border-blue-500/60 text-blue-300' },
	remove: { label: 'asks first', className: 'border-amber-500/60 text-amber-300' },
};

const PROVIDERS = [
	{
		header: 'x-rd-key',
		name: 'Real-Debrid',
		where: 'https://real-debrid.com/apitoken',
		whereLabel: 'real-debrid.com/apitoken',
	},
	{
		header: 'x-tb-key',
		name: 'TorBox',
		where: 'https://torbox.app/settings',
		whereLabel: 'torbox.app/settings',
	},
	{
		header: 'x-ad-key',
		name: 'AllDebrid',
		where: 'https://alldebrid.com/apikeys',
		whereLabel: 'alldebrid.com/apikeys',
	},
];

const LIMITS = [
	{ label: `${RATE_LIMIT_CONFIGS.mcp.rateLimit} requests`, per: 'per minute, per address' },
	{
		label: `${RATE_LIMIT_CONFIGS.torznabSearch.rateLimit} searches`,
		per: 'per minute, per key, shared with Torznab',
	},
];

/** The `claude mcp add` line, with the key masked on screen and whole on the clipboard. */
function ClaudeCodeCommand({ url, apiKey }: { url: string; apiKey: string | null }) {
	const [rd, setRd] = useState(true);
	const command = (key: string) =>
		[
			`claude mcp add --transport http dmm ${url}`,
			`  --header "x-api-key: ${key}"`,
			...(rd ? ['  --header "x-rd-key: YOUR_REAL_DEBRID_TOKEN"'] : []),
		].join(' \\\n');
	const shown = command(apiKey ? maskApiKey(apiKey) : 'YOUR_DMM_API_KEY');
	return (
		<div data-testid="claude-command">
			<div className="flex items-start gap-1 rounded bg-gray-900/80 p-3">
				<pre className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre text-cyan-300">
					{shown}
				</pre>
				<CopyButton value={command(apiKey ?? 'YOUR_DMM_API_KEY')} label="command" />
			</div>
			<label className="mt-2 flex items-center gap-2 text-xs text-gray-400">
				<input
					type="checkbox"
					checked={rd}
					onChange={(event) => setRd(event.target.checked)}
					className="accent-cyan-500"
				/>
				Include a Real-Debrid key line (swap it for x-tb-key or x-ad-key, or add both)
			</label>
		</div>
	);
}

export default function McpPage() {
	const { isSponsor, apiKey } = useSponsor();

	// The address depends on where DMM is served from, so a self-hosted copy shows
	// its own. Starts at production so the server render matches the first client one.
	const [origin, setOrigin] = useState(PRODUCTION_ORIGIN);
	useEffect(() => {
		if (typeof window !== 'undefined') setOrigin(window.location.origin);
	}, []);
	const url = `${origin}/mcp`;

	return (
		<div className="flex min-h-screen flex-col items-center bg-gray-900 p-4">
			<Head>
				<title>Debrid Media Manager - MCP server for AI assistants</title>
				<meta
					name="description"
					content="Connect Claude Code or any MCP client to Debrid Media Manager: search releases, check what is cached and manage your Real-Debrid, TorBox or AllDebrid library by asking."
				/>
			</Head>
			<Toaster position={toasterPosition()} />

			<div className="flex w-full max-w-3xl flex-col gap-5 pb-16">
				<BackToDashboard />

				<header className="rounded border-2 border-cyan-500/40 bg-gradient-to-br from-cyan-900/30 via-gray-900 to-purple-900/30 px-5 py-6">
					<div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 px-2 py-0.5 text-xs text-cyan-300">
						<Bot className="h-3.5 w-3.5" />
						MCP server
					</div>
					<h1 className="text-3xl font-bold text-gray-100">
						Run your debrid library by asking
					</h1>
					<p className="mt-2 text-sm text-gray-300">
						Connect Claude Code, or any assistant that speaks the Model Context
						Protocol, to DMM. It can search DMM&apos;s releases, check what is already
						cached, and add, trim or remove torrents on your Real-Debrid, TorBox or
						AllDebrid account.
					</p>
					<div className="mt-4 flex flex-wrap gap-2">
						{EXAMPLES.map((example) => (
							<span
								key={example}
								className="inline-flex items-center gap-1.5 rounded border border-gray-600 bg-gray-800/70 px-2 py-1 text-xs text-gray-200"
							>
								<Sparkles className="h-3 w-3 shrink-0 text-purple-300" />
								{example}
							</span>
						))}
					</div>
				</header>

				{isSponsor ? null : <SponsorStrip sponsorRef="mcp" />}

				<Card title="1. Connect">
					<p className="mb-3 text-gray-300">
						In Claude Code, run this once. Add the debrid keys you want it to use.
					</p>
					<ClaudeCodeCommand url={url} apiKey={apiKey} />
					<p className="mt-4 mb-2 text-gray-300">
						Any other client that speaks Streamable HTTP and lets you set request
						headers takes the same two things:
					</p>
					<div className="rounded bg-gray-900/60 px-3 py-1">
						<Field label="URL" value={url} hint="this DMM instance" />
						<ApiKeyField apiKey={apiKey} sponsorRef="mcp" />
					</div>
				</Card>

				<Card title="2. Your debrid keys">
					<p className="mb-3 text-gray-300">
						Each goes in its own header. Add only the ones you want the assistant to
						use; searching DMM needs none.
					</p>
					<div className="rounded bg-gray-900/60 px-3 py-1">
						{PROVIDERS.map(({ header, name, where, whereLabel }) => (
							<div
								key={header}
								data-testid={`provider-${header}`}
								className="flex flex-col gap-1 border-b border-gray-700/60 py-2.5 last:border-b-0 sm:flex-row sm:items-baseline sm:gap-3"
							>
								<code className="w-28 shrink-0 font-mono text-sm text-cyan-300">
									{header}
								</code>
								<div className="min-w-0 flex-1 text-sm text-gray-200">{name}</div>
								<a
									href={where}
									target="_blank"
									rel="noopener noreferrer"
									className="text-xs text-blue-300 underline hover:text-blue-200 sm:w-48 sm:shrink-0"
								>
									{whereLabel}
								</a>
							</div>
						))}
					</div>
				</Card>

				<Card title="3. What it can do">
					<div className="grid gap-2 sm:grid-cols-2">
						{TOOLS.map(({ name, icon: Icon, what, kind }) => (
							<div
								key={name}
								data-testid={`tool-${name}`}
								className="flex gap-2.5 rounded border border-gray-700 bg-gray-900/50 p-3"
							>
								<Icon className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
								<div className="min-w-0 flex-1">
									<div className="flex items-center justify-between gap-2">
										<code className="truncate font-mono text-xs text-gray-100">
											{name}
										</code>
										<span
											className={`shrink-0 rounded border px-1.5 text-[10px] ${KIND_BADGE[kind].className}`}
										>
											{KIND_BADGE[kind].label}
										</span>
									</div>
									<div className="mt-1 text-xs text-gray-400">{what}</div>
								</div>
							</div>
						))}
					</div>
				</Card>

				<Card title="4. Your keys stay yours">
					<ul className="space-y-2 text-gray-300">
						{[
							'Keys travel only in headers. DMM refuses a request that puts one in the URL, and none is ever a tool argument, so none ends up in the chat.',
							'DMM calls your provider with your key for that one request and does not store it.',
							'Removing or trimming a torrent is marked destructive, so an assistant that honours it asks you first. It removes one torrent at a time.',
							'Every request checks your sponsorship. When it ends, the key stops working.',
						].map((line) => (
							<li key={line} className="flex gap-2">
								<ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-400" />
								<span>{line}</span>
							</li>
						))}
					</ul>
				</Card>

				<Card title="5. Limits">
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
						Everything else is paced the way DMM paces it on the site, per debrid key.
						The protocol details are in the{' '}
						<a
							href={DOCS_URL}
							target="_blank"
							rel="noopener noreferrer"
							className="text-blue-300 underline hover:text-blue-200"
						>
							reference
						</a>
						.
					</p>
				</Card>

				<SupportLine forum="dmm-support" />
			</div>
		</div>
	);
}
