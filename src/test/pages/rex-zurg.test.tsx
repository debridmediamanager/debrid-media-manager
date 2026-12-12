import RexZurgPage, { getStaticProps } from '@/pages/rex-zurg';
import {
	initialStack,
	projectFiles,
	projectZip,
	providers,
	sourceIds,
	stackError,
} from '@/utils/rexCompose';
import { fireEvent, render, screen } from '@testing-library/react';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

const stack = { ...initialStack, lan: '192.168.10.2', port: '32600' };

describe('rex + zurg project', () => {
	it('packages one rex with private, independent sources and a local setup helper', async () => {
		const { props } = await getStaticProps();
		const files = projectFiles(
			{
				...stack,
				sources: Object.fromEntries(sourceIds.map((id) => [id, providers[id].port])),
				news: { ...stack.news, host: 'news.example.org' },
				tlsHost: 'rex.example.org',
				gpu: true,
			},
			props.setup
		);
		const zip = unzipSync(projectZip(files));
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
			expect(() => projectFiles({ ...stack, ...patch }, '')).toThrow();
		expect(stackError({ ...stack, lan: '172.31.5.1' })).toBe('');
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
