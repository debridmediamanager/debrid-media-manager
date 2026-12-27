import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MainActions } from './MainActions';

vi.mock('next/link', () => ({
	__esModule: true,
	default: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));

describe('MainActions', () => {
	const baseRdUser = {
		id: 1,
		username: 'tester',
		email: 'tester@example.com',
		points: 0,
		locale: 'en',
		avatar: '',
		type: 'premium' as const,
		premium: 1,
		expiration: '2099-01-01',
	};

	const baseTbUser = {
		id: 1,
		created_at: '2024-01-01T00:00:00Z',
		updated_at: '2024-01-01T00:00:00Z',
		email: 'tester@example.com',
		plan: 1,
		total_downloaded: 0,
		customer: 'cus_123',
		server: 1,
		is_subscribed: true,
		premium_expires_at: '2099-01-01',
		cooldown_until: '',
		auth_id: 'auth_123',
		user_referral: 'ref_123',
		base_email: 'tester@example.com',
	};

	it('always renders library and hash list links', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const libraryLink = screen.getByRole('link', { name: /library/i });
		expect(libraryLink.getAttribute('href')).toBe('/library');

		const hashListLink = screen.getByRole('link', { name: /hash lists/i });
		expect(hashListLink.getAttribute('href')).toBe('https://hashlists.debridmediamanager.com');
		expect(hashListLink.getAttribute('target')).toBe('_blank');
	});

	// All three of this row's destinations dead-end without a provider account:
	// /library, which `withAuth` sends a guest straight back from, /albums,
	// which pushes anyone with no Real-Debrid token into /realdebrid/login - the
	// exact flow guest mode exists to skip - and the hash lists, whose every
	// action adds a torrent to a debrid service. A guest gets no row at all.
	it('leaves out the whole provider-only row for a guest', () => {
		const { container } = render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
				isGuest={true}
			/>
		);

		expect(screen.queryByRole('link', { name: /library/i })).toBeNull();
		expect(container.querySelector('a[href="/albums"]')).toBeNull();
		expect(screen.queryByRole('link', { name: /music/i })).toBeNull();

		expect(screen.queryByRole('link', { name: /hash lists/i })).toBeNull();
		expect(container.querySelector('.grid-cols-1, .grid-cols-3')).toBeNull();
	});

	it('keeps both for everybody else', () => {
		const { container } = render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		expect(container.querySelector('a[href="/library"]')).not.toBeNull();
		expect(container.querySelector('a[href="/albums"]')).not.toBeNull();
		expect(container.querySelector('a[href="/library"]')?.parentElement?.className).toContain(
			'grid-cols-3'
		);
	});

	it('shows RD cast action when only RD user is authenticated', () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const castLink = screen.getByRole('link', { name: /cast for real-debrid/i });
		expect(castLink.getAttribute('href')).toBe('/stremio');
	});

	it('shows TB cast action when only TB user is authenticated', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={baseTbUser}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const castLink = screen.getByRole('link', { name: /cast for torbox/i });
		expect(castLink.getAttribute('href')).toBe('/stremio-torbox');
	});

	it('shows AD cast action when only AD user is authenticated', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={true}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const castLink = screen.getByRole('link', { name: /cast for alldebrid/i });
		expect(castLink.getAttribute('href')).toBe('/stremio-alldebrid');
	});

	it('shows PM cast action when only PM user is authenticated', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={true}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const castLink = screen.getByRole('link', { name: /cast for premiumize/i });
		expect(castLink.getAttribute('href')).toBe('/stremio-premiumize');
	});

	it('shows EN cast action when signed in to Easynews', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				enUser={true}
				isLoading={false}
			/>
		);

		const castLink = screen.getByRole('link', { name: /cast for easynews/i });
		expect(castLink.getAttribute('href')).toBe('/stremio-easynews');
	});

	it('gives an Easynews-only guest its Cast button and nothing that needs a debrid account', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				enUser={true}
				isGuest={true}
				isLoading={false}
			/>
		);
		expect(screen.getByRole('link', { name: /cast for easynews/i })).toHaveAttribute(
			'href',
			'/stremio-easynews'
		);
		expect(screen.queryByRole('link', { name: /library/i })).toBeNull();
	});

	it('shows OC cast action when only OC user is authenticated', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={true}
				dlUser={false}
				isLoading={false}
			/>
		);

		const castLink = screen.getByRole('link', { name: /cast for offcloud/i });
		expect(castLink.getAttribute('href')).toBe('/stremio-offcloud');
	});

	// Two or more providers share a block of chips showing the full provider name,
	// each announced and titled "Cast for <name>". Codes like RD and EN were unclear.
	it.each([
		[
			{ pmUser: false, ocUser: false, dlUser: false, enUser: false },
			['Real-Debrid', 'TorBox', 'AllDebrid'],
		],
		[
			{ pmUser: true, ocUser: true, dlUser: true, enUser: true },
			[
				'Real-Debrid',
				'TorBox',
				'AllDebrid',
				'Premiumize',
				'Offcloud',
				'Debrid-Link',
				'Easynews',
			],
		],
	])('lays every cast provider out as named chips for %o', (flags, names) => {
		const { container } = render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={baseTbUser}
				adUser={true}
				pmUser={flags.pmUser}
				ocUser={flags.ocUser}
				dlUser={flags.dlUser}
				enUser={flags.enUser}
				isLoading={false}
			/>
		);

		const row = container.querySelector('a[href="/stremio"]')!.parentElement!;
		const chips = Array.from(row.querySelectorAll('a'));
		expect(chips.map((a) => a.textContent)).toEqual(names);
		for (const chip of chips) {
			expect(chip.getAttribute('aria-label')).toBe(`Cast for ${chip.textContent}`);
			expect(chip.getAttribute('title')).toBe(`Cast for ${chip.textContent}`);
		}
		expect(row.parentElement?.textContent).toMatch(/^Cast/);
		// Seven names cannot fit one phone-width line, so they must wrap.
		expect(row.className).toContain('flex-wrap');
	});

	it('keeps the full Cast button for a single provider', () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		expect(screen.getByRole('link', { name: /cast for real-debrid/i }).textContent).toBe(
			'Cast for Real-Debrid'
		);
		expect(screen.getByRole('link', { name: /cast for real-debrid/i }).className).toContain(
			'[#b5d496]'
		);
	});

	it('puts both status pages on one text line', () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={baseTbUser}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const rd = screen.getByRole('link', { name: 'Real-Debrid' });
		const tb = screen.getByRole('link', { name: 'TorBox' });
		expect(rd).toHaveAttribute('href', '/is-real-debrid-down-or-just-me');
		expect(tb).toHaveAttribute('href', '/is-torbox-down-or-just-me');
		expect(rd.parentElement).toBe(tb.parentElement);
		expect(rd.parentElement?.textContent).toBe('Status: Real-Debrid · TorBox');
	});

	it('shows both RD and TB cast actions when both users are authenticated', () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={baseTbUser}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const rdLink = screen.getByRole('link', { name: /cast for real-debrid/i });
		const tbLink = screen.getByRole('link', { name: /cast for torbox/i });
		expect(rdLink.getAttribute('href')).toBe('/stremio');
		expect(tbLink.getAttribute('href')).toBe('/stremio-torbox');
	});

	it('shows all three cast actions when all users are authenticated', () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={baseTbUser}
				adUser={true}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const rdLink = screen.getByRole('link', { name: /cast for real-debrid/i });
		const tbLink = screen.getByRole('link', { name: /cast for torbox/i });
		const adLink = screen.getByRole('link', { name: /cast for alldebrid/i });
		expect(rdLink.getAttribute('href')).toBe('/stremio');
		expect(tbLink.getAttribute('href')).toBe('/stremio-torbox');
		expect(adLink.getAttribute('href')).toBe('/stremio-alldebrid');
	});

	it('hides cast actions when no user is authenticated', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		expect(screen.queryByRole('link', { name: /cast for/i })).toBeNull();
	});

	// Usenet → RD transfers need no TorBox account, so gating this link on
	// RD *and* TB hid the Transfers page from everyone who only has RD — including
	// the users the send toast tells to go and watch their job there.
	it('links to Transfers for an RD user with no TorBox account', () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const link = screen.getByRole('link', { name: /transfers/i });
		expect(link.getAttribute('href')).toBe('/transfers');
	});

	it('still links to Transfers when both RD and TB are connected', () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={baseTbUser}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		expect(screen.getByRole('link', { name: /transfers/i }).getAttribute('href')).toBe(
			'/transfers'
		);
	});

	it('links a TorBox-only fulfiller to the request board', () => {
		// A user with no Real-Debrid at all, only TorBox: they are exactly who the
		// board is for, so the link is theirs even though Transfers is not.
		render(
			<MainActions
				rdUser={null}
				tbUser={baseTbUser}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		expect(screen.getByRole('link', { name: /requests/i }).getAttribute('href')).toBe(
			'/requests'
		);
		expect(screen.queryByRole('link', { name: /transfers/i })).toBeNull();
	});

	// AllDebrid stopped being a transfer source on 2026-09-01, so the board has
	// nothing an AllDebrid-only user can do.
	it('hides the request board from an AllDebrid-only user', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);
		expect(screen.queryByRole('link', { name: /requests/i })).toBeNull();
	});

	it('hides the request board from a Premiumize-only user, who has nothing to fulfil with', () => {
		// The uploader cannot source a transfer from Premiumize, so a Premiumize
		// user is not sent to the board at all.
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);
		expect(screen.queryByRole('link', { name: /requests/i })).toBeNull();
	});

	it('hides the request board from an Offcloud-only user, who has nothing to fulfil with', () => {
		// Offcloud reaches this component only to draw its cast button. Like
		// Premiumize, the uploader cannot source a transfer from it, so the
		// board's row stays gated on rd/tb/ad and an Offcloud-only login never
		// sees it - while still getting its Cast link.
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={true}
				dlUser={false}
				isLoading={false}
			/>
		);

		expect(screen.queryByRole('link', { name: /requests/i })).toBeNull();
		expect(screen.getByRole('link', { name: /cast for offcloud/i })).not.toBeNull();
	});

	it('shows DL cast action when only DL user is authenticated', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={true}
				isLoading={false}
			/>
		);

		const castLink = screen.getByRole('link', { name: /cast for debrid-link/i });
		expect(castLink.getAttribute('href')).toBe('/stremio-debridlink');
	});

	it('hides the request board from a Debrid-Link-only user, who has nothing to fulfil with', () => {
		// Debrid-Link reaches this component only to draw its cast button. Like
		// Premiumize and Offcloud, the uploader cannot source a transfer from it.
		render(
			<MainActions
				rdUser={null}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={true}
				isLoading={false}
			/>
		);

		expect(screen.queryByRole('link', { name: /requests/i })).toBeNull();
		expect(screen.getByRole('link', { name: /cast for debrid-link/i })).not.toBeNull();
	});

	// Their own requests are listed there, and it is the only place that says
	// whether one was sent or failed.
	it('links a Real-Debrid-only user to Requests, where their own asks are', () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		expect(screen.getByRole('link', { name: /requests/i }).getAttribute('href')).toBe(
			'/requests'
		);
	});

	it('hides Transfers without Real-Debrid, since every transfer lands there', () => {
		render(
			<MainActions
				rdUser={null}
				tbUser={baseTbUser}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		expect(screen.queryByRole('link', { name: /transfers/i })).toBeNull();
	});

	it("puts one provider's Cast button and Watch in Kodi on the same row", () => {
		render(
			<MainActions
				rdUser={baseRdUser}
				tbUser={null}
				adUser={false}
				pmUser={false}
				ocUser={false}
				dlUser={false}
				isLoading={false}
			/>
		);

		const cast = screen.getByRole('link', { name: /cast for real-debrid/i });
		const kodi = screen.getByRole('link', { name: /watch in kodi/i });
		expect(cast.parentElement).toBe(kodi.parentElement);
		expect(kodi.parentElement?.className).toContain('sm:grid-cols-2');
		// "Cast for Real-Debrid" is wider than half a 320px phone.
		expect(kodi.parentElement?.className).toContain('grid-cols-[auto_1fr]');
		expect(kodi.className).not.toContain('gray');
	});
});
