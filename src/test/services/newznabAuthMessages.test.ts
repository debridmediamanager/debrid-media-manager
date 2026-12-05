import { newznabAuthMessage } from '@/services/newznab/auth';
import { describe, expect, it } from 'vitest';

// Prowlarr, Sonarr and Radarr log a refused indexer's description. A bare
// "credentials" or "lapsed" sent a sponsor looking for the fix, so both say where it is.
describe('Newznab and Torznab refusal descriptions', () => {
	it('send a wrong key and a lapsed sponsorship to gatekeeper', () => {
		expect(newznabAuthMessage(100, 'newznab')).toContain(
			'https://gatekeeper.debridmediamanager.com'
		);
		expect(newznabAuthMessage(101, 'newznab')).toContain(
			'https://gatekeeper.debridmediamanager.com'
		);
		expect(newznabAuthMessage(101, 'newznab')).toMatch(/no longer active/);
	});

	// gatekeeper copies ?ref= into the Stripe checkout, so a renewal says which
	// endpoint's error sent the sponsor back.
	it('tag the link with the endpoint and the code', () => {
		expect(newznabAuthMessage(101, 'torznab')).toContain('?ref=dmm/torznab-101');
		expect(newznabAuthMessage(100, 'torznab')).toContain('?ref=dmm/torznab-100');
		expect(newznabAuthMessage(101, 'newznab')).toContain('?ref=dmm/newznab-101');
		expect(newznabAuthMessage(101, 'arr')).toContain('?ref=dmm/arr-101');
	});
});
