import { sponsorUrl } from '@/utils/gatekeeper';

// The other sites in the family, so each can be reached from DMM. gatekeeper is
// listed as a site, not as an offer: sponsors get their API key there too, and the
// info card hides its own gatekeeper link from sponsors.
export const SITE_LINKS = [
	{ label: 'DMM Mobile', href: '/mobile' },
	{ label: 'zurg', href: 'https://zurg.debridmediamanager.com/' },
	{ label: 'Download zurg', href: 'https://zurg.debridmediamanager.com/download.html' },
	{ label: 'rex', href: 'https://rex.debridmediamanager.com/' },
	{ label: 'zurg Docker Compose', href: '/rex-zurg' },
	{ label: 'Docs', href: 'https://notes.debridmediamanager.com/' },
	{ label: 'Choose your setup', href: '/choose-your-setup' },
	{ label: 'Gatekeeper', href: sponsorUrl('nav') },
];

export function SiteLinks({ children }: { children?: React.ReactNode }) {
	return (
		<nav
			aria-label="Other DMM sites"
			className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm"
		>
			<span className="text-gray-400">More from DMM:</span>
			{SITE_LINKS.map(({ label, href }) => (
				<a
					key={href}
					href={href}
					target="_blank"
					rel="noopener noreferrer"
					className="py-1 text-blue-300 underline hover:text-blue-200"
				>
					{label}
				</a>
			))}
			{children}
		</nav>
	);
}
