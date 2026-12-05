import { SPONSOR_API_KEY_KEY, SPONSOR_TOKEN_KEY } from '@/hooks/useSponsor';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toastMock = vi.hoisted(() => {
	const fn = vi.fn() as ReturnType<typeof vi.fn> & { success: ReturnType<typeof vi.fn> };
	fn.success = vi.fn();
	return fn;
});

vi.mock('react-hot-toast', () => ({ default: toastMock }));

import { SponsorPanel } from './SponsorPanel';

const ACTIVE = {
	shortId: 'ZP1M',
	githubUsername: 'someone',
	sources: ['github', 'patreon'],
	keyVersion: 1,
	exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
};

function makeToken(claims: object) {
	return `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
}

function storeToken(claims: object) {
	window.localStorage.setItem(SPONSOR_TOKEN_KEY, JSON.stringify(makeToken(claims)));
}

const API_KEY = 'k'.repeat(64);

function storeApiKey(apiKey = API_KEY) {
	window.localStorage.setItem(SPONSOR_API_KEY_KEY, JSON.stringify(apiKey));
}

describe('SponsorPanel', () => {
	beforeEach(() => {
		window.localStorage.clear();
		toastMock.mockClear();
		toastMock.success.mockClear();
		vi.stubGlobal('fetch', vi.fn());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('asks an unlinked visitor for their key and points them at gatekeeper', () => {
		render(<SponsorPanel />);
		expect(screen.getByPlaceholderText('64-character DMM API key')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'gatekeeper' })).toHaveAttribute(
			'href',
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/settings'
		);
	});

	// The panel used to ask for money without saying what it buys, while the
	// features themselves were hidden from anyone who had not paid. Naming them
	// here, with links to the pages that now explain them, is the other half of
	// unhiding them.
	it('names what a sponsorship opens, and links the pages that explain it', () => {
		render(<SponsorPanel />);

		expect(screen.getByRole('link', { name: 'Usenet indexer' })).toHaveAttribute(
			'href',
			'/newznab'
		);
		expect(screen.getByRole('link', { name: 'Torrent indexer' })).toHaveAttribute(
			'href',
			'/torznab'
		);
		// Shipped after this list was written and left out of it, so it is asserted
		// by name rather than covered by "the panel lists some perks".
		expect(screen.getByRole('link', { name: 'Jellyfin plugins' })).toHaveAttribute(
			'href',
			'/jellyfin'
		);
		expect(screen.getByRole('link', { name: 'Emby plugins' })).toHaveAttribute('href', '/emby');
		expect(screen.getByText('Ten other streams in Cast')).toBeInTheDocument();
		// Settings' selector below writes only the Real-Debrid, TorBox and AllDebrid Cast profiles;
		// the others are set on their own Cast page. The Kodi addon reads the same Cast /stream/
		// endpoint, so the limit covers it too.
		expect(
			screen.getByText(
				"instead of five; set it below for Real-Debrid, TorBox and AllDebrid, or on each provider's Cast page; the Kodi addon uses the same limit"
			)
		).toBeInTheDocument();
		expect(screen.getByText('Skip the queue')).toBeInTheDocument();
	});

	// Audited 2026-11-06 against the code: Seerr, the zurg build and the zurg
	// features on the key, the sponsor API, remote help and the Discord role were
	// live and missing here, and the plugin and uploader lines had no numbers.
	it('lists every live perk, with the numbers', () => {
		render(<SponsorPanel />);

		expect(screen.getByRole('link', { name: 'Seerr' })).toHaveAttribute(
			'href',
			'https://notes.debridmediamanager.com/dmm/seerr/'
		);
		expect(screen.getByRole('link', { name: 'zurg nightly' })).toHaveAttribute(
			'href',
			'https://zurg.debridmediamanager.com/'
		);
		expect(screen.getByText('zurg with your key')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Sponsor API' })).toHaveAttribute(
			'href',
			'/api-docs'
		);
		expect(screen.getByRole('link', { name: 'Free remote help' })).toHaveAttribute(
			'href',
			'https://notes.debridmediamanager.com/guides/remote-help/'
		);
		expect(screen.getByText('Sponsor role on Discord')).toBeInTheDocument();
		expect(
			screen.getByText(/Docker and the Android app, a Plex server on your phone/)
		).toBeInTheDocument();
		expect(screen.getByText(/seven plugins/)).toBeInTheDocument();
		expect(screen.getByText(/six plugins/)).toBeInTheDocument();
		expect(screen.getByText(/2 TB of Usenet a day instead of 300 GB/)).toBeInTheDocument();
		expect(screen.getByText(/three torrent jobs at once instead of one/)).toBeInTheDocument();
		expect(screen.queryByText(/live cache feeds/)).not.toBeInTheDocument();
		// Audited 2026-11-09 from every caller of the DMM API key: live and missing here.
		expect(
			screen.getByText(/cached-only feeds for Real-Debrid, AllDebrid, Debrid-Link, TorBox/)
		).toBeInTheDocument();
		expect(screen.getByText('Easynews to zurg')).toBeInTheDocument();
		// The Wanted page imports a Radarr or Sonarr backup; it does not connect to a running one.
		expect(
			screen.getByText(
				/from DMM, Kodi, Trakt, MDBList, TMDB and Simkl lists or a Radarr or Sonarr backup$/
			)
		).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'SABnzbd for Sonarr and Radarr' })).toHaveAttribute(
			'href',
			'/sabnzbd'
		);
		expect(screen.getByText(/searches DMM's indexers/)).toBeInTheDocument();
		// Verified 2026-11-11: sponsor-gated in the Kodi addon and in zurg, missing here.
		expect(screen.getByRole('link', { name: 'Wanted in Kodi' })).toHaveAttribute(
			'href',
			'/kodi'
		);
		expect(screen.getByText(/each title's original language/)).toBeInTheDocument();
		expect(screen.getByText(/official YouTube upload/)).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'rex-stremio with your key' })).toBeInTheDocument();
		expect(
			screen.getByText(/debrid streams of torrents DMM already holds a probe of reach rex/)
		).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'request board' })).toHaveAttribute(
			'href',
			'/requests'
		);
		expect(
			screen.getByText(/earn the DMM ones: every 10 requests you fill/)
		).toBeInTheDocument();
		expect(screen.getByText(/one per person a day/)).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Where to set each one up' })).toHaveAttribute(
			'href',
			'https://notes.debridmediamanager.com/guides/sponsorship/'
		);
	});

	const perksList = () =>
		screen
			.getByText(/What a sponsorship opens \(\d+\)/)
			.closest('details') as HTMLDetailsElement;

	// The pitch is long, so it opens only on a non-sponsor's first visit.
	it('opens the perks list on the first visit and closes it afterwards', async () => {
		const { unmount } = render(<SponsorPanel />);
		await waitFor(() => expect(perksList().open).toBe(true));
		unmount();
		render(<SponsorPanel />);
		expect(perksList().open).toBe(false);
	});

	it('keeps the pitch collapsed once the sponsorship is linked', () => {
		storeToken(ACTIVE);
		storeApiKey();
		render(<SponsorPanel />);

		expect(perksList().open).toBe(false);
	});

	it('keeps submit disabled until a key is typed', async () => {
		render(<SponsorPanel />);
		const submit = screen.getByRole('button', { name: 'Verify sponsorship' });
		expect(submit).toBeDisabled();

		await userEvent.type(screen.getByPlaceholderText('64-character DMM API key'), 'k');
		expect(submit).toBeEnabled();
	});

	// gatekeeper's "Open DMM with this key" lands here with the key in the fragment.
	it('links a key handed over in the URL fragment by itself, and scrubs it', async () => {
		(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
			json: async () => ({ isSponsor: true, token: makeToken(ACTIVE), expiresIn: 604800 }),
		});
		window.history.replaceState(null, '', `/settings#apikey=${'b'.repeat(64)}`);
		render(<SponsorPanel />);

		expect(
			await screen.findByText('Verified via GitHub Sponsors · Patreon')
		).toBeInTheDocument();
		expect(fetch).toHaveBeenCalledWith(
			'/api/sponsor/link',
			expect.objectContaining({ body: JSON.stringify({ apiKey: 'b'.repeat(64) }) })
		);
		expect(window.location.hash).toBe('');
		expect(window.localStorage.getItem('dmm:guest')).toBe('true');
		expect(toastMock.success).toHaveBeenCalledWith('Sponsorship linked');
		window.history.replaceState(null, '', '/');
	});

	it('verifies a good key and switches to the badge', async () => {
		(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
			json: async () => ({ isSponsor: true, token: makeToken(ACTIVE), expiresIn: 604800 }),
		});
		render(<SponsorPanel />);

		await userEvent.type(
			screen.getByPlaceholderText('64-character DMM API key'),
			'a'.repeat(64)
		);
		await userEvent.click(screen.getByRole('button', { name: 'Verify sponsorship' }));

		expect(
			await screen.findByText('Verified via GitHub Sponsors · Patreon')
		).toBeInTheDocument();
		expect(toastMock.success).toHaveBeenCalled();
	});

	// The server distinguishes "no such key" from "sponsorship ended"; the panel
	// has to show that difference rather than a generic failure.
	it('shows the server error for a rejected key and keeps the form', async () => {
		(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
			json: async () => ({
				isSponsor: false,
				error: 'That key belongs to a sponsorship that is no longer active',
			}),
		});
		render(<SponsorPanel />);

		await userEvent.type(
			screen.getByPlaceholderText('64-character DMM API key'),
			'x'.repeat(64)
		);
		await userEvent.click(screen.getByRole('button', { name: 'Verify sponsorship' }));

		expect(
			await screen.findByText('That key belongs to a sponsorship that is no longer active')
		).toBeInTheDocument();
		expect(screen.getByPlaceholderText('64-character DMM API key')).toBeInTheDocument();
	});

	it('names every active sponsorship source', async () => {
		storeToken(ACTIVE);
		render(<SponsorPanel />);
		expect(
			await screen.findByText('Verified via GitHub Sponsors · Patreon')
		).toBeInTheDocument();
	});

	it('disconnecting clears the stored token and returns the form', async () => {
		storeToken(ACTIVE);
		render(<SponsorPanel />);

		await userEvent.click(await screen.findByRole('button', { name: /Disconnect/ }));

		await waitFor(() =>
			expect(screen.getByPlaceholderText('64-character DMM API key')).toBeInTheDocument()
		);
		expect(window.localStorage.getItem(SPONSOR_TOKEN_KEY)).toBeNull();
	});

	// A browser that linked before the key was worth keeping holds a token and
	// nothing else, and the indexer pages then have no key to fill in. Without
	// this, getting one back means disconnecting a working sponsorship first.
	it('asks a linked sponsor with no stored key for it again', async () => {
		storeToken(ACTIVE);
		render(<SponsorPanel />);

		expect(await screen.findByText(/have it filled in for you/)).toBeInTheDocument();
		expect(screen.getByPlaceholderText('64-character DMM API key')).toBeInTheDocument();
	});

	it('leaves a sponsor who already has a stored key alone', async () => {
		storeToken(ACTIVE);
		storeApiKey();
		render(<SponsorPanel />);

		await screen.findByRole('button', { name: /Disconnect/ });
		expect(screen.queryByPlaceholderText('64-character DMM API key')).toBeNull();
	});

	it('disconnecting drops the stored key too', async () => {
		storeToken(ACTIVE);
		storeApiKey();
		render(<SponsorPanel />);

		await userEvent.click(await screen.findByRole('button', { name: /Disconnect/ }));

		await waitFor(() => expect(window.localStorage.getItem(SPONSOR_API_KEY_KEY)).toBeNull());
	});
});
