import { Gauge } from 'lucide-react';

import type { ServerSpeedSummary } from '@/lib/observability/serverSpeedCheck';
import type { ServerSpeed, SpeedVerdict } from '@/lib/observability/serverSpeedVerdict';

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
	const parts = [`Server ${server.server}`];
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

/** The location servers, which answer under names like "nyk1" and are not speed tested. */
const isLocation = (host: string) => !/^\d/.test(host);
const shortName = (host: string) =>
	host.replace(/(-4)?\.download\.real-debrid\.com$/, '').toUpperCase();

/** Which download servers answer and how fast each numbered one is. */
export function ServerSpeedCard({
	speed,
	answering,
}: {
	speed: ServerSpeedSummary | null;
	/** Null when the 5-minute check has stopped, and nothing is known about now. */
	answering: { workingServers: Array<{ server: string }>; failedServers: string[] } | null;
}) {
	const { workingServers, failedServers } = answering ?? {
		workingServers: [],
		failedServers: [],
	};
	const fast = speed?.servers.filter((s) => s.verdict === 'fast').length ?? 0;
	const total = speed?.servers.length ?? 0;
	const tested = new Set(speed?.servers.map((s) => s.server));
	// Without a speed result a numbered server that fails would be named nowhere.
	const failed = failedServers.filter((host) => !tested.has(host.split('-4.')[0]));
	const locationsUp = workingServers.filter((s) => isLocation(s.server)).length;
	const locations = locationsUp + failedServers.filter(isLocation).length;
	return (
		<div
			data-testid="server-speed-card"
			className="rounded-lg border border-gray-700 bg-gray-800/50 p-4"
		>
			<h3 className="flex items-center gap-2 text-sm font-medium text-slate-300">
				<Gauge className="h-4 w-4" />
				Download Servers
			</h3>
			<div className="mt-4 flex items-baseline gap-2">
				<span
					className={`text-3xl font-bold ${
						!speed
							? 'text-slate-400'
							: fast === total
								? 'text-emerald-400'
								: 'text-amber-400'
					}`}
				>
					{speed ? `${fast}/${total}` : '—'}
				</span>
				<span className="text-sm text-slate-400">
					{speed ? 'servers fast' : 'no recent speed test'}
				</span>
			</div>
			{speed &&
				GROUPS.map(({ verdict, label, color }) => {
					const servers = speed.servers.filter((s) => s.verdict === verdict);
					if (servers.length === 0) return null;
					return (
						<div key={verdict} className="mt-3 sibling-space-y-1.5">
							<div className={`text-xs font-medium ${color}`}>
								{label} ({servers.length})
							</div>
							<div className="flex flex-wrap gap-1">
								{servers.map((s) => (
									<span
										key={s.server}
										title={detail(s)}
										className={`rounded px-1.5 py-0.5 text-xs ${CHIP[verdict]}`}
									>
										{s.server}
										<span className="ml-1 opacity-80">{figure(s)}</span>
									</span>
								))}
							</div>
						</div>
					);
				})}
			{failed.length > 0 && (
				<div className="mt-3 sibling-space-y-1.5">
					<div className="text-xs font-medium text-rose-400">
						{speed && failed.every(isLocation)
							? 'Locations not answering'
							: 'Servers not answering'}{' '}
						({failed.length})
					</div>
					<div className="flex flex-wrap gap-1">
						{failed.map((host) => (
							<span
								key={host}
								className={`rounded px-1.5 py-0.5 text-xs ${CHIP.down}`}
							>
								{shortName(host)}
							</span>
						))}
					</div>
				</div>
			)}
			<p className="mt-3 text-xs text-slate-400">
				{locations > 0 && `${locationsUp} of ${locations} locations worldwide answer. `}
				{speed &&
					`Speed is measured hourly from Germany with up to 32 MB of ${speed.files} files. Last run ${new Date(
						speed.checkedAt
					).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}.`}
			</p>
		</div>
	);
}
