import { Logo } from '@/components/Logo';
import { sponsorUrl } from '@/utils/gatekeeper';
import {
	initialStack,
	projectFiles,
	projectZip,
	providers,
	sourceIds,
	stackError,
	type Source,
	type Stack,
} from '@/utils/rexCompose';
import {
	ArrowLeft,
	ArrowRight,
	Check,
	ChevronDown,
	Download,
	FileCode2,
	Layers,
	LockKeyhole,
	Server,
} from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { readFile } from 'node:fs/promises';
import { useState } from 'react';

export async function getStaticProps() {
	return { props: { setup: await readFile('scripts/rex-zurg/setup.py', 'utf8') } };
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
				onChange={(event) => onChange(event.target.value.trim())}
				autoComplete="off"
				spellCheck={false}
			/>
		</label>
	);
}

function Preview({ files }: { files: Record<string, string> }) {
	const [selected, select] = useState('compose.yaml');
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

export default function RexZurgPage({ setup }: { setup: string }) {
	const [stack, setStack] = useState(initialStack);
	const { lan, port, sources, news } = stack;
	const ids = sourceIds.filter((id) => sources[id] !== undefined);
	const change = (patch: Partial<Stack>) => setStack({ ...stack, ...patch });
	const editNews = (patch: Partial<Stack['news']>) => change({ news: { ...news, ...patch } });
	function toggle(id: Source) {
		const next = { ...sources };
		if (next[id] !== undefined) delete next[id];
		else next[id] = providers[id].port;
		change({ sources: next });
	}
	const error = stackError(stack);
	const example = !lan;
	const preview = { ...stack, lan: lan || '192.168.1.20' };
	const files = stackError(preview) ? null : projectFiles(preview, setup);
	function download() {
		if (error || !files) return;
		const zip = projectZip(files);
		const url = URL.createObjectURL(
			new Blob([new Uint8Array(zip)], { type: 'application/zip' })
		);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = 'rex-zurg.zip';
		anchor.click();
		window.setTimeout(() => URL.revokeObjectURL(url), 30000);
	}
	return (
		<main className="min-h-screen bg-gray-900 px-4 py-6 text-gray-100 sm:py-10">
			<Head>
				<title>rex + zurg · Docker Compose | Debrid Media Manager</title>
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
					<h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
						Set up rex + zurg
					</h1>
					<p className="mt-2 max-w-3xl text-sm leading-6 text-gray-300 sm:text-base">
						Run one rex server for your Plex apps and a separate zurg for each library
						on the same Linux host. The zurg image requires{' '}
						<a href={sponsorUrl('rex-zurg')} className={link}>
							sponsor access
						</a>
						.
					</p>
				</header>
				<div className="grid items-start gap-5 lg:grid-cols-[1.15fr_1fr]">
					<div className="grid min-w-0 gap-5">
						<section className={panel}>
							<h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
								<Server className="text-cyan-300" size={20} aria-hidden />
								Server
							</h2>
							<div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3 sm:grid-cols-[2fr_1fr]">
								<Input
									label="rex’s LAN IP"
									value={lan}
									onChange={(lan) => change({ lan })}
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
								Use the Linux host’s private IPv4 address. Port 32500 leaves 32400
								free for Plex Media Server.
							</p>
							<details className="mt-4 border-t border-gray-700 pt-3">
								<summary className="cursor-pointer text-sm font-medium text-cyan-200">
									Custom HTTPS and hardware transcoding
								</summary>
								<div className="mt-3 space-y-3">
									<Input
										label="Certificate hostname (optional)"
										value={stack.tlsHost}
										onChange={(tlsHost) => change({ tlsHost })}
										placeholder="rex.example.com"
									/>
									<p className="text-xs leading-5 text-gray-400">
										rex-direct starts automatically after claiming. For your own
										hostname, supply the certificate and key in the tls folder
										before startup.
									</p>
									<label className="flex cursor-pointer items-center gap-2 text-sm">
										<input
											type="checkbox"
											checked={stack.gpu}
											onChange={(event) =>
												change({ gpu: event.target.checked })
											}
											className="size-4 accent-cyan-400"
										/>
										Pass an Intel or AMD GPU through /dev/dri
									</label>
								</div>
							</details>
						</section>
						<section className={panel}>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<h2 className="text-lg font-semibold">Library sources</h2>
								<button
									type="button"
									className="rounded-lg border border-cyan-600/70 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-900/40"
									onClick={() =>
										change({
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
								The preset selects Real-Debrid, AllDebrid, TorBox and Usenet. Each
								zurg needs a free local port.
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
														<Check size={14} strokeWidth={3} />
													)}
												</span>
												{providers[id].label}
											</button>
											{selected && (
												<input
													aria-label={providers[id].label + ' port'}
													inputMode="numeric"
													className={
														field + ' max-w-[4.5rem] px-1 text-center'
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
										onChange={(connections) => editNews({ connections })}
									/>
									<label className="col-span-2 flex items-center gap-2 text-sm">
										<input
											className="size-4 accent-cyan-400"
											type="checkbox"
											checked={news.tls}
											onChange={(event) =>
												editNews({
													tls: event.target.checked,
													port: event.target.checked ? '563' : '119',
												})
											}
										/>
										Use TLS for NNTP
									</label>
								</fieldset>
							)}
						</section>
					</div>
					<aside className={panel + ' grid min-w-0 gap-4 lg:sticky lg:top-5'}>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h2 className="text-lg font-semibold">Your project</h2>
							<span className="flex items-center gap-2 text-sm text-gray-300">
								{ids.length} zurg <ArrowRight size={14} aria-hidden /> rex{' '}
								<ArrowRight size={14} aria-hidden /> Plex apps
							</span>
						</div>
						{files && <Preview files={files} />}
						<p className="flex items-start gap-2 text-sm leading-5 text-gray-300">
							<LockKeyhole
								className="mt-0.5 shrink-0 text-cyan-300"
								size={16}
								aria-hidden
							/>
							Enter credentials on the server. The ZIP contains templates and a Python
							helper that creates the private configs.
						</p>
						<div>
							<button
								type="button"
								disabled={!!error}
								onClick={download}
								className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-300 px-4 py-3 font-semibold text-gray-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-300"
							>
								<Download size={18} aria-hidden />
								Download rex-zurg.zip
							</button>
							<p
								role="status"
								className={`mt-2 text-center text-xs leading-5 ${error && !example ? 'text-amber-300' : 'text-gray-400'}`}
							>
								{example && files && 'Example preview. '}
								{error || 'Linux · Docker Compose v2 · Python 3.8+'}
							</p>
						</div>
					</aside>
				</div>
				<section className={panel + ' mt-5'}>
					<h2 className="text-lg font-semibold">Start the stack</h2>
					<ol className="mt-3 grid gap-5 text-sm leading-6 text-gray-300 md:grid-cols-3">
						<li>
							<h3 className="font-semibold text-white">1. Unlock the images</h3>
							Extract the ZIP into a new private folder on Linux. Inside rex-zurg,
							sign in with GitHub and a classic token with read:packages and repo
							access.
							<code className="mt-2 block rounded bg-gray-950 p-3 break-words text-cyan-200">
								docker login ghcr.io -u YOUR_USERNAME
							</code>
						</li>
						<li>
							<h3 className="font-semibold text-white">2. Configure and start</h3>
							Follow the prompts for each account. Keep Real-Debrid and NNTP accounts
							on one public IP. Dashboards stay on the host’s loopback address.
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
				</section>
			</div>
		</main>
	);
}

RexZurgPage.disableLibraryProvider = true;
