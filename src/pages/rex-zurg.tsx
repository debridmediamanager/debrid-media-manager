import { Logo } from '@/components/Logo';
import { sponsorUrl } from '@/utils/gatekeeper';
import {
	githubLogin,
	plexAddress,
	previewStack,
	projectFiles,
	projectName,
	projectZip,
	providers,
	publicReference,
	rexReference,
	sourceIds,
	stackError,
	zurgReference,
	type Helpers,
	type Source,
	type Stack,
} from '@/utils/rexCompose';
import { initialForm, readSetupHash, setupHash, type ComposeForm } from '@/utils/rexComposeLink';
import {
	ArrowLeft,
	ArrowRight,
	Check,
	ChevronDown,
	Download,
	FileCode2,
	Layers,
	Link2,
	LockKeyhole,
	Server,
} from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { readFile } from 'node:fs/promises';
import { useEffect, useState } from 'react';

export async function getStaticProps() {
	return {
		props: {
			setup: await readFile('scripts/rex-zurg/setup.py', 'utf8'),
			plexSetup: await readFile('scripts/rex-zurg/plex.py', 'utf8'),
			webdavSetup: await readFile('scripts/rex-zurg/webdav.py', 'utf8'),
		},
	};
}

const field =
	'w-full min-w-0 rounded-lg border border-gray-600 bg-gray-950 px-3 py-2 font-mono text-sm text-white outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400';
const panel = 'rounded-xl border border-gray-700 bg-gray-800/50 p-4 sm:p-5';
const link = 'text-cyan-300 underline underline-offset-2 hover:text-white';
const defaultSources: Source[] = ['rd', 'ad', 'tb', 'usenet'];

function Input({
	label,
	value,
	onChange,
	numeric = false,
	placeholder,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	numeric?: boolean;
	placeholder?: string;
}) {
	return (
		<label className="grid min-w-0 gap-1.5 text-sm font-medium">
			{label}
			<input
				className={field}
				inputMode={numeric ? 'numeric' : 'text'}
				placeholder={placeholder}
				value={value}
				onChange={(event) =>
					onChange(numeric ? event.target.value.trim() : event.target.value)
				}
				autoComplete="off"
				spellCheck={false}
			/>
		</label>
	);
}

function Choice<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: Record<T, string>;
	onChange: (value: T) => void;
}) {
	return (
		<label className="grid min-w-0 gap-1.5 text-sm font-medium">
			{label}
			<select
				className={field + ' font-sans'}
				value={value}
				onChange={(event) => onChange(event.target.value as T)}
			>
				{Object.entries<string>(options).map(([id, title]) => (
					<option key={id} value={id}>
						{title}
					</option>
				))}
			</select>
		</label>
	);
}
function Toggle({
	label,
	checked,
	onChange,
}: {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
}) {
	return (
		<label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
			<input
				type="checkbox"
				className="size-4 shrink-0 accent-cyan-400"
				checked={checked}
				onChange={(event) => onChange(event.target.checked)}
			/>
			{label}
		</label>
	);
}

function Preview({
	files,
	selected,
	select,
}: {
	files: Record<string, string>;
	selected: string;
	select: (file: string) => void;
}) {
	const file = Object.hasOwn(files, selected) ? selected : 'compose.yaml';
	return (
		<div className="overflow-hidden rounded-lg border border-gray-700 bg-gray-950">
			<label className="flex items-center gap-2 border-b border-gray-700 bg-gray-800 px-3 text-cyan-200">
				<FileCode2 size={17} aria-hidden />
				<select
					value={file}
					onChange={(event) => select(event.target.value)}
					aria-label="Preview file"
					className="min-w-0 flex-1 appearance-none bg-gray-800 py-3 font-mono text-sm"
				>
					{Object.keys(files).map((name) => (
						<option key={name}>{name}</option>
					))}
				</select>
				<ChevronDown size={16} aria-hidden />
			</label>
			<pre
				tabIndex={0}
				aria-label="File contents"
				className="max-h-80 overflow-auto p-4 font-mono text-xs leading-5 break-all whitespace-pre-wrap text-gray-300 [color-scheme:dark]"
			>
				{files[file].split('\n').map((line, i) => {
					const key =
						file.endsWith('.yaml') || file.endsWith('.yml')
							? line.match(/^\s*[\w-]+:/)?.[0]
							: '';
					return (
						<span key={i}>
							<span className="text-teal-300">{key}</span>
							{line.slice(key?.length)}
							{'\n'}
						</span>
					);
				})}
			</pre>
		</div>
	);
}

function ShareSetup({ hash }: { hash: string }) {
	const [result, setResult] = useState<'copied' | 'manual'>();
	useEffect(() => {
		if (result !== 'copied') return;
		const timer = window.setTimeout(() => setResult(undefined), 2500);
		return () => window.clearTimeout(timer);
	}, [result]);
	const link = () => window.location.origin + window.location.pathname + hash;
	async function copy() {
		try {
			await navigator.clipboard.writeText(link());
			setResult('copied');
		} catch {
			setResult('manual');
		}
	}
	return (
		<div className="flex flex-col items-start gap-1.5 sm:items-end">
			<button
				type="button"
				onClick={copy}
				className="inline-flex items-center gap-2 rounded-lg border border-cyan-600/70 px-3 py-2 text-sm font-medium text-cyan-200 hover:bg-cyan-900/40"
			>
				{result === 'copied' ? (
					<Check size={16} aria-hidden />
				) : (
					<Link2 size={16} aria-hidden />
				)}
				<span aria-live="polite">
					{result === 'copied' ? 'Link copied' : 'Copy setup link'}
				</span>
			</button>
			<p className="text-xs text-gray-400">
				Shares all settings, including hidden fields, LAN IP and hostnames.
			</p>
			{result === 'manual' && (
				<label className="grid w-full gap-1 text-xs text-cyan-200">
					Copy this link manually
					<input
						readOnly
						value={link()}
						onFocus={(e) => e.target.select()}
						className={field}
					/>
				</label>
			)}
		</div>
	);
}

export default function RexZurgPage(helpers: Helpers) {
	const [form, setForm] = useState<ComposeForm | null>(initialForm);
	useEffect(() => {
		const restore = () => setForm(readSetupHash(window.location.hash));
		restore();
		window.addEventListener('hashchange', restore);
		window.addEventListener('popstate', restore);
		return () => {
			window.removeEventListener('hashchange', restore);
			window.removeEventListener('popstate', restore);
		};
	}, []);
	const current = form ?? initialForm;
	const { stack } = current;
	const hash = setupHash(current);
	function update(patch: Partial<ComposeForm>) {
		const next = { ...current, ...patch };
		setForm(next);
		// Keep edits in one history entry and preserve Next's route on Back.
		const as = location.pathname + location.search + setupHash(next);
		const state = history.state;
		history.replaceState(state?.__N ? { ...state, as } : state, '', as);
	}
	const { lan, port, sources, news } = stack;
	const plex = stack.version === '1.x-plex';
	const addon = stack.version === '1.x-rex';
	const legacy = stack.version !== '2.x';
	const name = projectName(stack);
	const ids = sourceIds.filter((id) => sources[id] !== undefined);
	const change = (patch: Partial<Stack>) => update({ stack: { ...stack, ...patch } });
	const editNews = (patch: Partial<Stack['news']>) => change({ news: { ...news, ...patch } });
	function toggle(id: Source) {
		const next = { ...sources };
		if (next[id] !== undefined) delete next[id];
		else next[id] = providers[id].port;
		change({
			sources: next,
			wanted: stack.wanted && next[stack.wanted] !== undefined ? stack.wanted : '',
		});
	}
	const error = stackError(stack);
	const preview = previewStack(stack);
	const files = stackError(preview) ? null : projectFiles(preview, helpers);
	const example = !!error && !!files;
	const needsNewsHost =
		!legacy && sources.usenet !== undefined && preview.news.host !== news.host;
	function download() {
		if (error) return;
		const zip = projectZip(projectFiles(stack, helpers), name);
		const url = URL.createObjectURL(
			new Blob([new Uint8Array(zip)], { type: 'application/zip' })
		);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = name + '.zip';
		anchor.click();
		window.setTimeout(() => URL.revokeObjectURL(url), 30000);
	}
	return (
		<main className="min-h-screen bg-gray-900 px-4 py-6 text-gray-100 sm:py-10">
			<Head>
				<title>
					zurg with rex or Plex Media Server · Docker Compose | Debrid Media Manager
				</title>
			</Head>
			<div className="mx-auto max-w-6xl">
				<Link
					href="/"
					className="inline-flex items-center gap-2 text-sm text-gray-400 hover:text-white"
				>
					<ArrowLeft size={16} aria-hidden />
					<Logo className="h-6 w-6" />
					Back to dashboard
				</Link>
				<header className="mt-7 mb-6">
					<div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-widest text-cyan-300 uppercase">
						<Layers size={16} aria-hidden />
						Docker Compose
					</div>
					<div className="flex flex-wrap items-center justify-between gap-3">
						<h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
							{plex ? 'Set up Plex Media Server + zurg' : 'Set up rex + zurg'}
						</h1>
						<ShareSetup key={hash} hash={hash} />
					</div>
					{!form && (
						<p role="alert" className="mt-3 text-sm text-amber-300">
							This setup link is invalid or unsupported. Showing the default settings.
						</p>
					)}
					<fieldset className="mt-5 grid gap-2 md:grid-cols-3">
						<legend className="sr-only">Choose your server and zurg version</legend>
						{(
							[
								[
									'2.x',
									'zurg 2.x · rex + Plex apps',
									'Sponsor nightly · Multiple sources',
								],
								[
									'1.x-rex',
									'zurg 1.x · rex + Plex apps',
									'Public release · Real-Debrid via addon',
								],
								[
									'1.x-plex',
									'zurg 1.x · Plex Media Server',
									'Public release · Real-Debrid via rclone',
								],
							] as const
						).map(([version, title, subtitle]) => (
							<label
								key={version}
								className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-cyan-400 ${stack.version === version ? 'border-cyan-500 bg-cyan-950/40' : 'border-gray-700 hover:bg-gray-800'}`}
							>
								<input
									type="radio"
									name="version"
									value={version}
									checked={stack.version === version}
									onChange={() => change({ version })}
									className="size-4 accent-cyan-400"
								/>
								<span className="grid gap-1">
									<strong className="text-sm">{title}</strong>
									<span className="text-xs text-gray-300">{subtitle}</span>
								</span>
							</label>
						))}
					</fieldset>
					<p className="mt-3 max-w-3xl text-sm leading-6 text-gray-300">
						{plex ? (
							'Run the official Plex Media Server without rex. zurg mounts your Real-Debrid files as folders that Plex can scan.'
						) : addon ? (
							'The zurg 1.x addon scans Real-Debrid every ten minutes and streams videos to rex. It uses filenames and IMDb IDs when available. Choose 2.x for more providers or Usenet.'
						) : (
							<>
								Run one rex server and one zurg per source on Linux. The zurg 2.x
								image requires{' '}
								<a href={sponsorUrl('rex-zurg')} className={link}>
									sponsor access
								</a>
								.
							</>
						)}
					</p>
				</header>
				<div className="grid items-start gap-5 lg:grid-cols-[1.15fr_1fr]">
					<div className="grid min-w-0 gap-5">
						{plex ? (
							<>
								<section className={panel}>
									<h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
										<Server className="text-cyan-300" size={20} aria-hidden />
										Plex Media Server
									</h2>
									<div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3 sm:grid-cols-[2fr_1fr]">
										<Input
											label="Docker host’s LAN IP"
											value={lan}
											onChange={(lan) => change({ lan: lan.trim() })}
											placeholder="192.168.1.20"
										/>
										<Input
											label="Plex port"
											value={stack.plexPort}
											numeric
											onChange={(plexPort) => change({ plexPort })}
										/>
									</div>
									<p className="mt-3 text-xs leading-5 text-gray-300">
										Creates a new Plex server. Use a free port if you already
										run Plex. On Linux, zurg needs /dev/fuse, SYS_ADMIN and
										shared mount propagation. Plex receives read-only access to
										the media.
									</p>
								</section>
								<section className={panel}>
									<h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
										<Server className="text-cyan-300" size={20} aria-hidden />
										WebDAV server
									</h2>
									<Input
										label="WebDAV port"
										value={stack.webdav.port}
										numeric
										onChange={(port) =>
											change({ webdav: { ...stack.webdav, port } })
										}
									/>
									<div className="mt-3 space-y-2">
										<Toggle
											label="Allow devices on my trusted LAN"
											checked={stack.webdav.share}
											onChange={(share) =>
												change({ webdav: { ...stack.webdav, share } })
											}
										/>
										<p className="text-xs leading-5 text-gray-300">
											{stack.webdav.share
												? 'Setup asks you to create a WebDAV username and password. HTTP is unencrypted. Never forward this port.'
												: 'Only apps on this Linux host can connect.'}
										</p>
									</div>
								</section>
							</>
						) : (
							<>
								<section className={panel}>
									<h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
										<Server className="text-cyan-300" size={20} aria-hidden />
										Server
									</h2>
									<div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3 sm:grid-cols-[2fr_1fr]">
										<Input
											label="rex’s LAN IP"
											value={lan}
											onChange={(lan) => change({ lan: lan.trim() })}
											placeholder="192.168.1.20"
										/>
										<Input
											label="rex port"
											value={port}
											numeric
											onChange={(port) => change({ port })}
										/>
									</div>
									<p className="mt-2 text-xs leading-5 text-gray-400">
										Use the Linux host’s private IPv4 address. Port 32500 leaves
										32400 free for Plex Media Server.
									</p>
									<details
										className="mt-4 border-t border-gray-700 pt-3"
										open={current.serverOpen}
										onToggle={(event) => {
											const open = event.currentTarget.open;
											if (open !== current.serverOpen)
												update({ serverOpen: open });
										}}
									>
										<summary className="cursor-pointer text-sm font-medium text-cyan-200">
											Server name, discovery and remote access
										</summary>
										<div className="mt-3 grid gap-3">
											<Input
												label="Server name in Plex (first start only)"
												value={stack.name}
												onChange={(name) => change({ name })}
												placeholder="Use the host name"
											/>
											<Choice
												label="Plex LAN discovery"
												value={stack.discovery}
												onChange={(discovery) => change({ discovery })}
												options={{
													auto: 'Automatic on port 32400',
													on: 'On',
													off: 'Off',
												}}
											/>
											<Toggle
												label="Use rex-direct for HTTPS after claiming"
												checked={stack.direct}
												onChange={(direct) => change({ direct })}
											/>
											{stack.direct && (
												<>
													<Input
														label="External TCP port (optional)"
														numeric
														value={stack.outsidePort}
														onChange={(outsidePort) =>
															change({ outsidePort })
														}
														placeholder={port}
													/>
													<p className="text-xs leading-5 text-gray-400">
														Use a different port only for IPv4 port
														forwarding. IPv6 requires matching ports.
													</p>
												</>
											)}
											<Input
												label="Certificate hostname (optional)"
												value={stack.tlsHost}
												onChange={(tlsHost) =>
													change({ tlsHost: tlsHost.trim() })
												}
												placeholder="rex.example.com"
											/>
											<p className="text-xs leading-5 text-gray-400">
												For your own hostname, put the certificate and key
												in the tls folder before startup.
											</p>
										</div>
									</details>
								</section>
								{addon ? (
									<section className={panel}>
										<h2 className="mb-4 text-lg font-semibold">
											Real-Debrid via rex-addons
										</h2>
										<div className="grid gap-3 sm:grid-cols-2">
											<Input
												label="zurg WebDAV port"
												numeric
												value={stack.webdav.port}
												onChange={(port) =>
													change({ webdav: { ...stack.webdav, port } })
												}
											/>
											<Input
												label="Addon playback port"
												numeric
												value={stack.addonPort}
												onChange={(addonPort) => change({ addonPort })}
											/>
										</div>
										<p className="mt-3 text-xs leading-5 text-gray-300">
											Both ports stay on this host. The addon creates zurg
											Movies and zurg TV Shows. Use Fix Match in Plex if
											needed.
										</p>
									</section>
								) : (
									<section className={panel}>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<h2 className="text-lg font-semibold">
												Library sources
											</h2>
											<button
												type="button"
												className="rounded-lg border border-cyan-600/70 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-900/40"
												onClick={() =>
													change({
														wanted:
															stack.wanted &&
															defaultSources.includes(stack.wanted)
																? stack.wanted
																: '',
														sources: Object.fromEntries(
															defaultSources.map((id) => [
																id,
																sources[id] ?? providers[id].port,
															])
														),
													})
												}
											>
												Use four-source preset
											</button>
										</div>
										<p className="mt-2 mb-4 text-sm leading-5 text-gray-400">
											The preset selects Real-Debrid, AllDebrid, TorBox and
											Usenet. Each zurg needs a free local port.
										</p>
										<div className="grid gap-2 sm:grid-cols-2">
											{sourceIds.map((id) => {
												const selected = sources[id] !== undefined;
												return (
													<div
														key={id}
														className={`flex min-w-0 items-center gap-1 rounded-lg border pr-2 ${selected ? 'border-cyan-600 bg-cyan-950/40' : 'border-gray-700 bg-gray-900/50 hover:border-gray-500'}`}
													>
														<button
															type="button"
															aria-pressed={selected}
															onClick={() => toggle(id)}
															className="flex min-h-14 min-w-0 flex-1 items-center gap-2 p-2.5 text-left text-sm font-medium"
														>
															<span
																aria-hidden
																className={`grid size-4 shrink-0 place-items-center rounded border ${selected ? 'border-cyan-300 bg-cyan-300 text-gray-950' : 'border-gray-500'}`}
															>
																{selected && (
																	<Check
																		size={14}
																		strokeWidth={3}
																	/>
																)}
															</span>
															{providers[id].label}
														</button>
														{selected && (
															<input
																aria-label={
																	providers[id].label + ' port'
																}
																inputMode="numeric"
																className={
																	field +
																	' max-w-[4.5rem] px-1 text-center'
																}
																value={sources[id]}
																onChange={(event) =>
																	change({
																		sources: {
																			...sources,
																			[id]: event.target.value.trim(),
																		},
																	})
																}
															/>
														)}
													</div>
												);
											})}
										</div>
										{sources.usenet !== undefined && (
											<fieldset className="mt-5 grid grid-cols-2 gap-3 border-t border-gray-700 pt-3">
												<legend className="pr-3 text-sm font-semibold">
													Usenet server
												</legend>
												<div className="col-span-2">
													<Input
														label="NNTP hostname"
														value={news.host}
														onChange={(host) => editNews({ host })}
														placeholder="news.example.com"
													/>
													<p className="mt-1.5 text-xs leading-5 text-gray-400">
														Use the server name from your Usenet
														provider. If you don’t use Usenet, deselect
														it above.
													</p>
												</div>
												<Input
													label="NNTP port"
													numeric
													value={news.port}
													onChange={(port) => editNews({ port })}
												/>
												<Input
													label="Connections"
													numeric
													value={news.connections}
													onChange={(connections) =>
														editNews({ connections })
													}
												/>
												<label className="col-span-2 flex items-center gap-2 text-sm">
													<input
														className="size-4 accent-cyan-400"
														type="checkbox"
														checked={news.tls}
														onChange={(event) =>
															editNews({
																tls: event.target.checked,
																port: event.target.checked
																	? '563'
																	: '119',
															})
														}
													/>
													Use TLS for NNTP
												</label>
											</fieldset>
										)}
									</section>
								)}
							</>
						)}
						<details
							className={panel}
							open={current.libraryOpen}
							onToggle={(event) => {
								const open = event.currentTarget.open;
								if (open !== current.libraryOpen) update({ libraryOpen: open });
							}}
						>
							<summary className="cursor-pointer text-sm font-medium text-cyan-200">
								{plex
									? 'Library and repair settings'
									: 'Playback, libraries and sync'}
							</summary>
							<div className="mt-4 grid gap-3">
								{!plex && (
									<>
										<Choice
											label="Transcoding"
											value={stack.transcode}
											onChange={(transcode) => change({ transcode })}
											options={{
												cpu: 'Software (CPU)',
												gpu: 'Intel or AMD GPU (/dev/dri)',
												off: 'Off · Direct play only',
											}}
										/>
										{stack.transcode === 'gpu' && (
											<p className="text-xs text-gray-300">
												The host must have /dev/dri.
											</p>
										)}
									</>
								)}
								{!legacy && (
									<>
										<Toggle
											label="Separate movie and TV libraries by source"
											checked={stack.split}
											onChange={(split) => change({ split })}
										/>
										{stack.split && (
											<p className="text-xs text-gray-300">
												rex adds a pair of libraries per source. The
												original Movies and TV Shows stay in Plex.
											</p>
										)}
										<label className="grid min-w-0 gap-1.5 text-sm font-medium">
											Fetch titles from DMM Wanted
											<select
												className={field + ' font-sans'}
												value={stack.wanted}
												onChange={(event) =>
													change({
														wanted: event.target
															.value as Stack['wanted'],
													})
												}
											>
												<option value="">Off</option>
												{ids.map((id) => (
													<option key={id} value={id}>
														{providers[id].label}
													</option>
												))}
											</select>
										</label>
										{stack.wanted && (
											<p className="text-xs text-gray-300">
												Only {providers[stack.wanted].label} will fetch
												titles automatically. Enter the required DMM API key
												during setup.
											</p>
										)}
										<Choice
											label="Memory for file details"
											value={stack.detail}
											onChange={(detail) => change({ detail })}
											options={{
												resident: 'Keep in memory',
												auto: 'Release under memory pressure',
												lazy: 'Release when idle',
											}}
										/>
										<Choice
											label="Parallel media scans per source"
											value={stack.workers}
											onChange={(workers) => change({ workers })}
											options={{
												'1': '1 · Lowest load',
												'2': '2',
												'4': '4',
												'8': '8 · Highest load',
											}}
										/>
									</>
								)}
								<Choice
									label="Check for library changes"
									value={stack.refresh}
									onChange={(refresh) => change({ refresh })}
									options={{
										'15': 'Every 15 seconds',
										'30': 'Every 30 seconds',
										'60': 'Every minute',
										'300': 'Every 5 minutes',
									}}
								/>
								<Toggle
									label="Show only the largest file in each movie release"
									checked={stack.largest}
									onChange={(largest) => change({ largest })}
								/>
								{(legacy ||
									ids.some((id) => id !== 'usenet' && id !== 'tbnzb')) && (
									<div>
										<Toggle
											label="Repair broken torrents automatically"
											checked={legacy ? stack.webdav.repair : stack.repair}
											onChange={(repair) =>
												change(
													legacy
														? { webdav: { ...stack.webdav, repair } }
														: { repair }
												)
											}
										/>
										<p className="text-xs text-gray-300">
											Only one zurg should repair torrents on each account.
										</p>
									</div>
								)}
								<p className="text-xs leading-5 text-gray-400">
									More settings are available in the{' '}
									<a
										href={legacy ? publicReference : zurgReference}
										className={link}
									>
										zurg documentation
									</a>
									{!plex && (
										<>
											{' '}
											and the{' '}
											<a href={rexReference} className={link}>
												rex setup guide
											</a>
										</>
									)}
									.
								</p>
							</div>
						</details>
					</div>
					<aside className={panel + ' grid min-w-0 gap-4 lg:sticky lg:top-5'}>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h2 className="text-lg font-semibold">Your project</h2>
							<span className="flex items-center gap-2 text-sm text-gray-300">
								{plex ? (
									'zurg → rclone → Plex'
								) : addon ? (
									'zurg → addon → rex → Plex'
								) : (
									<>
										{ids.length} zurg <ArrowRight size={14} aria-hidden /> rex{' '}
										<ArrowRight size={14} aria-hidden /> Plex apps
									</>
								)}
							</span>
						</div>
						{files && (
							<Preview
								files={files}
								selected={current.file}
								select={(file) => update({ file })}
							/>
						)}
						<p className="flex items-start gap-2 text-sm leading-5 text-gray-300">
							<LockKeyhole
								className="mt-0.5 shrink-0 text-cyan-300"
								size={16}
								aria-hidden
							/>
							Check the hostnames before setup. Enter credentials only on your server.
						</p>
						<div>
							<button
								type="button"
								disabled={!!error}
								onClick={download}
								className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-300 px-4 py-3 font-semibold text-gray-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-300"
							>
								<Download size={18} aria-hidden />
								Download {name}.zip
							</button>
							<p
								role="status"
								className={`mt-2 text-center text-xs leading-5 ${error && !example ? 'text-amber-300' : 'text-gray-400'}`}
							>
								{example && 'Example preview. '}
								{example && needsNewsHost && preview.lan !== lan
									? 'Enter your LAN IP and your Usenet provider’s NNTP hostname.'
									: error || 'Linux · Docker Compose v2 · Python 3.8+'}
							</p>
						</div>
					</aside>
				</div>
				<section className={panel + ' mt-5'}>
					<h2 className="text-lg font-semibold">Start the stack</h2>
					{plex ? (
						<ol className="mt-3 grid gap-5 text-sm leading-6 text-gray-300 md:grid-cols-3">
							<li>
								<h3 className="font-semibold text-white">1. Start zurg</h3>Extract
								the ZIP into a private folder on Linux. In plex-zurg, run these
								commands and enter your{' '}
								<a className={link} href="https://real-debrid.com/apitoken">
									Real-Debrid API token
								</a>{' '}
								when prompted.
								<code className="mt-2 block rounded bg-gray-950 p-3 text-cyan-200">
									docker compose pull
									<br />
									python3 setup.py
								</code>
							</li>
							<li>
								<h3 className="font-semibold text-white">2. Claim Plex</h3>Once the
								mount is ready, get a fresh{' '}
								<a
									className={link}
									href="https://www.plex.tv/claim"
									target="_blank"
									rel="noopener noreferrer"
								>
									Plex claim code
								</a>{' '}
								and paste it into the terminal.{' '}
								{error ? (
									'Complete the server settings to see your Plex Web address.'
								) : (
									<>
										Open Plex Web at{' '}
										<code className="block break-all text-cyan-200">
											{plexAddress(stack)}/web
										</code>
									</>
								)}
							</li>
							<li>
								<h3 className="font-semibold text-white">3. Add libraries</h3>Add
								Movies and TV Shows using these folders in Plex. Enable periodic
								scans and leave automatic trash emptying off.
								<code className="mt-2 block rounded bg-gray-950 p-3 break-all text-cyan-200">
									/media/zurg/movies
									<br />
									/media/zurg/shows
								</code>
							</li>
						</ol>
					) : (
						<ol className="mt-3 grid gap-5 text-sm leading-6 text-gray-300 md:grid-cols-3">
							{addon ? (
								<li>
									<h3 className="font-semibold text-white">
										1. Prepare Real-Debrid
									</h3>
									Extract the ZIP into a private folder on Linux. Open rex-zurg
									and get your{' '}
									<a
										className={link}
										href="https://real-debrid.com/apitoken"
										target="_blank"
										rel="noopener noreferrer"
									>
										Real-Debrid API token
									</a>
									. All three images are public.
								</li>
							) : (
								<li>
									<h3 className="font-semibold text-white">
										1. Unlock the images
									</h3>
									Extract the ZIP into a private folder on Linux. In rex-zurg, use
									the GitHub username of the account with zurg sponsor access. At
									the password prompt, paste a classic GitHub personal access
									token from that account with read:packages and repo access.
									<code className="mt-2 block rounded bg-gray-950 p-3 break-all text-cyan-200">
										{githubLogin}
									</code>
								</li>
							)}
							<li>
								<h3 className="font-semibold text-white">2. Configure and start</h3>
								{addon
									? 'Enter the token at the API TOKEN prompt. Keep Real-Debrid on one public IP. The first media scan may take time.'
									: 'Follow the prompts for each account. Keep Real-Debrid and NNTP accounts on one public IP. Dashboards stay on the host’s loopback address.'}
								<code className="mt-2 block rounded bg-gray-950 p-3 text-cyan-200">
									python3 setup.py
									<br />
									docker compose up -d
								</code>
							</li>
							<li>
								<h3 className="font-semibold text-white">3. Connect Plex</h3>Get a{' '}
								<a
									className={link}
									href="https://www.plex.tv/claim"
									target="_blank"
									rel="noopener noreferrer"
								>
									claim code
								</a>{' '}
								with a fresh Plex account. Claim rex, check the sources and{' '}
								<a
									className={link}
									href="https://notes.debridmediamanager.com/rex/with-zurg/"
								>
									share the libraries
								</a>{' '}
								with your usual account.
								<code className="mt-2 block rounded bg-gray-950 p-3 text-cyan-200">
									python3 setup.py claim
									<br />
									python3 setup.py check
								</code>
							</li>
						</ol>
					)}
				</section>
			</div>
		</main>
	);
}

RexZurgPage.disableLibraryProvider = true;
