import type { HttpStream } from '@/utils/httpStreams';

// The resolver is a separate private service that turns a title or a file host's page into an
// address a player opens. Set HTTP_STREAM_RESOLVER_URL to use one; without it, or while it is
// down, the HTTP Streams tab shows its links as before.

const HOSTS_MS = 5 * 60_000;
const DOWN_MS = 30_000;

/** What the resolver says about a link, in words for the viewer. */
export class CannotOpen extends Error {}

async function ask(path: string, ms: number, body?: object): Promise<Response | null> {
	const base = process.env.HTTP_STREAM_RESOLVER_URL?.replace(/\/+$/, '');
	if (!base) return null;
	return fetch(`${base}/live/${path}`, {
		signal: AbortSignal.timeout(ms),
		...(body && { method: 'POST', body: JSON.stringify(body) }),
	});
}

type Openable = (url: string) => boolean;
let known: Openable | null = null;
/** Kept while the resolver is down, so a link does not change tabs meanwhile. */
let players: string[] = [];
let until = 0;
let reading: Promise<void> | null = null;

/** Watch is no longer offered on file pages until the resolver answers again. */
function markDown(error: unknown) {
	console.warn('HTTP stream resolver unreachable:', (error as Error).message);
	known = null;
	until = Date.now() + DOWN_MS;
}

async function readHosts(): Promise<Openable | null> {
	const response = await ask('hosts', 2000);
	if (!response) return null;
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const answer = (await response.json()) as { hosts: string[]; players?: string[] };
	const patterns = answer.hosts.map((h) => new RegExp(h));
	players = answer.players ?? [];
	return (url) => {
		if (!URL.canParse(url)) return false;
		const { protocol, hostname, pathname } = new URL(url);
		const at = hostname.replace(/^www\./, '') + pathname;
		return protocol === 'https:' && patterns.some((host) => host.test(at));
	};
}

/**
 * Tells which file links the resolver opens; null while there is no resolver. Only a process's
 * first page waits for the answer: later ones get the last one while it is read again.
 */
export async function openable(): Promise<Openable | null> {
	const isFirst = until === 0;
	if (!reading && until <= Date.now()) {
		reading = readHosts()
			.then((answer) => {
				known = answer;
				until = Date.now() + HOSTS_MS;
			})
			.catch(markDown)
			.finally(() => (reading = null));
	}
	if (isFirst) await reading;
	return known;
}

/** The hosts, as patterns, whose pages are web players it finds the stream of. Ask `openable` first. */
export const playerHosts = (): readonly string[] => players;

export function forgetHostsForTests() {
	known = null;
	players = [];
	until = 0;
	reading = null;
}

type Play = Pick<HttpStream, 'url' | 'source' | 'quality' | 'language'>;

/** What plays for a film or an episode right now. The addresses last about an hour. */
export async function findPlays(tmdbId: number, episode?: [number, number]): Promise<Play[]> {
	const path = episode ? `tv/${tmdbId}/${episode.join('/')}` : `movie/${tmdbId}`;
	const response = await ask(path, 8000);
	if (!response) return [];
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return ((await response.json()) as { streams: Play[] }).streams;
}

type Checked = { dead: string[]; waiting: number };

/**
 * Which of these files are known not to play. With `look` the others are looked at meanwhile,
 * and `waiting` says how many. Without an answer none is, so Watch stays on them.
 */
export async function checkFiles(urls: string[], look: boolean): Promise<Checked> {
	const none = { dead: [], waiting: 0 };
	if (urls.length === 0) return none;
	try {
		const response = await ask('files', 1500, { urls, look });
		return response?.ok ? ((await response.json()) as Checked) : none;
	} catch {
		return none;
	}
}

/** The video behind a file host's page. */
export async function openFile(url: string): Promise<{ link: string; name: string }> {
	let response;
	try {
		response = await ask(`file?url=${encodeURIComponent(url)}`, 14_000);
	} catch (error) {
		// Slow is not down
		if ((error as Error).name !== 'TimeoutError') markDown(error);
	}
	if (response?.status === 422) {
		throw new CannotOpen(((await response.json()) as { error: string }).error);
	}
	if (!response?.ok) {
		throw new CannotOpen('This file host did not answer. Try again, or open its page.');
	}
	const file = (await response.json()) as { url: string; name: string };
	return { link: file.url, name: file.name };
}
