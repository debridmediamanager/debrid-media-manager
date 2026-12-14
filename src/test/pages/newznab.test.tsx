import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_LIMIT } from '@/services/newznab/xml';
import { RATE_LIMIT_CONFIGS } from '@/services/rateLimit/configs';

const sponsorMock = vi.fn();

vi.mock('@/hooks/useSponsor', () => ({
	__esModule: true,
	useSponsor: () => sponsorMock(),
	sponsorHeaders: () => ({ 'x-dmm-sponsor': 'signed-token' }),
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

import NewznabSetupPage from '@/pages/newznab';

const API_KEY = 'a1b2c3' + 'd'.repeat(54) + 'ef12';

const asSponsor = (apiKey: string | null = null) =>
	sponsorMock.mockReturnValue({ isSponsor: true, apiKey });
const asLinkedSponsor = () => asSponsor(API_KEY);
const asVisitor = () => sponsorMock.mockReturnValue({ isSponsor: false, apiKey: null });

const field = (label: string) => screen.getByTestId(`field-${label}`);

const writeText = vi.fn().mockResolvedValue(undefined);
const fetchMock = vi.fn();

const answerUsage = (grabs: object) =>
	fetchMock.mockResolvedValue({ ok: true, json: async () => ({ grabs }) });

beforeEach(() => {
	sponsorMock.mockReset();
	writeText.mockClear();
	fetchMock.mockReset().mockResolvedValue({ ok: false, json: async () => ({}) });
	vi.stubGlobal('fetch', fetchMock);
	Object.defineProperty(navigator, 'clipboard', {
		value: { writeText },
		configurable: true,
		writable: true,
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Newznab setup page, for a sponsor', () => {
	// The URL has to follow the instance the page is served from, or a
	// self-hosted DMM is handed the public host and every search leaves the box.
	it('names the endpoint on the origin it is served from', async () => {
		asSponsor();
		render(<NewznabSetupPage />);

		await waitFor(() =>
			expect(
				within(field('URL')).getByText(`${window.location.origin}/api/newznab`)
			).toBeTruthy()
		);
	});

	it('gives the API path *arr appends to that URL', () => {
		asSponsor();
		render(<NewznabSetupPage />);

		expect(within(field('API Path')).getByText('/api')).toBeTruthy();
	});

	// A browser that never linked a key, or linked one before it was worth
	// keeping, has nothing to fill in — so the page has to say where to get one
	// rather than render an empty box.
	it('points at gatekeeper when this browser holds no key', () => {
		asSponsor(null);
		render(<NewznabSetupPage />);

		expect(within(field('API Key')).getByText('your DMM API key')).toBeTruthy();
		// The row itself says where the key comes from, so nobody reaches for zurg's.
		expect(
			within(field('API Key')).getByText('from gatekeeper, not a zurg or Prowlarr key')
		).toBeTruthy();
		expect(within(field('API Key')).getByRole('link', { name: 'Get it' })).toHaveAttribute(
			'href',
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/newznab'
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
		render(<NewznabSetupPage />);

		expect(within(field('API Key')).getByText('a1b2c3••••••••ef12')).toBeTruthy();
		expect(screen.queryByText(API_KEY)).toBeNull();

		fireEvent.click(screen.getByLabelText('Copy API Key'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith(API_KEY));
	});

	it('reveals the key on request, and hides it again', () => {
		asLinkedSponsor();
		render(<NewznabSetupPage />);

		fireEvent.click(screen.getByLabelText('Reveal API key'));
		expect(within(field('API Key')).getByText(API_KEY)).toBeTruthy();

		fireEvent.click(screen.getByLabelText('Hide API key'));
		expect(within(field('API Key')).getByText('a1b2c3••••••••ef12')).toBeTruthy();
	});

	it('offers a way back to the dashboard, as the other pages do', () => {
		asSponsor();
		render(<NewznabSetupPage />);

		expect(screen.getByRole('link', { name: 'Back to dashboard' }).getAttribute('href')).toBe(
			'/'
		);
	});

	it('sends the sponsor to gatekeeper for a key it does not have', () => {
		asSponsor(null);
		render(<NewznabSetupPage />);

		expect(screen.getByRole('link', { name: 'gatekeeper' })).toHaveAttribute(
			'href',
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/newznab'
		);
	});

	it('copies the URL and the API path on demand', async () => {
		asSponsor();
		render(<NewznabSetupPage />);

		await waitFor(() =>
			expect(
				within(field('URL')).getByText(`${window.location.origin}/api/newznab`)
			).toBeTruthy()
		);

		fireEvent.click(screen.getByLabelText('Copy URL'));
		await waitFor(() =>
			expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/api/newznab`)
		);

		fireEvent.click(screen.getByLabelText('Copy API Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith('/api'));
	});

	it('lists every search mode the endpoint answers', () => {
		asSponsor();
		render(<NewznabSetupPage />);

		expect(within(screen.getByTestId('mode-search')).getByText(/q=/)).toBeTruthy();
		expect(within(screen.getByTestId('mode-tvsearch')).getByText(/tvdbid=/)).toBeTruthy();
		expect(within(screen.getByTestId('mode-tvsearch')).getByText(/season=/)).toBeTruthy();
		expect(within(screen.getByTestId('mode-movie')).getByText(/imdbid=/)).toBeTruthy();
	});

	it('advertises the movie and TV categories', () => {
		asSponsor();
		render(<NewznabSetupPage />);

		for (const id of ['2000', '2040', '2045', '5000', '5030', '5040', '5045', '5070']) {
			expect(screen.getByText(id)).toBeTruthy();
		}
	});

	// Stated up front so nobody discovers them by tripping them, and asserted
	// against the configs the endpoint enforces rather than against numbers typed
	// twice: the page sat a full revision behind the real budgets once already,
	// and a test carrying its own copy of them could not have caught it.
	it('states the per-key limits the endpoint actually enforces', () => {
		asSponsor();
		render(<NewznabSetupPage />);

		expect(
			screen.getByText(`${RATE_LIMIT_CONFIGS.newznabSearch.rateLimit} searches`)
		).toBeTruthy();
		expect(screen.getByText(`${RATE_LIMIT_CONFIGS.newznabGrab.rateLimit} grabs`)).toBeTruthy();
		expect(
			screen.getByText(`${RATE_LIMIT_CONFIGS.newznabGrabDay.rateLimit} grabs`)
		).toBeTruthy();
		expect(screen.getAllByText('per minute')).toHaveLength(2);
		expect(screen.getByText('per day, failed grabs not counted')).toBeTruthy();
		expect(screen.getByText(/counted against your DMM API key, not your IP/)).toBeTruthy();
	});

	it('says the NZBs are cleaned before they leave the server', () => {
		asSponsor();
		render(<NewznabSetupPage />);

		expect(screen.getByText(/cleaned server-side/)).toBeTruthy();
		expect(screen.getByText(/no per-download watermark reaches the client/)).toBeTruthy();
	});

	it('points at the SABnzbd side, which is what actually fetches a grab', () => {
		asSponsor();
		render(<NewznabSetupPage />);

		expect(
			screen.getByRole('link', { name: 'SABnzbd download client' }).getAttribute('href')
		).toBe('/sabnzbd');
	});

	// AIOStreams takes URL and path as one field and never asks for a second
	// page unless told to, which a sponsor read as 10 results out of 184.
	it('gives AIOStreams the whole endpoint and says to turn on pagination', async () => {
		asSponsor();
		render(<NewznabSetupPage />);

		await waitFor(() =>
			expect(
				within(field('Newznab URL')).getByText(`${window.location.origin}/api/newznab/api`)
			).toBeTruthy()
		);
		expect(screen.getByText('Paginate Results')).toBeTruthy();
		expect(document.body).toHaveTextContent(`one page of ${MAX_LIMIT} results`);
	});

	it('shows no sponsorship pitch to someone who already sponsors', () => {
		asSponsor();
		render(<NewznabSetupPage />);

		expect(screen.queryByText(/Sponsor this project/)).toBeNull();
		expect(screen.queryByTestId('sponsor-strip')).toBeNull();
	});
});

// Asked for in #dmm-support on 2026-12-03: how many of the day's grabs a key
// has left, without tripping the limit to find out.
describe('Newznab setup page, grab counter', () => {
	it('explains both blocking budgets without a grab', async () => {
		asSponsor();
		fetchMock.mockResolvedValue({
			ok: true,
			json: async () => ({
				grabs: { used: 250, limit: 250, freesAt: 2000000000000 },
				burst: { used: 16, limit: 15, freesAt: 1900000000000 },
			}),
		});
		render(<NewznabSetupPage />);
		const counter = await screen.findByTestId('grab-counter');
		expect(counter).toHaveTextContent('15 of 15');
		expect(counter).toHaveTextContent('Both DMM limits reached');
		expect(counter.querySelector('time')?.dateTime).toBe(new Date(2000000000000).toISOString());
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
	// A client refused for failed grabs must see why, not "12 of 250" and nothing blocked.
	it('names the failed-grab budget when it is what blocks the key', async () => {
		asSponsor();
		fetchMock.mockResolvedValue({
			ok: true,
			json: async () => ({
				grabs: { used: 12, limit: 250, freesAt: null },
				burst: { used: 1, limit: 15, freesAt: null },
				failed: { used: 100, limit: 100, freesAt: 2000000000000 },
			}),
		});
		render(<NewznabSetupPage />);
		const counter = await screen.findByTestId('grab-counter');
		expect(counter).toHaveTextContent('12 of 250');
		expect(counter).toHaveTextContent('100 of 100 failed grabs that reached an indexer');
		expect(counter).toHaveTextContent('DMM failed-grab limit reached');
		expect(counter.querySelector('time')?.dateTime).toBe(new Date(2000000000000).toISOString());
	});

	it('leaves failed grabs out of the counter while there are none', async () => {
		asSponsor();
		fetchMock.mockResolvedValue({
			ok: true,
			json: async () => ({
				grabs: { used: 3, limit: 250, freesAt: null },
				failed: { used: 0, limit: 100, freesAt: null },
			}),
		});
		render(<NewznabSetupPage />);
		const counter = await screen.findByTestId('grab-counter');
		expect(counter).not.toHaveTextContent('failed grabs that reached');
		expect(counter).toHaveTextContent('Failed grabs do not count against the daily limit');
	});

	it("shows a sponsor how many of the day's grabs the key has spent", async () => {
		asSponsor();
		answerUsage({ used: 37, limit: 250, windowSeconds: 86400, freesAt: null });
		render(<NewznabSetupPage />);

		const counter = await screen.findByTestId('grab-counter');
		expect(counter.textContent).toContain('37 of 250');
		expect(counter.textContent).toContain('in the last 24 hours');
		expect(counter.textContent).not.toContain('frees up');
		expect(fetchMock).toHaveBeenCalledWith('/api/newznab/usage', {
			headers: { 'x-dmm-sponsor': 'signed-token' },
		});
	});

	it('says when the next grab frees up once the budget is spent, never over the limit', async () => {
		asSponsor();
		const freesAt = new Date(2026, 11, 4, 18, 30).getTime();
		answerUsage({ used: 263, limit: 250, windowSeconds: 86400, freesAt });
		render(<NewznabSetupPage />);

		const counter = await screen.findByTestId('grab-counter');
		expect(counter.textContent).toContain('250 of 250');
		expect(counter.textContent).toContain('The next one frees up at');
		expect(counter.textContent).toContain('30');
	});

	it('shows nothing when the count cannot be read', async () => {
		asSponsor();
		render(<NewznabSetupPage />);

		await waitFor(() => expect(fetchMock).toHaveBeenCalled());
		expect(screen.queryByTestId('grab-counter')).toBeNull();
	});

	it('does not ask for a visitor', () => {
		asVisitor();
		render(<NewznabSetupPage />);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(screen.queryByTestId('grab-counter')).toBeNull();
	});
});

describe('Newznab setup page, for everyone else', () => {
	// It used to render the pitch *instead of* the guide, so the URL, the
	// categories and the limits were all withheld from the people being asked to
	// pay for them. The endpoint checks the DMM API key on every request, so
	// none of that was ever the gate.
	it('shows the same setup the sponsor sees', async () => {
		asVisitor();
		render(<NewznabSetupPage />);

		await waitFor(() =>
			expect(
				within(field('URL')).getByText(`${window.location.origin}/api/newznab`)
			).toBeTruthy()
		);
		expect(within(field('API Path')).getByText('/api')).toBeTruthy();
		expect(
			screen.getByText(`${RATE_LIMIT_CONFIGS.newznabSearch.rateLimit} searches`)
		).toBeTruthy();
		expect(screen.getByText('2040')).toBeTruthy();
	});

	// An unlinked browser has no key to fill in, which is the one part of the
	// guide that genuinely needs a sponsorship.
	it('leaves the key field pointing at gatekeeper', () => {
		asVisitor();
		render(<NewznabSetupPage />);

		expect(within(field('API Key')).getByText('your DMM API key')).toBeTruthy();
		// The row itself says where the key comes from, so nobody reaches for zurg's.
		expect(
			within(field('API Key')).getByText('from gatekeeper, not a zurg or Prowlarr key')
		).toBeTruthy();
		expect(within(field('API Key')).getByRole('link', { name: 'Get it' })).toHaveAttribute(
			'href',
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/newznab'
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
		render(<NewznabSetupPage />);

		expect(screen.getByTestId('sponsor-strip')).toBeTruthy();
		// Once. The setup guide below used to repeat the whole "connect your
		// GitHub account on gatekeeper" sentence, so a visitor read the same
		// instruction twice on one page.
		expect(screen.getAllByRole('link', { name: 'gatekeeper' })).toHaveLength(1);
		expect(screen.getByRole('link', { name: 'gatekeeper' }).getAttribute('href')).toBe(
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/newznab'
		);
		for (const link of screen.getAllByRole('link')) {
			expect(link.getAttribute('href')).not.toMatch(
				/patreon\.com|paypal\.me|github\.com\/sponsors/
			);
		}
	});

	// A lapsed-looking visitor is often an existing sponsor on a fresh browser;
	// the fix is linking the key, not paying twice.
	it('sends an existing sponsor to gatekeeper and then to Settings', () => {
		asVisitor();
		render(<NewznabSetupPage />);

		expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe(
			'/settings'
		);
		for (const link of screen.getAllByRole('link', { name: 'gatekeeper' })) {
			expect(link.getAttribute('href')).toBe(
				'https://gatekeeper.debridmediamanager.com/?ref=dmm/newznab'
			);
		}
	});
});

// The key note under the form used to tell every visitor that "the copy button
// above hands over the whole key" - but with no key there is no copy button.
describe('NewznabSetupPage key note', () => {
	it('says nothing about a key to a visitor who has none', () => {
		asVisitor();
		render(<NewznabSetupPage />);

		expect(screen.queryByText(/copy button/)).toBeNull();
		expect(screen.queryByText(/works for the torrent indexer too/)).toBeNull();
	});

	it('tells a linked sponsor the key also works for the torrent indexer', () => {
		asLinkedSponsor();
		render(<NewznabSetupPage />);

		expect(screen.getByText(/works for the torrent indexer too/)).toBeTruthy();
		expect(screen.queryByText(/copy button/)).toBeNull();
	});
});
