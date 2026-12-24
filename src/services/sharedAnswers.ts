import { RedisWithMemory } from '@/services/torznab/redisWithMemory';

let store: RedisWithMemory | null = null;
const cache = () => (store ??= new RedisWithMemory(process.env.REDIS_URL, 1000));
const loading = new Map<string, Promise<unknown>>();

/**
 * An upstream's answer under `key`, kept `ttlSeconds` in the Redis every replica shares (this
 * process's memory without one). Callers asking at once share one request. A `load` that throws,
 * or whose answer `keep` refuses, is not kept.
 */
export async function sharedAnswer<T>(
	key: string,
	ttlSeconds: number,
	load: () => Promise<T>,
	keep: (answer: T) => boolean = () => true
): Promise<T> {
	const [stored] = await cache().get([key]);
	if (stored) return JSON.parse(stored) as T;
	const running = loading.get(key) as Promise<T> | undefined;
	if (running) return running;
	const request = (async () => {
		const answer = await load();
		if (keep(answer)) await cache().set([[key, JSON.stringify(answer), ttlSeconds]]);
		return answer;
	})().finally(() => loading.delete(key));
	loading.set(key, request);
	return request;
}

/** Test seam: forgets what this process holds. */
export function _resetSharedAnswersForTest(): void {
	store = null;
	loading.clear();
}
