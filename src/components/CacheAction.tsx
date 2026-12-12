import type { CacheCheck, SearchResult } from '@/services/mediasearch';
import { addButtonTitle, btnIcon, btnLabel } from '@/utils/results';
import { CACHE_ANSWER_TTL_MS, TorBoxNotCachedError } from '@/utils/torboxCache';
import { ChevronDown, Loader2, Search } from 'lucide-react';
import {
	createContext,
	useContext,
	useEffect,
	useId,
	useRef,
	useState,
	type ReactNode,
} from 'react';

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

// Keep disclosure local to one release. Expanding one card in a large season
// should not rerender every other card or start a provider request.
const Expanded = createContext(false);

export function ResultActions({ children, more }: { children: ReactNode; more?: ReactNode }) {
	const [open, setOpen] = useState(false);
	const panel = useId();
	return (
		<Expanded.Provider value={open}>
			<footer className="mt-auto flex flex-wrap items-center gap-1">
				{children}
				{more && (
					<>
						<button
							type="button"
							className="result-tool ml-auto text-gray-300 hover:bg-gray-700"
							aria-expanded={open}
							aria-controls={panel}
							onClick={() => setOpen(!open)}
						>
							{open ? 'Less' : 'More'}{' '}
							<ChevronDown className={`ml-1 h-3 w-3 ${open ? 'rotate-180' : ''}`} />
						</button>
						<div
							id={panel}
							hidden={!open}
							className="flex w-full flex-wrap gap-1 border-t border-gray-700 py-1 empty:hidden"
						>
							{more}
						</div>
					</>
				)}
			</footer>
		</Expanded.Provider>
	);
}

const codes = { rd: 'RD', ad: 'AD', pm: 'PM', oc: 'OC', dl: 'DL', pt: 'PT' } as const;
const names = {
	rd: 'Real-Debrid',
	ad: 'AllDebrid',
	pm: 'Premiumize',
	oc: 'Offcloud',
	dl: 'Debrid-Link',
	pt: 'put.io',
};
// Keep the evidence next to the provider's actions, including when a cast or
// check is present. A changing age should never change the button's name.
export function ProviderAdd({
	row,
	service,
	now,
	disabled,
	onClick,
}: {
	row: SearchResult;
	service: keyof typeof names;
	now: number;
	disabled: boolean;
	onClick: () => void;
}) {
	const description = useId();
	const open = useContext(Expanded);
	const available = service !== 'pt' && row[`${service}Available`];
	const archive = (service === 'rd' || service === 'ad') && !!row.archiveOnly?.[service];
	const evidence =
		service === 'pt'
			? 'No cache check'
			: evidenceLabel(row.cacheChecks?.[service], available, now);
	const style = available
		? 'border-green-500 bg-green-900/50 text-green-100 hover:bg-green-800'
		: row.noVideos || archive
			? 'border-gray-500 bg-gray-700 text-gray-100 hover:bg-gray-600'
			: 'border-blue-500 bg-blue-900/60 text-blue-100 hover:bg-blue-800';
	const code = codes[service];
	const title =
		code === 'PT'
			? 'put.io has no cache check: adding downloads it and uses your put.io storage'
			: code === 'DL'
				? 'Send the magnet to Debrid-Link. If missing, it can start a download.'
				: addButtonTitle(code, available);

	return (
		<>
			<button
				type="button"
				className={`haptic-sm min-h-8 rounded-md border px-2 text-xs font-semibold transition-colors disabled:opacity-50 ${style}`}
				title={title}
				aria-describedby={description}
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
			<span
				id={description}
				className={`text-xs text-gray-400 ${open ? 'order-last basis-full' : ''}`}
			>
				<span className={open ? '' : 'sr-only'}>
					{names[service]} · {evidence} ·{' '}
				</span>
				May fetch
			</span>
		</>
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
			className="result-tool bg-gray-700/60 text-gray-100 hover:bg-gray-700"
			disabled={checking}
			onClick={onClick}
		>
			{checking ? (
				<Loader2 className="mr-1 h-3 w-3 animate-spin" />
			) : (
				<Search className="mr-1 h-3 w-3" />
			)}
			{checking ? `Checking ${service}...` : `Check ${service}`}
			<span className="ml-1 text-gray-300">· Temporary add · may fetch</span>
		</button>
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
	const open = useContext(Expanded);
	const description = useId();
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
				className="haptic-sm min-h-8 rounded-md border border-teal-500 bg-teal-900/30 px-2 py-1 text-xs text-teal-100 hover:bg-teal-800/50 disabled:opacity-50"
				onClick={() => submit(true)}
				disabled={disabled || pending}
				aria-describedby={description}
				title="Recheck the hash and send the magnet only for a cached copy. TorBox may count a refused add."
			>
				<b>TorBox · Cache only</b>
			</button>
			{!cacheOnly && (
				<button
					type="button"
					className="haptic-sm min-h-8 rounded-md border border-gray-500 px-2 py-1 text-xs hover:bg-gray-700 disabled:opacity-50"
					onClick={() => submit(false)}
					disabled={disabled || pending}
					aria-describedby={description}
					title="Allow TorBox to download the magnet if it is missing"
				>
					TorBox · May fetch
				</button>
			)}
			<span
				id={description}
				className={
					open ||
					stopped?.hash === row.hash ||
					row.archiveOnly?.tb ||
					row.cacheChecks?.tb?.state === 'failed'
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
