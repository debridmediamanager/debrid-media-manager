import { Home } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** Also used independently in the Library, player and artwork headers. */
export function HomeLink({ compact = false }: { compact?: boolean }) {
	return (
		<Link
			href="/"
			title="Go Home"
			aria-label="Go Home"
			className={`dmm-nav-link shrink-0 ${compact ? 'w-7 px-0' : ''}`}
		>
			<Home className={compact ? 'h-4 w-4' : 'h-4 w-4 short:hidden'} aria-hidden="true" />
			{!compact && 'Go Home'}
		</Link>
	);
}

/** Keep navigation in the page's title row. A detail view can supply a parent
 * link and a standalone document can explicitly opt out with navigation={null}. */
export function PageHeader({
	title,
	actions,
	navigation = <HomeLink />,
	children,
	className = '',
}: {
	title: ReactNode;
	actions?: ReactNode;
	navigation?: ReactNode;
	children?: ReactNode;
	className?: string;
}) {
	return (
		<header className={`w-full border-b border-gray-700 pb-2 ${className}`}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h1 className="min-w-0 flex-[1_1_8rem] text-xl leading-7 font-bold [overflow-wrap:anywhere] break-words text-white">
					{title}
				</h1>
				{(actions || navigation) && (
					<div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5">
						{actions}
						{navigation}
					</div>
				)}
			</div>
			{children}
		</header>
	);
}
