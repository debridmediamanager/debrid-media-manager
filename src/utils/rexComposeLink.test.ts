import { describe, expect, it } from 'vitest';
import { initialStack, projectFiles, sourceIds, stackError, type Stack } from './rexCompose';
import { initialForm, readSetupHash, setupHash } from './rexComposeLink';

describe('Compose setup links', () => {
	it.each(['2.x', '1.x-rex', '1.x-plex'] as const)(
		'restores every setting and the generated files for %s',
		(version) => {
			const stack: Stack = {
				version,
				lan: '192.168.10.3',
				port: '33400',
				name: 'Écran & TV (家)',
				discovery: 'on',
				direct: false,
				outsidePort: '444',
				tlsHost: 'media.example.org',
				plexPort: '32900',
				addonPort: '33410',
				webdav: { share: true, port: '9010', repair: true },
				sources: Object.fromEntries(sourceIds.map((id, i) => [id, String(9100 + i)])),
				news: { host: 'news.example.org', port: '119', tls: false, connections: '20' },
				transcode: 'gpu',
				split: true,
				largest: false,
				repair: false,
				wanted: 'usenet',
				detail: 'lazy',
				workers: '8',
				refresh: '300',
			};
			const form = { stack, serverOpen: true, libraryOpen: true, file: 'README.txt' };
			const hash = setupHash(form);
			const restored = readSetupHash(hash)!;
			expect(restored).toEqual(form);
			expect(setupHash(restored)).toBe(hash);
			const helpers = { setup: '@LAN@', plexSetup: 'plex', webdavSetup: 'webdav' };
			expect(projectFiles(restored.stack, helpers)).toEqual(projectFiles(stack, helpers));
		}
	);
	it('distinguishes no sources, a blank port and a draft with reserved URL characters', () => {
		expect(readSetupHash(setupHash(initialForm))).toEqual(initialForm);
		for (const sources of [{}, { rd: '' }, { tb: '9997' }]) {
			const form = {
				...initialForm,
				stack: { ...initialStack, sources, name: 'a+b / ? # & = %' },
			};
			expect(readSetupHash(setupHash(form))).toEqual(form);
		}
	});
	it('rejects invalid choices and keeps unknown fields out of shared links', () => {
		const hash = '#setup=1&version=2.x&rd=9999';
		for (const extra of [
			'wanted=constructor',
			'wanted=tb',
			'direct=not-a-boolean',
			'refresh=3',
			'file=__proto__',
			'workers=1%0Aextra',
			'transcode=invalid',
		]) {
			expect(readSetupHash(hash + '&' + extra)).toBeNull();
		}
		const restored = readSetupHash(hash + '&secret=ignored&__proto__=9&apikey=ignored')!;
		expect(restored).toEqual(initialForm);
		expect(setupHash(restored)).not.toContain('ignored');
		expect(stackError(readSetupHash(hash + '&lan=127.0.0.1')!.stack)).toMatch(/LAN/);
	});
});
