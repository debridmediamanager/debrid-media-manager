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

export const githubLogin = 'docker login ghcr.io -u YOUR_GITHUB_USERNAME';
export const rexReference = 'https://github.com/debridmediamanager/rex/blob/main/docs/setup.md';
export const zurgReference = 'https://notes.debridmediamanager.com/zurg/reference/config/';
export const publicReference = 'https://github.com/debridmediamanager/zurg-public';

export interface Helpers {
	setup: string;
	webdavSetup: string;
	plexSetup: string;
}
export interface Stack {
	version: '1.x' | '1.x-rex' | '1.x-plex' | '2.x';
	plexPort: string;
	addonPort: string;
	webdav: { share: boolean; port: string; repair: boolean };
	name: string;
	discovery: 'auto' | 'on' | 'off';
	direct: boolean;
	outsidePort: string;
	transcode: 'cpu' | 'gpu' | 'off';
	split: boolean;
	largest: boolean;
	repair: boolean;
	detail: 'resident' | 'auto' | 'lazy';
	workers: '1' | '2' | '4' | '8';
	refresh: '15' | '30' | '60' | '300';
	wanted: Source | '';
	lan: string;
	port: string;
	sources: Partial<Record<Source, string>>;
	tlsHost: string;
	news: { host: string; port: string; connections: string; tls: boolean };
}

export const initialStack: Stack = {
	lan: '',
	port: '32500',
	sources: { rd: providers.rd.port },
	tlsHost: '',
	version: '2.x',
	addonPort: '32410',
	plexPort: '32400',
	webdav: { share: false, port: '9999', repair: false },
	name: '',
	discovery: 'auto',
	direct: true,
	outsidePort: '',
	transcode: 'cpu',
	split: false,
	largest: true,
	repair: true,
	detail: 'resident',
	workers: '1',
	refresh: '15',
	wanted: '',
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
	const plex = stack.version === '1.x-plex';
	if (stack.version === '1.x' || plex) {
		if ((plex || stack.webdav.share) && !privateAddress(stack.lan))
			return 'Enter the Linux host’s private LAN IPv4 address.';
		if (plex && !port(stack.plexPort)) return 'Use a Plex port from 1024 to 65535.';
		if (plex && stack.plexPort === stack.webdav.port)
			return 'Plex and WebDAV need different ports.';
		return port(stack.webdav.port) ? '' : 'Use a WebDAV port from 1024 to 65535.';
	}
	if (!privateAddress(stack.lan)) return 'Enter the Linux host’s private LAN IPv4 address.';
	if (
		stack.name.trim() &&
		!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._’'()&-]{0,63}$/u.test(stack.name.trim())
	)
		return 'Start the server name with a letter or number and use up to 64 characters. Avoid special symbols.';
	if (stack.direct && stack.outsidePort && !port(stack.outsidePort, 1))
		return 'Use an external port from 1 to 65535.';
	const addon = stack.version === '1.x-rex';
	if (!addon && stack.wanted && !stack.sources[stack.wanted])
		return 'Select an active source for Wanted imports.';
	if (stack.tlsHost && (!hostname(stack.tlsHost) || !stack.tlsHost.includes('.')))
		return 'Use a certificate hostname without a scheme, port or path.';
	const ports = addon
		? [stack.port, stack.webdav.port, stack.addonPort]
		: [stack.port, ...Object.values(stack.sources)];
	if (ports.length === 1) return 'Select at least one source.';
	if (!ports.every((p) => port(p))) return 'Use a port from 1024 to 65535 for each service.';
	if (new Set(ports).size !== ports.length) return 'Each service needs a different port.';
	if (!addon && stack.sources.usenet) {
		if (!hostname(stack.news.host)) return 'Enter the NNTP server hostname.';
		if (!port(stack.news.port, 1)) return 'Enter an NNTP port from 1 to 65535.';
		if (!/^[1-9]\d{0,2}$/.test(stack.news.connections))
			return 'Use 1 to 999 NNTP connections within your plan allowance.';
	}
	return '';
}

function compose(stack: Stack, ids: Source[]) {
	const { port, lan, tlsHost, transcode } = stack;
	const environment: string[] = [];
	if (!stack.direct) environment.push('REX_DIRECT_URL: "off"');
	else if (stack.outsidePort) environment.push(`REX_DIRECT_PORT: "${stack.outsidePort}"`);
	if (transcode === 'off') environment.push('REX_TRANSCODER: "off"');
	const url = `http://${lan}:${port}`;
	const args = [
		'--port',
		port,
		'--announce-url',
		tlsHost ? `https://${tlsHost}:${port},${url}` : url,
	];
	if (stack.name.trim()) args.push('--friendly-name', stack.name.trim());
	if (stack.discovery !== 'auto') args.push('--gdm', stack.discovery);
	if (tlsHost) args.push('--tls-cert', '/tls/fullchain.pem', '--tls-key', '/tls/privkey.pem');
	return `services:
  rex:
    image: ghcr.io/debridmediamanager/rex:0.7.0
    network_mode: host
    restart: unless-stopped
    stop_grace_period: 1m
    env_file: ./feed.env${environment.length ? '\n    environment:\n      ' + environment.join('\n      ') : ''}
    command: ${JSON.stringify(args)}
    volumes:
      - ./rex:/config${tlsHost ? '\n      - ./tls:/tls:ro' : ''}${transcode === 'gpu' ? '\n    devices:\n      - /dev/dri:/dev/dri' : ''}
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

function library(stack: Stack, id: Source) {
	// rex matches folders before titles. Different titles on "movies" still share a library.
	const split = stack.version === '2.x' && stack.split;
	const prefix = split ? id + '-' : '';
	const label = providers[id].label;
	return `check_for_changes_every_secs: ${stack.refresh}
directories:
  ${prefix}shows:${split ? `\n    rex_shows: "${label} TV Shows"` : ''}
    group: media
    group_order: 10
    filters:
      - has_episodes: true
  ${prefix}movies:${split ? `\n    rex_movies: "${label} Movies"` : ''}
    group: media
    group_order: 20
    only_show_the_biggest_file: ${stack.largest}
`;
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
dmm_api_key: ${stack.wanted === id ? '@WANTED_DMM@' : '@DMM@'}
library_detail: ${stack.detail}
analysis_workers: ${stack.workers}
enable_repair: ${stack.repair}
providers:
  - type: ${providers[id].type}
    ${credentials}

# Matching can use the same DMM key on every source. Avoid duplicate grabs.
acquisition:
  sources:
    - name: dmm-wanted
      type: dmm
      enabled: ${stack.wanted === id}

${library(stack, id)}`;
}

export function webdavAddress(stack: Stack) {
	return `${stack.webdav.share ? stack.lan : '127.0.0.1'}:${stack.webdav.port}`;
}

function publicService(address: string, mount = false) {
	return `  zurg-rd:
    image: ghcr.io/debridmediamanager/zurg-public:v1.0.2
    working_dir: /config
    entrypoint: ["/app/zurg"]
    restart: unless-stopped
    stop_grace_period: 1m
    ports:
      - "${address}:9999"
    volumes:
      - ./zurg-rd:/config${
			mount
				? `
      - ./media:/zurg_mnt:rshared
    devices:
      - /dev/fuse:/dev/fuse
    cap_add:
      - SYS_ADMIN
    security_opt:
      - apparmor:unconfined
    healthcheck:
      test: ["CMD-SHELL", "/app/healthcheck.sh && test -r /zurg_mnt/zurg/version.txt"]
      interval: 10s
      timeout: 10s
      start_period: 60s
      retries: 12`
				: ''
		}
`;
}

function publicTemplate(stack: Stack) {
	return `zurg: v1
token: @API_TOKEN@
host: "0.0.0.0"
port: "9999"
rclone_enabled: ${
		stack.version === '1.x-plex'
			? `true
mount_path: /zurg_mnt/zurg
rclone_extra_args: ["--read-only"]`
			: 'false'
	}
enable_repair: ${stack.webdav.repair}
${stack.version !== '1.x-rex' && stack.webdav.share ? 'username: @WEBDAV_USERNAME@\npassword: @WEBDAV_PASSWORD@\n' : ''}${library(stack, 'rd')}`;
}

function webdavFiles(stack: Stack, helper: string) {
	const address = webdavAddress(stack);
	return {
		'compose.yaml': `services:
${publicService(address)}`,
		'templates/zurg-rd.yml': publicTemplate(stack),
		'setup.py': helper,
		'README.txt': `zurg 1.x · Real-Debrid WebDAV for Linux
=====================================

Extract into a new private folder on the Docker host. Use Docker Engine
with Compose v2 and Python 3.8+. Keep Real-Debrid on one public IP.
Get your Real-Debrid API token from https://real-debrid.com/apitoken.
In the extracted zurg-webdav directory run

python3 setup.py
docker compose config --quiet
docker compose up -d
docker compose ps

WebDAV     http://${address}/dav/
Dashboard  http://${address}/
${stack.webdav.share ? 'Use the new WebDAV login you created during setup. HTTP is unencrypted.\nUse a trusted LAN only and never forward this port.' : 'Only clients on this Docker host can connect.'}

This public image serves Real-Debrid directly. For Plex apps, generate
a separate project with rex and the zurg 1.x addon or the native zurg 2.x feed. Keep zurg-rd/ private. Setup preserves
existing configs. Edit zurg-rd/config.yml and restart with docker compose restart.
${publicReference}
`,
	};
}

export function plexAddress(stack: Stack) {
	return `http://${stack.lan}:${stack.plexPort}`;
}

function plexFiles(stack: Stack, helpers: Helpers) {
	const address = webdavAddress(stack);
	return {
		'compose.yaml': `services:
${publicService(address, true)}
  plex:
    image: plexinc/pms-docker:1.43.6.11212-fa660d0cd
    restart: unless-stopped
    stop_grace_period: 1m
    depends_on:
      zurg-rd:
        condition: service_healthy
    ports:
      - "${stack.lan}:${stack.plexPort}:32400"
    environment:
      ADVERTISE_IP: "${plexAddress(stack)}/"
      PLEX_CLAIM_FILE: /run/plex-claim/code
    volumes:
      - ./plex:/config
      - ./claim:/run/plex-claim:ro
      - ./media:/media:ro,rslave
`,
		'templates/zurg-rd.yml': publicTemplate(stack),
		'setup.py': helpers.plexSetup,
		'webdav.py': helpers.webdavSetup,
		'README.txt': `zurg 1.x + Plex Media Server for Linux
=====================================

This creates a new Plex Media Server with a Real-Debrid library. Use a
fresh private folder on ${stack.lan}, Python 3.8+ and Docker Engine with
Compose v2 supporting up --wait. Use Linux with /dev/fuse and shared
mount propagation. Docker Desktop does not support this mount setup.

zurg uses its own rclone and needs /dev/fuse, SYS_ADMIN and the AppArmor
exception in compose.yaml. Only zurg gets these permissions. Plex reads
the library through a read-only mount. Keep the ports on your trusted LAN.

In the extracted plex-zurg folder run

docker compose pull
python3 setup.py
docker compose ps

Enter your Real-Debrid API token from https://real-debrid.com/apitoken.
Use Real-Debrid on one public IP. Setup waits for the mount, then asks
for a fresh Plex claim code from https://www.plex.tv/claim. It removes
the temporary claim file after startup. If claiming fails, get a new code
and run python3 setup.py claim to recreate only the Plex container.

Open ${plexAddress(stack)}/web and sign in to Plex. Add two libraries
using the paths inside the Plex container.

Movies      /media/zurg/movies
TV Shows    /media/zurg/shows

Under Settings → Library, keep “Empty trash automatically after every
scan” off. Enable periodic library scans for new titles. If the mount
is missing, stop Plex and restore zurg before scanning.

WebDAV      http://${address}/dav/
${stack.webdav.share ? 'Use the separate WebDAV login from setup. HTTP is unencrypted. Never forward this port.' : 'WebDAV is available only on the Docker host.'}

Keep plex/ and zurg-rd/ private. These contain credentials and server
state. Use docker compose down before moving or backing up the project.
Do not back up media/ or write files there. Restart with docker compose up -d.
`,
	};
}

function addonFiles(stack: Stack, helper: string) {
	const { lan, port, addonPort } = stack;
	const address = `127.0.0.1:${stack.webdav.port}`;
	return {
		'compose.yaml':
			compose(stack, []) +
			`
${publicService(address)}
  rex-addons:
    image: ghcr.io/debridmediamanager/rex-addons:sha-76d3b1a
    restart: unless-stopped
    env_file: ./feed.env
    depends_on:
      rex:
        condition: service_healthy
      zurg-rd:
        condition: service_healthy
    ports:
      - "127.0.0.1:${addonPort}:32410"
    command:
      - --bundled
      - /opt/rex-addons/zurg-only
      - --listen
      - 0.0.0.0:32410
      - --advertise
      - http://127.0.0.1:${addonPort}
      - --rex
      - http://${lan}:${port}
    volumes:
      - ./rex-addons:/data
`,
		'templates/zurg-rd.yml': publicTemplate(stack),
		'templates/zurg.json':
			JSON.stringify(
				{ server: 'http://zurg-rd:9999', folders: ['movies', 'shows'] },
				null,
				2
			) + '\n',
		'setup.py': helper,
	};
}

export function projectFiles(stack: Stack, helpers: Helpers): Record<string, string> {
	const error = stackError(stack);
	if (error) throw new Error(error);
	if (stack.version === '1.x-plex') return plexFiles(stack, helpers);
	if (stack.version === '1.x') return webdavFiles(stack, helpers.webdavSetup);
	const addon = stack.version === '1.x-rex';
	const helper = helpers.setup.replace('@PORT@', stack.port).replace('@LAN@', stack.lan);
	const ids = sourceIds.filter((id) => stack.sources[id] !== undefined);
	return {
		...(addon
			? addonFiles(stack, helper)
			: {
					'compose.yaml': compose(stack, ids),
					...Object.fromEntries(
						ids.map((id) => [`templates/zurg-${id}.yml`, template(stack, id)])
					),
					'setup.py': helper,
				}),
		'README.txt': `rex + zurg for Linux
====================

Extract into a new private directory on ${stack.lan}. Use Docker Engine with
Compose v2 and Python 3.8+.${addon ? '' : ' Use a GitHub account with zurg sponsor access.'}
Keep port ${stack.port} on your trusted LAN during setup. Check that the ports
below are free. No FUSE mount is needed.

${
	addon
		? `Real-Debrid   http://127.0.0.1:${stack.webdav.port}/   zurg-rd/config.yml
rex-addons    127.0.0.1:${stack.addonPort}   playback for rex only`
		: ids
				.map(
					(id) =>
						`${providers[id].label}   http://127.0.0.1:${stack.sources[id]}/   zurg-${id}/config.yml`
				)
				.join('\n')
}
${stack.transcode === 'gpu' ? '\nCheck /dev/dri exists for hardware transcoding.\n' : ''}${
			stack.tlsHost
				? `\nBefore starting, copy the PEM chain for ${stack.tlsHost} to tls/fullchain.pem
and its private key to tls/privkey.pem. Keep the key private. Renew the
certificate before expiry and restart rex after replacing both files.\n`
				: ''
		}
${
	addon
		? `1. Get your Real-Debrid API token from https://real-debrid.com/apitoken.
   All three images are public. The addon reads movies and shows from
   zurg every ten minutes. It uses filenames and explicit IMDb IDs.
   Unnumbered videos appear as movies. Use Fix Match in Plex as needed.`
		: `1. Use the GitHub username of the account with zurg sponsor access.
   At the password prompt, paste a classic GitHub personal access token
   from that account with read:packages and repo access.
   ${githubLogin}`
}

2. From this directory run the following commands. Enter provider credentials
   only in the terminal. Keep ${addon ? 'Real-Debrid' : 'Real-Debrid and NNTP accounts'} on one public IP.
   ${addon ? 'Enter the Real-Debrid token only when setup asks for API TOKEN.' : stack.wanted ? `Enter your DMM API key for automatic Wanted imports on ${providers[stack.wanted].label}.` : 'The optional DMM key helps match titles. Wanted imports are disabled.'}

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
${
	addon
		? '   The addon registers as addon-zurg. The initial media scan may take time.\n'
		: ids
				.filter((id) => id === 'usenet' || id === 'tbnzb')
				.map((id) => `   Add NZB files under zurg-${id}/nzbs/.\n`)
				.join('')
}
${
	stack.direct
		? `For rex-direct over IPv4, forward TCP ${stack.outsidePort || stack.port} to ${stack.lan}:${stack.port} after claiming.
IPv6 requires matching ports. Only expose rex if you need remote access.`
		: 'rex-direct is off. This setting does not configure your firewall.'
}
${!addon && stack.split ? 'Separate source libraries appear alongside the original Movies and TV Shows.\n' : ''}More settings
${rexReference}
${addon ? 'https://github.com/debridmediamanager/rex-addons/tree/main/addons/zurg' : zurgReference}

Keep feed.env, rex/${addon ? ', rex-addons/' : ''} and zurg-*/ private. Back up these directories and files
with the stack stopped. Setup skips existing configs. To change one, edit
its config.yml and restart its service. For upgrades, change the image tags
in compose.yaml, then run docker compose pull and docker compose up -d.
`,
	};
}

export function projectName(stack: Stack) {
	if (stack.version === '1.x-plex') return 'plex-zurg';
	return stack.version === '1.x' ? 'zurg-webdav' : 'rex-zurg';
}
export function projectZip(files: Record<string, string>, name: string) {
	return zipSync(
		Object.fromEntries(
			Object.entries(files).map(([path, value]) => [name + '/' + path, strToU8(value)])
		)
	);
}
