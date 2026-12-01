import {
	isUncMountRoot,
	magicMountRoot,
	SAB_PREFIX,
	sabError,
	sabMode,
	sabTargetPath,
	sabUrlBase,
} from '@/services/sabnzbdProxy';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('sabTargetPath', () => {
	it('strips the DMM prefix and keeps the mount root and query', () => {
		expect(
			sabTargetPath(`${SAB_PREFIX}/mnt/zurg/__all__/api?mode=queue&apikey=RDKEY&limit=60`)
		).toBe('/mnt/zurg/__all__/api?mode=queue&apikey=RDKEY&limit=60');
	});

	it('handles a bare /api, the no-mount-root case', () => {
		expect(sabTargetPath(`${SAB_PREFIX}/api?mode=version`)).toBe('/api?mode=version');
	});

	it('tolerates a trailing slash', () => {
		expect(sabTargetPath(`${SAB_PREFIX}/api/?mode=version`)).toBe('/api/?mode=version');
	});

	it('keeps a percent-encoded mount root encoded', () => {
		expect(sabTargetPath(`${SAB_PREFIX}/mnt/my%20mount/api?mode=history`)).toBe(
			'/mnt/my%20mount/api?mode=history'
		);
	});

	// The guard that makes this proxy safe to expose: nzb2rd serves an
	// unauthenticated management API on every path that is not `/api`.
	it.each([
		['the job list', `${SAB_PREFIX}/jobs`],
		['a single job', `${SAB_PREFIX}/jobs/abc-123`],
		['the health endpoint', `${SAB_PREFIX}/health`],
		['the dashboard', `${SAB_PREFIX}/`],
		['the prefix itself', SAB_PREFIX],
		['a path that merely contains api', `${SAB_PREFIX}/api/jobs`],
	])('refuses %s', (_label, url) => {
		expect(sabTargetPath(url)).toBeNull();
	});

	it('refuses a traversal that would climb out of the /api check', () => {
		expect(sabTargetPath(`${SAB_PREFIX}/x/../../jobs/api`)).toBeNull();
	});

	it('refuses the webseed path, which a release file could be named into', () => {
		expect(sabTargetPath(`${SAB_PREFIX}/webseed/job-1/dir/api`)).toBeNull();
	});

	it('refuses a URL outside the prefix', () => {
		expect(sabTargetPath('/api/nzb2rd/jobs/api')).toBeNull();
		expect(sabTargetPath('/api/sabnzbdextra/api')).toBeNull();
		expect(sabTargetPath(undefined)).toBeNull();
	});
});

describe('sabMode', () => {
	it('reads the mode', () => {
		expect(sabMode(`${SAB_PREFIX}/api?mode=get_config&apikey=RDKEY`)).toBe('get_config');
	});

	it('never returns caller-controlled junk that could forge a log line', () => {
		expect(sabMode(`${SAB_PREFIX}/api?mode=queue%0a%5bsab%5d+owner`)).toBe('-');
		expect(sabMode(`${SAB_PREFIX}/api?apikey=RDKEY`)).toBe('-');
		expect(sabMode(undefined)).toBe('-');
	});
});

describe('sabError', () => {
	it('uses SABnzbd’s envelope, which *arr shows verbatim', () => {
		expect(sabError('nzb2rd is unreachable')).toEqual({
			status: false,
			error: 'nzb2rd is unreachable',
		});
	});
});

describe('sabUrlBase', () => {
	it('puts the mount root in the URL Base', () => {
		expect(sabUrlBase('/mnt/zurg/__all__')).toBe('api/sabnzbd/mnt/zurg/__all__');
		expect(sabUrlBase('mnt/zurg/__all__')).toBe('api/sabnzbd/mnt/zurg/__all__');
		expect(sabUrlBase('/data/media/')).toBe('api/sabnzbd/data/media');
	});

	it('falls back to the bare prefix when there is no mount root', () => {
		expect(sabUrlBase('')).toBe('api/sabnzbd');
		expect(sabUrlBase('   ')).toBe('api/sabnzbd');
		expect(sabUrlBase('/')).toBe('api/sabnzbd');
	});

	it('puts a Windows root in the URL Base with forward slashes', () => {
		expect(sabUrlBase('D:\\zurg\\nzbs')).toBe('api/sabnzbd/D:/zurg/nzbs');
		expect(sabUrlBase('D:\\zurg\\nzbs\\')).toBe('api/sabnzbd/D:/zurg/nzbs');
		expect(sabUrlBase('D:\\')).toBe('api/sabnzbd/D:');
		expect(sabUrlBase('/mnt/my mount')).toBe('api/sabnzbd/mnt/my mount');
	});

	it('escapes only what *arr would not carry as typed', () => {
		expect(sabUrlBase('/mnt/100%/a#b/c?d')).toBe('api/sabnzbd/mnt/100%25/a%23b/c%3Fd');
	});

	it('leaves a network share out, which cannot ride in a URL path', () => {
		expect(sabUrlBase('\\\\nas\\share')).toBe('api/sabnzbd');
		expect(isUncMountRoot('\\\\nas\\share')).toBe(true);
		expect(isUncMountRoot('D:\\zurg')).toBe(false);
		expect(isUncMountRoot('/mnt/zurg')).toBe(false);
	});
});

/**
 * What Radarr 6.3.0.10514 and Sonarr 4.0.19.2979 really sent for each URL Base,
 * captured on 2026-12-01 from their SABnzbd connection test, with the mount root
 * nzb2rd now reads off each (nzb2rd's own copy of this fixture drives its side).
 * With API Key set neither sends Username, so the old Windows setup, URL Base
 * `api/sabnzbd` plus the path in Username, reaches DMM with no path at all.
 */
type Capture = {
	client: string;
	urlBase: string;
	username: string;
	request: string;
	mountRoot: string;
};
const CAPTURES: Capture[] = readFileSync(
	join(__dirname, '__fixtures__/sabnzbd-arr-requests-2026-12-01.jsonl'),
	'utf8'
)
	.split('\n')
	.filter(Boolean)
	.map((line) => JSON.parse(line));

describe('the URL Base this page hands out, as Radarr and Sonarr really send it', () => {
	it('loses a mount root given as Username', () => {
		const viaUsername = CAPTURES.filter((c) => c.username);
		expect(viaUsername.length).toBe(2);
		for (const c of viaUsername) {
			expect(c.request).not.toContain('ma_username');
			expect(sabTargetPath(c.request.replace(/^GET /, ''))).toMatch(/^\/api\?/);
		}
	});

	it.each(CAPTURES.filter((c) => c.mountRoot).map((c) => [c.client, c.mountRoot, c]))(
		'%s carries %s through the URL Base built for it',
		(_client, mountRoot, capture) => {
			const urlBase = sabUrlBase(mountRoot as string);
			const sent = CAPTURES.find(
				(c) => c.client === (capture as Capture).client && c.urlBase === urlBase
			);
			// The URL Base built for this root is one the client was seen sending,
			// and it arrives as the request that names this root.
			expect(sent?.request).toBe((capture as Capture).request);
			// DMM forwards that path to nzb2rd untouched.
			const url = (capture as Capture).request.replace(/^GET /, '');
			expect(sabTargetPath(url)).toBe(url.slice(SAB_PREFIX.length));
		}
	);
});

describe('magicMountRoot', () => {
	it.each([
		['/mnt/zurg/__all__', '/mnt/zurg/__magic__/__all__'],
		['/mnt/zurg/__all__/', '/mnt/zurg/__magic__/__all__'],
		['  /data/zurg/__all__ ', '/data/zurg/__magic__/__all__'],
		['Z:\\__all__', 'Z:\\__magic__\\__all__'],
		['/__all__', '/__magic__/__all__'],
	])('suggests __magic__/__all__ for %s', (root, want) => {
		expect(magicMountRoot(root)).toBe(want);
	});

	it.each([
		['already __magic__', '/mnt/zurg/__magic__/__all__'],
		['a Windows __magic__', 'Z:\\__magic__\\__all__'],
		['a plain rclone mount', '/mnt/rd/torrents'],
		['a name that only ends in __all__', '/mnt/zurg/my__all__'],
		['empty', ''],
	])('suggests nothing for %s', (_name, root) => {
		expect(magicMountRoot(root)).toBeNull();
	});
});
