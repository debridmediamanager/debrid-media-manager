import type { CacheCheck, SearchResult } from '@/services/mediasearch';
import { addButtonTitle, btnIcon, btnLabel } from '@/utils/results';
import { CACHE_ANSWER_TTL_MS, TorBoxNotCachedError } from '@/utils/torboxCache';
import { Loader2, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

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

const codes = { rd: 'RD', ad: 'AD', pm: 'PM', oc: 'OC', dl: 'DL', pt: 'PT' } as const;

// Keep cache age and the download warning in the accessible tooltip so the
// action label and the width of the group stay stable as checks age.
export function ProviderAdd({
	row,
	service,
	now,
	disabled,
	onClick,
}: {
	row: SearchResult;
	service: keyof typeof codes;
	now: number;
	disabled: boolean;
	onClick: () => void;
}) {
	const available = service !== 'pt' && row[`${service}Available`];
	const archive = (service === 'rd' || service === 'ad') && !!row.archiveOnly?.[service];
	const evidence =
		service === 'pt'
			? 'No cache check'
			: evidenceLabel(row.cacheChecks?.[service], available, now);
	const style = available
		? 'border-green-500 bg-green-900/30 text-green-100 hover:bg-green-800'
		: row.noVideos || archive
			? 'border-gray-500 bg-gray-700 text-gray-100 hover:bg-gray-600'
			: 'border-blue-500 bg-blue-900/30 text-blue-100 hover:bg-blue-800';
	const code = codes[service];
	const title =
		code === 'PT'
			? 'put.io has no cache check: adding downloads it and uses your put.io storage'
			: code === 'DL'
				? 'Send the magnet to Debrid-Link. If missing, it can start a download.'
				: addButtonTitle(code, available);

	return (
		<button
			type="button"
			className={`haptic-sm inline rounded border-2 px-1 text-xs transition-colors disabled:opacity-50 ${style}`}
			title={`${title}\n${evidence} · May fetch`}
			disabled={disabled}
			onClick={onClick}
		>
			{disabled ? (
				<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
			) : (
				btnIcon(available)
			)}
			{disabled
				? 'Adding...'
				: service === 'pt' || (service === 'dl' && !available)
					? `Add to ${code}`
					: btnLabel(available, code, archive)}
		</button>
	);
}

export function ProviderCheck({
	service,
	checking,
	onClick,
}: {
	service: 'RD' | 'AD';
	checking: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			className="haptic-sm inline-flex items-center rounded border-2 border-yellow-500 bg-yellow-900/30 px-1 text-xs text-yellow-100 hover:bg-yellow-800/50"
			disabled={checking}
			title="Temporary add · may fetch"
			aria-label={checking ? undefined : `Check ${service} · Temporary add · may fetch`}
			onClick={onClick}
		>
			{checking ? (
				<Loader2 className="mr-1 h-3 w-3 animate-spin" />
			) : (
				<Search className="mr-1 h-3 w-3" />
			)}
			{checking ? `Checking ${service}...` : `Check ${service}`}
		</button>
	);
}

// One TorBox add button, like every other provider. A row TorBox reports
// cached is added strictly, so a cache that has since gone is refused instead of
// starting a download and the row turns into a plain "DL with TB". Any other row
// is a plain add that may download, unless cache-only adds are on in Settings.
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
	const description = useId();
	const busy = useRef(false);
	const [pending, setPending] = useState(false);
	const [stopped, setStopped] = useState<{ hash: string; at: number; miss: boolean }>();
	const check = row.cacheChecks?.tb;
	const refusal =
		stopped?.hash === row.hash && stopped.at >= (check?.at ?? 0) ? stopped : undefined;
	const stale = check && now - check.at >= CACHE_ANSWER_TTL_MS;
	// A cached archive has no playable video. A more recent refusal also
	// supersedes the earlier listing, even while the parent is updating.
	const instant =
		row.tbAvailable &&
		!row.archiveOnly?.tb &&
		!refusal &&
		!stale &&
		(!check || check.state === 'hit');
	const strict = instant || cacheOnly;
	const submit = async () => {
		if (busy.current || disabled) return;
		busy.current = true;
		setPending(true);
		try {
			if (strict) await add(row.hash, { onlyIfCached: true });
			else await add(row.hash);
		} catch (error) {
			// The handler shows the reason. A refused strict add never becomes a regular add.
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
	const evidence = refusal
		? refusal.miss
			? evidenceLabel({ state: 'miss', at: refusal.at }, false, now)
			: 'Cache unconfirmed'
		: evidenceLabel(check, row.tbAvailable, now);
	const style = instant
		? 'border-green-500 bg-green-900/30 text-green-100 hover:bg-green-800'
		: cacheOnly
			? 'border-teal-500 bg-teal-900/30 text-teal-100 hover:bg-teal-800/50'
			: 'border-blue-500 bg-blue-900/30 text-blue-100 hover:bg-blue-800';
	const title = instant
		? `${addButtonTitle('TB', true)} If it is no longer cached, nothing is added.`
		: addButtonTitle('TB', false, { cacheOnly });
	return (
		<>
			<button
				type="button"
				className={`haptic-sm rounded border-2 px-1 text-xs disabled:opacity-50 ${style}`}
				onClick={submit}
				disabled={disabled || pending}
				aria-describedby={description}
				title={`${title}\n${evidence}`}
			>
				{pending ? (
					<>
						<Loader2 className="mr-1 inline-block h-3 w-3 animate-spin" />
						Adding...
					</>
				) : (
					<>
						{btnIcon(instant)}
						{btnLabel(instant, 'TB', !!row.archiveOnly?.tb, cacheOnly)}
					</>
				)}
			</button>
			<span
				id={description}
				className={
					refusal || stale || row.archiveOnly?.tb || check?.state === 'failed'
						? 'basis-full text-xs text-gray-300'
						: 'sr-only'
				}
			>
				{evidence}
				{row.archiveOnly?.tb ? ' · archive' : ''}
			</span>
		</>
	);
}
