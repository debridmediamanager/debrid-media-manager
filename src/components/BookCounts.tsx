import type { BookHolder, BookCounts as Counts } from '@/services/books/counts';
import { providerColors } from '@/utils/providerColors';
import { Zap } from 'lucide-react';
import { useEffect, useState } from 'react';

const PROVIDERS: { id: BookHolder; label: string }[] = [
	{ id: 'tb', label: 'TorBox' },
	// Offcloud held Premiumize's set in every check, including all 1,020 torrents on 2026-12-23.
	{ id: 'pm', label: 'Premiumize & Offcloud' },
	{ id: 'rd', label: 'Real-Debrid' },
	{ id: 'ad', label: 'AllDebrid' },
];

function countStyle(id: BookHolder) {
	// The combined Premiumize and Offcloud count belongs to both providers.
	if (id === 'pm') return 'border-gray-600 bg-gray-800 text-gray-100';
	const { panel, accent } = providerColors[id];
	return `${panel} ${accent}`;
}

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
				{PROVIDERS.filter(({ id }) => shown.cached[id]).map(({ id, label }) => (
					<li
						key={id}
						className={`min-w-28 rounded border px-3 py-1.5 ${countStyle(id)}`}
					>
						<div className="text-lg leading-tight font-bold tabular-nums">
							{number(shown.cached[id]!)}
						</div>
						<div className="flex items-center gap-1 text-xs">
							<Zap className="h-3 w-3" aria-hidden /> {label}
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}
