import { strToU8, zipSync } from 'fflate';

export const providers = {
	rd: { label: 'Real-Debrid', type: 'realdebrid', port: '9999' },
	ad: { label: 'AllDebrid', type: 'alldebrid', port: '9998' },
	tb: { label: 'TorBox', type: 'torbox', port: '9997' },
	usenet: { label: 'Usenet', type: 'nzb', port: '9996' },
	pm: { label: 'Premiumize', type: 'premiumize', port: '9995' },
	dl: { label: 'Debrid-Link', type: 'debridlink', port: '9994' },
	oc: { label: 'Offcloud', type: 'offcloud', port: '9993' },
	tbnzb: { label: 'TorBox Pro NZBs', type: 'torbox_nzb', port: '9992' },
} as const;
export type Source = keyof typeof providers;
export const sourceIds = Object.keys(providers) as Source[];

export interface Stack {
	lan: string;
	port: string;
	sources: Partial<Record<Source, string>>;
	tlsHost: string;
	gpu: boolean;
	news: { host: string; port: string; connections: string; tls: boolean };
}

export const initialStack: Stack = {
	lan: '',
	port: '32500',
	sources: { rd: providers.rd.port },
	tlsHost: '',
	gpu: false,
	news: { host: '', port: '563', connections: '8', tls: true },
};

function privateAddress(host: string) {
	const parts = host.split('.');
	if (
		parts.length !== 4 ||
		!parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)
	)
		return false;
	const [a, b] = parts.map(Number);
	return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function hostname(value: string) {
	return (
		value.length <= 253 &&
		value.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
	);
}

function port(value: string, min = 1024) {
	return /^[1-9]\d{0,4}$/.test(value) && Number(value) >= min && Number(value) <= 65535;
}

export function stackError(stack: Stack) {
	if (!privateAddress(stack.lan)) return 'Enter the Linux host’s private LAN IPv4 address.';
	if (stack.tlsHost && (!hostname(stack.tlsHost) || !stack.tlsHost.includes('.')))
		return 'Use a certificate hostname without a scheme, port or path.';
	const ports = [stack.port, ...Object.values(stack.sources)];
	if (ports.length === 1) return 'Select at least one source.';
	if (!ports.every((p) => port(p))) return 'Use a port from 1024 to 65535 for each service.';
	if (new Set(ports).size !== ports.length) return 'Each service needs a different port.';
	if (stack.sources.usenet) {
		if (!hostname(stack.news.host)) return 'Enter the NNTP server hostname.';
		if (!port(stack.news.port, 1)) return 'Enter an NNTP port from 1 to 65535.';
		if (!/^[1-9]\d{0,2}$/.test(stack.news.connections))
			return 'Use 1 to 999 NNTP connections within your plan allowance.';
	}
	return '';
}

function compose(stack: Stack, ids: Source[]) {
	const { port, lan, tlsHost, gpu } = stack;
	const url = `http://${lan}:${port}`;
	const args = [
		'--port',
		port,
		'--announce-url',
		tlsHost ? `https://${tlsHost}:${port},${url}` : url,
	];
	if (tlsHost) args.push('--tls-cert', '/tls/fullchain.pem', '--tls-key', '/tls/privkey.pem');
	return `services:
  rex:
    image: ghcr.io/debridmediamanager/rex:0.7.0
    network_mode: host
    restart: unless-stopped
    stop_grace_period: 1m
    env_file: ./feed.env
    command: ${JSON.stringify(args)}
    volumes:
      - ./rex:/config${tlsHost ? '\n      - ./tls:/tls:ro' : ''}${gpu ? '\n    devices:\n      - /dev/dri:/dev/dri' : ''}
    healthcheck:
      test: ["CMD", "bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/${port}"]
      interval: 10s
      timeout: 3s
      retries: 6
      start_period: 30s
${ids
	.map(
		(id) => `
  zurg-${id}:
    image: ghcr.io/debridmediamanager/zurg:2026.12.11.0816-nightly
    network_mode: host
    restart: unless-stopped
    stop_grace_period: 1m
    depends_on:
      rex:
        condition: service_healthy
    volumes:
      - ./zurg-${id}:/config
`
	)
	.join('')}`;
}

function template(stack: Stack, id: Source) {
	const { news } = stack;
	const credentials =
		id === 'usenet'
			? `nntp:
      host: "${news.host}"
      port: ${news.port}
      tls: ${news.tls}
      connections: ${news.connections}
      username: @NNTP_USERNAME@
      password: @NNTP_PASSWORD@`
			: 'token: @API_TOKEN@';
	return `zurg: v1
host: 127.0.0.1
port: "${stack.sources[id]}"
rclone_enabled: false
rex_url: "http://${stack.lan}:${stack.port}"
rex_source: ${id}
rex_feed_token: @FEED@
dmm_api_key: @DMM@
providers:
  - type: ${providers[id].type}
    ${credentials}

# Matching can use the same DMM key on every source. Avoid duplicate grabs.
acquisition:
  sources:
    - name: dmm-wanted
      type: dmm
      enabled: false

directories:
  shows:
    group: media
    group_order: 10
    filters:
      - has_episodes: true
  movies:
    group: media
    group_order: 20
    only_show_the_biggest_file: true
`;
}

export function projectFiles(stack: Stack, setup: string): Record<string, string> {
	const error = stackError(stack);
	if (error) throw new Error(error);
	const ids = sourceIds.filter((id) => stack.sources[id] !== undefined);
	return {
		'compose.yaml': compose(stack, ids),
		...Object.fromEntries(ids.map((id) => [`templates/zurg-${id}.yml`, template(stack, id)])),
		'setup.py': setup.replace('@PORT@', stack.port).replace('@LAN@', stack.lan),
		'README.txt': `rex + zurg for Linux
====================

Extract into a new private directory on ${stack.lan}. Use Docker Engine with
Compose v2, Python 3.8+ and a GitHub account with zurg sponsor access.
Keep port ${stack.port} on your trusted LAN during setup. Check that the ports
below are free. Each zurg serves rex over loopback. No FUSE mount is needed.

${ids.map((id) => `${providers[id].label}   http://127.0.0.1:${stack.sources[id]}/   zurg-${id}/config.yml`).join('\n')}
${stack.gpu ? '\nCheck /dev/dri exists for hardware transcoding.\n' : ''}${
			stack.tlsHost
				? `\nBefore starting, copy the PEM chain for ${stack.tlsHost} to tls/fullchain.pem
and its private key to tls/privkey.pem. Keep the key private. Renew the
certificate before expiry and restart rex after replacing both files.\n`
				: ''
		}
1. Sign in with your GitHub username and a classic personal access token
   with read:packages and repo access as the password.
   docker login ghcr.io -u YOUR_GITHUB_USERNAME

2. From this directory run the following commands. Enter provider credentials
   only in the terminal. The optional DMM key helps match titles. Wanted
   imports are disabled. Keep Real-Debrid and NNTP accounts on one public IP.

   python3 setup.py
   docker compose config --quiet
   docker compose up -d
   docker compose ps

3. Use a fresh Plex account for rex. Get a code at https://www.plex.tv/claim
   and immediately run the claim command on this host. Share the libraries
   with your usual account. See https://notes.debridmediamanager.com/rex/with-zurg/

   python3 setup.py claim
   python3 setup.py check

   Check reports each source after its initial sync. For slow starts see
   docker compose logs --tail 50. Access dashboards from this host or over
   an SSH tunnel. The rex identity endpoint is http://${stack.lan}:${stack.port}/identity.
${ids
	.filter((id) => id === 'usenet' || id === 'tbnzb')
	.map((id) => `   Add NZB files under zurg-${id}/nzbs/.\n`)
	.join('')}
Keep feed.env, rex/ and zurg-*/ private. Back up these directories and files
with the stack stopped. Setup skips existing configs. To change one, edit
its config.yml and restart its service. For upgrades, change the image tags
in compose.yaml, then run docker compose pull and docker compose up -d.
`,
	};
}

export function projectZip(files: Record<string, string>) {
	return zipSync(
		Object.fromEntries(
			Object.entries(files).map(([name, value]) => ['rex-zurg/' + name, strToU8(value)])
		)
	);
}
