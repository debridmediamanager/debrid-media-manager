import type { BookHolder, BookCounts as Counts } from '@/services/books/counts';
import { Zap } from 'lucide-react';
import { useEffect, useState } from 'react';

const PROVIDERS: { id: BookHolder; label: string; style: string; note?: string }[] = [
	{ id: 'tb', label: 'TorBox', style: 'border-emerald-500 bg-emerald-900/30 text-emerald-100' },
	// Offcloud held exactly Premiumize's set in every check, all 1,020 book torrents on 2026-12-23 included.
	{
		id: 'pm',
		label: 'Premiumize & Offcloud',
		style: 'border-amber-500 bg-amber-900/30 text-amber-100',
	},
	{
		id: 'rd',
		label: 'Real-Debrid',
		style: 'border-violet-500 bg-violet-900/30 text-violet-100',
		note: 'No downloads here yet',
	},
	{
		id: 'ad',
		label: 'AllDebrid',
		style: 'border-sky-500 bg-sky-900/30 text-sky-100',
		note: 'No downloads here yet',
	},
];

const number = (n: number) => n.toLocaleString('en-US');

/** What each service holds, shown before the first search. Nothing at all if the counts fail to load. */
export default function BookCounts({ kind }: { kind: 'ebook' | 'audio' }) {
	const [counts, setCounts] = useState<Counts | null>(null);
	useEffect(() => {
		const abort = new AbortController();
		fetch('/api/books/counts', { signal: abort.signal })
			.then((res) => (res.ok ? res.json() : null))
			.then(setCounts)
			.catch(() => undefined);
		return () => abort.abort();
	}, []);
	const shown = counts?.[kind];
	if (!shown?.total) return null;
	return (
		<section
			aria-label="Cached on each service"
			className="flex flex-col gap-2"
			data-testid="books-counts"
		>
			<p className="text-xs text-gray-400">
				{number(shown.total)} {kind === 'audio' ? 'audiobooks' : 'books and papers'} to
				search. Last seen cached on:
			</p>
			<ul className="flex flex-wrap gap-2">
				{PROVIDERS.filter(({ id }) => shown.cached[id]).map(
					({ id, label, style, note }) => (
						<li key={id} className={`min-w-28 rounded border px-3 py-1.5 ${style}`}>
							<div className="text-lg leading-tight font-bold tabular-nums">
								{number(shown.cached[id]!)}
							</div>
							<div className="flex items-center gap-1 text-xs">
								<Zap className="h-3 w-3" aria-hidden /> {label}
							</div>
							{note && <div className="text-xs opacity-75">{note}</div>}
						</li>
					)
				)}
			</ul>
		</section>
	);
}
