import { initialStack, sourceIds, type Stack } from './rexCompose';

export interface ComposeForm {
	stack: Stack;
	file: string;
	serverOpen: boolean;
	libraryOpen: boolean;
}

export const initialForm: ComposeForm = {
	stack: initialStack,
	file: 'compose.yaml',
	serverOpen: false,
	libraryOpen: false,
};

// Version 1 uses the initial form for omitted settings. Each selected source gets
// a parameter, even when its port is blank. No source parameters means none selected.
export function setupHash(form: ComposeForm) {
	const { stack, ...view } = form;
	const { sources, webdav, news, ...fields } = stack;
	const params = new URLSearchParams({ version: stack.version });
	for (const id of sourceIds) {
		const port = sources[id];
		if (port !== undefined) params.set(id, port);
	}
	function add<T extends object>(prefix: string, values: T, defaults: T) {
		for (const key of Object.keys(values) as (keyof T & string)[]) {
			if (Object.hasOwn(defaults, key) && values[key] !== defaults[key])
				params.set(prefix + key, String(values[key]));
		}
	}
	add('', fields, initialStack);
	add('webdav.', webdav, initialStack.webdav);
	add('news.', news, initialStack.news);
	add('', view, initialForm);
	params.sort();
	return '#setup=1&' + params.toString();
}

export function readSetupHash(hash: string): ComposeForm | null {
	if (!hash.startsWith('#setup=')) return initialForm;
	const params = new URLSearchParams(hash.slice(1));
	if (params.get('setup') !== '1' || !params.has('version')) return null;
	for (const value of params.values()) {
		if (/[\r\n]/.test(value)) return null;
	}

	// Accept unfinished text fields, but never let a link introduce new sources,
	// select options or arbitrary keys into a project.
	const text = (key: string, fallback: string) => params.get(key) ?? fallback;
	let valid = true;
	function choice<T extends string>(key: string, options: readonly T[], fallback: T): T {
		const value = params.get(key);
		if (value === null) return fallback;
		const match = options.find((option) => option === value);
		if (match !== undefined) return match;
		valid = false;
		return fallback;
	}
	const flag = (key: string, fallback: boolean) =>
		choice(key, ['true', 'false'], fallback ? 'true' : 'false') === 'true';
	const sources: Stack['sources'] = {};
	for (const id of sourceIds) {
		const port = params.get(id);
		if (port !== null) sources[id] = port;
	}
	const base = initialStack;
	const stack: Stack = {
		version: choice('version', ['2.x', '1.x-rex', '1.x-plex'], base.version),
		lan: text('lan', base.lan),
		port: text('port', base.port),
		name: text('name', base.name),
		discovery: choice('discovery', ['auto', 'on', 'off'], base.discovery),
		direct: flag('direct', base.direct),
		outsidePort: text('outsidePort', base.outsidePort),
		tlsHost: text('tlsHost', base.tlsHost),
		plexPort: text('plexPort', base.plexPort),
		addonPort: text('addonPort', base.addonPort),
		webdav: {
			share: flag('webdav.share', base.webdav.share),
			port: text('webdav.port', base.webdav.port),
			repair: flag('webdav.repair', base.webdav.repair),
		},
		sources,
		news: {
			host: text('news.host', base.news.host),
			port: text('news.port', base.news.port),
			connections: text('news.connections', base.news.connections),
			tls: flag('news.tls', base.news.tls),
		},
		transcode: choice('transcode', ['cpu', 'gpu', 'off'], base.transcode),
		split: flag('split', base.split),
		largest: flag('largest', base.largest),
		repair: flag('repair', base.repair),
		wanted: choice('wanted', ['', ...sourceIds], base.wanted),
		detail: choice('detail', ['resident', 'auto', 'lazy'], base.detail),
		workers: choice('workers', ['1', '2', '4', '8'], base.workers),
		refresh: choice('refresh', ['15', '30', '60', '300'], base.refresh),
	};
	if (stack.wanted && sources[stack.wanted] === undefined) return null;
	const form = {
		stack,
		file: choice(
			'file',
			[
				'compose.yaml',
				'setup.py',
				'README.txt',
				'webdav.py',
				'templates/zurg.json',
				...sourceIds.map((id) => `templates/zurg-${id}.yml`),
			],
			initialForm.file
		),
		serverOpen: flag('serverOpen', false),
		libraryOpen: flag('libraryOpen', false),
	};
	return valid ? form : null;
}
