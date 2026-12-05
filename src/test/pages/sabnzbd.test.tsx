import SabnzbdSetupPage from '@/pages/sabnzbd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Route both calls the Test button makes: the token check and get_config. */
function routeFetch(
	token: { status?: number; body: unknown },
	config: { body: unknown } = {
		body: {
			config: {
				misc: { complete_dir: '/mnt/zurg/__all__', categories: ['*', 'movies', 'tv'] },
			},
		},
	}
) {
	return vi.fn().mockImplementation((url: string) =>
		String(url).startsWith('/api/realdebrid/validate-token')
			? Promise.resolve({
					ok: true,
					status: token.status ?? 200,
					json: async () => token.body,
				})
			: Promise.resolve({ ok: true, status: 200, json: async () => config.body })
	);
}

const field = (label: string) => screen.getByTestId(`field-${label}`);

/** The get_config URL the page sent, ignoring the token-check call. */
const sabCall = () =>
	vi
		.mocked(global.fetch)
		.mock.calls.map((c) => String(c[0]))
		.find((url) => url.startsWith('/api/sabnzbd'));

const setMountRoot = (value: string) =>
	fireEvent.change(screen.getByPlaceholderText('/mnt/zurg/__all__'), { target: { value } });

const setApiKey = (value: string) =>
	fireEvent.change(screen.getByPlaceholderText('Paste your Real-Debrid API token'), {
		target: { value },
	});

beforeEach(() => {
	vi.clearAllMocks();
	global.fetch = routeFetch({ body: { valid: true, username: 'ben', premium: true } }) as any;
});

describe('SABnzbd setup page', () => {
	it('builds the URL Base from the mount root', () => {
		render(<SabnzbdSetupPage />);
		expect(within(field('URL Base')).getByText('api/sabnzbd/mnt/zurg/__all__')).toBeTruthy();

		setMountRoot('/data/media/');
		expect(within(field('URL Base')).getByText('api/sabnzbd/data/media')).toBeTruthy();
	});

	// Radarr and Sonarr send no Username once API Key is set, so a mount root
	// left there never reaches DMM: every path has to ride in the URL Base.
	it.each([
		['a Windows path', 'D:\\zurg\\nzbs', 'api/sabnzbd/D:/zurg/nzbs'],
		['a Windows path with a space', 'D:\\My Zurg\\nzbs', 'api/sabnzbd/D:/My Zurg/nzbs'],
		['a path with a space', '/mnt/my mount', 'api/sabnzbd/mnt/my mount'],
	])('puts %s in the URL Base and leaves Username blank', (_label, value, urlBase) => {
		render(<SabnzbdSetupPage />);
		setMountRoot(value);

		expect(within(field('URL Base')).getByText(urlBase)).toBeTruthy();
		expect(within(field('Username')).getByText('(leave blank)')).toBeTruthy();
	});

	it('tells a Windows user who set up the old way to move the path', () => {
		render(<SabnzbdSetupPage />);
		setMountRoot('D:\\zurg');
		expect(screen.getByText(/never send Username once API Key is set/)).toBeTruthy();
	});

	it('asks for a drive letter instead of a network share', () => {
		render(<SabnzbdSetupPage />);
		setMountRoot('\\\\nas\\zurg');
		expect(within(field('URL Base')).getByText('api/sabnzbd')).toBeTruthy();
		expect(screen.getByText(/Map it to a drive letter/)).toBeTruthy();
	});

	it('states the shared daily allowance and where a sponsor puts their key', () => {
		render(<SabnzbdSetupPage />);
		// Radarr and Sonarr never send Password once API Key is set.
		expect(within(field('Password')).getByText('(leave blank)')).toBeTruthy();
		expect(screen.getByText(/leave out the Password/)).toBeTruthy();
		expect(screen.getByText(/300 GB of Usenet/)).toBeTruthy();
		expect(screen.getByText('2 TB')).toBeTruthy();
	});

	it('leaves Username blank for a plain mount root', () => {
		render(<SabnzbdSetupPage />);
		expect(within(field('Username')).getByText('(leave blank)')).toBeTruthy();
	});

	it('never renders the token until it is revealed', () => {
		render(<SabnzbdSetupPage />);
		setApiKey('SECRETRDTOKEN');

		expect(within(field('API Key')).queryByText('SECRETRDTOKEN')).toBeNull();
		fireEvent.click(screen.getByLabelText('Show token'));
		expect(within(field('API Key')).getByText('SECRETRDTOKEN')).toBeTruthy();
	});

	it("puts a sponsor's DMM API key in the API Key field after the token", async () => {
		const dmmKey = 'c'.repeat(64);
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		render(<SabnzbdSetupPage />);
		setApiKey('RDTOKEN');
		fireEvent.change(screen.getByLabelText(/Sponsors: your DMM API key/), {
			target: { value: ` ${dmmKey} ` },
		});

		expect(within(field('API Key')).queryByText(`RDTOKEN,${dmmKey}`)).toBeNull();
		fireEvent.click(within(field('API Key')).getByLabelText('Copy API Key'));
		await waitFor(() => expect(copied).toHaveBeenCalledWith(`RDTOKEN,${dmmKey}`));
		fireEvent.click(screen.getByLabelText('Show token'));
		expect(within(field('API Key')).getByText(`RDTOKEN,${dmmKey}`)).toBeTruthy();

		fireEvent.click(screen.getByText('Test these settings'));
		expect(await screen.findByText('The download client answered')).toBeTruthy();
		expect(sabCall()).toBe(
			`/api/sabnzbd/mnt/zurg/__all__/api?mode=get_config&apikey=RDTOKEN%2C${dmmKey}`
		);
		const tokenCall = vi
			.mocked(global.fetch)
			.mock.calls.find((c) => String(c[0]).startsWith('/api/realdebrid/validate-token'));
		expect(JSON.parse(String(tokenCall![1]!.body))).toEqual({ token: 'RDTOKEN' });
	});

	it('flags a DMM API key that cannot be one', () => {
		render(<SabnzbdSetupPage />);
		fireEvent.change(screen.getByLabelText(/Sponsors: your DMM API key/), {
			target: { value: 'not-a-key' },
		});
		expect(screen.getByText(/That is not a DMM API key/)).toBeTruthy();
	});

	it('tests with the mount root in the path', async () => {
		render(<SabnzbdSetupPage />);
		setApiKey('RDTOKEN');
		fireEvent.click(screen.getByText('Test these settings'));

		expect(await screen.findByText('The download client answered')).toBeTruthy();
		expect(sabCall()).toBe('/api/sabnzbd/mnt/zurg/__all__/api?mode=get_config&apikey=RDTOKEN');
	});

	it('tests a Windows root in the path, as Radarr will send it', async () => {
		global.fetch = routeFetch(
			{ body: { valid: true, username: 'ben', premium: true } },
			{ body: { config: { misc: { complete_dir: 'D:\\zurg', categories: [] } } } }
		) as any;
		render(<SabnzbdSetupPage />);
		setMountRoot('D:\\zurg');
		setApiKey('RDTOKEN');
		fireEvent.click(screen.getByText('Test these settings'));

		await waitFor(() => expect(sabCall()).toBeTruthy());
		expect(sabCall()).toBe('/api/sabnzbd/D:/zurg/api?mode=get_config&apikey=RDTOKEN');
	});

	it('reports the categories the service actually offers', async () => {
		global.fetch = routeFetch(
			{ body: { valid: true, username: 'ben', premium: true } },
			{ body: { config: { misc: { complete_dir: '/x', categories: ['films', 'series'] } } } }
		) as any;
		render(<SabnzbdSetupPage />);
		setApiKey('RDTOKEN');
		fireEvent.click(screen.getByText('Test these settings'));

		expect(await screen.findByText(/Categories offered: films, series/)).toBeTruthy();
	});

	// The failure neither *arr's Test nor the endpoint itself can detect.
	it('catches a token Real-Debrid rejects, even though the endpoint accepts it', async () => {
		global.fetch = routeFetch({ body: { valid: false } }) as any;
		render(<SabnzbdSetupPage />);
		setApiKey('WRONGTOKEN');
		fireEvent.click(screen.getByText('Test these settings'));

		expect(await screen.findByText('Real-Debrid did not accept this token')).toBeTruthy();
		// ...while the download client itself still answers fine.
		expect(screen.getByText('The download client answered')).toBeTruthy();
	});

	it('warns when the account is not premium', async () => {
		global.fetch = routeFetch({
			body: { valid: true, username: 'ben', premium: false },
		}) as any;
		render(<SabnzbdSetupPage />);
		setApiKey('RDTOKEN');
		fireEvent.click(screen.getByText('Test these settings'));

		expect(await screen.findByText(/not premium/)).toBeTruthy();
	});

	it('names the account the releases will land in', async () => {
		render(<SabnzbdSetupPage />);
		setApiKey('RDTOKEN');
		fireEvent.click(screen.getByText('Test these settings'));

		expect(await screen.findByText(/Real-Debrid accepted the token \(ben\)/)).toBeTruthy();
	});

	it('surfaces a SABnzbd rejection verbatim', async () => {
		global.fetch = routeFetch(
			{ body: { valid: true, username: 'ben', premium: true } },
			{ body: { status: false, error: 'SABnzbd API is disabled' } }
		) as any;
		render(<SabnzbdSetupPage />);
		setApiKey('RDTOKEN');
		fireEvent.click(screen.getByText('Test these settings'));

		expect(await screen.findByText('SABnzbd API is disabled')).toBeTruthy();
	});

	it('refuses to test without a token, so no empty call is made', () => {
		render(<SabnzbdSetupPage />);
		fireEvent.click(screen.getByText('Test these settings'));
		expect(global.fetch).not.toHaveBeenCalled();
	});

	// A check that could not run must never be reported as a bad token.
	it('says nothing about the token when the check itself fails', async () => {
		global.fetch = routeFetch({ status: 502, body: { error: 'unreachable' } }) as any;
		render(<SabnzbdSetupPage />);
		setApiKey('RDTOKEN');
		fireEvent.click(screen.getByText('Test these settings'));

		expect(await screen.findByText('Could not check the token right now')).toBeTruthy();
		expect(screen.getByText(/says nothing about your token/)).toBeTruthy();
		expect(screen.queryByText('Real-Debrid did not accept this token')).toBeNull();
	});
	it('points people with no mount at zurg, public build first', () => {
		render(<SabnzbdSetupPage />);

		const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
		expect(href('zurg-public')).toBe('https://github.com/debridmediamanager/zurg-public');
		expect(href('zurg nightly builds')).toBe('https://github.com/debridmediamanager/zurg');
		expect(href('sponsorship')).toBe(
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/sabnzbd'
		);
		// The nightly repo is private, so say so next to the link rather than
		// letting people click into a 404.
		expect(screen.getByText(/the repo is private/)).toBeTruthy();
	});
});
