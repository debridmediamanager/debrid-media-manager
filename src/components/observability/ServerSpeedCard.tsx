import { Gauge } from 'lucide-react';

import type { ServerSpeedSummary } from '@/lib/observability/serverSpeedCheck';
import {
	isCountryServer,
	type ServerSpeed,
	type SpeedVerdict,
} from '@/lib/observability/serverSpeedVerdict';

const CHIP: Record<SpeedVerdict, string> = {
	fast: 'bg-emerald-500/20 text-emerald-400',
	some: 'bg-amber-500/20 text-amber-400',
	slow: 'bg-orange-500/20 text-orange-400',
	down: 'bg-rose-500/20 text-rose-400',
};

const GROUPS: Array<{ verdict: SpeedVerdict; label: string; color: string }> = [
	{ verdict: 'down', label: 'Not answering', color: 'text-rose-400' },
	{ verdict: 'slow', label: 'Slow', color: 'text-orange-400' },
	{ verdict: 'some', label: 'Slow for some files', color: 'text-amber-400' },
	{ verdict: 'fast', label: 'Fast', color: 'text-emerald-400' },
];

function detail(server: ServerSpeed): string {
	const parts = [`Server ${server.server.toUpperCase()}`];
	if (server.slowFiles > 0) parts.push(`slow for ${server.slowFiles} of ${server.files} files`);
	if (server.failedFiles > 0) {
		parts.push(`no answer for ${server.failedFiles} of ${server.files} files`);
	}
	return parts.join(', ');
}

/** The median hides a few slow files, so a server with some shows how many instead. */
function figure(server: ServerSpeed): string {
	if (server.verdict === 'down') return '';
	if (server.verdict === 'some' && server.slowFiles + server.failedFiles > 0) {
		return `${server.slowFiles + server.failedFiles} of ${server.files} files`;
	}
	return server.mbps === null ? '' : `${server.mbps} Mbit/s`;
}

const shortName = (host: string) => host.replace(/(-4)?\.download\.real-debrid\.com$/, '');

/** One kind of server, grouped by verdict. */
function ServerGroup({
	title,
	word,
	servers,
}: {
	title: string;
	word: string;
	servers: ServerSpeed[];
}) {
	if (servers.length === 0) return null;
	const good = servers.filter((s) => s.verdict === 'fast').length;
	return (
		<section>
			<h4 className="text-sm text-slate-300">{title}</h4>
			<div className="mt-1 flex items-baseline gap-2">
				<span
					className={`text-3xl font-bold ${good === servers.length ? 'text-emerald-400' : 'text-amber-400'}`}
				>
					{good}/{servers.length}
				</span>
				<span className="text-sm text-slate-400">{word}</span>
			</div>
			{GROUPS.map(({ verdict, label, color }) => {
				const group = servers.filter((s) => s.verdict === verdict);
				if (group.length === 0) return null;
				return (
					<div key={verdict} className="mt-3 sibling-space-y-1.5">
						<div className={`text-xs font-medium ${color}`}>
							{verdict === 'fast' ? word[0].toUpperCase() + word.slice(1) : label} (
							{group.length})
						</div>
						<div className="flex flex-wrap gap-1">
							{group.map((s) => (
								<span
									key={s.server}
									title={detail(s)}
									className={`rounded px-1.5 py-0.5 text-xs ${CHIP[verdict]}`}
								>
									{s.server.toUpperCase()}
									<span className="ml-1 opacity-80">{figure(s)}</span>
								</span>
							))}
						</div>
					</div>
				);
			})}
		</section>
	);
}

/** Which download servers answer and how fast each one is. */
export function ServerSpeedCard({
	speed,
	answering,
}: {
	speed: ServerSpeedSummary | null;
	/** Null when the 5-minute check has stopped, and nothing is known about now. */
	answering: { failedServers: string[] } | null;
}) {
	const tested = new Set(speed?.servers.map((s) => s.server));
	// Without a speed result a server that fails would be named nowhere.
	const failed = (answering?.failedServers ?? [])
		.map(shortName)
		.filter((server) => !tested.has(server));
	return (
		<div
			data-testid="server-speed-card"
			className="rounded-lg border border-gray-700 bg-gray-800/50 p-4"
		>
			<h3 className="flex items-center gap-2 text-sm font-medium text-slate-300">
				<Gauge className="h-4 w-4" />
				Download Servers
			</h3>
			{speed ? (
				<div className="mt-4 grid gap-6 lg:grid-cols-2">
					<ServerGroup
						title="Main servers"
						word="fast"
						servers={speed.servers.filter((s) => !isCountryServer(s.server))}
					/>
					<ServerGroup
						title="Country servers"
						word="normal for their distance"
						servers={speed.servers.filter((s) => isCountryServer(s.server))}
					/>
				</div>
			) : (
				<p className="mt-4 text-sm text-slate-400">No recent speed test</p>
			)}
			{failed.length > 0 && (
				<div className="mt-3 sibling-space-y-1.5">
					<div className="text-xs font-medium text-rose-400">
						Servers not answering ({failed.length})
					</div>
					<div className="flex flex-wrap gap-1">
						{failed.map((server) => (
							<span
								key={server}
								className={`rounded px-1.5 py-0.5 text-xs ${CHIP.down}`}
							>
								{server.toUpperCase()}
							</span>
						))}
					</div>
				</div>
			)}
			{speed && (
				<p className="mt-3 text-xs text-slate-400">
					Measured hourly from Germany with up to 32 MB of {speed.files} files
					{speed.countryFiles ? ` (${speed.countryFiles} for country servers)` : ''}. Last
					run{' '}
					{new Date(speed.checkedAt).toLocaleTimeString('en-US', {
						hour: '2-digit',
						minute: '2-digit',
					})}
					.
				</p>
			)}
		</div>
	);
}
