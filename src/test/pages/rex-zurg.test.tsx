import RexZurgPage, { getStaticProps } from '@/pages/rex-zurg';
import {
	initialStack,
	projectFiles,
	projectName,
	projectZip,
	providers,
	sourceIds,
	stackError,
} from '@/utils/rexCompose';
import { fireEvent, render, screen } from '@testing-library/react';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

const stack = { ...initialStack, lan: '192.168.10.2', port: '32600' };

describe('rex + zurg project', () => {
	afterEach(() => {
		window.history.replaceState(null, '', '/');
		vi.unstubAllGlobals();
	});

	it('restores a four-source draft, the preview and open settings from the address bar', async () => {
		const { props } = await getStaticProps();
		window.history.replaceState({ key: 'kept' }, '', '/rex-zurg?ref=guide');
		const length = history.length;
		const { unmount } = render(<RexZurgPage {...props} />);
		fireEvent.click(screen.getByRole('button', { name: /four-source/ }));
		fireEvent.change(screen.getByLabelText('rex’s LAN IP'), { target: { value: stack.lan } });
		fireEvent.change(screen.getByLabelText('TorBox port'), { target: { value: '8888' } });
		fireEvent.change(screen.getByLabelText('Preview file'), {
			target: { value: 'templates/zurg-usenet.yml' },
		});
		const settings = screen.getByText('Playback, libraries and sync').closest('details')!;
		fireEvent.click(settings.querySelector('summary')!);
		fireEvent(settings, new Event('toggle'));
		fireEvent.change(screen.getByLabelText('Transcoding'), { target: { value: 'gpu' } });
		expect(location.hash).toContain('8888');
		expect(location.search).toBe('?ref=guide');
		expect(history.state.key).toBe('kept');
		expect(history.length).toBe(length);
		expect(location.hash).not.toContain('news.example.com');
		unmount();
		render(<RexZurgPage {...props} />);
		expect(screen.getByLabelText('rex’s LAN IP')).toHaveValue(stack.lan);
		expect(screen.getByLabelText('TorBox port')).toHaveValue('8888');
		expect(screen.getByLabelText('NNTP hostname')).toHaveValue('');
		expect(screen.getByLabelText('Preview file')).toHaveValue('templates/zurg-usenet.yml');
		expect(screen.getByLabelText('Transcoding')).toHaveValue('gpu');
		expect(screen.getByText('Playback, libraries and sync').closest('details')).toHaveAttribute(
			'open'
		);
		expect(screen.getByRole('button', { name: /Download rex-zurg/ })).toBeDisabled();
	});

	it('copies only the setup and follows a different link opened in the same tab', async () => {
		const { props } = await getStaticProps();
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		history.replaceState(null, '', '/rex-zurg?ref=ignored#apikey=ignored');
		render(<RexZurgPage {...props} />);
		fireEvent.click(screen.getByRole('radio', { name: /Plex Media Server/ }));
		fireEvent.click(screen.getByLabelText('Allow devices on my trusted LAN'));
		fireEvent.click(screen.getByRole('button', { name: 'Copy setup link' }));
		expect(await screen.findByText(/Link copied/i)).toBeInTheDocument();
		expect(writeText).toHaveBeenCalledWith(location.origin + '/rex-zurg' + location.hash);
		expect(writeText.mock.calls[0][0]).not.toContain('ignored');
		const shared = location.hash;
		history.replaceState(null, '', '/rex-zurg');
		fireEvent(window, new Event('hashchange'));
		expect(screen.getByRole('radio', { name: /2\.x/ })).toBeChecked();
		history.replaceState(null, '', shared);
		fireEvent(window, new Event('popstate'));
		expect(screen.getByLabelText('Allow devices on my trusted LAN')).toBeChecked();
	});

	it('offers a manual copy when the browser blocks clipboard access', async () => {
		const { props } = await getStaticProps();
		vi.stubGlobal('navigator', {
			clipboard: { writeText: vi.fn().mockRejectedValue(new Error('blocked')) },
		});
		history.replaceState(null, '', '/rex-zurg#setup=2&version=unknown');
		render(<RexZurgPage {...props} />);
		expect(screen.getByRole('alert')).toHaveTextContent('invalid');
		fireEvent.click(screen.getByRole('radio', { name: /1\.x.*rex \+ Plex/ }));
		expect(screen.queryByRole('alert')).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Copy setup link' }));
		expect(await screen.findByLabelText('Copy this link manually')).toHaveValue(location.href);
	});

	it('identifies the GitHub account for the sponsor image on both surfaces', async () => {
		const { props } = await getStaticProps();
		render(<RexZurgPage {...props} />);
		const command = 'docker login ghcr.io -u YOUR_GITHUB_USERNAME';
		expect(screen.getByText(command)).toBeInTheDocument();
		expect(projectFiles(stack, props)['README.txt']).toContain(command);
	});

	it('sets up public 1.x with rex through the addon and keeps credentials local', async () => {
		const { props } = await getStaticProps();
		render(<RexZurgPage {...props} />);
		fireEvent.click(screen.getByRole('radio', { name: /1\.x.*rex \+ Plex/ }));
		expect(screen.queryByText(/docker login/)).toBeNull();
		expect(screen.queryByText(/DMM Wanted/)).toBeNull();
		fireEvent.change(screen.getByLabelText('rex’s LAN IP'), { target: { value: stack.lan } });
		const download = screen.getByRole('button', { name: 'Download rex-zurg.zip' });
		expect(download).toBeEnabled();
		fireEvent.change(screen.getByLabelText('Addon playback port'), {
			target: { value: '9999' },
		});
		expect(download).toBeDisabled();
		const files = projectFiles(
			{
				...stack,
				version: '1.x-rex',
				addonPort: '33411',
				webdav: { ...stack.webdav, share: true },
				sources: { usenet: '9999' },
				wanted: 'usenet',
			},
			props
		);
		const compose = files['compose.yaml'];
		expect(compose).toContain('zurg-public:v1.0.2');
		expect(compose).toContain('rex-addons:sha-');
		expect(compose).toContain('127.0.0.1:33411:32410');
		expect(compose).toContain('http://127.0.0.1:33411');
		expect(compose).toContain('127.0.0.1:9999:9999');
		expect(compose).toContain('http://192.168.10.2:32600');
		expect(files['templates/zurg-rd.yml']).not.toMatch(/rex_url|@WEBDAV_|dmm_api_key/);
		expect(JSON.parse(files['templates/zurg.json'])).toEqual({
			server: 'http://zurg-rd:9999',
			folders: ['movies', 'shows'],
		});
		expect(files['README.txt']).not.toMatch(/docker login|sponsor|Usenet|Wanted/);
		expect(files['README.txt']).toContain('addon-zurg');
	});
	it('runs Plex Media Server against a read-only zurg mount without rex', async () => {
		const { props } = await getStaticProps();
		const config = {
			...stack,
			version: '1.x-plex' as const,
			plexPort: '32900',
			sources: { usenet: '9999' },
			wanted: 'usenet' as const,
		};
		const files = projectFiles(config, props);
		expect(projectName(config)).toBe('plex-zurg');
		expect(stackError({ ...config, lan: '' })).toMatch(/LAN/);
		expect(stackError({ ...config, plexPort: '65536' })).toMatch(/Plex port/);
		expect(stackError({ ...config, plexPort: '9999' })).toMatch(/different ports/);
		const compose = files['compose.yaml'];
		for (const field of [
			'plexinc/pms-docker:',
			'192.168.10.2:32900:32400',
			'127.0.0.1:9999:9999',
			'/dev/fuse',
			'./media:/zurg_mnt:rshared',
			'./media:/media:ro,rslave',
			'test -r /zurg_mnt/zurg/version.txt',
			'condition: service_healthy',
			'PLEX_CLAIM_FILE',
		])
			expect(compose).toContain(field);
		expect(compose).not.toMatch(/rex|privileged|feed.env/);
		expect(files['templates/zurg-rd.yml']).toContain('rclone_enabled: true');
		expect(files['templates/zurg-rd.yml']).toContain('--read-only');
		expect(files['README.txt']).toContain('/media/zurg/movies');
		expect(files['setup.py']).toContain('import webdav');
		expect(files['webdav.py']).toContain('Real-Debrid API token');
		render(<RexZurgPage {...props} />);
		fireEvent.click(screen.getByRole('radio', { name: /Plex Media Server/ }));
		const button = screen.getByRole('button', { name: 'Download plex-zurg.zip' });
		expect(button).toBeDisabled();
		fireEvent.change(screen.getByLabelText('Docker host’s LAN IP'), {
			target: { value: stack.lan },
		});
		expect(button).toBeEnabled();
		expect(screen.getByText('http://192.168.10.2:32400/web')).toBeInTheDocument();
		expect(screen.queryByLabelText('rex port')).toBeNull();
		fireEvent.click(screen.getByLabelText('Allow devices on my trusted LAN'));
		expect(screen.getByLabelText('File contents')).toHaveTextContent('192.168.10.2:9999:9999');
		fireEvent.click(screen.getByRole('radio', { name: /1\.x.*rex \+ Plex/ }));
		expect(screen.queryByLabelText('Plex port')).toBeNull();
		expect(screen.getByLabelText('File contents')).not.toHaveTextContent('/dev/fuse');
		expect(screen.getByLabelText('File contents')).toHaveTextContent('127.0.0.1:9999:9999');
	});
	it('offers only the three projects with a media server', async () => {
		const { props } = await getStaticProps();
		render(<RexZurgPage {...props} />);
		expect(screen.getAllByRole('radio').map((input) => input.getAttribute('value'))).toEqual([
			'2.x',
			'1.x-rex',
			'1.x-plex',
		]);
	});
	it('keeps the optional WebDAV login in the Plex project', async () => {
		const { props } = await getStaticProps();
		const first = { ...initialStack, version: '1.x-plex' as const };
		const share = { ...first, webdav: { ...first.webdav, share: true, port: '12345' } };
		expect(stackError(share)).toMatch(/LAN/);
		const lanFiles = projectFiles({ ...share, lan: stack.lan }, props);
		expect(lanFiles['compose.yaml']).toContain('192.168.10.2:12345:9999');
		expect(lanFiles['templates/zurg-rd.yml']).toContain('password: @WEBDAV_PASSWORD@');
		expect(lanFiles['README.txt']).toContain('http://192.168.10.2:12345/dav/');
	});
	it('keeps rex settings and WebDAV access independent when switching versions', async () => {
		const { props } = await getStaticProps();
		render(<RexZurgPage {...props} />);
		fireEvent.change(screen.getByLabelText('rex’s LAN IP'), { target: { value: stack.lan } });
		fireEvent.click(screen.getByRole('radio', { name: /Plex Media Server/ }));
		expect(screen.getByRole('button', { name: 'Download plex-zurg.zip' })).toBeEnabled();
		expect(screen.queryByText(/docker login/)).toBeNull();
		expect(screen.queryByLabelText('rex port')).toBeNull();
		expect(screen.getByLabelText('File contents')).toHaveTextContent('127.0.0.1:9999:9999');
		fireEvent.click(screen.getByLabelText('Allow devices on my trusted LAN'));
		expect(screen.getByLabelText('File contents')).toHaveTextContent(stack.lan + ':9999:9999');
		fireEvent.click(screen.getByRole('radio', { name: /2\.x/ }));
		expect(screen.getByLabelText('rex’s LAN IP')).toHaveValue(stack.lan);
		expect(screen.getByRole('button', { name: 'Download rex-zurg.zip' })).toBeEnabled();
	});
	it('writes the selected network, playback, sync and library options and one Wanted reader', async () => {
		const { props } = await getStaticProps();
		const configured = {
			...stack,
			name: 'Home Theater',
			discovery: 'off',
			transcode: 'off',
			outsidePort: '443',
			split: true,
			workers: '4',
			refresh: '60',
			repair: false,
			detail: 'auto',
			largest: false,
			sources: { rd: '9999', tb: '9997' },
			wanted: 'tb',
		} as const;
		const files = projectFiles(configured, props);
		const compose = files['compose.yaml'];
		expect(compose).toContain('"--friendly-name","Home Theater"');
		expect(compose).toContain('"--gdm","off"');
		expect(compose).toContain('REX_DIRECT_PORT: "443"');
		expect(compose).toContain('REX_TRANSCODER: "off"');
		expect(compose).not.toContain('/dev/dri');
		const rd = files['templates/zurg-rd.yml'];
		const tb = files['templates/zurg-tb.yml'];
		for (const setting of [
			'rd-movies:',
			'rex_movies: "Real-Debrid Movies"',
			'rd-shows:',
			'enabled: false',
			'enable_repair: false',
			'library_detail: auto',
			'analysis_workers: 4',
			'check_for_changes_every_secs: 60',
			'only_show_the_biggest_file: false',
		])
			expect(rd).toContain(setting);
		expect(tb).toContain('tb-movies:');
		expect(tb).toContain('enabled: true');
		expect(tb).toContain('@WANTED_DMM@');
		const directOff = projectFiles({ ...configured, direct: false }, props)['compose.yaml'];
		expect(directOff).toContain('REX_DIRECT_URL: "off"');
		expect(directOff).not.toContain('REX_DIRECT_PORT');
		expect(stackError({ ...configured, outsidePort: '65536' })).toMatch(/external port/);
		expect(stackError({ ...configured, name: '${MY_ENV}' })).toMatch(/server name/);
	});
	it('packages one rex with private, independent sources and a local setup helper', async () => {
		const { props } = await getStaticProps();
		const files = projectFiles(
			{
				...stack,
				sources: Object.fromEntries(sourceIds.map((id) => [id, providers[id].port])),
				news: { ...stack.news, host: 'news.example.org' },
				tlsHost: 'rex.example.org',
				transcode: 'gpu',
			},
			props
		);
		const zip = unzipSync(projectZip(files, 'rex-zurg'));
		const read = (name: string) => strFromU8(zip['rex-zurg/' + name]);
		const compose = read('compose.yaml');
		expect(compose.match(/^  rex:/gm)).toHaveLength(1);
		expect(compose).toContain('https://rex.example.org:32600,http://192.168.10.2:32600');
		expect(compose).toContain('./tls:/tls:ro');
		expect(compose).toContain('/dev/dri:/dev/dri');
		expect(compose).toContain('env_file: ./feed.env');
		expect(compose).not.toMatch(/SYS_ADMIN|privileged|fuse|container_name/);
		expect(read('setup.py')).toContain('PORT = int("32600")');
		expect(read('setup.py')).toContain('LAN = "192.168.10.2"');
		for (const id of sourceIds) {
			expect(compose).toContain(`./zurg-${id}:/config`);
			const config = read(`templates/zurg-${id}.yml`);
			expect(config).toContain('host: 127.0.0.1');
			expect(config).toContain(`rex_source: ${id}\n`);
			expect(config).toContain(`port: "${providers[id].port}"`);
			expect(config).toContain('rex_url: "http://192.168.10.2:32600"');
			expect(config).toContain('rex_feed_token: @FEED@');
			expect(config).toContain(`type: ${providers[id].type}\n`);
			expect(config).toContain(
				id === 'usenet' ? 'password: @NNTP_PASSWORD@' : 'token: @API_TOKEN@'
			);
		}
		expect(read('templates/zurg-usenet.yml')).toContain('host: "news.example.org"');
	});
	it('rejects invalid addresses, config injection and port conflicts before generating files', () => {
		for (const patch of [
			{ lan: '127.0.0.1' },
			{ lan: '192.168.1.256' },
			{ lan: '172.32.0.5' },
			{ lan: '8.8.8.8' },
			{ tlsHost: 'example.org\nservices:' },
			{ sources: {} },
			{ sources: { rd: '9999', tb: '9999' } },
			{ port: '9999' },
			{ port: '65536' },
			{ port: '01024' },
			{ port: '1e4' },
			{ sources: { usenet: '9996' }, news: { ...stack.news, host: 'news.example.com"' } },
			{
				sources: { usenet: '9996' },
				news: { ...stack.news, host: 'news.example.com', connections: '0' },
			},
		])
			expect(() =>
				projectFiles({ ...stack, ...patch }, { setup: '', webdavSetup: '', plexSetup: '' })
			).toThrow();
		expect(stackError({ ...stack, lan: '172.31.5.1' })).toBe('');
	});
	it('keeps the four-source Compose preview visible while the addresses are incomplete', async () => {
		const { props } = await getStaticProps();
		render(<RexZurgPage {...props} />);
		const download = screen.getByRole('button', { name: /Download rex-zurg/ });
		const change = (label: string, value: string) =>
			fireEvent.change(screen.getByLabelText(label), { target: { value } });
		fireEvent.click(screen.getByRole('button', { name: /four-source/ }));
		expect(screen.getByLabelText('Preview file')).toHaveValue('compose.yaml');
		for (const id of ['rd', 'ad', 'tb', 'usenet'])
			expect(screen.getByLabelText('File contents')).toHaveTextContent(`zurg-${id}:`);
		expect(download).toBeDisabled();
		expect(screen.getByLabelText('NNTP hostname')).toHaveValue('');
		expect(screen.getByRole('status')).toHaveTextContent(/Example preview.*LAN IP.*NNTP/);
		change('rex’s LAN IP', '192.168.');
		expect(screen.getByLabelText('File contents')).toHaveTextContent('zurg-usenet:');
		change('rex’s LAN IP', stack.lan);
		expect(screen.getByLabelText('File contents')).toHaveTextContent(stack.lan);
		change('Preview file', 'templates/zurg-usenet.yml');
		for (const host of ['', 'news.', 'bad"host']) {
			change('NNTP hostname', host);
			expect(screen.getByLabelText('File contents')).toHaveTextContent('news.example.com');
			expect(screen.getByRole('status')).toHaveTextContent(/Example preview.*NNTP/);
			expect(download).toBeDisabled();
		}
		change('NNTP hostname', 'news.example.org');
		expect(screen.getByLabelText('File contents')).toHaveTextContent('news.example.org');
		expect(screen.getByRole('status')).not.toHaveTextContent('Example preview');
		expect(download).toBeEnabled();
	});
	it('previews the preset, requires a valid NNTP host and blocks duplicate ports', async () => {
		const { props } = await getStaticProps();
		render(<RexZurgPage {...props} />);
		const download = screen.getByRole('button', { name: /Download rex-zurg/ });
		const change = (label: string, value: string) =>
			fireEvent.change(screen.getByLabelText(label), { target: { value } });
		expect(download).toBeDisabled();
		change('rex’s LAN IP', stack.lan);
		expect(download).toBeEnabled();
		expect(screen.getByLabelText('File contents')).not.toHaveTextContent('/dev/dri');
		fireEvent.click(screen.getByRole('button', { name: /four-source/ }));
		expect(download).toBeDisabled();
		expect(screen.getByLabelText('File contents')).toHaveTextContent('zurg-usenet:');
		change('NNTP hostname', 'news.example.org');
		expect(download).toBeEnabled();
		change('Preview file', 'templates/zurg-usenet.yml');
		expect(screen.getByLabelText('File contents')).toHaveTextContent('news.example.org');
		change('TorBox port', '9999');
		expect(download).toBeDisabled();
		expect(screen.getByRole('status')).toHaveTextContent('different port');
		fireEvent.click(screen.getByRole('button', { name: 'TorBox' }));
		expect(download).toBeEnabled();
		expect(screen.queryByRole('option', { name: 'templates/zurg-tb.yml' })).toBeNull();
	});
});
