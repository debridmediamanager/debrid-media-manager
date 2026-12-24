import { globSync } from 'glob';
import { describe, expect, it } from 'vitest';

const config = require('../../../pwa.config.js');
const RECHARTS = { resource: '/app/node_modules/recharts/es6/index.js' };
const chunk = (file: string, modules: object[]) => ({ files: new Set([file]), modules });
const compilation = {
	chunks: new Set([
		chunk('static/chunks/4729.js', [RECHARTS]),
		chunk('static/chunks/4730.js', [{ modules: [{ resource: '/app/src/a.ts' }, RECHARTS] }]),
		chunk('static/chunks/main.js', [{ resource: '/app/src/a.ts' }]),
	]),
	chunkGraph: { getChunkModulesIterable: (c: { modules: object[] }) => c.modules },
};
const excluded = (path: string) =>
	config.exclude.some((rule: RegExp | ((of: object) => boolean)) =>
		rule instanceof RegExp ? rule.test(path) : rule({ asset: { name: path }, compilation })
	);

describe('pwa.config', () => {
	it('precaches neither source maps, manifests nor the dynamic css manifest', () => {
		expect(excluded('static/chunks/main.js.map')).toBe(true);
		expect(excluded('manifest.abc.js')).toBe(true);
		expect(excluded('_next/dynamic-css-manifest.json')).toBe(true);
		expect(excluded('static/chunks/main.js')).toBe(false);
	});

	// Cast notice MP4s are downloaded only when a cast needs one.
	it('precaches the icons and nothing visitors do not need from public', () => {
		const files = globSync(config.globPublicPatterns, { cwd: 'public', nodir: true });
		expect(files).toContain('favicon.ico');
		expect(files).toContain('android-chrome-192x192.png');
		expect(files.filter((f) => /^(noprecache|repo)|social-card|api-docs/.test(f))).toEqual([]);
	});

	it('leaves scripts most visitors never run to load when they are needed', () => {
		expect(excluded('static/chunks/polyfills-42372ed1.js')).toBe(true);
		expect(excluded('static/chunks/pages/admin/settings-1a2b.js')).toBe(true);
		expect(excluded('static/chunks/pages/admin-1a2b.js')).toBe(true);
		expect(excluded('static/chunks/4729.js')).toBe(true);
		expect(excluded('static/chunks/4730.js')).toBe(true);
		expect(excluded('static/chunks/pages/library-1a2b.js')).toBe(false);
	});

	it('adds the offline page to the precache', async () => {
		const [transform] = config.manifestTransforms;
		const { manifest } = await transform([{ url: '/a', revision: '1', size: 1 }]);
		expect(manifest.map((e: { url: string }) => e.url)).toContain('/_offline');
	});

	it('serves the worker from the URL existing installs update from', () => {
		expect(config.swUrl).toBe('/service-worker.js');
		expect(config.scope).toBe('/');
	});
});
