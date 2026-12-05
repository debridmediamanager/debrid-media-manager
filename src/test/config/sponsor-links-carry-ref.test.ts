import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sponsorUrl } from '../../utils/gatekeeper';

/**
 * Every gatekeeper link DMM shows carries `?ref=dmm/<surface>`, so a sponsorship
 * bought through Stripe says which moment in DMM sent the buyer (gatekeeper keeps
 * the ref 30 days and copies it into the checkout as `source_ref`). An untagged
 * link is a sale nobody can attribute, so the bare URL may only appear where the
 * tag is added: `utils/gatekeeper.ts`.
 */
const srcDir = join(__dirname, '../..');
const sourceFiles = (dir: string): string[] =>
	readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return name === 'test' ? [] : sourceFiles(path);
		return /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) ? [path] : [];
	});

describe('gatekeeper links', () => {
	it('all go through sponsorUrl, which tags them', () => {
		const untagged = sourceFiles(srcDir)
			.filter((path) => !path.endsWith(join('utils', 'gatekeeper.ts')))
			.filter((path) =>
				/GATEKEEPER_URL|gatekeeper\.debridmediamanager\.com/.test(
					readFileSync(path, 'utf8')
				)
			)
			.map((path) => relative(srcDir, path));
		expect(untagged).toEqual([]);
	});

	it('tag the surface with a ref gatekeeper accepts', () => {
		expect(sponsorUrl('wanted')).toBe(
			'https://gatekeeper.debridmediamanager.com/?ref=dmm/wanted'
		);
		// gatekeeper's visit-source.ts drops anything outside [\w./:-], silently.
		expect(() => sponsorUrl('has space')).toThrow();
		expect(() => sponsorUrl('a&b')).toThrow();
	});
});
