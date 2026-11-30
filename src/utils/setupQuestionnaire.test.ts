import { describe, expect, it } from 'vitest';
import {
	HOST_OPTIONS,
	NEED_OPTIONS,
	PLAYER_OPTIONS,
	PREFERENCE_OPTIONS,
	SETUP_GUIDE_URL,
	SOURCE_OPTIONS,
	hostChoiceReason,
	recommendSetup,
	type FreeSponsorFeature,
	type Host,
	type Need,
	type Player,
	type PlexRoute,
	type Preference,
	type SetupAnswers,
	type SetupSource,
} from './setupQuestionnaire';

const answers = (overrides: Partial<SetupAnswers> = {}): SetupAnswers => ({
	player: 'stremio',
	sources: ['real-debrid'],
	host: 'none',
	preference: 'on-demand',
	needs: [],
	...overrides,
});

describe('recommendSetup', () => {
	it('gives a newcomer with Stremio and Real-Debrid the hosted Cast route', () => {
		const result = recommendSetup(answers());

		expect(result.primaryRoute.id).toBe('dmm-cast-stremio');
		expect(result.primaryRoute.title).toBe('DMM Cast → Stremio');
		expect(result.setupLinks).toEqual(
			expect.arrayContaining([{ label: 'DMM Cast for Real-Debrid', href: '/stremio' }])
		);
		expect(result.components).toContain('DMM Cast addon → your player');
		expect(result.conflicts).toHaveLength(0);
	});

	it('keeps TorBox hosted NZBs distinct from a normal torrent account', () => {
		const result = recommendSetup(
			answers({ sources: ['torbox-hosted'], player: 'stremio', host: 'none' })
		);

		expect(result.primaryRoute.id).toBe('torbox-hosted-stremio');
		expect(result.prerequisites).toContain(
			"TorBox Pro. Submit NZBs from DMM's Usenet tab; finished downloads appear in TorBox Cast."
		);
		expect(result.sourceNotes.join(' ')).toMatch(/normal TorBox torrent subscription alone/i);
		expect(result.limits.join(' ')).toMatch(/finish and repair/i);
	});

	it("recommends Jellyfin's standalone NZB route for own NNTP", () => {
		const result = recommendSetup(
			answers({ player: 'jellyfin', sources: ['usenet'], host: 'existing' })
		);

		expect(result.primaryRoute.id).toBe('jellyfin-nzb-plugin');
		expect(result.components.join(' ')).toMatch(/standalone Jellyfin NZB plugin/i);
		expect(result.limits.join(' ')).toMatch(/PAR2/i);
		expect(result.setupLinks).toEqual(
			expect.arrayContaining([
				{
					label: 'DMM Jellyfin NZB setup',
					href: '/jellyfin',
				},
			])
		);
		expect(result.prerequisites.join(' ')).toMatch(/sponsorship/i);
	});

	it('requires a normal host for the Jellyfin NNTP route', () => {
		const result = recommendSetup(
			answers({ player: 'jellyfin', sources: ['usenet'], host: 'none' })
		);

		expect(result.conflicts.join(' ')).toMatch(/Jellyfin/i);
	});

	it('explains that Emby cannot consume own NNTP through the debrid plugin', () => {
		const result = recommendSetup(
			answers({ player: 'emby', sources: ['usenet'], host: 'none', preference: 'managed' })
		);

		expect(result.primaryRoute.id).toBe('resolve-constraints');
		expect(result.conflicts.join(' ')).toMatch(/needs a machine that stays on/i);
		expect(result.limits.join(' ')).toMatch(/distinct from TorBox hosted NZBs/i);
	});

	it('calls out the metadata boundary for HTTP-only rex', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'rex',
				sources: ['http-local'],
				host: 'willing',
				preference: 'managed',
			})
		);

		expect(result.primaryRoute.id).toBe('rex-http-plex');
		expect(result.prerequisites.join(' ')).toMatch(/feed producer/i);
		expect(result.limits.join(' ')).toMatch(/does not scan disks/i);
		expect(result.setupLinks).toEqual(
			expect.arrayContaining([
				{
					label: 'rex with any source',
					href: 'https://notes.debridmediamanager.com/rex/any-source/',
				},
			])
		);
	});

	it('keeps the full setup guide link last when the local-files route lists it first', () => {
		const result = recommendSetup(
			answers({
				sources: ['real-debrid', 'http-local'],
				host: 'existing',
				preference: 'arr',
			})
		);

		expect(result.setupLinks.length).toBeGreaterThan(1);
		expect(result.setupLinks.at(-1)).toEqual({
			label: 'Read the full setup guide',
			href: SETUP_GUIDE_URL,
		});
	});

	// rex for Android runs rex-addons, whose Stremio addon takes URL addons on the device.
	it('runs rex for Stremio URL addons on Android with rex for Android', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'rex',
				sources: ['url-addon'],
				host: 'android',
				preference: 'on-demand',
			})
		);

		expect(result.conflicts).toEqual([]);
		expect(result.primaryRoute.title).toBe('Stremio URL addons → rex on Android → Plex apps');
		expect(result.sponsorship.freeFeatures).toEqual(['rex']);
		expect(result.sponsorship.required).toEqual([]);
		expect(result.setupLinks[0]).toEqual({
			label: 'rex for Android guide',
			href: 'https://notes.debridmediamanager.com/rex/android/',
		});
	});

	it('does not treat Android as an Emby server host', () => {
		const result = recommendSetup(
			answers({ player: 'emby', sources: ['real-debrid'], host: 'android' })
		);

		expect(result.conflicts.join(' ')).toMatch(/Emby/i);
	});

	it('requires a host for zurg WebDAV with own NNTP', () => {
		const result = recommendSetup(
			answers({ player: 'webdav', sources: ['usenet'], host: 'none' })
		);

		expect(result.conflicts.join(' ')).toMatch(/zurg/i);
	});

	it('does not hide the no-host conflict from an arr user', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				preference: 'arr',
				host: 'none',
			})
		);

		expect(result.primaryRoute.id).toBe('resolve-constraints');
		expect(result.conflicts.join(' ')).toMatch(
			/arr workflow needs an existing or willing full host/i
		);
	});

	it('keeps the selected Stremio playback route when arr is selected', () => {
		const result = recommendSetup(
			answers({
				player: 'stremio',
				sources: ['real-debrid'],
				host: 'willing',
				preference: 'arr',
			})
		);

		expect(result.components.join(' ')).toMatch(/zurg.*Stremio|Stremio.*zurg/i);
		expect(result.setupLinks.some((link) => /stremio/i.test(link.href))).toBe(true);
	});

	it('keeps the selected Jellyfin playback route when arr is selected', () => {
		const result = recommendSetup(
			answers({
				player: 'jellyfin',
				sources: ['real-debrid'],
				host: 'willing',
				preference: 'arr',
			})
		);

		expect(result.components.join(' ')).toMatch(/mount.*Jellyfin|Jellyfin.*mount/i);
		expect(result.setupLinks.some((link) => /sonarr-radarr/i.test(link.href))).toBe(true);
	});

	it('includes acquisition and Wanted guidance for an arr workflow', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['real-debrid'],
				host: 'willing',
				preference: 'arr',
			})
		);

		expect(result.setupLinks.some((link) => /sonarr-radarr/i.test(link.href))).toBe(true);
		expect(result.setupLinks.some((link) => /acquisition/i.test(link.href))).toBe(true);
	});

	it('keeps Easynews web access separate from an own NNTP account', () => {
		const result = recommendSetup(
			answers({ sources: ['easynews', 'usenet'], player: 'stremio' })
		);

		expect(result.sourceNotes.join(' ')).toMatch(/Easynews is a web account/i);
		expect(result.sourceNotes.join(' ')).toMatch(/separate source/i);
	});

	it('preserves requirements when several sources are selected', () => {
		const result = recommendSetup(
			answers({
				sources: ['real-debrid', 'usenet', 'http-local'],
				player: 'plex',
				plexRoute: 'rex',
				host: 'willing',
				preference: 'managed',
			})
		);

		expect(result.sourceNotes.join(' ')).toMatch(/Multiple sources can coexist/i);
		expect(result.sourceNotes.join(' ')).toMatch(/HTTP file or local disk/i);
		expect(result.components.join(' ')).toMatch(/zurg/i);
		expect(result.components.join(' ')).toMatch(/HTTP|local/i);
		expect(result.setupLinks.some((link) => /zurg|rex/i.test(link.label))).toBe(true);
		expect(result.sourceCoverage).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: 'real-debrid', status: 'integrated' }),
				expect.objectContaining({ source: 'usenet', status: 'integrated' }),
				expect.objectContaining({ source: 'http-local', status: 'integrated' }),
			])
		);
	});

	it('keeps direct Usenet visible beside a debrid Stremio route', () => {
		const result = recommendSetup(
			answers({ player: 'stremio', sources: ['real-debrid', 'usenet'], host: 'willing' })
		);

		expect(result.components.join(' ')).toMatch(/DMM Cast/i);
		expect(result.components.join(' ')).toMatch(/zurg.*Usenet|Usenet.*zurg/i);
		expect(result.setupLinks.some((link) => /zurg/i.test(link.label))).toBe(true);
	});

	it('keeps TorBox hosted NZBs visible beside a Jellyfin debrid plugin', () => {
		const result = recommendSetup(
			answers({
				player: 'jellyfin',
				sources: ['real-debrid', 'torbox-hosted'],
				host: 'willing',
			})
		);

		expect(result.components.join(' ')).toMatch(/provider plugin/i);
		expect(result.components.join(' ')).toMatch(/TorBox.*zurg|zurg.*TorBox/i);
		expect(result.sourceNotes.join(' ')).toMatch(/TorBox Pro/i);
		expect(result.sourceCoverage).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: 'real-debrid', status: 'integrated' }),
				expect.objectContaining({ source: 'torbox-hosted', status: 'integrated' }),
			])
		);
	});

	it('uses the existing Plex server directly for local-only files', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['http-local'],
				host: 'existing',
			})
		);

		expect(result.primaryRoute.title).toMatch(/existing Plex/i);
		expect(result.components.join(' ')).not.toMatch(/zurg/i);
	});

	it('keeps Kodi local files as the simplest route', () => {
		const result = recommendSetup(
			answers({ player: 'kodi', sources: ['http-local'], host: 'none' })
		);

		expect(result.primaryRoute.title).toMatch(/local|HTTP|share/i);
		expect(result.conflicts).toHaveLength(0);
	});

	it('offers an existing share for a WebDAV or SMB player', () => {
		const result = recommendSetup(
			answers({ player: 'webdav', sources: ['http-local'], host: 'none' })
		);

		expect(result.components.join(' ')).toMatch(/WebDAV|SMB|share/i);
		expect(result.components.join(' ')).not.toMatch(/zurg/i);
	});

	it('bridges TorBox hosted NZBs to Emby through zurg', () => {
		const result = recommendSetup(
			answers({ player: 'emby', sources: ['torbox-hosted'], host: 'willing' })
		);

		expect(result.components.join(' ')).toMatch(/TorBox.*zurg|zurg.*TorBox/i);
		expect(result.setupLinks.some((link) => /zurg/i.test(link.label))).toBe(true);
	});

	it('bridges own NNTP to an external player through zurg', () => {
		const result = recommendSetup(
			answers({ player: 'external', sources: ['usenet'], host: 'willing' })
		);

		expect(result.primaryRoute.title).toMatch(/zurg/i);
		expect(result.components.join(' ')).toMatch(/NNTP|Usenet/i);
		expect(result.conflicts.join(' ')).not.toMatch(/Choose a provider/i);
	});

	it('requires sponsorship for the zurg to rex Plex route', () => {
		const result = recommendSetup(
			answers({ player: 'plex', plexRoute: 'rex', sources: ['real-debrid'], host: 'willing' })
		);

		expect(result.prerequisites.join(' ')).toMatch(/sponsorship/i);
	});

	it('asks for a real host before using rex with raw URL addons', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'rex',
				sources: ['url-addon'],
				host: 'none',
				preference: 'managed',
			})
		);

		expect(result.primaryRoute.id).toBe('resolve-constraints');
		expect(result.conflicts.join(' ')).toMatch(/rex and its source/i);
		expect(result.limits.join(' ')).toMatch(/raw torrent streams are incompatible/i);
	});
});

describe('URL addons are named as Stremio addons', () => {
	it('labels and describes the source as Stremio URL addons', () => {
		expect(SOURCE_OPTIONS.find(({ value }) => value === 'url-addon')).toEqual({
			value: 'url-addon',
			label: 'Existing Stremio URL addons',
			description: 'Stremio addons that already return playable HTTP streams.',
		});
		expect(recommendSetup(answers({ sources: ['url-addon'] })).sourceCoverage[0].label).toBe(
			'Existing Stremio URL addons'
		);
	});
});

describe('source coverage follows routes, not explanation wording', () => {
	it.each(['kodi', 'external'] as const)('uses a debrid account in %s', (player) => {
		expect(recommendSetup(answers({ player })).sourceCoverage[0].status).toBe('integrated');
	});
	it('uses an existing addon directly in Stremio', () => {
		expect(recommendSetup(answers({ sources: ['url-addon'] })).sourceCoverage[0].status).toBe(
			'integrated'
		);
	});
	it('does not require zurg for Cast alongside hosted TorBox NZBs', () => {
		const r = recommendSetup(answers({ sources: ['real-debrid', 'torbox-hosted'] }));
		expect(r.hostRequirement).toBe('none');
		expect(r.conflicts).toHaveLength(0);
	});
	it('keeps both NNTP and hosted NZBs in Stremio with their actual host requirements', () => {
		const r = recommendSetup(answers({ sources: ['usenet', 'torbox-hosted'] }));
		expect(r.hostRequirement).toBe('zurg');
		expect(r.conflicts.length).toBeGreaterThan(0);
	});
	it('adds the HTTP feed when rex also has URL addons', () => {
		const r = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'rex',
				sources: ['url-addon', 'http-local'],
				host: 'existing',
			})
		);
		expect(r.components.join(' ')).toMatch(/HTTP source/);
		expect(r.setupLinks.some((x) => x.href.endsWith('/rex/any-source/'))).toBe(true);
	});
	it('does not label local external playback as needing rex metadata', () => {
		const r = recommendSetup(answers({ player: 'external', sources: ['http-local'] }));
		expect(r.sourceCoverage[0].status).toBe('integrated');
		expect(r.sourceCoverage[0].requirements.join(' ')).not.toMatch(/rex/);
	});
});

describe('sponsorship benefits follow the selected route', () => {
	const ids = (bucket: 'required' | 'optional', result: ReturnType<typeof recommendSetup>) =>
		result.sponsorship[bucket].map((benefit) => benefit.id);

	it('requires only zurg for arr and offers both DMM indexers with the other upgrades', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['real-debrid', 'usenet'],
				host: 'willing',
				preference: 'arr',
			})
		);

		expect(ids('required', result)).toEqual(['zurg-nightly']);
		expect(ids('optional', result)).toEqual(
			expect.arrayContaining([
				'torznab',
				'newznab',
				'zurg-api-key',
				'wanted',
				'seerr',
				'uploader-priority',
				'sponsor-api',
				'remote-help',
				'discord-role',
			])
		);
	});

	it('shows Cast as a free route with only optional sponsor upgrades', () => {
		const result = recommendSetup(answers({ player: 'stremio', sources: ['real-debrid'] }));

		expect(ids('required', result)).toEqual([]);
		expect(ids('optional', result)).toEqual(
			expect.arrayContaining(['cast-streams', 'uploader-priority', 'discord-role'])
		);
		expect(result.sponsorship.freeFeatures).toContain('cast');
	});

	it.each(['stremio', 'kodi'] as const)(
		'offers ten other streams to %s, whose streams come from Cast',
		(player) => {
			const result = recommendSetup(answers({ player, sources: ['real-debrid'] }));

			expect(result.sponsorship.optional).toContainEqual({
				id: 'cast-streams',
				title: 'Ten other streams in Cast',
				detail: 'Raise the other-stream limit from five to ten per Cast profile, in Stremio and the Kodi addon.',
				href: '/stremio',
			});
			expect(result.sponsorship.freeFeatures).toContain('cast');
		}
	);

	// Settings' other-streams selector writes only the Real-Debrid, TorBox and AllDebrid Cast
	// profiles; every Cast page sets its own, so one Cast source links that page.
	it.each([
		['stremio', ['easynews'], '/stremio-easynews'],
		['kodi', ['premiumize'], '/stremio-premiumize'],
		['stremio', ['real-debrid'], '/stremio'],
		['stremio', ['torbox-hosted'], '/stremio-torbox'],
		['kodi', ['torbox-hosted'], '/stremio-torbox'],
		['stremio', ['torbox', 'torbox-hosted'], '/stremio-torbox'],
	] as const)(
		'links the ten-stream perk for %s with %j to its Cast page',
		(player, sources, href) => {
			const cast = recommendSetup(
				answers({ player, sources: [...sources] })
			).sponsorship.optional.find(({ id }) => id === 'cast-streams');

			expect(cast?.href).toBe(href);
			expect(cast?.detail).toBe(
				'Raise the other-stream limit from five to ten per Cast profile, in Stremio and the Kodi addon.'
			);
		}
	);

	it('keeps Settings for the ten-stream perk across several Cast pages and says where the rest are set', () => {
		const cast = recommendSetup(
			answers({ player: 'stremio', sources: ['real-debrid', 'premiumize'] })
		).sponsorship.optional.find(({ id }) => id === 'cast-streams');

		expect(cast).toEqual({
			id: 'cast-streams',
			title: 'Ten other streams in Cast',
			detail: "Raise the other-stream limit from five to ten per Cast profile, in Stremio and the Kodi addon. Set it on each provider's Cast page; Settings covers Real-Debrid, TorBox and AllDebrid.",
			href: '/settings',
		});
	});

	// Settings writes no Premiumize, Offcloud, Debrid-Link or Easynews profile, so with none of
	// Real-Debrid, TorBox or AllDebrid the perk links the first Cast page and leaves Settings out.
	it.each(['stremio', 'kodi'] as const)(
		'links the first Cast page for the ten-stream perk in %s when Settings covers none of them',
		(player) => {
			const cast = recommendSetup(
				answers({ player, sources: ['premiumize', 'offcloud'] })
			).sponsorship.optional.find(({ id }) => id === 'cast-streams');

			expect(cast?.href).toBe('/stremio-premiumize');
			expect(cast?.detail).toBe(
				"Raise the other-stream limit from five to ten per Cast profile, in Stremio and the Kodi addon. Set it on each provider's Cast page."
			);
		}
	);

	it('offers the ten-stream perk to Kodi debrid and Easynews users, who read the Cast stream list', () => {
		const kodi = recommendSetup(answers({ player: 'kodi', sources: ['real-debrid'] }));
		expect(ids('optional', kodi)).toContain('cast-streams');

		const easynews = recommendSetup(answers({ player: 'kodi', sources: ['easynews'] }));
		expect(ids('optional', easynews)).toContain('cast-streams');
	});

	it('keeps rex and rex-stremio free when no sponsor-only backend is selected', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'rex',
				sources: ['url-addon'],
				host: 'willing',
			})
		);

		expect(ids('required', result)).toEqual([]);
		expect(ids('optional', result)).toEqual(
			expect.arrayContaining(['sponsor-api', 'remote-help', 'discord-role'])
		);
		expect(ids('required', result)).not.toContain('zurg-nightly');
		expect(result.sponsorship.freeFeatures).toContain('rex');
	});

	it('markets the standalone Jellyfin and Emby plugin gates as required', () => {
		const jellyfin = recommendSetup(
			answers({ player: 'jellyfin', sources: ['usenet'], host: 'existing' })
		);
		const emby = recommendSetup(
			answers({ player: 'emby', sources: ['real-debrid'], host: 'existing' })
		);

		expect(ids('required', jellyfin)).toContain('jellyfin-plugins');
		expect(ids('required', jellyfin)).not.toContain('zurg-nightly');
		expect(ids('optional', jellyfin)).not.toContain('remote-help');
		expect(ids('required', emby)).toContain('emby-plugins');
		expect(ids('required', emby)).not.toContain('zurg-nightly');
		expect(ids('optional', emby)).not.toContain('remote-help');
	});

	it.each([
		['android', false],
		['existing', true],
	] as const)(
		'offers remote help, which runs in a terminal, to Kodi with own Usenet on %s: %s',
		(host, offeredHelp) => {
			const result = recommendSetup(answers({ player: 'kodi', sources: ['usenet'], host }));

			expect(ids('optional', result).includes('remote-help')).toBe(offeredHelp);
		}
	);

	it('offers DMM Newznab as an optional indexer for Stremio direct Usenet search', () => {
		const result = recommendSetup(
			answers({ player: 'stremio', sources: ['usenet'], host: 'willing' })
		);

		expect(ids('required', result)).toEqual(['zurg-nightly']);
		expect(ids('optional', result)).toContain('newznab');
	});

	it('offers no zurg benefits for Easynews beside TorBox Cast without a host', () => {
		const result = recommendSetup(
			answers({ player: 'stremio', sources: ['easynews', 'torbox-hosted'], host: 'none' })
		);

		expect(ids('required', result)).toEqual([]);
		for (const id of ['zurg-nightly', 'zurg-api-key', 'wanted', 'sponsor-api', 'remote-help'])
			expect(ids('optional', result)).not.toContain(id);
	});

	it('offers DMM Wanted from Kodi as a title-level add for a running zurg host', () => {
		const result = recommendSetup(
			answers({ player: 'kodi', sources: ['real-debrid', 'easynews'], host: 'willing' })
		);

		expect(ids('optional', result)).toContain('wanted-kodi');
		expect(
			result.sponsorship.optional.find((benefit) => benefit.id === 'wanted-kodi')?.detail
		).toBe(
			'Add a film or show to your DMM Wanted list from the Kodi addon for zurg to fetch; this needs a running zurg host.'
		);
		// Pairing Kodi on /kodi is what gives the addon a sponsor's Wanted list.
		expect(
			result.sponsorship.optional.find((benefit) => benefit.id === 'wanted-kodi')?.href
		).toBe('/kodi');
	});

	it('offers DMM Newznab to non-arr Usenet routes', () => {
		const result = recommendSetup(answers({ player: 'external', sources: ['usenet'] }));

		expect(ids('required', result)).toContain('zurg-nightly');
		expect(ids('optional', result)).toContain('newznab');
	});

	it('adds Wanted but not Seerr for a family zurg setup without a media server', () => {
		const result = recommendSetup(
			answers({
				player: 'webdav',
				sources: ['real-debrid'],
				host: 'willing',
				needs: ['family'],
			})
		);

		expect(ids('optional', result)).toContain('wanted');
		expect(ids('optional', result)).not.toContain('seerr');
	});

	it('keeps uploader priority limited to Real-Debrid hosted transfers', () => {
		const rd = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['real-debrid'],
				host: 'willing',
				preference: 'arr',
			})
		);
		const usenet = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['usenet'],
				host: 'willing',
				preference: 'arr',
			})
		);
		const torbox = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['torbox-hosted'],
				host: 'willing',
				preference: 'arr',
			})
		);

		expect(ids('optional', rd)).toContain('uploader-priority');
		expect(
			rd.sponsorship.optional.find((benefit) => benefit.id === 'uploader-priority')?.detail
		).toBe(
			"Priority and 2 TB of Usenet a day instead of 300 GB on DMM's hosted NZB uploader, plus three torrent jobs at once instead of one."
		);
		expect(ids('optional', usenet)).not.toContain('uploader-priority');
		expect(ids('optional', torbox)).not.toContain('uploader-priority');
	});

	it('deduplicates benefits across mixed provider routes', () => {
		const result = recommendSetup(
			answers({
				player: 'jellyfin',
				sources: ['real-debrid', 'all-debrid'],
				host: 'existing',
				preference: 'managed',
			})
		);
		const allIds = [...ids('required', result), ...ids('optional', result)];

		expect(ids('required', result)).toEqual(['jellyfin-plugins']);
		expect(new Set(allIds).size).toBe(allIds.length);
	});

	it('offers DMM Newznab to an arr user as an optional indexer', () => {
		const result = recommendSetup(
			answers({
				player: 'stremio',
				sources: ['usenet'],
				preference: 'arr',
				host: 'willing',
			})
		);

		expect(ids('required', result)).not.toContain('newznab');
		expect(ids('optional', result)).toContain('newznab');
	});

	it('keeps separate-only and no-source results free of sponsor-only claims', () => {
		const result = recommendSetup(
			answers({ player: 'stremio', sources: ['http-local'], host: 'none' })
		);
		const noSource = recommendSetup(answers({ player: 'stremio', sources: [] }));

		expect(ids('required', result)).toEqual([]);
		expect(ids('optional', result)).toEqual(['sponsor-benefits', 'discord-role']);
		expect(result.sponsorship.routeAvailable).toBe(false);
		expect(result.sponsorship.freeFeatures).toEqual([]);
		expect(ids('required', noSource)).toEqual([]);
		expect(ids('optional', noSource)).toEqual(['sponsor-benefits', 'discord-role']);
		expect(noSource.sponsorship.routeAvailable).toBe(false);
	});
});

describe('the sponsor box knows when no route uses a DMM tool', () => {
	// Files and addons the user already has run without DMM, zurg or rex.
	it.each([
		[{ sources: ['url-addon'] }, false],
		[{ sources: ['url-addon', 'http-local'] }, false],
		[
			{
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['http-local'],
				host: 'existing',
			},
			false,
		],
		// A provider's own WebDAV serves the player directly.
		[{ player: 'webdav', sources: ['real-debrid'], host: 'none' }, false],
		[{ sources: ['url-addon', 'real-debrid'] }, true],
		[{ player: 'plex', plexRoute: 'rex', sources: ['http-local'], host: 'existing' }, true],
	] satisfies [Partial<SetupAnswers>, boolean][])(
		'says whether %o uses one',
		(overrides, usesDmmTools) => {
			const { sponsorship } = recommendSetup(answers(overrides));

			expect(sponsorship.routeAvailable).toBe(true);
			expect(sponsorship.usesDmmTools).toBe(usesDmmTools);
		}
	);
});

describe('the sponsor box knows when a benefit for your accounts is listed', () => {
	// Uploader priority applies to a Real-Debrid account even on a route with no DMM tool; no other account has a benefit of its own.
	it.each([
		[{ sources: ['url-addon'] }, false],
		[
			{
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['http-local'],
				host: 'existing',
			},
			false,
		],
		[
			{
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['easynews', 'http-local'],
				host: 'existing',
			},
			false,
		],
		[{ player: 'webdav', sources: ['real-debrid'], host: 'none' }, true],
		[{ player: 'webdav', sources: ['all-debrid'], host: 'none' }, false],
		[{ sources: ['easynews'] }, false],
		[{ sources: ['torbox-hosted'] }, false],
		[{ sources: ['usenet'], host: 'existing' }, false],
	] satisfies [Partial<SetupAnswers>, boolean][])(
		'says whether %o lists one',
		(overrides, hasAccount) => {
			expect(recommendSetup(answers(overrides)).sponsorship.hasAccount).toBe(hasAccount);
		}
	);
});

describe('rex names rex-stremio as free only where it is offered', () => {
	const rexLimit =
		'rex is an independent server for Plex apps, not Plex Media Server. Check its tested-client compatibility.';
	it.each([
		[{ sources: ['usenet'] }, 'rex does not require sponsorship.', ['rex']],
		[
			{ sources: ['url-addon'] },
			'rex and rex-stremio do not require sponsorship.',
			['rex', 'rex-stremio'],
		],
		// Offered as "Without zurg: rex-stremio with a debrid stream addon".
		[
			{ sources: ['real-debrid'] },
			'rex and rex-stremio do not require sponsorship.',
			['rex', 'rex-stremio'],
		],
		[
			{ sources: ['real-debrid'], preference: 'arr' },
			'rex does not require sponsorship.',
			['rex'],
		],
		// With no source the summary names rex-stremio for Stremio URL addons.
		[{ sources: ['none'] }, 'rex and rex-stremio do not require sponsorship.', ['rex-stremio']],
	] satisfies [Partial<SetupAnswers>, string, FreeSponsorFeature[]][])(
		'says so for %o',
		(overrides, sentence, freeFeatures) => {
			const result = recommendSetup(
				answers({ player: 'plex', plexRoute: 'rex', host: 'existing', ...overrides })
			);

			expect(result.limits).toContain(`${rexLimit} ${sentence}`);
			expect(result.sponsorship.freeFeatures).toEqual(freeFeatures);
		}
	);
});

describe('rex-stremio with a DMM API key is offered wherever rex-stremio is', () => {
	const rexStremioKey = {
		id: 'rex-stremio-key',
		title: 'rex-stremio with your DMM API key',
		detail: 'rex-stremio skips ffprobe for a debrid stream of a torrent DMM already holds a probe of, so those titles reach rex in seconds.',
		href: 'https://notes.debridmediamanager.com/rex/stremio/',
	};
	it.each([
		[{ sources: ['url-addon'] }, true],
		[{ sources: ['real-debrid'] }, true],
		[{ sources: ['none'] }, true],
		[{ sources: ['usenet'] }, false],
		[{ sources: ['real-debrid'], preference: 'arr' }, false],
	] satisfies [Partial<SetupAnswers>, boolean][])('for %o: %s', (overrides, offered) => {
		const result = recommendSetup(
			answers({ player: 'plex', plexRoute: 'rex', host: 'existing', ...overrides })
		);

		expect(result.sponsorship.freeFeatures.includes('rex-stremio')).toBe(offered);
		if (offered) expect(result.sponsorship.optional).toContainEqual(rexStremioKey);
		else
			expect(result.sponsorship.optional.map(({ id }) => id)).not.toContain(
				'rex-stremio-key'
			);
	});
});

describe('constraints block unusable starting routes', () => {
	it('lists both missing arr prerequisites in one sentence', () => {
		const result = recommendSetup(answers({ sources: ['easynews'], preference: 'arr' }));

		expect(result.conflicts).toContain(
			'The arr workflow needs an existing or willing full host for Sonarr/Radarr and zurg, plus a supported debrid or NZB backend. Android and no host cannot run this workflow.'
		);
	});

	it('does not present arr as the starting route when the user has no source or host', () => {
		const result = recommendSetup({
			player: 'unsure',
			sources: ['none'],
			host: 'none',
			preference: 'arr',
			needs: ['family'],
		});

		expect(result.primaryRoute.id).toBe('resolve-constraints');
		expect(result.primaryRoute.title).toBe('Resolve the setup requirements first');
		expect(result.conflicts).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/arr.*supported debrid or NZB backend/i),
				expect.stringMatching(/existing or willing full host/i),
			])
		);
		expect(result.sponsorship.routeAvailable).toBe(false);
	});

	it('blocks arr when the selected sources cannot acquire releases', () => {
		const result = recommendSetup(
			answers({
				sources: ['easynews'],
				host: 'willing',
				preference: 'arr',
			})
		);

		expect(result.primaryRoute.id).toBe('resolve-constraints');
		expect(result.conflicts.join(' ')).toMatch(/arr.*supported debrid or NZB backend/i);
	});

	it('keeps arr executable when a mixed source set includes a supported backend', () => {
		const result = recommendSetup(
			answers({
				sources: ['real-debrid', 'easynews'],
				host: 'willing',
				preference: 'arr',
			})
		);

		expect(result.primaryRoute.id).toBe('arr-zurg');
		expect(result.conflicts).toHaveLength(0);
	});
});

describe('bounded recommendation compatibility matrix', () => {
	const sourceValues = SOURCE_OPTIONS.filter(({ value }) => value !== 'none').map(
		({ value }) => value as SetupSource
	);
	const sourceSubsets: SetupSource[][] = [['none']];
	for (let mask = 0; mask < 1 << sourceValues.length; mask += 1) {
		sourceSubsets.push(sourceValues.filter((_, index) => (mask & (1 << index)) !== 0));
	}

	const playerModes: Array<{ player: Player; plexRoute?: PlexRoute }> = [
		...PLAYER_OPTIONS.filter(({ value }) => value !== 'plex').map(({ value }) => ({
			player: value as Player,
		})),
		{ player: 'plex', plexRoute: 'existing-server' },
		{ player: 'plex', plexRoute: 'rex' },
		{ player: 'plex', plexRoute: 'either' },
	];
	const hostValues = HOST_OPTIONS.map(({ value }) => value as Host);
	const preferenceValues = PREFERENCE_OPTIONS.map(({ value }) => value as Preference);
	const needValues = NEED_OPTIONS.map(({ value }) => value as Need);
	const structuralCaseCount =
		sourceSubsets.length * playerModes.length * hostValues.length * preferenceValues.length;
	const needEvidence: Record<Need, RegExp> = {
		// zurg+rex on Android: the Plex apps on the device play anywhere.
		remote: /secure(ly)? reachable|Hosted Cast\/direct playback|play anywhere/i,
		family: /provider IP and concurrency/i,
		offline: /offline copies/i,
		subtitles: /subtitle/i,
		mixed: /local files/i,
	};

	function assertInvariants(result: ReturnType<typeof recommendSetup>, input: SetupAnswers) {
		const context = JSON.stringify(input);
		const fail = (reason: string): never => {
			throw new Error(`${reason}; case=${context}`);
		};
		const selectedSources = [...new Set(input.sources)].filter((source) => source !== 'none');
		const coveredSources = result.sourceCoverage.map(({ source }) => source);
		if (
			coveredSources.length !== selectedSources.length ||
			new Set(coveredSources).size !== coveredSources.length ||
			selectedSources.some((source) => !coveredSources.includes(source))
		)
			fail('source coverage is not exactly one entry for every selected source');

		const benefitIds = [...result.sponsorship.required, ...result.sponsorship.optional].map(
			({ id }) => id
		);
		if (new Set(benefitIds).size !== benefitIds.length)
			fail('sponsorship benefits contain a duplicate');
		const requiredIds = new Set(result.sponsorship.required.map(({ id }) => id));
		if (result.sponsorship.optional.some(({ id }) => requiredIds.has(id)))
			fail('a required sponsorship benefit is also optional');
		if (new Set(result.setupLinks.map(({ href }) => href)).size !== result.setupLinks.length)
			fail('setup links contain a duplicate href');

		const integrated = result.sourceCoverage.some(({ status }) => status === 'integrated');
		const expectedAvailable = integrated && result.conflicts.length === 0;
		if (result.sponsorship.routeAvailable !== expectedAvailable)
			fail('route availability does not reflect integrated coverage and conflicts');
		if (result.conflicts.length && result.primaryRoute.id !== 'resolve-constraints')
			fail('a conflicting recommendation still has an executable starting route');
		if (!result.conflicts.length && result.primaryRoute.id === 'resolve-constraints')
			fail('a conflict-free recommendation is blocked');

		if (input.host === 'none' && result.hostRequirement !== 'none' && !result.conflicts.length)
			fail('a no-host route has a host requirement without a conflict');
		// rex on Android takes zurg (zurg+rex) and addons (rex-addons), never arr or a mounted server.
		const zurgRex =
			input.player === 'plex' &&
			(input.plexRoute === 'rex' || input.plexRoute === 'either') &&
			input.preference !== 'arr';
		if (
			input.host === 'android' &&
			result.hostRequirement === 'server' &&
			!result.conflicts.length &&
			!zurgRex
		)
			fail('an Android route requiring a full server is not blocked');
		if (
			input.host === 'android' &&
			zurgRex &&
			result.conflicts.some((conflict) =>
				/full server host|normal host for rex/.test(conflict)
			)
		)
			fail('zurg+rex Android is blocked as if it could not run rex');
		if (
			input.preference === 'arr' &&
			input.host !== 'existing' &&
			input.host !== 'willing' &&
			!result.conflicts.some((conflict) =>
				/arr workflow.*existing or willing full host/i.test(conflict)
			)
		)
			fail('arr without a full host has no explicit host conflict');
	}

	function forEachStructuralCase(
		callback: (
			mode: { player: Player; plexRoute?: PlexRoute },
			sources: SetupSource[],
			host: Host,
			preference: Preference
		) => void
	) {
		for (const mode of playerModes) {
			for (const sources of sourceSubsets) {
				for (const host of hostValues) {
					for (const preference of preferenceValues) {
						callback(mode, sources, host, preference);
					}
				}
			}
		}
	}

	it(`preserves route and sponsor invariants across ${structuralCaseCount} player/source/host/workflow cases`, () => {
		let cases = 0;
		forEachStructuralCase((mode, sources, host, preference) => {
			const input: SetupAnswers = {
				player: mode.player,
				plexRoute: mode.plexRoute,
				sources,
				host,
				preference,
				needs: [],
			};
			assertInvariants(recommendSetup(input), input);
			cases += 1;
		});
		expect(cases).toBe(structuralCaseCount);
	});

	it(
		`keeps the same invariants for every need combination across the structural matrix (${structuralCaseCount * (1 << needValues.length)} cases)`,
		{ timeout: 360_000 },
		() => {
			let cases = 0;
			forEachStructuralCase((mode, sources, host, preference) => {
				const baseline = recommendSetup({
					player: mode.player,
					plexRoute: mode.plexRoute,
					sources,
					host,
					preference,
					needs: [],
				});
				const baselineStable = JSON.stringify({
					primaryRoute: baseline.primaryRoute,
					hostRequirement: baseline.hostRequirement,
					conflicts: baseline.conflicts,
					routeAvailable: baseline.sponsorship.routeAvailable,
					coverage: baseline.sourceCoverage.map(({ source, status }) => [source, status]),
				});
				for (let mask = 0; mask < 1 << needValues.length; mask += 1) {
					const input: SetupAnswers = {
						player: mode.player,
						plexRoute: mode.plexRoute,
						sources,
						host,
						preference,
						needs: needValues.filter((_, index) => (mask & (1 << index)) !== 0),
					};
					const result = recommendSetup(input);
					const resultStable = JSON.stringify({
						primaryRoute: result.primaryRoute,
						hostRequirement: result.hostRequirement,
						conflicts: result.conflicts,
						routeAvailable: result.sponsorship.routeAvailable,
						coverage: result.sourceCoverage.map(({ source, status }) => [
							source,
							status,
						]),
					});
					if (resultStable !== baselineStable)
						throw new Error(
							`optional needs changed route, host or availability; case=${JSON.stringify(input)}`
						);
					const optionalNeeds = result.optionalNeeds.join(' ');
					// Provider IP rules apply only to a provider account, so family can add nothing.
					const provider = sources.some(
						(source) => !['none', 'url-addon', 'http-local'].includes(source)
					);
					for (const need of needValues) {
						const present =
							input.needs.includes(need) && (need !== 'family' || provider);
						const evidenced = needEvidence[need].test(optionalNeeds);
						if (present && !evidenced)
							throw new Error(
								`need output coverage mismatch for ${need}; case=${JSON.stringify(input)}`
							);
					}
					cases += 1;
				}
			});
			expect(cases).toBe(structuralCaseCount * (1 << needValues.length));
		}
	);
});

describe('a source the player cannot use stays beside the route', () => {
	it('keeps Cast for Stremio and Real-Debrid when HTTP files are also selected', () => {
		const result = recommendSetup(answers({ sources: ['real-debrid', 'http-local'] }));

		expect(result.primaryRoute.id).toBe('dmm-cast-stremio');
		expect(result.sourceCoverage).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: 'http-local', status: 'separate' }),
			])
		);
		expect(result.conflicts).toEqual([]);
	});

	it('shows the separate HTTP route when it is the only source for Stremio', () => {
		const result = recommendSetup(answers({ sources: ['http-local'] }));

		expect(result.primaryRoute.id).toBe('http-source-needs-player');
		expect(result.conflicts).toEqual([]);
		expect(result.sponsorship.routeAvailable).toBe(false);
	});
});

describe('Easynews alone is not offered zurg benefits', () => {
	const optional = (result: ReturnType<typeof recommendSetup>) =>
		result.sponsorship.optional.map((benefit) => benefit.id);
	const offered = (result: ReturnType<typeof recommendSetup>) =>
		[...result.sponsorship.required, ...result.sponsorship.optional].map(
			(benefit) => benefit.id
		);
	// A host that runs zurg and a managed library would bring Wanted in, so only the source keeps it out.
	const easynewsOnly: Partial<SetupAnswers> = {
		sources: ['easynews'],
		host: 'existing',
		preference: 'managed',
	};

	it('offers no zurg, Wanted, API or remote help for Stremio with Easynews only', () => {
		const ids = offered(recommendSetup(answers(easynewsOnly)));

		for (const id of ['zurg-nightly', 'zurg-api-key', 'wanted', 'sponsor-api', 'remote-help'])
			expect(ids).not.toContain(id);
	});

	it('offers no Kodi Wanted pinning for Easynews only', () => {
		expect(offered(recommendSetup(answers({ ...easynewsOnly, player: 'kodi' })))).not.toContain(
			'wanted-kodi'
		);
	});

	it.each(['on-demand', 'managed'] as const)(
		'never promises Easynews sends to a debrid-only zurg (%s)',
		(preference) => {
			const result = recommendSetup(
				answers({
					player: 'plex',
					plexRoute: 'existing-server',
					sources: ['real-debrid', 'easynews'],
					host: 'existing',
					preference,
				})
			);
			const wanted = result.sponsorship.optional.find((benefit) => benefit.id === 'wanted');

			expect(Boolean(wanted)).toBe(preference === 'managed');
			expect(wanted?.detail ?? '').not.toMatch(/Easynews/);
		}
	);

	it('says Easynews sends land in Wanted when zurg has an own Usenet backend', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['usenet', 'easynews'],
				host: 'existing',
			})
		);

		expect(result.sponsorship.optional.find((benefit) => benefit.id === 'wanted')?.detail).toBe(
			'Have zurg fetch requested films, shows, new episodes and upgrades for you. Easynews releases you send to zurg land here too.'
		);
	});

	// TorBox Cast plays the hosted NZBs, but Sonarr/Radarr's zurg holds a torbox_nzb account.
	it("says Easynews sends land in Wanted when Sonarr/Radarr's zurg has an NZB account", () => {
		const result = recommendSetup(
			answers({
				sources: ['easynews', 'torbox-hosted'],
				host: 'existing',
				preference: 'arr',
			})
		);

		expect(
			result.sponsorship.optional.find((benefit) => benefit.id === 'wanted')?.detail
		).toMatch(/Easynews releases you send to zurg land here too\.$/);
	});

	it('offers Wanted once Easynews has an own Usenet backend', () => {
		expect(
			optional(recommendSetup(answers({ sources: ['easynews', 'usenet'], host: 'willing' })))
		).toContain('wanted');
	});
});

describe('provider WebDAV follows the chosen provider', () => {
	it.each([
		['real-debrid', 'Real-Debrid', 'https://dav.real-debrid.com/'],
		['all-debrid', 'AllDebrid', 'https://webdav.debrid.it/'],
		['premiumize', 'Premiumize', 'https://webdav.premiumize.me/'],
		['torbox', 'TorBox', 'https://webdav.torbox.app/'],
		['debrid-link', 'Debrid-Link', 'https://webdav.debrid.link/'],
	] as const)('sends %s straight to its own WebDAV without a host', (source, label, address) => {
		const result = recommendSetup(
			answers({ player: 'webdav', sources: [source], host: 'none' })
		);

		expect(result.primaryRoute.id).toBe('provider-webdav');
		expect(result.primaryRoute.title).toBe(`${label} WebDAV → your WebDAV or SMB player`);
		expect(result.components).toEqual([`${label} WebDAV → your WebDAV or SMB player`]);
		expect(result.prerequisites.join(' ')).toContain(address);
		expect(result.limits.join(' ')).toMatch(/zurg is not involved/);
		expect(result.conflicts).toEqual([]);
	});

	it.each([['offcloud', 'Offcloud']] as const)(
		'needs zurg on a host for %s, which has no WebDAV',
		(source, label) => {
			const result = recommendSetup(
				answers({ player: 'webdav', sources: [source], host: 'none' })
			);

			expect(result.sourceCoverage[0].integration).toBe(
				`${label} → zurg → your WebDAV or SMB player`
			);
			expect(result.components).toEqual([
				`${label} → zurg debrid library → WebDAV → your WebDAV or SMB player`,
			]);
			expect(result.hostRequirement).toBe('zurg');
			expect(result.conflicts.join(' ')).toMatch(/zurg needs a host/);
			expect(result.sourceNotes).toContain(
				`${label} has no WebDAV of its own, so a WebDAV player needs zurg on a host.`
			);
		}
	);

	it('names the provider WebDAV as an alternative to zurg on a host', () => {
		const result = recommendSetup(
			answers({ player: 'webdav', sources: ['real-debrid'], host: 'existing' })
		);

		expect(result.primaryRoute.id).toBe('webdav-zurg-debrid');
		expect(result.alternatives).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					title: 'Skip zurg: Real-Debrid WebDAV',
					detail: expect.stringContaining('https://dav.real-debrid.com/'),
				}),
			])
		);
	});

	// TorBox's WebDAV is not known to list hosted NZB downloads, so it cannot replace zurg for them.
	it('leaves TorBox WebDAV out beside TorBox hosted NZBs', () => {
		const result = (sources: SetupSource[], host: Host) =>
			recommendSetup(answers({ player: 'webdav', sources, host }));
		const skip = (sources: SetupSource[]) =>
			result(sources, 'existing').alternatives.find(
				({ title }) => title === 'Skip zurg: TorBox WebDAV'
			);

		expect(result(['torbox', 'torbox-hosted'], 'none').conflicts).toEqual([
			'zurg needs a host that stays on while you watch. Choose a host.',
		]);
		expect(skip(['torbox', 'torbox-hosted'])).toBeUndefined();
		expect(skip(['torbox'])).toBeDefined();
	});

	// With no host, TorBox beside its hosted NZBs goes through zurg too, so the host conflict covers it.
	it('sends TorBox through zurg, not its WebDAV, beside TorBox hosted NZBs with no host', () => {
		const result = recommendSetup(
			answers({ player: 'webdav', sources: ['torbox', 'torbox-hosted'], host: 'none' })
		);

		expect(result.sourceCoverage.map(({ integration }) => integration)).toEqual([
			'TorBox → zurg → your WebDAV or SMB player',
			'TorBox Pro hosted NZBs → zurg → your WebDAV or SMB player',
		]);
		expect(
			[
				...result.components,
				...result.prerequisites,
				...result.limits,
				...result.sourceCoverage.flatMap(({ requirements }) => requirements),
			].filter((text) => /TorBox WebDAV|webdav\.torbox\.app|zurg is not involved/.test(text))
		).toEqual([]);
	});
});

describe('Kodi can browse a provider WebDAV instead of the addon', () => {
	const browse = (overrides: Partial<SetupAnswers>) =>
		recommendSetup(answers({ player: 'kodi', ...overrides })).alternatives.find(
			({ title }) => title === 'Browse over WebDAV instead'
		);

	it('names the provider WebDAV and zurg on a host', () => {
		expect(browse({ sources: ['real-debrid'], host: 'none' })).toEqual({
			title: 'Browse over WebDAV instead',
			detail: 'Kodi also reads WebDAV: add Real-Debrid WebDAV (https://dav.real-debrid.com/) with no host and sign in with the WebDAV credentials Real-Debrid documents for your account, or run zurg → WebDAV → Kodi on a host for exact naming and placement.',
			links: [
				{ label: 'zurg setup', href: 'https://notes.debridmediamanager.com/zurg/setup/' },
			],
		});
	});

	// zurg on the Android device follows the app's guide, not the desktop zurg setup.
	it('links the zurg+rex Android guide for the zurg on the device', () => {
		expect(browse({ sources: ['real-debrid', 'usenet'], host: 'android' })?.links).toEqual([
			{
				label: 'zurg+rex Android guide',
				href: 'https://notes.debridmediamanager.com/zurg/guides/android/',
			},
		]);
	});

	it('lists every selected provider WebDAV', () => {
		expect(browse({ sources: ['real-debrid', 'all-debrid'], host: 'existing' })?.detail).toBe(
			'Kodi also reads WebDAV: add Real-Debrid WebDAV (https://dav.real-debrid.com/) or AllDebrid WebDAV (https://webdav.debrid.it/) with no host and sign in with the WebDAV credentials Real-Debrid or AllDebrid documents for your accounts, or run zurg → WebDAV → Kodi on a host for exact naming and placement.'
		);
	});

	// With no host, own Usenet's zurg is not running, so there is no zurg to add the account to.
	it('says to run zurg on a host when there is no host', () => {
		expect(browse({ sources: ['real-debrid', 'usenet'], host: 'none' })?.detail).toBe(
			'Kodi also reads WebDAV: add Real-Debrid WebDAV (https://dav.real-debrid.com/) with no host and sign in with the WebDAV credentials Real-Debrid documents for your account, or run zurg → WebDAV → Kodi on a host for exact naming and placement.'
		);
	});

	it('names several debrid accounts in the plural', () => {
		expect(
			browse({ sources: ['real-debrid', 'all-debrid', 'usenet'], host: 'existing' })?.detail
		).toBe(
			'Kodi also reads WebDAV: add Real-Debrid WebDAV (https://dav.real-debrid.com/) or AllDebrid WebDAV (https://webdav.debrid.it/) with no host and sign in with the WebDAV credentials Real-Debrid or AllDebrid documents for your accounts, or add your debrid accounts to the zurg your Usenet account runs on and browse it over its WebDAV.'
		);
	});

	// Own Usenet already reaches Kodi through zurg's WebDAV, so the debrid account can join that zurg.
	it('points at the zurg another source already runs', () => {
		expect(browse({ sources: ['real-debrid', 'usenet'], host: 'existing' })?.detail).toBe(
			'Kodi also reads WebDAV: add Real-Debrid WebDAV (https://dav.real-debrid.com/) with no host and sign in with the WebDAV credentials Real-Debrid documents for your account, or add your debrid account to the zurg your Usenet account runs on and browse it over its WebDAV.'
		);
	});

	// TorBox's WebDAV is not known to list hosted NZB downloads, which the addon plays.
	it('leaves TorBox out when the addon plays TorBox hosted NZBs', () => {
		expect(browse({ sources: ['torbox', 'torbox-hosted'], host: 'none' })).toBeUndefined();
		expect(
			browse({ sources: ['torbox', 'torbox-hosted', 'real-debrid'], host: 'none' })?.detail
		).toBe(
			'Kodi also reads WebDAV: add Real-Debrid WebDAV (https://dav.real-debrid.com/) with no host and sign in with the WebDAV credentials Real-Debrid documents for your account, or run zurg → WebDAV → Kodi on a host for exact naming and placement.'
		);
	});

	it.each([
		{ sources: ['offcloud'] },
		{ sources: ['torbox-hosted'] },
		{ player: 'stremio', sources: ['real-debrid'] },
	] satisfies Partial<SetupAnswers>[])(
		'is not offered without a provider WebDAV for Kodi (%o)',
		(overrides) => {
			expect(browse(overrides)).toBeUndefined();
		}
	);

	// Sonarr/Radarr imports sit in zurg's __magic__ folders, which neither the addon nor a provider WebDAV shows.
	it.each([['real-debrid'], ['offcloud']] satisfies SetupSource[][])(
		'points Sonarr/Radarr users at zurg WebDAV instead (%o)',
		(...sources) => {
			const arr: Partial<SetupAnswers> = { sources, host: 'existing', preference: 'arr' };
			const zurgWebdav = recommendSetup(
				answers({ player: 'kodi', ...arr })
			).alternatives.find(({ title }) =>
				title.startsWith('Browse the Sonarr/Radarr library')
			);

			expect(zurgWebdav).toEqual({
				title: "Browse the Sonarr/Radarr library over zurg's WebDAV",
				detail: "Sonarr/Radarr imports land in zurg's __magic__ folders, which the Kodi addon does not show; add zurg's WebDAV as a Kodi source to browse them.",
				links: [
					{
						label: 'zurg setup',
						href: 'https://notes.debridmediamanager.com/zurg/setup/',
					},
				],
			});
			expect(browse(arr)).toBeUndefined();
		}
	);

	// Own Usenet already plays through zurg → WebDAV → Kodi, so Kodi already reads that WebDAV.
	it('skips the zurg WebDAV pointer when a route already ends in WebDAV → Kodi', () => {
		const zurgWebdav = (sources: SetupSource[]) =>
			recommendSetup(
				answers({ player: 'kodi', sources, host: 'existing', preference: 'arr' })
			).alternatives.find(({ title }) =>
				title.startsWith('Browse the Sonarr/Radarr library')
			);

		expect(zurgWebdav(['real-debrid', 'usenet'])).toBeUndefined();
		expect(zurgWebdav(['real-debrid'])).toBeDefined();
	});
});

describe('the Torznab benefit matches the Torznab page', () => {
	it('does not offer Torznab to a managed library without Sonarr or Radarr', () => {
		const result = recommendSetup(answers({ preference: 'managed' }));

		expect(result.sponsorship.optional.map((benefit) => benefit.id)).not.toContain('torznab');
	});

	it('offers Torznab for Sonarr/Radarr and names its cached-only feeds as the Sponsor panel does', () => {
		const result = recommendSetup(answers({ host: 'willing', preference: 'arr' }));
		const torznab = result.sponsorship.optional.find((benefit) => benefit.id === 'torznab');

		expect(torznab?.detail).toBe(
			'Search DMM as a Torznab indexer from Prowlarr, Sonarr or Radarr, with cached-only feeds for Real-Debrid, AllDebrid, Debrid-Link, TorBox, Premiumize and Offcloud; the last three answer once your TorBox, Premiumize or Offcloud key is linked on the Torznab page.'
		);
		expect(torznab?.detail).not.toMatch(/live cache feeds/);
	});
});

describe('host messages name the server that needs the host', () => {
	it.each([
		[{ player: 'plex', plexRoute: 'existing-server' }, 'Plex Media Server'],
		[{ player: 'jellyfin' }, 'Jellyfin'],
		[{ player: 'emby' }, 'Emby'],
	] as const)('says zurg+rex Android cannot give %o a library', (mode, name) => {
		expect(hostChoiceReason({ ...mode, sources: [] }, 'android')).toBe(
			`${name} needs a full server host; zurg+rex Android cannot give a server on that device a library.`
		);
	});

	it.each([
		{ player: 'plex', plexRoute: 'rex' },
		{ player: 'plex', plexRoute: 'either' },
	] as const)('lets zurg+rex Android feed rex from zurg for %o', (mode) => {
		expect(hostChoiceReason({ ...mode, sources: [] }, 'android')).toBeUndefined();
		expect(
			hostChoiceReason({ ...mode, sources: ['real-debrid', 'usenet'] }, 'android')
		).toBeUndefined();
	});

	// rex-addons runs URL addons (its Stremio addon) and HTTP files (an addon you write) on the device.
	it.each([
		[['url-addon']],
		[['http-local']],
		[['url-addon', 'http-local']],
		[['real-debrid', 'http-local']],
	] satisfies [SetupSource[]][])('lets Android run rex fed by %o', (sources) => {
		const input = answers({ player: 'plex', plexRoute: 'rex', sources });

		expect(hostChoiceReason(input, 'android')).toBeUndefined();
		expect(recommendSetup({ ...input, host: 'android' }).conflicts).toEqual([]);
	});

	// Only TorBox hosted NZBs keep rex off Android: the app has no torbox_nzb backend.
	it.each([
		[['url-addon', 'torbox-hosted'], 'rex'],
		[['real-debrid', 'http-local', 'torbox-hosted'], 'either'],
	] satisfies [SetupSource[], PlexRoute][])(
		'names TorBox hosted NZBs beside %o in the rex on Android reason (%s)',
		(sources, plexRoute) => {
			const input = answers({ player: 'plex', plexRoute, sources });
			const reason =
				'zurg+rex Android has no TorBox hosted NZB backend; that route needs a normal host.';

			expect(hostChoiceReason(input, 'android')).toBe(reason);
			expect(recommendSetup({ ...input, host: 'android' }).conflicts).toEqual([reason]);
		}
	);

	it('gives the Android conflict the same reason', () => {
		expect(recommendSetup(answers({ player: 'emby', host: 'android' })).conflicts).toContain(
			'Emby needs a full server host; zurg+rex Android cannot give a server on that device a library.'
		);
	});

	it('says Plex Media Server needs a machine that stays on', () => {
		const result = recommendSetup(
			answers({ player: 'plex', plexRoute: 'existing-server', host: 'none' })
		);

		expect(result.conflicts).toContain(
			'Plex Media Server needs a machine that stays on. Choose a host.'
		);
	});

	it('says rex and its source need a machine that stays on', () => {
		const result = recommendSetup(answers({ player: 'plex', plexRoute: 'rex', host: 'none' }));

		expect(result.conflicts.join(' ')).toMatch(
			/^rex and its source need a machine that stays on\./
		);
	});
});

describe('an undecided player with only an own Usenet account', () => {
	it('starts with zurg and a WebDAV player, which needs no indexer', () => {
		const result = recommendSetup(
			answers({ player: 'unsure', sources: ['usenet'], host: 'willing' })
		);

		expect(result.primaryRoute.id).toBe('webdav-zurg-direct-usenet');
		expect(result.conflicts).toEqual([]);
	});

	it('still starts with Stremio Cast when a debrid account is also selected', () => {
		const result = recommendSetup(
			answers({ player: 'unsure', sources: ['usenet', 'real-debrid'], host: 'willing' })
		);

		expect(result.whyMatched[0]).toMatch(/Stremio is a starting option/);
		expect(result.sourceCoverage).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					source: 'real-debrid',
					integration: 'DMM Cast → Stremio',
				}),
			])
		);
	});

	it('still starts with TorBox Cast for TorBox hosted NZBs', () => {
		const result = recommendSetup(answers({ player: 'unsure', sources: ['torbox-hosted'] }));

		expect(result.primaryRoute.id).toBe('torbox-hosted-stremio');
	});

	it('starts TorBox hosted NZBs on TorBox Cast beside files too, without zurg', () => {
		const result = recommendSetup(
			answers({ player: 'unsure', sources: ['torbox-hosted', 'http-local'], host: 'none' })
		);

		expect(result.whyMatched[0]).toMatch(/Stremio is a starting option/);
		expect(result.primaryRoute.id).toBe('torbox-hosted-stremio');
		expect(result.components.join(' ')).not.toMatch(/zurg/);
		expect(result.conflicts).toEqual([]);
	});
});

describe('Kodi with TorBox hosted NZBs', () => {
	it.each(['none', 'existing'] as const)(
		'plays them from the Kodi addon’s TorBox library (host %s)',
		(host) => {
			const result = recommendSetup(
				answers({ player: 'kodi', sources: ['torbox-hosted'], host })
			);

			expect(result.primaryRoute.id).toBe('dmm-kodi');
			expect(result.conflicts).toEqual([]);
			expect(result.sponsorship.required.map((benefit) => benefit.id)).not.toContain(
				'zurg-nightly'
			);
			// Kodi pairing hands the addon TorBox Cast only from a TorBox cast token.
			expect(result.prerequisites).toContain(
				"TorBox Pro, paired with the Kodi addon. Submit NZBs from DMM's Usenet tab; finished downloads appear in the addon's TorBox library."
			);
			expect(result.sourceNotes.join(' ')).toMatch(
				/normal TorBox torrent subscription alone/
			);
			expect(result.limits.join(' ')).toMatch(/finish and repair/);
		}
	);
});

describe('a no-host conflict names a route the player can use', () => {
	const zurgHost =
		'zurg needs a host that stays on while you watch. Choose a host or a supported Android device';
	// Direct Usenet needs 64-bit Android.
	const usenetHost =
		'zurg needs a host that stays on while you watch. Choose a host or a supported 64-bit Android device';
	const conflicts = (overrides: Partial<SetupAnswers>) =>
		recommendSetup(answers({ host: 'none', ...overrides })).conflicts;

	it.each([
		[
			{ player: 'stremio' },
			`${usenetHost}, or switch to TorBox hosted NZBs through TorBox Cast, or to DMM's Real-Debrid transfer, which need no host.`,
		],
		[
			{ player: 'kodi' },
			`${usenetHost}, or switch to TorBox hosted NZBs through the Kodi addon, or to DMM's Real-Debrid transfer, which need no host.`,
		],
		[
			{ player: 'external' },
			`${usenetHost}, or switch to Real-Debrid and use DMM's transfer with DMM Watch, which needs no host.`,
		],
		[
			{ player: 'webdav' },
			`${usenetHost}, or switch to Real-Debrid and use DMM's transfer with Real-Debrid WebDAV, which needs no host.`,
		],
		[
			{ player: 'unsure' },
			`${usenetHost}, or switch to TorBox hosted NZBs through TorBox Cast in Stremio, or to DMM's Real-Debrid transfer, which need no host.`,
		],
		[
			{ player: 'plex', plexRoute: 'existing-server' },
			'Plex Media Server needs a machine that stays on. Choose a host.',
		],
		[
			{ player: 'plex', plexRoute: 'rex' },
			'rex and its source need a machine that stays on. Choose a host or a supported 64-bit Android device.',
		],
		[
			{ player: 'plex', plexRoute: 'either' },
			'rex and its source need a machine that stays on. Choose a host or a supported 64-bit Android device.',
		],
		[{ player: 'jellyfin' }, 'Jellyfin needs a machine that stays on. Choose a host.'],
		[{ player: 'emby' }, 'Emby needs a machine that stays on. Choose a host.'],
	] satisfies [Partial<SetupAnswers>, string][])(
		'answers own Usenet without a host per player (%o)',
		(mode, conflict) => {
			expect(conflicts({ ...mode, sources: ['usenet'] })).toEqual([conflict]);
		}
	);

	it.each([
		[
			{ player: 'stremio', sources: ['real-debrid', 'usenet'] },
			`${usenetHost}, or use DMM Cast with your Real-Debrid account, which needs no host.`,
		],
		[
			{ player: 'stremio', sources: ['torbox-hosted', 'usenet'] },
			`${usenetHost}, or use TorBox Cast, which needs no host.`,
		],
		// TorBox Cast is DMM's Cast for TorBox, so DMM Cast names TorBox Pro beside a debrid account.
		[
			{ player: 'stremio', sources: ['real-debrid', 'usenet', 'torbox-hosted'] },
			`${usenetHost}, or use DMM Cast with your Real-Debrid or TorBox Pro accounts, which needs no host.`,
		],
		[
			{ player: 'kodi', sources: ['usenet', 'torbox-hosted'] },
			`${usenetHost}, or use the Kodi addon with your TorBox Pro account, which needs no host.`,
		],
		[
			{ player: 'kodi', sources: ['torbox', 'usenet', 'torbox-hosted'] },
			`${usenetHost}, or use the Kodi addon with your TorBox Pro account, which needs no host.`,
		],
		[
			{ player: 'kodi', sources: ['real-debrid', 'easynews', 'usenet'] },
			`${usenetHost}, or use the Kodi addon with your Real-Debrid or Easynews accounts, which needs no host.`,
		],
		[
			{ player: 'external', sources: ['easynews', 'usenet'] },
			`${usenetHost}, or use DMM Watch with your Easynews account, which needs no host.`,
		],
		[
			{ player: 'external', sources: ['torbox-hosted'] },
			'zurg needs a host that stays on while you watch. Choose a host.',
		],
		[
			{ player: 'webdav', sources: ['usenet', 'real-debrid'] },
			`${usenetHost}, or use Real-Debrid WebDAV, which needs no host.`,
		],
		[
			{ player: 'webdav', sources: ['real-debrid', 'all-debrid', 'offcloud'] },
			`${zurgHost}, or use Real-Debrid or AllDebrid WebDAV, which needs no host.`,
		],
		[{ player: 'webdav', sources: ['offcloud'] }, `${zurgHost}.`],
		[
			{ player: 'webdav', sources: ['offcloud', 'usenet'] },
			`${usenetHost}, or switch to Real-Debrid and use DMM's transfer with Real-Debrid WebDAV, which needs no host.`,
		],
		[
			{ player: 'plex', plexRoute: 'existing-server', sources: ['torbox-hosted'] },
			'Plex Media Server needs a machine that stays on. Choose a host.',
		],
		[
			{ player: 'plex', plexRoute: 'rex', sources: ['url-addon'] },
			'rex and its source need a machine that stays on. Choose a host or a supported Android device.',
		],
		// zurg+rex Android feeds rex from a debrid account, but not from TorBox hosted NZBs; rex for Android takes URL addons.
		// rex runs on 32-bit Android too; only direct Usenet needs 64-bit.
		[
			{ player: 'plex', plexRoute: 'rex', sources: ['real-debrid'] },
			'rex and its source need a machine that stays on. Choose a host or a supported Android device.',
		],
		[
			{ player: 'plex', plexRoute: 'rex', sources: ['real-debrid', 'usenet'] },
			'rex and its source need a machine that stays on. Choose a host or a supported 64-bit Android device.',
		],
		[
			{ player: 'plex', plexRoute: 'rex', sources: ['torbox-hosted'] },
			'rex and its source need a machine that stays on. Choose a host.',
		],
	] satisfies [Partial<SetupAnswers>, string][])(
		'names only a route the player has (%o)',
		(overrides, conflict) => {
			expect(conflicts(overrides)).toEqual([conflict]);
		}
	);
});

describe('a free Plex route for debrid accounts', () => {
	const freeRoute = (result: ReturnType<typeof recommendSetup>) =>
		result.alternatives.find(
			({ title }) => title === 'Without zurg: rex-stremio with a debrid stream addon'
		);

	it.each(['rex', 'either'] as const)('offers rex-stremio for Plex apps (%s)', (plexRoute) => {
		const alternative = freeRoute(
			recommendSetup(
				answers({ player: 'plex', plexRoute, sources: ['real-debrid'], host: 'willing' })
			)
		);

		expect(alternative).toEqual({
			title: 'Without zurg: rex-stremio with a debrid stream addon',
			detail: 'Run rex and rex-stremio with a Stremio stream addon that returns links through your debrid account; no zurg and no sponsorship needed.',
			links: [
				{
					label: 'rex with Stremio addons',
					href: 'https://notes.debridmediamanager.com/rex/stremio/',
				},
			],
		});
	});

	it('names several debrid accounts in the plural', () => {
		expect(
			freeRoute(
				recommendSetup(
					answers({
						player: 'plex',
						plexRoute: 'rex',
						sources: ['real-debrid', 'all-debrid'],
						host: 'willing',
					})
				)
			)?.detail
		).toBe(
			'Run rex and rex-stremio with a Stremio stream addon that returns links through your debrid accounts; no zurg and no sponsorship needed.'
		);
	});

	// Under Sonarr/Radarr zurg is the download client, so a route without zurg does not fit.
	it('leaves it out under Sonarr/Radarr', () => {
		const free = (preference: Preference) =>
			freeRoute(
				recommendSetup(
					answers({
						player: 'plex',
						plexRoute: 'rex',
						sources: ['real-debrid'],
						host: 'existing',
						preference,
					})
				)
			);

		expect(free('arr')).toBeUndefined();
		expect(free('on-demand')).toBeDefined();
	});

	it('leaves it out when URL addons are already the route', () => {
		expect(
			freeRoute(
				recommendSetup(
					answers({
						player: 'plex',
						plexRoute: 'rex',
						sources: ['real-debrid', 'url-addon'],
						host: 'willing',
					})
				)
			)
		).toBeUndefined();
	});

	it('leaves it out for an existing Plex Media Server', () => {
		expect(
			freeRoute(
				recommendSetup(
					answers({
						player: 'plex',
						plexRoute: 'existing-server',
						sources: ['real-debrid'],
						host: 'willing',
					})
				)
			)
		).toBeUndefined();
	});
});

describe('Wanted and Seerr need a zurg that can run', () => {
	const offered = (result: ReturnType<typeof recommendSetup>) =>
		[...result.sponsorship.required, ...result.sponsorship.optional].map(({ id }) => id);

	it('offers neither to Stremio Cast with no host', () => {
		const ids = offered(recommendSetup(answers({ host: 'none', preference: 'managed' })));

		expect(ids).not.toContain('wanted');
		expect(ids).not.toContain('seerr');
	});

	it('offers Wanted, not Seerr, to Stremio Cast once a host can run zurg', () => {
		const ids = offered(recommendSetup(answers({ host: 'willing', preference: 'managed' })));

		expect(ids).toContain('wanted');
		expect(ids).not.toContain('seerr');
	});

	it.each([
		{ host: 'willing', preference: 'managed' },
		{ player: 'kodi', host: 'existing' },
		{ player: 'jellyfin', host: 'existing', preference: 'managed' },
	] satisfies Partial<SetupAnswers>[])(
		'offers zurg nightly and the DMM API key with Wanted when the route does not run zurg (%o)',
		(overrides) => {
			const result = recommendSetup(answers(overrides));

			expect(result.sponsorship.required.map(({ id }) => id)).not.toContain('zurg-nightly');
			expect(result.sponsorship.optional.map(({ id }) => id)).toContain('zurg-nightly');
			expect(result.sponsorship.optional.map(({ id }) => id)).toContain('zurg-api-key');
		}
	);

	it.each([
		[{ host: 'willing', preference: 'managed' }, 'for Wanted requests.'],
		[
			{ player: 'jellyfin', host: 'existing', preference: 'managed' },
			'for Wanted and Seerr requests.',
		],
	] satisfies [Partial<SetupAnswers>, string][])(
		'says zurg nightly is for the requests when the route runs no zurg (%o)',
		(overrides, ending) => {
			expect(
				recommendSetup(answers(overrides)).sponsorship.optional.find(
					({ id }) => id === 'zurg-nightly'
				)?.detail
			).toBe(
				`Access the current zurg nightly builds, source code and Docker image ${ending} The Android app (a Plex server on your phone) comes with it.`
			);
		}
	);

	// zurg on the Android device follows the app's guide, not the desktop zurg setup.
	it('links the zurg+rex Android guide beside Wanted when zurg runs on the device', () => {
		expect(
			recommendSetup(answers({ host: 'android', preference: 'managed' })).alternatives.find(
				({ title }) => title === 'DMM Wanted requests'
			)?.links
		).toEqual([
			{
				label: 'DMM Wanted setup',
				href: 'https://notes.debridmediamanager.com/zurg/guides/dmm-wanted/',
			},
			{
				label: 'zurg+rex Android guide',
				href: 'https://notes.debridmediamanager.com/zurg/guides/android/',
			},
		]);
	});

	it('offers no Kodi Wanted to the Kodi addon with no host', () => {
		expect(offered(recommendSetup(answers({ player: 'kodi', host: 'none' })))).not.toContain(
			'wanted-kodi'
		);
	});

	it.each([
		{ sources: ['torbox-hosted'], host: 'android', preference: 'managed' },
		{ player: 'kodi', sources: ['torbox-hosted'], host: 'android', needs: ['family'] },
	] satisfies Partial<SetupAnswers>[])(
		'offers no Wanted to zurg+rex Android, which cannot fetch TorBox hosted NZBs (%o)',
		(overrides) => {
			const ids = offered(recommendSetup(answers(overrides)));

			for (const id of ['wanted', 'wanted-kodi', 'zurg-nightly', 'zurg-api-key'])
				expect(ids).not.toContain(id);
		}
	);

	it('suggests no Wanted route to zurg+rex Android, which cannot fetch TorBox hosted NZBs', () => {
		const result = recommendSetup(
			answers({ sources: ['torbox-hosted'], host: 'android', preference: 'managed' })
		);

		expect(result.alternatives.map(({ title }) => title)).not.toContain('DMM Wanted requests');
	});

	it('keeps Kodi Wanted on Android when zurg there can fetch with a debrid account', () => {
		expect(
			offered(
				recommendSetup(answers({ player: 'kodi', host: 'android', preference: 'managed' }))
			)
		).toContain('wanted-kodi');
	});

	it('suggests the Wanted route only with a debrid or NZB backend', () => {
		const alternative = (sources: SetupSource[]) =>
			recommendSetup(
				answers({ sources, host: 'willing', preference: 'managed' })
			).alternatives.some(({ title }) => title === 'DMM Wanted requests');

		expect(alternative(['easynews'])).toBe(false);
		expect(alternative(['real-debrid'])).toBe(true);
	});

	// The NZB plugin builds its library from its own NZB directory; Wanted lands in zurg's library.
	it('points the Jellyfin NZB plugin alone at the zurg mount for Wanted and Seerr', () => {
		const result = recommendSetup(
			answers({
				player: 'jellyfin',
				sources: ['usenet'],
				host: 'existing',
				preference: 'managed',
			})
		);
		const ids = offered(result);

		for (const id of ['wanted', 'seerr', 'zurg-nightly', 'zurg-api-key'])
			expect(ids).not.toContain(id);
		expect(result.alternatives.map(({ title }) => title)).not.toContain(
			'DMM Wanted or Seerr requests'
		);
		expect(result.alternatives).toContainEqual({
			title: 'Wanted and Seerr need the zurg mount route',
			detail: 'zurg fetches Wanted and Seerr requests into its own library, which the NZB plugin does not read; use zurg → mount → Jellyfin for them.',
			links: [
				{ label: 'zurg setup', href: 'https://notes.debridmediamanager.com/zurg/setup/' },
			],
		});
	});

	// A debrid plugin reads the provider account, where zurg's torrent fetches land.
	it('keeps Wanted for Jellyfin with a debrid plugin beside the NZB plugin', () => {
		const result = recommendSetup(
			answers({
				player: 'jellyfin',
				sources: ['real-debrid', 'usenet'],
				host: 'existing',
				preference: 'managed',
			})
		);

		expect(offered(result)).toContain('wanted');
		expect(result.alternatives.map(({ title }) => title)).toContain(
			'DMM Wanted or Seerr requests'
		);
		expect(result.alternatives.map(({ title }) => title)).not.toContain(
			'Wanted and Seerr need the zurg mount route'
		);
	});
});

describe('Seerr needs a Plex, Jellyfin or Emby server to request against', () => {
	const managed = (overrides: Partial<SetupAnswers>) =>
		recommendSetup(
			answers({ host: 'willing', preference: 'managed', needs: ['family'], ...overrides })
		);
	const seerrLink = 'https://notes.debridmediamanager.com/dmm/seerr/';

	it.each([
		{ player: 'plex', plexRoute: 'existing-server' },
		{ player: 'plex', plexRoute: 'either' },
		{ player: 'jellyfin' },
		{ player: 'emby' },
	] satisfies Partial<SetupAnswers>[])('offers Seerr with a media server (%o)', (mode) => {
		const result = managed(mode);

		expect(result.sponsorship.optional.map(({ id }) => id)).toContain('seerr');
		expect(result.alternatives).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					title: 'DMM Wanted or Seerr requests',
					links: expect.arrayContaining([expect.objectContaining({ href: seerrLink })]),
				}),
			])
		);
	});

	it.each([
		{ player: 'plex', plexRoute: 'rex' },
		{ player: 'stremio' },
		{ player: 'kodi' },
		{ player: 'webdav' },
		{ player: 'external' },
	] satisfies Partial<SetupAnswers>[])('leaves Seerr out without a media server (%o)', (mode) => {
		const result = managed(mode);
		const wanted = result.alternatives.find(({ title }) => title.startsWith('DMM Wanted'));

		expect(result.sponsorship.optional.map(({ id }) => id)).not.toContain('seerr');
		expect(wanted).toEqual({
			title: 'DMM Wanted requests',
			detail: expect.stringMatching(
				/^Use Wanted → zurg for automatic acquisition without arr\. These need sponsorship and a running zurg host/
			),
			links: [
				{
					label: 'DMM Wanted setup',
					href: 'https://notes.debridmediamanager.com/zurg/guides/dmm-wanted/',
				},
			],
		});
	});

	const host = 'These need sponsorship and a running zurg host';
	const cast = `${host}; hosted Cast libraries do not need your own server just to browse them.`;

	it.each([
		[{ player: 'plex', plexRoute: 'existing-server' }, `${host}.`],
		[{ player: 'plex', plexRoute: 'rex' }, `${host}.`],
		[{ player: 'plex', plexRoute: 'either' }, `${host}.`],
		[{ player: 'jellyfin' }, `${host}.`],
		[{ player: 'emby' }, `${host}.`],
		[{ player: 'webdav' }, `${host}.`],
		[{ player: 'stremio' }, cast],
		[{ player: 'kodi' }, cast],
		[
			{ player: 'external' },
			`${host}; DMM's library pages do not need your own server just to browse them.`,
		],
	] satisfies [Partial<SetupAnswers>, string][])(
		'says what each player browses without a server (%o)',
		(mode, ending) => {
			const detail = managed(mode).alternatives.find(({ title }) =>
				title.startsWith('DMM Wanted')
			)?.detail;

			expect(detail?.slice(-ending.length)).toBe(ending);
		}
	);

	it.each([
		[{ player: 'stremio', sources: ['usenet'] }, `${host}.`],
		[{ player: 'external', sources: ['usenet'] }, `${host}.`],
		[{ player: 'external', sources: ['torbox-hosted'] }, `${host}.`],
		[{ player: 'stremio', sources: ['real-debrid'] }, cast],
		[{ player: 'stremio', sources: ['torbox-hosted'] }, cast],
		[{ player: 'kodi', sources: ['torbox-hosted'] }, cast],
	] satisfies [Partial<SetupAnswers>, string][])(
		'mentions browsing without a server only with a Cast route or a debrid account (%o)',
		(overrides, ending) => {
			const detail = managed(overrides).alternatives.find(({ title }) =>
				title.startsWith('DMM Wanted')
			)?.detail;

			expect(detail?.slice(-ending.length)).toBe(ending);
		}
	);
});

// Two zurgs with the same dmm_api_key both read the Wanted list and fetch every title twice.
describe('two zurgs on one DMM key keep dmm-wanted on one', () => {
	const twoZurgs = {
		label: 'Two zurgs on one DMM key',
		href: 'https://notes.debridmediamanager.com/zurg/guides/dmm-wanted/#two-zurgs-on-one-key',
	};
	const wanted =
		' With dmm_api_key on both, turn the dmm-wanted source off on one, or every Wanted title is fetched twice.';

	it.each([
		[
			{ player: 'webdav', host: 'existing' },
			'Direct NNTP and TorBox hosted NZBs need separate zurg instances and separate data directories; one instance cannot enable both backends.',
		],
		[
			{ player: 'stremio', host: 'existing', preference: 'arr' },
			'For arr acquisition, direct NNTP and hosted TorBox NZBs require separate zurg instances and data directories.',
		],
	] satisfies [Partial<SetupAnswers>, string][])(
		'says to turn dmm-wanted off on one of two zurgs (%o)',
		(overrides, separate) => {
			const result = recommendSetup(
				answers({ sources: ['usenet', 'torbox-hosted'], ...overrides })
			);

			expect(result.prerequisites).toContain(`${separate}${wanted}`);
			expect(result.setupLinks).toContainEqual(twoZurgs);
		}
	);

	it('links the section only when two zurgs are needed', () => {
		expect(
			recommendSetup(answers({ player: 'webdav', sources: ['usenet'], host: 'existing' }))
				.setupLinks
		).not.toContainEqual(twoZurgs);
	});
});

describe('Sonarr/Radarr results explain the zurg they hand releases to', () => {
	const zurgSetup = {
		label: 'zurg setup',
		href: 'https://notes.debridmediamanager.com/zurg/setup/',
	};

	it('links zurg setup and its debrid account step beside Stremio Cast', () => {
		const result = recommendSetup(answers({ host: 'existing', preference: 'arr' }));

		expect(result.setupLinks).toContainEqual(zurgSetup);
		expect(result.prerequisites).toContain(
			'Configure your Real-Debrid account in zurg; Sonarr/Radarr hand torrents to it.'
		);
	});

	it('says to give zurg a torbox_nzb account beside the Kodi addon', () => {
		const result = recommendSetup(
			answers({
				player: 'kodi',
				sources: ['torbox-hosted'],
				host: 'existing',
				preference: 'arr',
			})
		);

		expect(result.setupLinks).toContainEqual(zurgSetup);
		expect(result.prerequisites).toContain(
			'Give zurg a torbox_nzb account (TorBox Pro); Sonarr/Radarr hand NZBs to it.'
		);
	});

	it.each([
		[['real-debrid'], 'Sonarr or Radarr → zurg qBittorrent-compatible torrent interface'],
		[['usenet'], 'Sonarr or Radarr → zurg SABnzbd-compatible NZB interface'],
		[['torbox-hosted'], 'Sonarr or Radarr → zurg SABnzbd-compatible NZB interface'],
		[
			['real-debrid', 'usenet'],
			'Sonarr or Radarr → zurg qBittorrent-compatible torrent interface or SABnzbd-compatible NZB interface',
		],
	] satisfies [SetupSource[], string][])(
		'names only the zurg interface the sources use (%o)',
		(sources, component) => {
			expect(
				recommendSetup(answers({ sources, host: 'existing', preference: 'arr' }))
					.components[0]
			).toBe(component);
		}
	);

	const torboxNzb = {
		label: 'zurg TorBox hosted NZB setup',
		href: 'https://notes.debridmediamanager.com/zurg/providers/torbox-nzb/',
	};

	it('links the zurg TorBox hosted NZB page beside the Kodi addon', () => {
		const result = recommendSetup(
			answers({
				player: 'kodi',
				sources: ['torbox-hosted'],
				host: 'existing',
				preference: 'arr',
			})
		);

		expect(result.setupLinks).toContainEqual(torboxNzb);
	});

	it.each([
		{ player: 'webdav' },
		{ player: 'external' },
		{ player: 'plex', plexRoute: 'existing-server' },
		{ player: 'plex', plexRoute: 'rex' },
		{ player: 'jellyfin' },
		{ player: 'emby' },
	] satisfies Partial<SetupAnswers>[])(
		'links the zurg TorBox hosted NZB page on a hosted NZB zurg route (%o)',
		(mode) => {
			const result = recommendSetup(
				answers({ ...mode, sources: ['torbox-hosted'], host: 'existing' })
			);

			expect(result.sourceCoverage[0].setupLinks).toContainEqual(torboxNzb);
			expect(result.setupLinks).toContainEqual(torboxNzb);
		}
	);

	it('leaves the TorBox hosted NZB page off own Usenet', () => {
		const result = recommendSetup(
			answers({ player: 'webdav', sources: ['usenet'], host: 'existing', preference: 'arr' })
		);

		expect(result.setupLinks).not.toContainEqual(torboxNzb);
	});

	it("offers DMM's SABnzbd endpoint to Sonarr/Radarr users with Real-Debrid", () => {
		const transfer = (preference: Preference) =>
			recommendSetup(answers({ host: 'existing', preference })).alternatives.find(
				({ title }) => title === 'NZBs without your own news account'
			);
		const sab = { label: 'DMM SABnzbd endpoint', href: '/sabnzbd' };

		expect(transfer('arr')?.detail).toBe(
			"DMM can transfer a Usenet result into your Real-Debrid library, subject to its transfer allowance and queue. This is a hosted transfer, not native NNTP in Real-Debrid. Sonarr and Radarr can hand NZBs to DMM's SABnzbd-compatible endpoint, which transfers them into your Real-Debrid account. Sends get sponsor priority and allowance only with your DMM API key added to that SABnzbd client's API Key field, after the Real-Debrid token and a comma. Sonarr/Radarr still need a Usenet indexer such as DMM's Newznab."
		);
		expect(transfer('arr')?.links).toContainEqual(sab);
		// *arr cannot tell DMM who sponsors; the key in API Key is how /sabnzbd recognises one.
		expect(transfer('managed')?.detail).not.toMatch(/SABnzbd/);
		expect(transfer('managed')?.links).not.toContainEqual(sab);
	});

	// DMM's SABnzbd endpoint takes the NZB; Sonarr/Radarr still grab it from a Usenet indexer.
	it('offers DMM Newznab to Sonarr/Radarr users with Real-Debrid for the SABnzbd route', () => {
		const result = (preference: Preference) =>
			recommendSetup(answers({ host: 'existing', preference }));
		const newznab = { label: 'DMM Newznab setup', href: '/newznab' };
		const transfer = (preference: Preference, sources: SetupSource[] = ['real-debrid']) =>
			recommendSetup(answers({ sources, host: 'existing', preference })).alternatives.find(
				({ title }) => title === 'NZBs without your own news account'
			);

		expect(result('arr').sponsorship.optional.map(({ id }) => id)).toContain('newznab');
		// The main route has no NZB download client, so the link sits with the SABnzbd alternative.
		expect(result('arr').setupLinks).not.toContainEqual(newznab);
		expect(transfer('arr')?.links).toContainEqual(newznab);
		expect(result('managed').sponsorship.optional.map(({ id }) => id)).not.toContain('newznab');
		expect(result('managed').setupLinks).not.toContainEqual(newznab);
		expect(transfer('managed')?.links).not.toContainEqual(newznab);
		// With an NZB account of its own, zurg is the NZB download client on the main route.
		expect(
			recommendSetup(
				answers({
					sources: ['real-debrid', 'torbox-hosted'],
					host: 'existing',
					preference: 'arr',
				})
			).setupLinks
		).toContainEqual(newznab);
		expect(transfer('arr', ['real-debrid', 'usenet'])?.links).not.toContainEqual(newznab);
	});

	it('says to give zurg an nzb account for own Usenet', () => {
		const result = recommendSetup(
			answers({
				player: 'jellyfin',
				sources: ['usenet', 'all-debrid'],
				host: 'existing',
				preference: 'arr',
			})
		);

		expect(result.prerequisites).toEqual(
			expect.arrayContaining([
				'Give zurg an nzb account with your NNTP credentials; Sonarr/Radarr hand NZBs to it.',
				'Configure your AllDebrid account in zurg; Sonarr/Radarr hand torrents to it.',
			])
		);
	});
});

describe('DMM Newznab follows the routes that search an indexer', () => {
	const newznab = (overrides: Partial<SetupAnswers>) =>
		recommendSetup(answers(overrides)).sponsorship.optional.find(
			(benefit) => benefit.id === 'newznab'
		);

	it("names zurg's Stremio addon and zurg acquisition for own Usenet through zurg", () => {
		expect(newznab({ sources: ['usenet'], host: 'willing' })?.detail).toBe(
			"Search DMM as a Newznab indexer from Prowlarr, Sonarr or Radarr, zurg's Stremio addon, or zurg acquisition for Wanted and watchlists."
		);
	});

	it.each([
		{
			player: 'plex',
			plexRoute: 'existing-server',
			sources: ['torbox-hosted'],
			host: 'willing',
		},
		{ player: 'webdav', sources: ['torbox-hosted'], host: 'existing' },
		{ player: 'kodi', sources: ['torbox-hosted'], host: 'existing', preference: 'arr' },
	] satisfies Partial<SetupAnswers>[])(
		'is offered when zurg searches for TorBox hosted NZBs (%o)',
		(overrides) => {
			expect(newznab(overrides)?.id).toBe('newznab');
		}
	);

	it.each([
		{ sources: ['torbox-hosted'], host: 'none' },
		{ player: 'kodi', sources: ['torbox-hosted'], host: 'existing' },
		{ player: 'jellyfin', sources: ['usenet'], host: 'existing' },
	] satisfies Partial<SetupAnswers>[])(
		'is not offered without a zurg NZB route or Sonarr/Radarr (%o)',
		(overrides) => {
			expect(newznab(overrides)).toBeUndefined();
		}
	);
});

describe('players read naturally mid-sentence', () => {
	it.each([
		['stremio', 'You chose Stremio.'],
		['external', 'You chose an external player.'],
		['webdav', 'You chose a WebDAV or SMB player.'],
	] as const)('says the user chose %s', (player, sentence) => {
		expect(recommendSetup(answers({ player, host: 'willing' })).whyMatched[0]).toBe(sentence);
	});

	it.each([
		[{ player: 'plex', plexRoute: 'existing-server' }, 'your existing Plex Media Server'],
		[{ player: 'jellyfin' }, 'Jellyfin'],
		[{ player: 'emby' }, 'Emby'],
		[{ player: 'kodi' }, 'Kodi'],
		[{ player: 'webdav' }, 'your WebDAV or SMB player'],
		[{ player: 'external' }, 'your external player'],
	] satisfies [Partial<SetupAnswers>, string][])(
		'keeps local files in %o without "your" before a product name',
		(mode, name) => {
			const result = recommendSetup(
				answers({ ...mode, sources: ['http-local'], host: 'existing' })
			);

			expect(result.primaryRoute.title).toBe(`Keep ${name} for local or HTTP files`);
			expect(result.components).toEqual([
				`Local files or a compatible HTTP/network source → ${name}`,
			]);
		}
	);

	it.each([
		[['http-local', 'none'], 'for this source'],
		[['http-local', 'url-addon'], 'for these sources'],
		// TorBox Pro hosted NZBs belong to the TorBox account.
		[['torbox', 'torbox-hosted'], 'for this source'],
	] satisfies [SetupSource[], string][])(
		'counts the sources an undecided user selected in %o',
		(sources, phrase) => {
			expect(recommendSetup(answers({ player: 'unsure', sources })).whyMatched[0]).toMatch(
				` is a starting option ${phrase}.`
			);
		}
	);

	it('names the starting player for an undecided user', () => {
		expect(
			recommendSetup(answers({ player: 'unsure', sources: ['http-local'] })).whyMatched[0]
		).toBe(
			'You have not chosen a player; an external player is a starting option for this source.'
		);
	});

	it.each([[[]], [['none']]] satisfies [SetupSource[]][])(
		'offers Stremio to an undecided user with no sources (%o)',
		(sources) => {
			expect(recommendSetup(answers({ player: 'unsure', sources })).whyMatched[0]).toBe(
				'You have not chosen a player; Stremio is a starting option.'
			);
		}
	);

	it('combines sources in your external player', () => {
		expect(
			recommendSetup(
				answers({ player: 'external', sources: ['real-debrid', 'usenet'], host: 'willing' })
			).primaryRoute.title
		).toBe('Combine your sources in your external player');
	});

	it('combines two providers that share a route id but not a title', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['real-debrid', 'all-debrid'],
				host: 'existing',
			})
		);

		expect(result.primaryRoute).toEqual(
			expect.objectContaining({
				id: 'combined-sources',
				title: 'Combine your sources in Plex apps',
			})
		);
	});

	// TorBox Pro hosted NZBs are the TorBox account's own downloads, not another source.
	it('counts TorBox and its hosted NZBs as one account', () => {
		const torbox = recommendSetup(answers({ sources: ['torbox', 'torbox-hosted'] }));

		expect(torbox.primaryRoute.id).toBe('dmm-cast-stremio');
		expect(torbox.sourceNotes.join(' ')).not.toMatch(/Multiple sources can coexist/);
		expect(
			recommendSetup(answers({ sources: ['torbox', 'torbox-hosted', 'real-debrid'] }))
				.primaryRoute.id
		).toBe('combined-sources');
	});

	// Away from Stremio the pair takes two routes, which still combine; only the note counts accounts.
	it.each([
		{ player: 'jellyfin', host: 'existing' },
		{ player: 'external', host: 'existing' },
	] satisfies Partial<SetupAnswers>[])(
		'combines the two routes TorBox and its hosted NZBs take (%o)',
		(overrides) => {
			const result = recommendSetup(
				answers({ sources: ['torbox', 'torbox-hosted'], ...overrides })
			);

			expect(result.primaryRoute.id).toBe('combined-sources');
			expect(result.sourceNotes.join(' ')).not.toMatch(/Multiple sources can coexist/);
		}
	);

	// In Stremio both are the TorBox addon, and files beside it are a separate route.
	it.each(['stremio', 'unsure'] satisfies Player[])(
		'keeps the TorBox addon one route beside files in %s',
		(player) => {
			expect(
				recommendSetup(
					answers({ player, sources: ['torbox', 'torbox-hosted', 'http-local'] })
				).primaryRoute.id
			).toBe('dmm-cast-stremio');
		}
	);
});

describe('"None yet" shows which accounts work with the player', () => {
	it('describes the option that way', () => {
		expect(SOURCE_OPTIONS.find(({ value }) => value === 'none')?.description).toBe(
			'Show me which accounts work with my player.'
		);
	});

	const bytes = ' DMM does not supply video bytes by itself.';
	const hosted = ' TorBox Pro hosted NZBs work through zurg on a host too.';
	const plex = `Any debrid account or your own Usenet account works through zurg on a host; files you already have stay in the server.${hosted}${bytes}`;
	const jellyfin = `Any debrid account works through a provider plugin or zurg on a host; your own Usenet account through the NZB plugin or zurg; files you already have stay in the server.${hosted}${bytes}`;
	const emby = `Any debrid account works through a provider plugin or zurg on a host; your own Usenet account through zurg; files you already have stay in the server.${hosted}${bytes}`;
	const rex =
		'Any debrid or Usenet account works through zurg → rex on a host; Stremio URL addons through rex-stremio; local files need a feed producer. TorBox Pro hosted NZBs work through zurg on a host too. DMM does not supply video bytes by itself.';

	it.each([
		[
			{ player: 'stremio' },
			'Choose a source for Stremio',
			'A debrid or Easynews account works through DMM Cast with no host; TorBox Pro hosted NZBs through TorBox Cast; your own Usenet account needs zurg on a host. DMM does not supply video bytes by itself.',
		],
		[
			{ player: 'webdav' },
			'Choose a source for your WebDAV or SMB player',
			'Real-Debrid, AllDebrid, Premiumize, TorBox and Debrid-Link serve their own WebDAV with no host; Offcloud and Usenet need zurg on a host. TorBox Pro hosted NZBs need zurg on a normal host, not Android. DMM does not supply video bytes by itself.',
		],
		[
			{ player: 'kodi' },
			'Choose a source for Kodi',
			'A debrid, Easynews or TorBox Pro account works through the Kodi addon with no host; your own Usenet account needs zurg on a host. DMM does not supply video bytes by itself.',
		],
		[
			{ player: 'external' },
			'Choose a source for your external player',
			'A debrid or Easynews account works through DMM Watch with no host; your own Usenet account needs zurg on a host. TorBox Pro hosted NZBs need zurg on a normal host, not Android. DMM does not supply video bytes by itself.',
		],
		[{ player: 'plex', plexRoute: 'existing-server' }, 'Choose a source for Plex apps', plex],
		[{ player: 'jellyfin' }, 'Choose a source for Jellyfin', jellyfin],
		[{ player: 'emby' }, 'Choose a source for Emby', emby],
		[{ player: 'plex', plexRoute: 'rex' }, 'Choose a source for Plex apps', rex],
		[{ player: 'plex', plexRoute: 'either' }, 'Choose a source for Plex apps', rex],
	] satisfies [Partial<SetupAnswers>, string, string][])(
		'lists the accounts that work for %o',
		(mode, title, summary) => {
			expect(recommendSetup(answers({ ...mode, sources: ['none'] })).primaryRoute).toEqual({
				id: 'choose-source-first',
				title,
				summary,
			});
		}
	);
});

describe('route copy stays on the player and source it is about', () => {
	it('keeps the Emby plugin limit off the Jellyfin plugin route', () => {
		const limits = (player: 'jellyfin' | 'emby') =>
			recommendSetup(answers({ player, host: 'existing' })).limits;

		expect(limits('jellyfin')).toContain('Plugins have their own archive/version limits.');
		expect(limits('jellyfin').join(' ')).not.toMatch(/Emby/);
		expect(limits('emby')).toContain(
			'Plugins have their own archive/version limits. DMM Emby plugins cover debrid, not direct NNTP or hosted NZBs.'
		);
	});

	it.each([
		['jellyfin', 'Jellyfin'],
		['emby', 'Emby'],
	] as const)('offers a zurg mount beside the %s plugin for other consumers', (player, name) => {
		const mount = (overrides: Partial<SetupAnswers>) =>
			recommendSetup(answers({ player, host: 'existing', ...overrides })).alternatives.find(
				({ title }) => title.startsWith('zurg → mount')
			);

		expect(mount({})).toEqual({
			title: `zurg → mount → ${name} when other consumers need the files`,
			detail: 'Run zurg with a filesystem mount instead of the plugin when Kodi, a WebDAV player or another server must read the same library.',
			links: [
				{ label: 'zurg setup', href: 'https://notes.debridmediamanager.com/zurg/setup/' },
			],
		});
		expect(mount({ preference: 'arr' })).toBeUndefined();
		expect(mount({ sources: ['easynews'] })).toBeUndefined();
	});

	it('offers a zurg mount beside the Jellyfin NZB plugin for other consumers', () => {
		const mount = (overrides: Partial<SetupAnswers>) =>
			recommendSetup(
				answers({ player: 'jellyfin', sources: ['usenet'], host: 'existing', ...overrides })
			).alternatives.find(({ title }) => title.startsWith('zurg → mount'));

		expect(mount({})).toEqual({
			title: 'zurg → mount → Jellyfin when other consumers need the files',
			detail: 'Run zurg with a filesystem mount instead of the plugin when Kodi, a WebDAV player or another server must read the same library.',
			links: [
				{ label: 'zurg setup', href: 'https://notes.debridmediamanager.com/zurg/setup/' },
			],
		});
		expect(mount({ preference: 'arr' })).toBeUndefined();
		// Emby has no NZB plugin, so own Usenet already goes through a zurg mount there.
		expect(mount({ player: 'emby' })).toBeUndefined();
	});

	it.each([
		[
			{ player: 'emby', sources: ['real-debrid', 'usenet'] },
			"Add your debrid account to that zurg's mount instead of the plugin when Kodi, a WebDAV player or another server must read the same library.",
		],
		[
			{ player: 'jellyfin', sources: ['real-debrid', 'torbox-hosted'] },
			"Add your debrid account to that zurg's mount instead of the plugin when Kodi, a WebDAV player or another server must read the same library.",
		],
		// Own Usenet and TorBox hosted NZBs each run their own zurg on Emby.
		[
			{ player: 'emby', sources: ['real-debrid', 'usenet', 'torbox-hosted'] },
			"Add your debrid account to one of those zurgs' mounts instead of the plugin when Kodi, a WebDAV player or another server must read the same library.",
		],
		// That zurg already holds torbox_nzb, and one zurg takes either nzb or torbox_nzb, not both.
		[
			{ player: 'jellyfin', sources: ['usenet', 'torbox-hosted'] },
			'Run a second zurg with an nzb account and its own mount and data directory when Kodi, a WebDAV player or another server must read the same library; one zurg takes only one NZB account. With dmm_api_key on both, turn the dmm-wanted source off on one, or every Wanted title is fetched twice.',
		],
		[
			{ player: 'jellyfin', sources: ['real-debrid', 'usenet', 'torbox-hosted'] },
			"Add your debrid account to that zurg's mount and run a second zurg with an nzb account and its own mount and data directory when Kodi, a WebDAV player or another server must read the same library; one zurg takes only one NZB account. With dmm_api_key on both, turn the dmm-wanted source off on one, or every Wanted title is fetched twice.",
		],
		[
			{ player: 'emby', sources: ['real-debrid', 'all-debrid', 'usenet'] },
			"Add your debrid accounts to that zurg's mount instead of the plugins when Kodi, a WebDAV player or another server must read the same library.",
		],
		[
			{
				player: 'jellyfin',
				sources: ['real-debrid', 'all-debrid', 'usenet', 'torbox-hosted'],
			},
			"Add your debrid accounts to that zurg's mount and run a second zurg with an nzb account and its own mount and data directory when Kodi, a WebDAV player or another server must read the same library; one zurg takes only one NZB account. With dmm_api_key on both, turn the dmm-wanted source off on one, or every Wanted title is fetched twice.",
		],
	] satisfies [Partial<SetupAnswers>, string][])(
		'points the mount alternative at the zurg another source already runs (%o)',
		(overrides, detail) => {
			expect(
				recommendSetup(answers({ host: 'existing', ...overrides })).alternatives.find(
					({ title }) => title.startsWith('zurg → mount')
				)?.detail
			).toBe(detail);
		}
	);

	// Each debrid account is its own provider plugin, and Jellyfin's own Usenet is the NZB plugin.
	it.each([
		[{ player: 'jellyfin', sources: ['real-debrid', 'all-debrid'] }, 'plugins'],
		[{ player: 'jellyfin', sources: ['real-debrid', 'usenet'] }, 'plugins'],
		[{ player: 'emby', sources: ['real-debrid'] }, 'plugin'],
	] satisfies [Partial<SetupAnswers>, string][])(
		'names the plugin or plugins the mount replaces (%o)',
		(overrides, plugins) => {
			expect(
				recommendSetup(answers({ host: 'existing', ...overrides })).alternatives.find(
					({ title }) => title.startsWith('zurg → mount')
				)?.detail
			).toBe(
				`Run zurg with a filesystem mount instead of the ${plugins} when Kodi, a WebDAV player or another server must read the same library.`
			);
		}
	);

	// With no host the zurg own Usenet or TorBox hosted NZBs would run is not running yet.
	it('runs zurg with a mount rather than naming that zurg when there is no host', () => {
		expect(
			recommendSetup(
				answers({
					player: 'emby',
					sources: ['real-debrid', 'usenet', 'torbox-hosted'],
					host: 'none',
				})
			).alternatives.find(({ title }) => title.startsWith('zurg → mount'))?.detail
		).toBe(
			'Run zurg with a filesystem mount instead of the plugin when Kodi, a WebDAV player or another server must read the same library.'
		);
	});

	// Both zurgs read the Wanted list when they carry the same dmm_api_key.
	it('links two zurgs on one DMM key from the second zurg beside the Jellyfin NZB plugin', () => {
		expect(
			recommendSetup(
				answers({
					player: 'jellyfin',
					sources: ['usenet', 'torbox-hosted'],
					host: 'existing',
				})
			).alternatives.find(({ title }) => title.startsWith('zurg → mount'))?.links
		).toEqual([
			{ label: 'zurg setup', href: 'https://notes.debridmediamanager.com/zurg/setup/' },
			{
				label: 'Two zurgs on one DMM key',
				href: 'https://notes.debridmediamanager.com/zurg/guides/dmm-wanted/#two-zurgs-on-one-key',
			},
		]);
	});

	it('mentions the rex feed for separate Easynews only on a rex route', () => {
		const requirements = (overrides: Partial<SetupAnswers>) =>
			recommendSetup(answers({ sources: ['easynews'], host: 'existing', ...overrides }))
				.sourceCoverage[0].requirements;

		expect(requirements({ player: 'plex', plexRoute: 'existing-server' })).toEqual([
			'Keep Easynews in a compatible player.',
		]);
		expect(requirements({ player: 'jellyfin' })).toEqual([
			'Keep Easynews in a compatible player.',
		]);
		expect(requirements({ player: 'plex', plexRoute: 'rex' })).toEqual([
			'Keep Easynews in a compatible player. For rex, a compatible URL addon or feed producer must supply streams and metadata.',
		]);
	});

	// An Easynews release sent to zurg is an NZB, which zurg's own NZB account fetches for rex.
	it.each([
		[
			['real-debrid'],
			'a compatible URL addon or feed producer must supply streams and metadata.',
		],
		[
			['usenet'],
			"releases you send to zurg reach it through zurg's NZB account; a compatible URL addon or feed producer can supply the rest.",
		],
		[
			['torbox-hosted'],
			"releases you send to zurg reach it through zurg's NZB account; a compatible URL addon or feed producer can supply the rest.",
		],
	] satisfies [SetupSource[], string][])(
		'says which Easynews releases reach rex on a normal host beside %o',
		(sources, rest) => {
			expect(
				recommendSetup(
					answers({
						player: 'plex',
						plexRoute: 'rex',
						sources: ['easynews', ...sources],
						host: 'existing',
					})
				).sourceCoverage.find(({ source }) => source === 'easynews')?.requirements
			).toEqual([`Keep Easynews in a compatible player. For rex, ${rest}`]);
		}
	);

	it.each([
		[
			'stremio',
			[
				'Current zurg nightlies require an active sponsorship.',
				// The search addon takes NZBs from the indexer, so the user brings none.
				'Your NNTP credentials.',
				'The Stremio NZB search addon needs a configured Newznab indexer; another device needs a reachable HTTPS addon address.',
			],
		],
		[
			'webdav',
			[
				'Current zurg nightlies require an active sponsorship.',
				'NZB files and your NNTP credentials; an indexer is needed if you want search.',
			],
		],
	] satisfies [Player, string[]][])(
		'says once what own Usenet needs to search in %s',
		(player, requirements) => {
			expect(
				recommendSetup(answers({ player, sources: ['usenet'], host: 'willing' }))
					.sourceCoverage[0].requirements
			).toEqual(requirements);
		}
	);

	it('says Stremio searches Easynews rather than a provider library', () => {
		const components = recommendSetup(answers({ sources: ['easynews'] })).components;

		expect(components).toContain('Stremio searches Easynews and plays its files.');
		expect(components).not.toContain('Stremio plays the selected provider library.');
		expect(recommendSetup(answers()).components).toContain(
			'Stremio plays the selected provider library.'
		);
	});

	it('warns about Real-Debrid’s one public IP only when Real-Debrid is selected', () => {
		const needs = (sources: SetupSource[]) =>
			recommendSetup(answers({ sources, needs: ['family'] })).optionalNeeds;

		expect(needs(['all-debrid'])).toContain('Check provider IP and concurrency rules.');
		expect(needs(['real-debrid'])).toContain(
			'Check provider IP and concurrency rules. Real-Debrid use must stay on one public IP; direct playback from different homes can violate that even with a central catalog.'
		);
	});

	it.each([
		[['url-addon'], ['family'], false],
		[['http-local'], ['remote'], false],
		[['none'], ['family', 'remote'], false],
		[['easynews'], ['family'], true],
		[['usenet'], ['remote'], true],
		[['torbox-hosted'], ['family'], true],
		[['offcloud'], ['family'], true],
	] satisfies [SetupSource[], Need[], boolean][])(
		'checks provider IP rules only with a provider source (%o, %o)',
		(sources, needs, provider) => {
			const result = recommendSetup(answers({ sources, needs, host: 'willing' }));

			expect(result.optionalNeeds.some((need) => need.includes('provider IP'))).toBe(
				provider
			);
		}
	);

	it.each([
		[
			{},
			'Stremio needs a compatible addon for local files; cloud titles come from the route above.',
		],
		[
			{ player: 'webdav' },
			'Local files stay in your player; cloud titles come from the route above.',
		],
		[
			{ player: 'jellyfin' },
			'Keep local files in your existing media server alongside cloud integrations.',
		],
		[
			{ player: 'plex', plexRoute: 'existing-server' },
			'Keep local files in your existing media server alongside cloud integrations.',
		],
		[
			{ player: 'plex', plexRoute: 'rex' },
			'Local files join rex through an HTTP source and a feed producer; each source supplies its own metadata and reachable HTTP bytes.',
		],
		[
			{ player: 'plex', plexRoute: 'either' },
			'Local files join rex through an HTTP source and a feed producer; each source supplies its own metadata and reachable HTTP bytes.',
		],
		[
			{ player: 'emby' },
			'Keep local files in your existing media server alongside cloud integrations.',
		],
		[
			{ player: 'kodi' },
			'Local files stay in your player; cloud titles come from the route above.',
		],
	] satisfies [Partial<SetupAnswers>, string][])(
		'says where local files stay for %o',
		(overrides, text) => {
			const result = recommendSetup(
				answers({ host: 'existing', ...overrides, needs: ['mixed'] })
			);

			expect(result.optionalNeeds).toEqual([text]);
		}
	);

	it.each([
		[
			{ player: 'kodi' },
			'Local files stay in your player; cloud titles come from the route you choose.',
		],
		[
			{ player: 'external' },
			'Local files stay in your player; cloud titles come from the route you choose.',
		],
		[
			{ player: 'stremio' },
			'Stremio needs a compatible addon for local files; cloud titles come from the route you choose.',
		],
	] satisfies [Partial<SetupAnswers>, string][])(
		'points at the route still to choose when no source is selected (%o)',
		(overrides, text) => {
			expect(
				recommendSetup(answers({ ...overrides, sources: ['none'], needs: ['mixed'] }))
					.optionalNeeds
			).toEqual([text]);
		}
	);

	it.each([
		[['url-addon'], 'the route you choose'],
		[['http-local'], 'the route you choose'],
		[['url-addon', 'http-local'], 'the route you choose'],
		[['real-debrid'], 'the route above'],
		[['url-addon', 'real-debrid'], 'the route above'],
		// Two accounts in the one Kodi addon are one route.
		[['real-debrid', 'all-debrid'], 'the route above'],
	] satisfies [SetupSource[], string][])(
		'points Kodi at the route or routes above only when one brings cloud titles (%o)',
		(sources, routes) => {
			expect(
				recommendSetup(answers({ player: 'kodi', sources, needs: ['mixed'] })).optionalNeeds
			).toEqual([`Local files stay in your player; cloud titles come from ${routes}.`]);
		}
	);

	// Own Usenet's zurg needs a host, so with none the routes above are not a setup yet.
	it('points at the route still to choose while a conflict stands', () => {
		const need = (host: Host) =>
			recommendSetup(
				answers({
					player: 'kodi',
					sources: ['real-debrid', 'usenet'],
					host,
					needs: ['mixed'],
				})
			).optionalNeeds;

		expect(need('none')).toEqual([
			'Local files stay in your player; cloud titles come from the route you choose.',
		]);
		expect(need('existing')).toEqual([
			'Local files stay in your player; cloud titles come from the routes above.',
		]);
	});

	// In Stremio, TorBox and its hosted NZBs are one addon, /stremio-torbox.
	it('counts the Stremio TorBox addon once for local files', () => {
		expect(
			recommendSetup(answers({ sources: ['torbox', 'torbox-hosted'], needs: ['mixed'] }))
				.optionalNeeds
		).toEqual([
			'Stremio needs a compatible addon for local files; cloud titles come from the route above.',
		]);
	});

	it.each([
		[
			{ host: 'existing', preference: 'arr' },
			'Hosted Cast/direct playback avoids exposing a home server; any NAS or file server still needs a secure reachable connection for remote use.',
		],
		[
			{ player: 'webdav', host: 'existing' },
			'Self-hosted playback needs a securely reachable address; a LAN address works only at home.',
		],
		[
			{ player: 'kodi', sources: ['usenet'], host: 'android' },
			'zurg runs on the Android device itself: a phone or tablet takes it with you, while a TV box at home needs a secure reachable connection like any home server.',
		],
		[
			{
				player: 'plex',
				plexRoute: 'existing-server',
				sources: ['easynews'],
				host: 'existing',
			},
			'Self-hosted playback needs a securely reachable address; a LAN address works only at home.',
		],
		[
			{ player: 'plex', plexRoute: 'rex', sources: ['none'], host: 'willing' },
			'Self-hosted playback needs a securely reachable address; a LAN address works only at home.',
		],
		// A phone or a TV box: the Plex apps on the device play anywhere, others reach it at home.
		// rex there plays only what zurg feeds it, never files from a NAS.
		[
			{ player: 'plex', plexRoute: 'rex', host: 'android' },
			'zurg+rex runs on the Android device itself; the Plex apps on it play anywhere, while other devices reach it over your home network.',
		],
		[
			{ player: 'plex', plexRoute: 'either', sources: ['usenet'], host: 'android' },
			'zurg+rex runs on the Android device itself; the Plex apps on it play anywhere, while other devices reach it over your home network.',
		],
	] satisfies [Partial<SetupAnswers>, string][])(
		'says what remote playback needs for %o',
		(overrides, text) => {
			expect(
				recommendSetup(answers({ ...overrides, needs: ['remote'] })).optionalNeeds[0]
			).toBe(text);
		}
	);

	it('reminds zurg+rex Android users that a NAS at home still needs a reachable connection', () => {
		expect(
			recommendSetup(
				answers({
					player: 'kodi',
					sources: ['usenet', 'http-local'],
					host: 'android',
					needs: ['remote'],
				})
			).optionalNeeds[0]
		).toBe(
			'zurg runs on the Android device itself: a phone or tablet takes it with you, while a TV box at home needs a secure reachable connection like any home server. A NAS or file server at home needs one too.'
		);
	});

	const bazarr = 'https://notes.debridmediamanager.com/zurg/guides/subtitles/';

	it.each([{}, { player: 'webdav', host: 'willing' }] satisfies Partial<SetupAnswers>[])(
		'points at player subtitles, not Bazarr, without Sonarr/Radarr (%o)',
		(overrides) => {
			const result = recommendSetup(answers({ ...overrides, needs: ['subtitles'] }));

			expect(result.optionalNeeds).toContain('Check embedded or player subtitle support.');
			expect(result.setupLinks.map(({ href }) => href)).not.toContain(bazarr);
		}
	);

	it('keeps rex subtitle search for rex without zurg, minus the Bazarr link', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'rex',
				sources: ['url-addon'],
				host: 'willing',
				needs: ['subtitles'],
			})
		);

		expect(result.optionalNeeds).toContain(
			'rex offers Search Subtitles without Bazarr. Embedded/player subtitles may already be sufficient.'
		);
		expect(result.setupLinks.map(({ href }) => href)).not.toContain(bazarr);
	});

	it('tells rex users with Sonarr/Radarr that Bazarr subtitles reach rex too', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'rex',
				sources: ['real-debrid'],
				host: 'willing',
				preference: 'arr',
				needs: ['subtitles'],
			})
		);

		expect(result.optionalNeeds).toContain(
			'rex offers Search Subtitles without Bazarr; with Sonarr/Radarr, Bazarr sidecar subtitles reach rex too.'
		);
		expect(result.setupLinks.map(({ href }) => href)).toContain(bazarr);
	});

	it('keeps the Bazarr note for Sonarr/Radarr when playback reads zurg', () => {
		const result = recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'existing-server',
				host: 'existing',
				preference: 'arr',
				needs: ['subtitles'],
			})
		);

		expect(result.optionalNeeds).toContain(
			'Check embedded or player subtitle support. For arr and zurg, Bazarr can store local sidecar subtitles.'
		);
		expect(result.setupLinks.map(({ href }) => href)).toContain(bazarr);
	});

	it.each([
		// Own Usenet plays through zurg → WebDAV → Kodi, where the sidecars sit beside the files.
		[{ player: 'kodi' }, 'the Kodi addon; they do reach Kodi as a zurg WebDAV source'],
		[{ player: 'external' }, 'DMM Watch'],
	] satisfies [Partial<SetupAnswers>, string][])(
		'says which routes Bazarr sidecars miss when another source plays through zurg (%o)',
		(overrides, routes) => {
			const result = recommendSetup(
				answers({
					sources: ['real-debrid', 'usenet'],
					host: 'existing',
					preference: 'arr',
					needs: ['subtitles'],
					...overrides,
				})
			);

			expect(result.optionalNeeds).toContain(
				`Check embedded or player subtitle support. For arr and zurg, Bazarr can store local sidecar subtitles. They do not reach ${routes}.`
			);
			expect(result.setupLinks.map(({ href }) => href)).toContain(bazarr);
		}
	);

	it.each([[['real-debrid', 'usenet']], [['usenet', 'real-debrid']]] satisfies SetupSource[][][])(
		'names the routes Bazarr sidecars miss in one order whatever the source order (%o)',
		(sources) => {
			expect(
				recommendSetup(
					answers({ sources, host: 'existing', preference: 'arr', needs: ['subtitles'] })
				).optionalNeeds
			).toContain(
				"Bazarr sidecars live beside zurg's files and do not reach DMM Cast or zurg's Stremio addon; check embedded or player subtitle support."
			);
		}
	);

	it.each([
		[{}, 'DMM Cast'],
		// The Sonarr/Radarr zurg WebDAV alternative puts zurg's files in Kodi.
		[{ player: 'kodi' }, 'the Kodi addon; they do reach Kodi as a zurg WebDAV source'],
		// Without a debrid account that alternative is not offered.
		[{ player: 'kodi', sources: ['torbox-hosted'] }, 'the Kodi addon'],
		[{ player: 'external' }, 'DMM Watch'],
		// zurg's Stremio addon hands the player /strm/e/ links and serves no subtitles.
		[{ sources: ['usenet'] }, "zurg's Stremio addon"],
		[{ sources: ['real-debrid', 'usenet'] }, "DMM Cast or zurg's Stremio addon"],
	] satisfies [Partial<SetupAnswers>, string][])(
		'tells Sonarr/Radarr users that Bazarr sidecars do not reach their route (%o)',
		(overrides, routes) => {
			const result = recommendSetup(
				answers({ host: 'existing', preference: 'arr', needs: ['subtitles'], ...overrides })
			);

			expect(result.optionalNeeds).toContain(
				`Bazarr sidecars live beside zurg's files and do not reach ${routes}; check embedded or player subtitle support.`
			);
			expect(result.setupLinks.map(({ href }) => href)).not.toContain(bazarr);
		}
	);
});

describe('zurg+rex Android serves the Plex apps', () => {
	const onAndroid = (overrides: Partial<SetupAnswers> = {}) =>
		recommendSetup(
			answers({
				player: 'plex',
				plexRoute: 'rex',
				sources: ['real-debrid'],
				host: 'android',
				...overrides,
			})
		);

	it.each(['rex', 'either'] as const)(
		'recommends zurg → rex on the device with no host conflict (%s)',
		(plexRoute) => {
			const result = onAndroid({ plexRoute });

			expect(result.conflicts).toEqual([]);
			expect(result.primaryRoute.id).toBe('zurg-rex-plex');
			expect(result.prerequisites).toContain(
				'zurg+rex Android needs sponsor access, a supported device and background operation; it runs zurg and rex on the device, so the Plex apps play from it. It has no TorBox hosted NZB (torbox_nzb) backend.'
			);
			expect(result.setupLinks).toContainEqual({
				label: 'zurg+rex Android guide',
				href: 'https://notes.debridmediamanager.com/zurg/guides/android/',
			});
		}
	);

	it.each(['rex', 'either'] as const)(
		'leads the setup links with the zurg+rex Android guide, without the desktop guides (%s)',
		(plexRoute) => {
			expect(onAndroid({ plexRoute }).setupLinks).toEqual([
				{
					label: 'zurg+rex Android guide',
					href: 'https://notes.debridmediamanager.com/zurg/guides/android/',
				},
				{
					label: 'rex compatibility and limits',
					href: 'https://notes.debridmediamanager.com/rex/faq/',
				},
				{
					label: 'Read the full setup guide',
					href: 'https://notes.debridmediamanager.com/guides/choose-your-setup/',
				},
			]);
		}
	);

	// rex runs on 32-bit Android too; only direct Usenet needs 64-bit.
	it('asks for 64-bit Android only for own Usenet', () => {
		expect(onAndroid({ sources: ['real-debrid', 'usenet'] }).prerequisites).toContain(
			'zurg+rex Android needs sponsor access, a supported device and background operation; it runs zurg and rex on the device, so the Plex apps play from it. Direct Usenet requires 64-bit Android, and the app has no TorBox hosted NZB (torbox_nzb) backend.'
		);
	});

	it('says Plex Media Server itself still needs a normal host when shown both', () => {
		expect(
			onAndroid({ plexRoute: 'either' }).alternatives.find(
				({ title }) => title === 'Use Plex Media Server instead'
			)?.detail
		).toBe(
			'Keep or install Plex Media Server for local files and mounted zurg libraries. rex is optional; an existing Plex server can remain alongside it. Plex Media Server itself still needs a normal host; zurg+rex Android does not run it.'
		);
	});

	it('offers rex for Android and its Stremio addon as the route without zurg', () => {
		expect(
			onAndroid().alternatives.find(({ title }) => title.startsWith('Without zurg'))
		).toEqual({
			title: 'Without zurg: rex for Android with a debrid stream addon',
			detail: 'Run rex for Android and add a stream addon that returns links through your debrid account to its Stremio addon; no zurg and no sponsorship needed.',
			links: [
				{
					label: 'rex for Android guide',
					href: 'https://notes.debridmediamanager.com/rex/android/',
				},
			],
		});
	});

	it('offers no remote help, which runs in a terminal the device does not have', () => {
		expect(onAndroid().sponsorship.optional.map(({ id }) => id)).not.toContain('remote-help');
	});

	it('sends local files to rex on Android through an addon you write', () => {
		expect(
			onAndroid({ plexRoute: 'either', preference: 'managed', needs: ['mixed'] })
				.optionalNeeds
		).toContain(
			'Local files join rex on Android through an addon you write for rex-addons and an HTTP server; each source supplies its own metadata and reachable HTTP bytes.'
		);
	});

	// The host decides the wording, even when no selected source runs zurg there.
	it('gives Easynews alone the Android wording for local files and its rex feed', () => {
		const result = onAndroid({
			sources: ['easynews'],
			preference: 'managed',
			needs: ['mixed'],
		});

		expect(result.optionalNeeds).toContain(
			'Local files join rex on Android through an addon you write for rex-addons and an HTTP server; each source supplies its own metadata and reachable HTTP bytes.'
		);
		expect(result.sourceCoverage[0].requirements).toEqual([
			"Keep Easynews in a compatible player. For rex on Android, a compatible Stremio URL addon must supply streams and metadata through the app's Stremio addon.",
		]);
	});

	// Without a source zurg feeds it, rex on Android is the free rex for Android app.
	it.each([{ sources: ['easynews'] }] satisfies Partial<SetupAnswers>[])(
		'gives rex on Android the Android remote wording with %o',
		(overrides) => {
			expect(onAndroid({ ...overrides, needs: ['remote'] }).optionalNeeds[0]).toBe(
				'rex for Android runs on the Android device itself; the Plex apps on it play anywhere, while other devices reach it over your home network.'
			);
		}
	);

	// With no source picked, either app may run it.
	it.each([{ sources: ['none'] }, { sources: [] }] satisfies Partial<SetupAnswers>[])(
		'names no app in the Android remote wording with %o',
		(overrides) => {
			expect(onAndroid({ ...overrides, needs: ['remote'] }).optionalNeeds[0]).toBe(
				'rex runs on the Android device itself; the Plex apps on it play anywhere, while other devices reach it over your home network.'
			);
		}
	);

	it('asks for a reachable NAS when rex on Android plays HTTP files away from home', () => {
		expect(onAndroid({ sources: ['http-local'], needs: ['remote'] }).optionalNeeds[0]).toBe(
			'rex for Android runs on the Android device itself; the Plex apps on it play anywhere, while other devices reach it over your home network. A NAS or file server at home needs a secure reachable connection too.'
		);
	});

	it('names both apps as not running Plex Media Server when no zurg route runs', () => {
		expect(
			onAndroid({ plexRoute: 'either', sources: ['url-addon'] }).alternatives.find(
				({ title }) => title === 'Use Plex Media Server instead'
			)?.detail
		).toBe(
			'Keep or install Plex Media Server for local files and mounted zurg libraries. rex is optional; an existing Plex server can remain alongside it. Plex Media Server itself still needs a normal host; neither rex for Android nor zurg+rex runs it.'
		);
	});

	it('gives zurg on Android the zurg+rex remote wording', () => {
		expect(onAndroid({ needs: ['remote'] }).optionalNeeds[0]).toBe(
			'zurg+rex runs on the Android device itself; the Plex apps on it play anywhere, while other devices reach it over your home network.'
		);
	});

	it('links the rex for Android guide the rex limit names for Easynews alone', () => {
		const result = onAndroid({ sources: ['easynews'] });

		expect(result.limits).toContain(
			'rex is an independent server for Plex apps, not Plex Media Server. Check its tested-client compatibility. On Android, rex for Android is free and runs rex with its addons; for sponsors, zurg+rex, your own Plex server on your phone or TV box, also connects your debrid and Usenet library to rex.'
		);
		expect(result.setupLinks[0]).toEqual({
			label: 'rex for Android guide',
			href: 'https://notes.debridmediamanager.com/rex/android/',
		});
	});

	it('gives no source the Android wording for local files', () => {
		expect(onAndroid({ sources: ['none'], needs: ['mixed'] }).optionalNeeds).toContain(
			'Local files join rex on Android through an addon you write for rex-addons and an HTTP server; each source supplies its own metadata and reachable HTTP bytes.'
		);
	});

	it('offers no Seerr, which needs a media server the device does not run', () => {
		const result = onAndroid({ plexRoute: 'either', preference: 'managed' });

		expect(result.sponsorship.optional.map(({ id }) => id)).not.toContain('seerr');
		expect(result.alternatives.map(({ title }) => title)).toContain('DMM Wanted requests');
	});

	it.each(['rex', 'either'] as const)(
		'says rex with zurg is the sponsor-only app and names nothing of rex free (%s)',
		(plexRoute) => {
			const result = onAndroid({ plexRoute });

			expect(result.limits).toContain(
				'rex is an independent server for Plex apps, not Plex Media Server. Check its tested-client compatibility. On Android, rex with zurg is the sponsor-only zurg+rex app, your own Plex server on your phone or TV box, which connects your debrid and Usenet library to rex.'
			);
			expect(result.sponsorship.freeFeatures).toEqual([]);
		}
	);

	// The Stremio addon of rex-addons takes rex-stremio's place on the device.
	it('never offers the rex-stremio key on Android', () => {
		const ids = (result: ReturnType<typeof onAndroid>) =>
			result.sponsorship.optional.map(({ id }) => id);

		expect(ids(onAndroid())).not.toContain('rex-stremio-key');
		expect(ids(onAndroid({ sources: ['url-addon'] }))).not.toContain('rex-stremio-key');
		expect(ids(onAndroid({ sources: ['usenet'] }))).not.toContain('rex-stremio-key');
	});

	it.each(['rex', 'either'] as const)(
		'names the accounts rex on Android takes when no source is chosen (%s)',
		(plexRoute) => {
			const result = onAndroid({ plexRoute, sources: [] });

			expect(result.primaryRoute.summary).toBe(
				'Any debrid account, or your own Usenet account on a 64-bit device, works through zurg → rex on the device; Stremio URL addons through the Stremio addon of rex for Android; HTTP files through an addon you write for it. TorBox Pro hosted NZBs need zurg on a normal host. DMM does not supply video bytes by itself.'
			);
			expect(result.sponsorship.optional.map(({ id }) => id)).not.toContain(
				'rex-stremio-key'
			);
		}
	);

	it.each(['rex', 'either'] as const)(
		'leads with the rex for Android guide when no source is chosen (%s)',
		(plexRoute) => {
			expect(onAndroid({ plexRoute, sources: ['none'] }).setupLinks).toEqual([
				{
					label: 'rex for Android guide',
					href: 'https://notes.debridmediamanager.com/rex/android/',
				},
				{
					label: 'zurg+rex Android guide',
					href: 'https://notes.debridmediamanager.com/zurg/guides/android/',
				},
				{
					label: 'rex compatibility and limits',
					href: 'https://notes.debridmediamanager.com/rex/faq/',
				},
				{
					label: 'Read the full setup guide',
					href: 'https://notes.debridmediamanager.com/guides/choose-your-setup/',
				},
			]);
		}
	);

	it('says a Stremio URL addon feeds Easynews to rex on Android', () => {
		expect(
			onAndroid({ sources: ['real-debrid', 'easynews'] }).sourceCoverage.find(
				({ source }) => source === 'easynews'
			)?.requirements
		).toEqual([
			"Keep Easynews in a compatible player. For rex on Android, a compatible Stremio URL addon must supply streams and metadata through the app's Stremio addon.",
		]);
	});

	// An Easynews release sent to zurg is an NZB, which zurg's own Usenet account fetches.
	it('says Easynews releases sent to zurg reach rex on Android beside own Usenet', () => {
		expect(
			onAndroid({ sources: ['easynews', 'usenet'] }).sourceCoverage.find(
				({ source }) => source === 'easynews'
			)?.requirements
		).toEqual([
			"Keep Easynews in a compatible player. For rex on Android, releases you send to zurg reach it; a compatible Stremio URL addon can supply the rest through the app's Stremio addon.",
		]);
	});

	it('keeps the arr conflict, which zurg+rex Android cannot run', () => {
		expect(onAndroid({ preference: 'arr' }).conflicts).toEqual([
			'The arr workflow needs an existing or willing full host for Sonarr/Radarr and zurg. Android and no host cannot run this workflow.',
		]);
	});
});

describe('zurg+rex Android has no TorBox hosted NZB backend', () => {
	const reason =
		'zurg+rex Android has no TorBox hosted NZB backend; that route needs a normal host.';

	it('blocks Android when rex plays TorBox hosted NZBs through zurg', () => {
		const input = answers({
			player: 'plex',
			plexRoute: 'rex',
			sources: ['torbox-hosted'],
			host: 'android',
		});

		expect(hostChoiceReason(input, 'android')).toBe(reason);
		expect(recommendSetup(input).conflicts).toEqual([reason]);
	});

	it.each(['webdav', 'external'] as const)(
		'blocks Android when %s plays TorBox hosted NZBs through zurg',
		(player) => {
			const input = answers({ player, sources: ['torbox-hosted'], host: 'android' });

			expect(hostChoiceReason(input, 'android')).toBe(reason);
			expect(recommendSetup(input).conflicts).toContain(reason);
		}
	);

	it.each(['stremio', 'kodi'] as const)(
		'keeps Android open when %s plays TorBox hosted NZBs without zurg',
		(player) => {
			const input = answers({ player, sources: ['torbox-hosted'], host: 'android' });

			expect(hostChoiceReason(input, 'android')).toBeUndefined();
			expect(recommendSetup(input).conflicts).toEqual([]);
		}
	);

	// TorBox hosted NZBs still play on that device through TorBox Cast or the Kodi addon.
	it('says zurg+rex Android lacks the torbox_nzb backend in the Android prerequisite', () => {
		const result = recommendSetup(
			answers({ player: 'kodi', sources: ['usenet'], host: 'android' })
		);

		expect(result.prerequisites).toContain(
			'zurg+rex Android, your own Plex server on your phone or TV box, needs sponsor access, a supported device and background operation; direct Usenet requires 64-bit Android, and the app has no TorBox hosted NZB (torbox_nzb) backend.'
		);
		expect(result.setupLinks).toContainEqual({
			label: 'zurg+rex Android guide',
			href: 'https://notes.debridmediamanager.com/zurg/guides/android/',
		});
	});

	it('names no 64-bit Android without own Usenet', () => {
		expect(
			recommendSetup(answers({ player: 'webdav', sources: ['offcloud'], host: 'android' }))
				.prerequisites
		).toContain(
			'zurg+rex Android, your own Plex server on your phone or TV box, needs sponsor access, a supported device and background operation; it has no TorBox hosted NZB (torbox_nzb) backend.'
		);
	});

	// On Android the prerequisite already calls the app a Plex server on your phone.
	it.each([
		['android', 'not just the zurg+rex Android app.'],
		[
			'none',
			'not just the zurg+rex Android app (a Plex server on your phone, not an SMB server).',
		],
	] as const)(
		'says the SMB bridge needs a normal host, not just the zurg+rex Android app (%s)',
		(host, ending) => {
			expect(
				recommendSetup(
					answers({ player: 'webdav', sources: ['offcloud'], host })
				).alternatives.find(({ title }) => title === 'For an SMB-only player')?.detail
			).toBe(
				`Use an existing SMB share, or zurg → filesystem mount → host SMB share → player. The host provides SMB; zurg itself does not. This bridge needs a normal host, ${ending}`
			);
		}
	);
});

describe('the zurg+rex Android guide leads wherever zurg runs on the device', () => {
	const android = {
		label: 'zurg+rex Android guide',
		href: 'https://notes.debridmediamanager.com/zurg/guides/android/',
	};
	const guide = {
		label: 'Read the full setup guide',
		href: 'https://notes.debridmediamanager.com/guides/choose-your-setup/',
	};

	it.each([
		{ player: 'webdav', sources: ['offcloud', 'usenet'] },
		{ player: 'kodi', sources: ['usenet'] },
	] satisfies Partial<SetupAnswers>[])(
		'lists the Android guide first, without the desktop zurg setup (%o)',
		(overrides) => {
			expect(recommendSetup(answers({ host: 'android', ...overrides })).setupLinks).toEqual([
				android,
				guide,
			]);
		}
	);
});

describe('Cast names the account each source needs', () => {
	it.each([
		['real-debrid', 'A Real-Debrid account.'],
		['all-debrid', 'An AllDebrid account.'],
		['torbox', 'A TorBox account.'],
		['premiumize', 'A Premiumize account.'],
		['offcloud', 'An Offcloud account.'],
		['debrid-link', 'A Debrid-Link account.'],
		['easynews', 'An Easynews account.'],
	] as const)('asks Stremio with %s for %s', (source, sentence) => {
		expect(
			recommendSetup(answers({ sources: [source] })).sourceCoverage[0].requirements
		).toEqual([sentence]);
	});
});

describe('the order sources were picked in changes nothing', () => {
	it.each([
		// DMM Cast or TorBox Cast as the primary route.
		{ sources: ['torbox', 'torbox-hosted'] },
		// Which label the one /jellyfin link keeps.
		{ player: 'jellyfin', sources: ['real-debrid', 'usenet'], host: 'existing' },
		// The title when no selected source works with the player.
		{
			player: 'plex',
			plexRoute: 'existing-server',
			sources: ['easynews', 'url-addon'],
			host: 'existing',
		},
		{ player: 'jellyfin', sources: ['easynews', 'url-addon'], host: 'existing' },
		{ player: 'emby', sources: ['easynews', 'url-addon'], host: 'existing' },
		{ player: 'webdav', sources: ['easynews', 'url-addon'] },
	] satisfies Partial<SetupAnswers>[])('gives one result for %o in either order', (overrides) => {
		const input = answers(overrides);

		expect(recommendSetup({ ...input, sources: [...input.sources].reverse() })).toEqual(
			recommendSetup(input)
		);
	});
});
