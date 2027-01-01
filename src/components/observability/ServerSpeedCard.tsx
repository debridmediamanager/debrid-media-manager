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
	if (server.verdict === 'some') {
		return `${server.slowFiles + server.failedFiles} of ${server.files} files`;
	}
	return server.mbps === null ? '' : `${server.mbps} Mbit/s`;
}

/** Speed of the numbered download servers; a server can be up and still too slow to play. */
export function ServerSpeedCard({ speed }: { speed: ServerSpeedSummary }) {
	const fast = speed.servers.filter((s) => s.verdict === 'fast').length;
	const total = speed.servers.length;
	return (
		<div
			data-testid="server-speed-card"
			className="rounded-lg border border-gray-700 bg-gray-800/50 p-4"
		>
			<h3 className="flex items-center gap-2 text-sm font-medium text-slate-300">
				<Gauge className="h-4 w-4" />
				Download Speed by Server
			</h3>
			<div className="mt-4 flex items-baseline gap-2">
				<span
					className={`text-3xl font-bold ${fast === total ? 'text-emerald-400' : 'text-amber-400'}`}
				>
					{fast}/{total}
				</span>
				<span className="text-sm text-slate-400">servers fast</span>
			</div>
			{GROUPS.map(({ verdict, label, color }) => {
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
			<p className="mt-3 text-xs text-slate-400">
				Up to 32 MB of {speed.files} files from each server, measured hourly from Germany.
				Last run{' '}
				{new Date(speed.checkedAt).toLocaleTimeString('en-US', {
					hour: '2-digit',
					minute: '2-digit',
				})}
				.
			</p>
		</div>
	);
}
