import { Logo } from '@/components/Logo';
import { PageHeader } from '@/components/PageHeader';
import Head from 'next/head';
import type { ReactNode } from 'react';

/** A plain public page of headed sections: the privacy policy and support page the app stores link to. */
export function PolicyPage({
	title,
	intro,
	children,
	backLink = true,
}: {
	title: string;
	intro: ReactNode;
	children: ReactNode;
	/** False for a page that must not lead into the DMM website, such as the App Store Marketing URL. */
	backLink?: boolean;
}) {
	return (
		<div className="dmm-page flex flex-col items-center">
			<Head>
				<title>{`Debrid Media Manager - ${title}`}</title>
			</Head>
			<main className="flex w-full max-w-3xl flex-col gap-4 pb-16 text-sm leading-relaxed text-gray-200 [&_a:not(.dmm-nav-link)]:text-cyan-400 [&_a:not(.dmm-nav-link)]:underline [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-gray-100 [&_li]:ml-5 [&_li]:list-disc [&_p+p]:mt-2 [&_ul]:mt-2 [&_ul]:space-y-1">
				<PageHeader
					title={
						<span className="flex items-center gap-2">
							<Logo className="h-6 w-6 shrink-0" />
							{title}
						</span>
					}
					navigation={backLink ? undefined : null}
				>
					<div className="mt-2 text-gray-400">{intro}</div>
				</PageHeader>
				{children}
			</main>
		</div>
	);
}
