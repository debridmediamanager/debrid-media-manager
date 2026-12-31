import { debridLinkCastManifest } from '@/pages/api/stremio-dl/[userid]/manifest.json';
import { easynewsCastManifest } from '@/pages/api/stremio-en/[userid]/manifest.json';
import { offcloudCastManifest } from '@/pages/api/stremio-oc/[userid]/manifest.json';
import { premiumizeCastManifest } from '@/pages/api/stremio-pm/[userid]/manifest.json';
import { describe, expect, it } from 'vitest';

describe('DMM Cast addon names', () => {
	// apps print the addon's name on every stream, where "(no catalog)" only took room
	it.each([
		['Debrid-Link', debridLinkCastManifest],
		['Easynews', easynewsCastManifest],
		['Offcloud', offcloudCastManifest],
		['Premiumize', premiumizeCastManifest],
	])('names the %s addon the same with and without catalogs', (provider, manifest) => {
		expect(manifest(false).name).toBe(`DMM Cast for ${provider}`);
		expect(manifest(true).name).toBe(`DMM Cast for ${provider}`);
		expect(manifest(false).id).toBe(`${manifest(true).id}.nocatalog`);
	});
});
