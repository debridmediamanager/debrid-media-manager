import type { CacheCheck, SearchResult } from '@/services/mediasearch';
import { CACHE_ANSWER_TTL_MS, TorBoxNotCachedError } from '@/utils/torboxCache';
import { useEffect, useRef, useState } from 'react';

// One timer per result list. Age changes never trigger a provider request.
export function useCacheClock() {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

export function evidenceLabel(check: CacheCheck | undefined, known: boolean, now: number) {
	if (!check) return known ? 'Reported cached · age unknown' : 'Cache unknown';
	const elapsed = Math.max(0, now - check.at);
	const minutes = Math.floor(elapsed / 60000);
	const age =
		minutes === 0
			? 'just now'
			: minutes < 60
				? minutes + 'm ago'
				: Math.floor(minutes / 60) + 'h ago';
	const state = {
		failed: 'Check failed',
		hit: 'Cached',
		miss: 'Cache miss',
		record: 'DMM record',
		unknown: 'Cache unknown',
	}[check.state];
	return state + ' · ' + (elapsed >= CACHE_ANSWER_TTL_MS ? 'stale · ' : '') + age;
}

const names = {
	rd: 'Real-Debrid',
	ad: 'AllDebrid',
	pm: 'Premiumize',
	oc: 'Offcloud',
	dl: 'Debrid-Link',
	pt: 'put.io',
};
export function FetchNotice({
	row,
	service,
	now,
}: {
	row: SearchResult;
	service: keyof typeof names;
	now: number;
}) {
	const evidence =
		service === 'pt'
			? 'No cache check'
			: evidenceLabel(row.cacheChecks?.[service], row[`${service}Available`], now);
	return (
		<span className="block text-xs font-normal opacity-90">
			{names[service]} · May fetch
			<br />
			{evidence}
		</span>
	);
}

export function TorBoxActions({
	row,
	now,
	disabled,
	cacheOnly,
	add,
}: {
	row: SearchResult;
	now: number;
	disabled: boolean;
	cacheOnly: boolean;
	add: (hash: string, opts?: { onlyIfCached?: boolean }) => Promise<void>;
}) {
	const busy = useRef(false);
	const [pending, setPending] = useState(false);
	const [stopped, setStopped] = useState<{ hash: string; at: number; miss: boolean }>();
	const submit = async (strict: boolean) => {
		if (busy.current || disabled) return;
		busy.current = true;
		setPending(true);
		setStopped(undefined);
		try {
			if (strict) await add(row.hash, { onlyIfCached: true });
			else await add(row.hash);
		} catch (error) {
			// The handler shows the reason. A refused strict request never becomes a regular add.
			if (strict)
				setStopped({
					hash: row.hash,
					at: Date.now(),
					miss: error instanceof TorBoxNotCachedError,
				});
		} finally {
			busy.current = false;
			setPending(false);
		}
	};
	const evidence =
		stopped?.hash === row.hash && stopped.at >= (row.cacheChecks?.tb?.at ?? 0)
			? stopped.miss
				? evidenceLabel({ state: 'miss', at: stopped.at }, false, now)
				: 'Cache unconfirmed'
			: evidenceLabel(row.cacheChecks?.tb, row.tbAvailable, now);
	return (
		<>
			<button
				type="button"
				className="haptic-sm rounded border-2 border-teal-500 bg-teal-900/30 px-2 py-1 text-xs text-teal-100 hover:bg-teal-800/50 disabled:opacity-50"
				onClick={() => submit(true)}
				disabled={disabled || pending}
				title="Recheck the hash and send the magnet only for a cached copy. TorBox may count a refused add."
			>
				<b>TorBox · Cache only</b>
				<span className="block">
					{evidence}
					{row.archiveOnly?.tb ? ' · archive' : ''}
				</span>
			</button>
			{!cacheOnly && (
				<button
					type="button"
					className="haptic-sm rounded border border-gray-500 px-2 py-1 text-xs hover:bg-gray-700 disabled:opacity-50"
					onClick={() => submit(false)}
					disabled={disabled || pending}
					title="Allow TorBox to download the magnet if it is missing"
				>
					TorBox · May fetch
					<span className="block">
						{evidence}
						{row.archiveOnly?.tb ? ' · archive' : ''}
					</span>
				</button>
			)}
		</>
	);
}
