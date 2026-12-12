import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/allDebridCastApiClient', () => ({
	syncAllDebridCastSettings: vi.fn().mockResolvedValue('cast-token'),
}));

vi.mock('../utils/torboxCastApiClient', () => ({
	updateTorBoxSizeLimits: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../utils/easynewsCastApiClient', () => ({
	updateEasynewsCastSettings: vi.fn(),
	saveEasynewsCastProfile: vi.fn().mockResolvedValue('en-user'),
}));

vi.mock('../utils/browserStorage', () => ({
	getLocalStorageItemOrDefault: vi.fn((_key: string, fallback: string) => fallback),
	getLocalStorageBoolean: vi.fn((_key: string, fallback: boolean) => fallback),
	getLocalStorageString: vi.fn((key: string) => {
		const value = window.localStorage.getItem(key);
		if (value === null) return null;
		try {
			const parsed = JSON.parse(value);
			return typeof parsed === 'string' ? parsed : value;
		} catch {
			return value;
		}
	}),
}));

vi.mock('../utils/settings', () => ({
	defaultMovieSize: '0',
	defaultEpisodeSize: '0',
	defaultOtherStreamsLimit: '5',
}));

import { syncAllDebridCastSettings } from '../utils/allDebridCastApiClient';
import {
	saveEasynewsCastProfile,
	updateEasynewsCastSettings,
} from '../utils/easynewsCastApiClient';
import { updateTorBoxSizeLimits } from '../utils/torboxCastApiClient';
import { CastSettingsPanel } from './CastSettingsPanel';

const mockLocalStorage: Record<string, string> = {};

describe('CastSettingsPanel', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		Object.keys(mockLocalStorage).forEach((key) => delete mockLocalStorage[key]);
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(
			(key: string) => mockLocalStorage[key] ?? null
		);
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key: string, value: string) => {
			mockLocalStorage[key] = value;
		});
		global.fetch = vi.fn().mockResolvedValue({ ok: true });
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('renders the settings panel with title and icon', () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		expect(screen.getByText('Cast Settings')).toBeInTheDocument();
	});

	it('renders all form controls', () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		expect(screen.getByText('Max movie size')).toBeInTheDocument();
		expect(screen.getByText('Max episode size')).toBeInTheDocument();
		expect(screen.getByText('Other streams limit')).toBeInTheDocument();
		expect(screen.getByText(/Hide.*Cast a file inside a torrent.*option/)).toBeInTheDocument();
	});

	it('names Easynews files, not torrents, on the Easynews Cast page', () => {
		render(<CastSettingsPanel service="en" accentColor="blue" />);
		expect(screen.getByText('Hide "Cast a file from Easynews" option')).toBeInTheDocument();
		expect(
			screen.getByText("Limits streams from your Easynews search and other users' casts")
		).toBeInTheDocument();
		expect(screen.queryByText(/torrent/i)).not.toBeInTheDocument();
	});

	it('updates movie size and saves to localStorage', () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const selects = screen.getAllByRole('combobox');
		const movieSelect = selects[0];
		fireEvent.change(movieSelect, { target: { value: '15' } });
		expect(mockLocalStorage['settings:movieMaxSize']).toBe('15');
	});

	it('updates episode size and saves to localStorage', () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const selects = screen.getAllByRole('combobox');
		const episodeSelect = selects[1];
		fireEvent.change(episodeSelect, { target: { value: '3' } });
		expect(mockLocalStorage['settings:episodeMaxSize']).toBe('3');
	});

	it('updates other streams limit and saves to localStorage', () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const selects = screen.getAllByRole('combobox');
		const streamsSelect = selects[2];
		fireEvent.change(streamsSelect, { target: { value: '2' } });
		expect(mockLocalStorage['settings:otherStreamsLimit']).toBe('2');
	});

	it('updates hide cast option and saves to localStorage', () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const checkbox = screen.getByRole('checkbox', { name: /Hide .*Cast a file/ });
		fireEvent.click(checkbox);
		expect(mockLocalStorage['settings:hideCastOption']).toBe('true');
	});

	it('saves Hide 4K for suggestions separately from hiding the cast action', async () => {
		mockLocalStorage['tb:apiKey'] = '"tb-key"';
		render(<CastSettingsPanel service="tb" accentColor="purple" />);
		const toggle = screen.getByRole('checkbox', { name: 'Hide 4K suggestions' });
		expect(toggle).not.toBeChecked();
		for (const on of [true, false]) {
			fireEvent.click(toggle);
			expect(mockLocalStorage['settings:hide4k:tb']).toBe(String(on));
			await waitFor(() =>
				expect(updateTorBoxSizeLimits).toHaveBeenLastCalledWith(
					'tb-key',
					undefined,
					undefined,
					undefined,
					undefined,
					on
				)
			);
		}
	});

	it('calls fetch API for rd service when castToken is present', async () => {
		mockLocalStorage['rd:castToken'] = 'test-token';
		mockLocalStorage['rd:clientId'] = '"test-client-id"';
		mockLocalStorage['rd:clientSecret'] = '"test-client-secret"';
		mockLocalStorage['rd:refreshToken'] = '"test-refresh-token"';

		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const selects = screen.getAllByRole('combobox');
		fireEvent.change(selects[0], { target: { value: '30' } });

		await waitFor(() => {
			expect(global.fetch).toHaveBeenCalledWith(
				'/api/stremio/cast/updateSizeLimits',
				expect.objectContaining({
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
				})
			);
		});
	});

	// The Real-Debrid path is the only one that talks to the endpoint with a raw
	// fetch instead of a cast API client, and it was the only one omitting the
	// sponsor token. The server then applied the non-sponsor ceiling of 5 and
	// 400d the raised limit this very panel had just offered to a sponsor.
	it('sends the sponsor token with the rd settings update', async () => {
		const claims = {
			shortId: 'ZP1M',
			githubUsername: 'someone',
			sources: ['github'],
			keyVersion: 1,
			exp: Date.now() + 3_600_000,
		};
		const token = `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
		mockLocalStorage['dmm:sponsorToken'] = JSON.stringify(token);
		mockLocalStorage['rd:castToken'] = 'test-token';
		mockLocalStorage['rd:clientId'] = '"test-client-id"';
		mockLocalStorage['rd:clientSecret'] = '"test-client-secret"';

		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const selects = screen.getAllByRole('combobox');
		fireEvent.change(selects[0], { target: { value: '30' } });

		await waitFor(() => {
			expect(global.fetch).toHaveBeenCalledWith(
				'/api/stremio/cast/updateSizeLimits',
				expect.objectContaining({
					headers: expect.objectContaining({ 'x-dmm-sponsor': token }),
				})
			);
		});
	});

	it('offers a sponsor the raised other-streams ceiling', () => {
		const claims = {
			shortId: 'ZP1M',
			githubUsername: 'someone',
			sources: ['github'],
			keyVersion: 1,
			exp: Date.now() + 3_600_000,
		};
		mockLocalStorage['dmm:sponsorToken'] = JSON.stringify(
			`${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`
		);

		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const limitSelect = screen.getAllByRole('combobox')[2];
		expect(within(limitSelect).getByRole('option', { name: '10 streams' })).toBeInTheDocument();
	});

	// The sponsor range used to be missing from the list entirely, so a
	// non-sponsor saw a dropdown that stopped at 5 and nothing to say it went
	// further. It is shown and disabled now: same ceiling, visible perk.
	it('shows a non-sponsor the sponsor range, locked', () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const limitSelect = screen.getAllByRole('combobox')[2];
		expect(within(limitSelect).queryByRole('option', { name: '10 streams' })).toBeNull();
		const locked = within(limitSelect).getByRole('option', {
			name: '10 streams (sponsors only)',
		});
		expect(locked).toBeInTheDocument();
		expect(locked).toBeDisabled();
		const open = within(limitSelect).getByRole('option', { name: '5 streams' });
		expect(open).toBeInTheDocument();
		expect(open).not.toBeDisabled();
	});

	it('points a non-sponsor at gatekeeper for the raised ceiling', () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		expect(screen.getByRole('link', { name: 'gatekeeper' })).toHaveAttribute(
			'href',
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/cast-rd'
		);
	});

	it('calls updateTorBoxSizeLimits for tb service', async () => {
		mockLocalStorage['tb:apiKey'] = '"tb-key"';

		render(<CastSettingsPanel service="tb" accentColor="purple" />);
		const selects = screen.getAllByRole('combobox');
		fireEvent.change(selects[0], { target: { value: '5' } });

		await waitFor(() => {
			expect(updateTorBoxSizeLimits).toHaveBeenCalledWith(
				'tb-key',
				5,
				undefined,
				undefined,
				undefined,
				undefined
			);
		});
	});

	it('syncs ad settings through the cast token, not the api key', async () => {
		mockLocalStorage['ad:apiKey'] = '"ad-key"';
		mockLocalStorage['ad:castToken'] = '"cast-token"';

		render(<CastSettingsPanel service="ad" accentColor="yellow" />);
		const selects = screen.getAllByRole('combobox');
		fireEvent.change(selects[0], { target: { value: '3' } });

		await waitFor(() => {
			expect(syncAllDebridCastSettings).toHaveBeenCalledWith('cast-token', 'ad-key', {
				movieMaxSize: 3,
				episodeMaxSize: undefined,
				otherStreamsLimit: undefined,
				hideCastOption: undefined,
			});
		});
	});

	// The Easynews login stays home: a settings change goes by the cast id alone.
	it('syncs en settings through the cast token, and only falls back to the login', async () => {
		mockLocalStorage['en:castToken'] = '"en-user"';
		mockLocalStorage['en:account'] = JSON.stringify({ username: 'alice', password: 'pw' });
		vi.mocked(updateEasynewsCastSettings).mockResolvedValue(true);

		render(<CastSettingsPanel service="en" accentColor="blue" />);
		fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: '5' } });
		await waitFor(() =>
			expect(updateEasynewsCastSettings).toHaveBeenCalledWith('en-user', {
				movieMaxSize: 5,
				episodeMaxSize: undefined,
				otherStreamsLimit: undefined,
				hideCastOption: undefined,
			})
		);
		expect(saveEasynewsCastProfile).not.toHaveBeenCalled();

		// The profile is gone server-side: saved again with the login as the key.
		vi.mocked(updateEasynewsCastSettings).mockResolvedValue(false);
		fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: '3' } });
		await waitFor(() =>
			expect(saveEasynewsCastProfile).toHaveBeenCalledWith(btoa('alice:pw'), {
				movieMaxSize: 3,
				episodeMaxSize: undefined,
				otherStreamsLimit: undefined,
				hideCastOption: undefined,
			})
		);
	});

	it('applies correct color classes for each accent color', () => {
		const { rerender } = render(<CastSettingsPanel service="rd" accentColor="green" />);
		expect(screen.getByText('Cast Settings').className).toContain('green');

		rerender(<CastSettingsPanel service="ad" accentColor="yellow" />);
		expect(screen.getByText('Cast Settings').className).toContain('yellow');

		rerender(<CastSettingsPanel service="tb" accentColor="purple" />);
		expect(screen.getByText('Cast Settings').className).toContain('purple');
	});

	it('does not call server update when no credentials are present for rd', async () => {
		render(<CastSettingsPanel service="rd" accentColor="green" />);
		const selects = screen.getAllByRole('combobox');
		fireEvent.change(selects[0], { target: { value: '15' } });

		await new Promise((r) => setTimeout(r, 50));
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it('does not call server update when no api key for tb', async () => {
		render(<CastSettingsPanel service="tb" accentColor="purple" />);
		const selects = screen.getAllByRole('combobox');
		fireEvent.change(selects[0], { target: { value: '15' } });

		await new Promise((r) => setTimeout(r, 50));
		expect(updateTorBoxSizeLimits).not.toHaveBeenCalled();
	});

	it('does not call server update when no api key for ad', async () => {
		render(<CastSettingsPanel service="ad" accentColor="yellow" />);
		const selects = screen.getAllByRole('combobox');
		fireEvent.change(selects[0], { target: { value: '15' } });

		await new Promise((r) => setTimeout(r, 50));
		expect(syncAllDebridCastSettings).not.toHaveBeenCalled();
	});
});
