import { providerColors } from '@/utils/providerColors';
import {
	ChevronLeft,
	ChevronRight,
	Eye,
	Film,
	FolderOpen,
	RotateCcw,
	ShieldAlert,
	Tv,
} from 'lucide-react';
import LibraryButton from './LibraryButton';
import LibraryLinkButton from './LibraryLinkButton';

interface LibraryMenuButtonsProps {
	currentPage: number;
	maxPages: number;
	onPrevPage: () => void;
	onNextPage: () => void;
	onResetFilters: () => void;
	sameHashSize: number;
	sameTitleSize: number;
	selectedTorrentsSize: number;
	inProgressCount: number;
	slowCount: number;
	failedCount: number;
	rdBlockedCount: number;
	activeMediaType?: string;
	activeStatus?: string;
	activeService?: string;
	searchQuery?: string;
	hasUrlFilter?: boolean;
	hasRd?: boolean;
	hasAd?: boolean;
	hasTb?: boolean;
	hasPm?: boolean;
	hasOc?: boolean;
	hasDl?: boolean;
	hasPt?: boolean;
}

export default function LibraryMenuButtons({
	currentPage,
	maxPages,
	onPrevPage,
	onNextPage,
	onResetFilters,
	sameHashSize,
	sameTitleSize,
	selectedTorrentsSize,
	inProgressCount,
	slowCount,
	failedCount,
	rdBlockedCount,
	activeMediaType,
	activeStatus,
	activeService,
	searchQuery,
	hasUrlFilter,
	hasRd,
	hasAd,
	hasTb,
	hasPm,
	hasOc,
	hasDl,
	hasPt,
}: LibraryMenuButtonsProps) {
	const hasActiveFilter =
		!!activeMediaType || !!activeStatus || !!activeService || !!searchQuery || !!hasUrlFilter;
	const services = (
		[
			['rd', hasRd],
			['ad', hasAd],
			['tb', hasTb],
			['pm', hasPm],
			['oc', hasOc],
			['dl', hasDl],
			['pt', hasPt],
		] as const
	).filter(([, connected]) => connected);

	const buildHref = (params: Record<string, string | undefined>) => {
		const base: Record<string, string> = { page: '1' };
		if (activeMediaType && !('mediaType' in params)) base.mediaType = activeMediaType;
		if (activeStatus && !('status' in params)) base.status = activeStatus;
		if (activeService && !('service' in params)) base.service = activeService;
		for (const [k, v] of Object.entries(params)) {
			if (v) base[k] = v;
		}
		return `/library?${new URLSearchParams(base).toString()}`;
	};
	return (
		<div className="relative mb-0 flex overflow-x-auto [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]">
			<LibraryButton
				variant="indigo"
				aria-label="Previous page"
				onClick={onPrevPage}
				disabled={currentPage <= 1}
				className="mr-1"
			>
				<ChevronLeft className="h-4 w-4 text-indigo-400" />
			</LibraryButton>
			<span className="w-16 shrink-0 text-center">
				{currentPage}/{maxPages}
			</span>
			<LibraryButton
				variant="indigo"
				size="xs"
				aria-label="Next page"
				onClick={onNextPage}
				disabled={currentPage >= maxPages}
				className="ml-1"
			>
				<ChevronRight className="h-4 w-4 text-indigo-400" />
			</LibraryButton>
			<LibraryLinkButton
				href={buildHref({ mediaType: 'movie' })}
				deactivateHref={buildHref({ mediaType: undefined })}
				variant="yellow"
				active={activeMediaType === 'movie'}
			>
				<Film className="mr-1 inline-block h-4 w-4 text-yellow-400" />
				Movies
			</LibraryLinkButton>
			<LibraryLinkButton
				href={buildHref({ mediaType: 'tv' })}
				deactivateHref={buildHref({ mediaType: undefined })}
				variant="yellow"
				active={activeMediaType === 'tv'}
			>
				<Tv className="mr-1 inline-block h-4 w-4 text-cyan-400" />
				TV&nbsp;shows
			</LibraryLinkButton>
			<LibraryLinkButton
				href={buildHref({ mediaType: 'other' })}
				deactivateHref={buildHref({ mediaType: undefined })}
				variant="yellow"
				active={activeMediaType === 'other'}
			>
				<FolderOpen className="mr-1 inline-block h-4 w-4 text-orange-400" />
				Others
			</LibraryLinkButton>
			{services.length > 1 &&
				services.map(([service]) => (
					<LibraryLinkButton
						key={service}
						href={buildHref({ service })}
						deactivateHref={buildHref({ service: undefined })}
						variant={providerColors[service]}
						active={activeService === service}
					>
						{service.toUpperCase()}
					</LibraryLinkButton>
				))}
			{sameHashSize > 0 && (
				<LibraryLinkButton
					href={buildHref({ status: 'samehash' })}
					deactivateHref={buildHref({ status: undefined })}
					variant="orange"
					size="sm"
					active={activeStatus === 'samehash'}
				>
					<Eye className="mr-1 inline-block h-4 w-4 text-orange-400" />
					Same&nbsp;hash
				</LibraryLinkButton>
			)}
			{sameTitleSize > 0 && sameHashSize < sameTitleSize && (
				<LibraryLinkButton
					href={buildHref({ status: 'sametitle' })}
					deactivateHref={buildHref({ status: undefined })}
					variant="amber"
					size="sm"
					active={activeStatus === 'sametitle'}
				>
					<Eye className="mr-1 inline-block h-4 w-4 text-amber-400" />
					Same&nbsp;title
				</LibraryLinkButton>
			)}

			<LibraryLinkButton
				href={buildHref({ status: 'uniquetitle' })}
				deactivateHref={buildHref({ status: undefined })}
				variant="teal"
				size="sm"
				active={activeStatus === 'uniquetitle'}
			>
				<Eye className="mr-1 inline-block h-4 w-4 text-teal-400" />
				Unique titles
			</LibraryLinkButton>
			{selectedTorrentsSize > 0 && (
				<LibraryLinkButton
					href={buildHref({ status: 'selected' })}
					deactivateHref={buildHref({ status: undefined })}
					variant="slate"
					active={activeStatus === 'selected'}
				>
					<Eye className="mr-1 inline-block h-4 w-4 text-slate-400" />
					Selected ({selectedTorrentsSize})
				</LibraryLinkButton>
			)}
			{inProgressCount > 0 && (
				<LibraryLinkButton
					href={buildHref({ status: 'inprogress' })}
					deactivateHref={buildHref({ status: undefined })}
					variant="slate"
					active={activeStatus === 'inprogress'}
				>
					<Eye className="mr-1 inline-block h-4 w-4 text-slate-400" />
					In&nbsp;progress
				</LibraryLinkButton>
			)}
			{slowCount > 0 && (
				<LibraryLinkButton
					href={buildHref({ status: 'slow' })}
					deactivateHref={buildHref({ status: undefined })}
					variant="slate"
					active={activeStatus === 'slow'}
				>
					<Eye className="mr-1 inline-block h-4 w-4 text-slate-400" />
					No&nbsp;seeds
				</LibraryLinkButton>
			)}
			{failedCount > 0 && (
				<LibraryLinkButton
					href={buildHref({ status: 'failed' })}
					deactivateHref={buildHref({ status: undefined })}
					variant="slate"
					active={activeStatus === 'failed'}
				>
					<Eye className="mr-1 inline-block h-4 w-4 text-slate-400" />
					Failed
				</LibraryLinkButton>
			)}
			{hasRd && rdBlockedCount > 0 && (
				<LibraryLinkButton
					href={buildHref({ status: 'rdblocked' })}
					deactivateHref={buildHref({ status: undefined })}
					variant="red"
					size="sm"
					active={activeStatus === 'rdblocked'}
				>
					<ShieldAlert className="mr-1 inline-block h-4 w-4 text-red-400" />
					RD&nbsp;blocked
				</LibraryLinkButton>
			)}
			{hasActiveFilter && (
				<LibraryButton variant="red" size="xs" onClick={onResetFilters}>
					<RotateCcw className="mr-1 inline-block h-3 w-3 text-red-300" />
					Reset
				</LibraryButton>
			)}
		</div>
	);
}
