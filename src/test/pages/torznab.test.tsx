import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RATE_LIMIT_CONFIGS } from '@/services/rateLimit/configs';

const sponsorMock = vi.fn();

vi.mock('@/hooks/useSponsor', () => ({
	__esModule: true,
	useSponsor: () => sponsorMock(),
	sponsorHeaders: () => ({}),
}));

vi.mock('@/components/Logo', () => ({
	__esModule: true,
	Logo: () => <div data-testid="logo" />,
}));

vi.mock('next/head', () => ({
	__esModule: true,
	default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
	__esModule: true,
	default: ({ href, children, ...rest }: any) => (
		<a href={typeof href === 'string' ? href : String(href)} {...rest}>
			{children}
		</a>
	),
}));

import TorznabSetupPage from '@/pages/torznab';

const API_KEY = 'a1b2c3' + 'd'.repeat(54) + 'ef12';

const asSponsor = (apiKey: string | null = null) =>
	sponsorMock.mockReturnValue({ isSponsor: true, apiKey });
const asLinkedSponsor = () => asSponsor(API_KEY);
const asVisitor = () => sponsorMock.mockReturnValue({ isSponsor: false, apiKey: null });

const field = (label: string) => screen.getByTestId(`field-${label}`);

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
	sponsorMock.mockReset();
	writeText.mockClear();
	Object.defineProperty(navigator, 'clipboard', {
		value: { writeText },
		configurable: true,
		writable: true,
	});
});

it.each([
	['a visitor', asVisitor],
	['a linked sponsor', asLinkedSponsor],
] as const)('explains multi-season packs alongside TV search for %s', (_user, setup) => {
	setup();
	render(<TorznabSetupPage />);
	const guidance = screen.getByText(/Sonarr rejects multi-season packs for automatic downloads/);
	expect(guidance).toHaveTextContent(/single season/i);
	expect(guidance).toHaveTextContent(/DMM or Prowlarr/);
	expect(guidance).toHaveTextContent(/import/i);
});

describe('Torznab setup page, for a sponsor', () => {
	// The URL has to follow the instance the page is served from, or a
	// self-hosted DMM is handed the public host and every search leaves the box.
	it('names the endpoint on the origin it is served from', async () => {
		asSponsor();
		render(<TorznabSetupPage />);

		await waitFor(() =>
			expect(
				within(field('URL')).getByText(`${window.location.origin}/api/torznab`)
			).toBeTruthy()
		);
	});

	it('says the same URL serves audiobooks, and why ebooks are not in it', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		const card = screen.getByTestId('audiobook-feed');
		expect(card).toHaveTextContent(/The same URL also serves LazyLibrarian, Readarr/);
		expect(card).toHaveTextContent('3030');
		expect(card).toHaveTextContent(/on Offcloud none count/);
		expect(card).toHaveTextContent(/Ebooks are not in it/);
		expect(within(card).queryByText(/\/api\/torznab\/audiobooks/)).toBeNull();
		expect(screen.getByText('Audio / Audiobook')).toBeTruthy();
		expect(screen.getByText('Audiobooks by title and author')).toBeTruthy();
	});

	it('gives the API path *arr appends to that URL', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(within(field('API Path')).getByText('/api')).toBeTruthy();
	});

	// A browser that never linked a key, or linked one before it was worth
	// keeping, has nothing to fill in — so the page has to say where to get one
	// rather than render an empty box.
	it('says where to ask when setup did not work', () => {
		asSponsor(null);
		render(<TorznabSetupPage />);

		expect(screen.getByText(/Ask in the dmm-support forum/)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Discord' })).toHaveAttribute(
			'href',
			'https://discord.com/invite/7u4YjMThXP'
		);
	});

	it('points at gatekeeper when this browser holds no key', () => {
		asSponsor(null);
		render(<TorznabSetupPage />);

		expect(within(field('API Key')).getByText('your DMM API key')).toBeTruthy();
		// The row itself says where the key comes from, so nobody reaches for zurg's.
		expect(
			within(field('API Key')).getByText('from gatekeeper, not a zurg or Prowlarr key')
		).toBeTruthy();
		expect(within(field('API Key')).getByRole('link', { name: 'Get it' })).toHaveAttribute(
			'href',
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/torznab'
		);
		expect(screen.queryByLabelText('Copy API Key')).toBeNull();
		expect(screen.queryByLabelText('Reveal API key')).toBeNull();
		expect(document.body).toHaveTextContent(
			/connect GitHub \(sponsoring on Patreon\? link it after that\) and copy the DMM API Key/
		);
	});

	// Masked rather than printed: this page is what someone screen-shares while
	// wiring up their stack, and the copy button never needs it on screen.
	it('shows the linked key masked, and copies the whole thing', async () => {
		asLinkedSponsor();
		render(<TorznabSetupPage />);

		expect(within(field('API Key')).getByText('a1b2c3••••••••ef12')).toBeTruthy();
		expect(screen.queryByText(API_KEY)).toBeNull();

		fireEvent.click(screen.getByLabelText('Copy API Key'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith(API_KEY));
	});

	it('reveals the key on request, and hides it again', () => {
		asLinkedSponsor();
		render(<TorznabSetupPage />);

		fireEvent.click(screen.getByLabelText('Reveal API key'));
		expect(within(field('API Key')).getByText(API_KEY)).toBeTruthy();

		fireEvent.click(screen.getByLabelText('Hide API key'));
		expect(within(field('API Key')).getByText('a1b2c3••••••••ef12')).toBeTruthy();
	});

	it('offers a way back to the dashboard, as the other pages do', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(screen.getByRole('link', { name: 'Back to dashboard' }).getAttribute('href')).toBe(
			'/'
		);
	});

	it('copies the URL on demand', async () => {
		asSponsor();
		render(<TorznabSetupPage />);

		await waitFor(() =>
			expect(
				within(field('URL')).getByText(`${window.location.origin}/api/torznab`)
			).toBeTruthy()
		);

		fireEvent.click(screen.getByLabelText('Copy URL'));
		await waitFor(() =>
			expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/api/torznab`)
		);
	});

	it('lists every search mode the endpoint answers', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(within(screen.getByTestId('mode-search')).getByText(/q=/)).toBeTruthy();
		expect(within(screen.getByTestId('mode-tvsearch')).getByText(/tvdbid=/)).toBeTruthy();
		expect(within(screen.getByTestId('mode-movie')).getByText(/imdbid=/)).toBeTruthy();
	});

	// The whole point of a debrid-backed indexer, and the one thing about this
	// feed that is not what a tracker would mean by it.
	it('explains what the seeder count actually reports', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(screen.getByText(/your debrid account can grab instantly/)).toBeTruthy();
		expect(screen.getByTestId('feed-/cached')).toBeTruthy();
		expect(screen.getByTestId('feed-/rd/cached')).toBeTruthy();
		expect(screen.getByTestId('feed-/tb/cached')).toBeTruthy();
		expect(screen.getByTestId('feed-/dl/cached')).toBeTruthy();
		expect(screen.getByTestId('feed-/rd/tb/cached')).toBeTruthy();
	});

	it('advertises the movie and TV categories', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		for (const id of ['2000', '2030', '2040', '2045', '5000', '5030', '5040', '5045']) {
			expect(screen.getByText(id)).toBeTruthy();
		}
	});

	it('states the per-key limit and says there is no grab budget', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(
			screen.getByText(`${RATE_LIMIT_CONFIGS.torznabSearch.rateLimit} searches`)
		).toBeTruthy();
		expect(screen.getByText('No grab limit')).toBeTruthy();
		expect(screen.getByText(/Counted against your DMM API key, not your IP/)).toBeTruthy();
	});

	it('says the grab is a magnet DMM is not in the path of', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(screen.getByText(/Every result is a magnet link/)).toBeTruthy();
	});

	it('shows no sponsorship pitch to someone who already sponsors', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(screen.queryByText(/Sponsor this project/)).toBeNull();
		expect(screen.queryByTestId('sponsor-strip')).toBeNull();
	});
});

describe('Torznab setup page, the feed variants', () => {
	// The form used to live in Settings, so reading "only what TorBox already
	// holds" sent you to another page to make it work. It belongs next to the
	// sentence that explains it.
	it('offers the provider key form on the page that explains the feeds', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(screen.getByLabelText('TorBox API key')).toBeInTheDocument();
		expect(screen.getByLabelText('Premiumize API key')).toBeInTheDocument();
		expect(screen.getByLabelText('Offcloud API key')).toBeInTheDocument();
	});

	it('asks for no key for the caches DMM answers itself', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(screen.queryByLabelText(/Real-Debrid API key/)).toBeNull();
		expect(screen.queryByLabelText(/AllDebrid API key/)).toBeNull();
		expect(screen.queryByLabelText(/Debrid-Link API key/)).toBeNull();
	});

	// The suffix list used to be one flat set of five URLs under the heading
	// "Cached-only variants", three of which did not filter anything. The two
	// choices are separate, so they are shown separately.
	it('names each cache the seeder count can come from', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		for (const segment of ['any', '/rd', '/ad', '/dl', '/tb', '/pm', '/oc']) {
			expect(screen.getByTestId(`source-${segment}`)).toBeTruthy();
		}
	});

	it('says which of those need a key linked first', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		for (const segment of ['/tb', '/pm', '/oc']) {
			expect(screen.getByTestId(`source-${segment}`)).toHaveTextContent(
				'needs your key linked'
			);
		}
		for (const segment of ['any', '/rd', '/ad', '/dl']) {
			expect(screen.getByTestId(`source-${segment}`)).not.toHaveTextContent(
				'needs your key linked'
			);
		}
	});

	// The /dl feed answers from DMM's record; the page once said Debrid-Link was not offered.
	it('says Debrid-Link is answered from what DMM recorded, not left out', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(document.body).toHaveTextContent(
			'For Debrid-Link that library is what DMM has seen complete on it, because its own check would add the torrent and spend your quota.'
		);
		expect(document.body).not.toHaveTextContent('Debrid-Link is answered from the releases');
		expect(document.body).not.toHaveTextContent('Debrid-Link is not offered');
	});

	// The point most readers need is that they probably need no suffix at all.
	it('explains that the plain feed already ranks cached releases first', () => {
		asSponsor();
		render(<TorznabSetupPage />);

		expect(screen.getByText(/100 seeders/)).toBeTruthy();
		expect(screen.getByText(/Most people need nothing below this line/)).toBeTruthy();
	});
});

describe('Torznab setup page, for everyone else', () => {
	// It used to render the pitch *instead of* the guide, so the URL, the feeds
	// and the limits were all withheld from the people being asked to pay for
	// them. The endpoint checks the DMM API key on every request, so none of
	// that was ever the gate.
	it('shows the same setup the sponsor sees', async () => {
		asVisitor();
		render(<TorznabSetupPage />);

		await waitFor(() =>
			expect(
				within(field('URL')).getByText(`${window.location.origin}/api/torznab`)
			).toBeTruthy()
		);
		expect(
			screen.getByText(`${RATE_LIMIT_CONFIGS.torznabSearch.rateLimit} searches`)
		).toBeTruthy();
	});

	// An unlinked browser has no key to fill in, which is the one part of the
	// guide that genuinely needs a sponsorship.
	it('leaves the key field pointing at gatekeeper', () => {
		asVisitor();
		render(<TorznabSetupPage />);

		expect(within(field('API Key')).getByText('your DMM API key')).toBeTruthy();
		// The row itself says where the key comes from, so nobody reaches for zurg's.
		expect(
			within(field('API Key')).getByText('from gatekeeper, not a zurg or Prowlarr key')
		).toBeTruthy();
		expect(within(field('API Key')).getByRole('link', { name: 'Get it' })).toHaveAttribute(
			'href',
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/torznab'
		);
		expect(screen.queryByLabelText('Reveal API key')).toBeNull();
		expect(screen.getByTestId('sponsor-strip')).toHaveTextContent(
			/connect GitHub \(sponsoring on Patreon\? link it after that\) and copy the DMM API Key/
		);
	});

	// The pitch used to name Github, Patreon and Paypal side by side. Every way
	// of paying now goes through gatekeeper, which is also the only place the
	// DMM API key comes from, so nothing else may be linked here.
	it('adds the sponsorship pitch above it, pointing only at gatekeeper', () => {
		asVisitor();
		render(<TorznabSetupPage />);

		expect(screen.getByTestId('sponsor-strip')).toBeTruthy();
		// Once. The setup guide below used to repeat the whole "connect your
		// GitHub account on gatekeeper" sentence, so a visitor read the same
		// instruction twice on one page.
		expect(screen.getAllByRole('link', { name: 'gatekeeper' })).toHaveLength(1);
		expect(screen.getByRole('link', { name: 'gatekeeper' }).getAttribute('href')).toBe(
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/torznab'
		);
		for (const link of screen.getAllByRole('link')) {
			expect(link.getAttribute('href')).not.toMatch(
				/patreon\.com|paypal\.me|github\.com\/sponsors/
			);
		}
	});

	it('sends an existing sponsor to gatekeeper and then to Settings', () => {
		asVisitor();
		render(<TorznabSetupPage />);

		// Two of them now: the pitch card's, and the one in the feeds card that
		// explains where a provider key is linked.
		for (const link of screen.getAllByRole('link', { name: 'Settings' })) {
			expect(link.getAttribute('href')).toBe('/settings');
		}
		for (const link of screen.getAllByRole('link', { name: 'gatekeeper' })) {
			expect(link.getAttribute('href')).toBe(
				'https://gatekeeper.debridmediamanager.com/?ref=dmm/torznab'
			);
		}
	});
});

// The key note under the form used to tell every visitor that "the copy button
// above hands over the whole key" - but with no key there is no copy button.
describe('TorznabSetupPage key note', () => {
	it('says nothing about a key to a visitor who has none', () => {
		asVisitor();
		render(<TorznabSetupPage />);

		expect(screen.queryByText(/copy button/)).toBeNull();
		expect(screen.queryByText(/works for the Usenet indexer too/)).toBeNull();
	});

	it('tells a linked sponsor the key also works for the Usenet indexer', () => {
		asLinkedSponsor();
		render(<TorznabSetupPage />);

		expect(screen.getByText(/works for the Usenet indexer too/)).toBeTruthy();
		expect(screen.queryByText(/copy button/)).toBeNull();
	});
});
