import { hasDebridAccount } from '@/utils/guestMode';
import type { ResultsTab } from '@/utils/resultsTab';
import { Globe, HardDriveDownload, Magnet, Newspaper } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

interface ResultsTabsProps {
	/** The torrent page, `/movie/tt…` or `/show/tt…/N`. The others are it plus their own suffix. */
	basePath: string;
	active: ResultsTab;
	/** Carried to the other tab, e.g. the season page's `episode` chip. */
	query?: Record<string, string>;
	/** Drawn at the bar's right end, e.g. the search progress. */
	extra?: ReactNode;
}

// Four tabs fit one row of a 320px phone
const TAB =
	'haptic-sm flex items-center rounded-t border-2 border-b-0 px-3 py-1 text-sm transition-colors max-sm:px-1.5';

/** The Torrents tab of a title nothing has been scraped for yet. */
export function NoTorrentsYet({ basePath }: { basePath: string }) {
	return (
		<div
			className="mx-2 my-4 rounded border border-gray-600 bg-gray-800/50 px-4 py-3 text-sm text-gray-300"
			data-testid="no-torrents"
		>
			No torrents found yet. Use Want above to have zurg fetch it once one turns up, or try
			the{' '}
			<Link href={`${basePath}/usenet`} className="text-cyan-300 underline">
				Usenet tab
			</Link>
			.
		</div>
	);
}

/**
 * Torrents | Usenet | HTTP Streams | File Lockers above a title's results. Each is its own route so a Usenet
 * search is linkable and the indexers are only asked when someone opens it: the
 * Usenet indexer bills a daily API-call quota.
 */
export default function ResultsTabs({ basePath, active, query, extra }: ResultsTabsProps) {
	// The Torrents tab says so in its URL, or a viewer whose results open on
	// Usenet would be sent straight back there.
	const href = (path: string, extra: Record<string, string> = {}) => {
		const params = new URLSearchParams({ ...query, ...extra }).toString();
		return params ? `${path}?${params}` : path;
	};
	return (
		<nav
			className="mt-3 flex flex-wrap gap-1 border-b-2 border-gray-700 max-sm:gap-0"
			aria-label="Results"
		>
			{/* No debrid account, nothing to do with a torrent: the page opens on Usenet. */}
			{hasDebridAccount() && (
				<Link
					href={href(basePath, { tab: 'torrents' })}
					aria-current={active === 'torrents' ? 'page' : undefined}
					className={`${TAB} ${active === 'torrents' ? 'border-gray-600 bg-gray-800 text-white' : 'border-transparent text-gray-400 hover:text-gray-200'}`}
				>
					<Magnet className="mr-1 h-4 w-4" />
					Torrents
				</Link>
			)}
			<Link
				href={href(`${basePath}/usenet`)}
				aria-current={active === 'usenet' ? 'page' : undefined}
				className={`${TAB} ${active === 'usenet' ? 'border-gray-600 bg-gray-800 text-white' : 'border-transparent text-gray-400 hover:text-gray-200'}`}
			>
				<Newspaper className="mr-1 h-4 w-4" />
				Usenet
			</Link>
			<Link
				href={href(`${basePath}/http`)}
				aria-label="HTTP Streams"
				aria-current={active === 'http' ? 'page' : undefined}
				className={`${TAB} ${active === 'http' ? 'border-gray-600 bg-gray-800 text-white' : 'border-transparent text-gray-400 hover:text-gray-200'}`}
			>
				<Globe className="mr-1 h-4 w-4" />
				<span>
					HTTP<span className="max-sm:hidden"> Streams</span>
				</span>
			</Link>
			<Link
				href={href(`${basePath}/lockers`)}
				aria-label="File Lockers"
				aria-current={active === 'lockers' ? 'page' : undefined}
				className={`${TAB} ${active === 'lockers' ? 'border-gray-600 bg-gray-800 text-white' : 'border-transparent text-gray-400 hover:text-gray-200'}`}
			>
				<HardDriveDownload className="mr-1 h-4 w-4" />
				<span>
					<span className="max-sm:hidden">File </span>Lockers
				</span>
			</Link>
			{extra && <div className="ml-auto flex items-center self-center pr-2">{extra}</div>}
		</nav>
	);
}
