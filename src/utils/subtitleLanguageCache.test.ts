import { describe, expect, it, vi } from 'vitest';
import {
	cachedSubtitleLanguages,
	cacheSubtitleLanguages,
	fetchSubtitleLanguages,
	HIT_TTL_MS,
	MAX_ENTRIES,
	MISS_TTL_MS,
	STORAGE_KEY,
} from './subtitleLanguageCache';

const memoryStorage = () => {
	const data = new Map<string, string>();
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
		data,
	};
};

const hash = (n: number) => n.toString(16).padStart(40, '0');

const release = (language: string) => ({
	files: {
		1: {
			path: '/a.mkv',
			bytes: 1,
			MediaInfo: {
				streams: [{ codec_type: 'video' }, { codec_type: 'subtitle', tags: { language } }],
			},
		},
	},
});

const ok = (body: unknown) =>
	({ ok: true, status: 200, headers: new Headers(), json: async () => body }) as Response;

describe('fetchSubtitleLanguages', () => {
	it('asks in batches of 100 and caches hits and misses', async () => {
		const storage = memoryStorage();
		const hashes = Array.from({ length: 150 }, (_, n) => hash(n));
		const post = vi.fn(async (_url: unknown, init?: RequestInit) => {
			const asked: string[] = JSON.parse(String(init?.body)).hashes;
			return ok({ releases: asked.includes(hash(0)) ? { [hash(0)]: release('ell') } : {} });
		});
		const onBatch = vi.fn();

		await fetchSubtitleLanguages(hashes, onBatch, { post: post as any, storage, now: () => 0 });

		expect(post).toHaveBeenCalledTimes(2);
		expect(post.mock.calls[0][0]).toBe('/api/library/mediainfo');
		expect(JSON.parse(String(post.mock.calls[0][1]?.body)).hashes).toHaveLength(100);
		expect(onBatch.mock.calls[0][0].get(hash(0))?.[0].languages).toEqual(['gre']);
		expect(onBatch.mock.calls[0][0].get(hash(1))).toBeNull();

		const cached = cachedSubtitleLanguages([hash(0), hash(1), hash(999)], {
			storage,
			now: () => 1,
		});
		expect(cached.known.get(hash(0))?.[0].languages).toEqual(['gre']);
		expect(cached.unknown.has(hash(1))).toBe(true);
		expect(cached.missing).toEqual([hash(999)]);
	});

	it('keeps a miss for less time than a hit', async () => {
		const storage = memoryStorage();
		const post = vi.fn(async () => ok({ releases: { [hash(0)]: release('en') } }));
		await fetchSubtitleLanguages([hash(0), hash(1)], () => {}, {
			post: post as any,
			storage,
			now: () => 0,
		});

		const after = (ms: number) =>
			cachedSubtitleLanguages([hash(0), hash(1)], { storage, now: () => ms }).missing;
		expect(after(MISS_TTL_MS - 1)).toEqual([]);
		expect(after(MISS_TTL_MS + 1)).toEqual([hash(1)]);
		expect(after(HIT_TTL_MS + 1)).toEqual([hash(0), hash(1)]);
	});

	it('waits out a 429 and asks again; leaves a failed batch uncached', async () => {
		const storage = memoryStorage();
		const wait = vi.fn(async () => {});
		const post = vi
			.fn()
			.mockResolvedValueOnce({
				ok: false,
				status: 429,
				headers: new Headers({ 'retry-after': '7' }),
			})
			.mockResolvedValueOnce(ok({ releases: {} }));
		await fetchSubtitleLanguages([hash(0)], () => {}, { post, wait, storage, now: () => 0 });
		expect(wait).toHaveBeenCalledWith(7000);
		expect(post).toHaveBeenCalledTimes(2);

		const failing = vi.fn(async () => ({ ok: false, status: 500, headers: new Headers() }));
		await fetchSubtitleLanguages([hash(5)], () => {}, {
			post: failing as any,
			wait,
			storage,
			now: () => 0,
		});
		expect(cachedSubtitleLanguages([hash(5)], { storage, now: () => 0 }).missing).toEqual([
			hash(5),
		]);
	});

	it('drops an entry of another shape instead of failing every later save', async () => {
		const storage = memoryStorage();
		storage.setItem(STORAGE_KEY, JSON.stringify({ [hash(9)]: null, [hash(8)]: 'x' }));
		const onBatch = vi.fn();
		const post = vi.fn(async () => ok({ releases: { [hash(0)]: release('en') } }));

		await fetchSubtitleLanguages([hash(0)], onBatch, {
			post: post as any,
			storage,
			now: () => 0,
		});

		expect(onBatch).toHaveBeenCalledTimes(1);
		expect(Object.keys(JSON.parse(storage.data.get(STORAGE_KEY)!))).toEqual([hash(0)]);
	});

	it('caps the stored entries, dropping the soonest to expire', async () => {
		const storage = memoryStorage();
		const hashes = Array.from({ length: MAX_ENTRIES + 100 }, (_, n) => hash(n));
		const post = vi.fn(async () => ok({ releases: {} }));
		await fetchSubtitleLanguages(hashes, () => {}, {
			post: post as any,
			storage,
			now: () => 0,
		});
		expect(Object.keys(JSON.parse(storage.data.get(STORAGE_KEY)!))).toHaveLength(MAX_ENTRIES);
	});
});

it('uses the compact view for 101 hashes and keeps the answer when storage is denied', async () => {
	const hashes = Array.from({ length: 101 }, (_, i) => hash(i));
	const files = [{ name: 'a.mkv', seconds: 60, bytes: 1024, languages: ['spa'], untagged: true }];
	const post = vi.fn(async (_url: unknown, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body));
		return ok({ subtitles: { [body.hashes[0]]: files } });
	});
	const received = vi.fn();
	const denied = () => {
		throw new Error('denied');
	};
	await fetchSubtitleLanguages(hashes, received, {
		post,
		storage: { getItem: denied, setItem: denied },
	});
	expect(post.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
		{ hashes: hashes.slice(0, 100), view: 'subtitles' },
		{ hashes: hashes.slice(100), view: 'subtitles' },
	]);
	expect(received.mock.calls[1][0].get(hash(100))).toEqual(files);
});

it('keeps recent lookups within the storage budget even for large packs', () => {
	const storage = memoryStorage();
	const pack = Array.from({ length: 500 }, (_, i) => ({
		name: 'Show.S01E' + i + '.mkv',
		seconds: 1200,
		bytes: i,
		languages: ['spa'],
		untagged: false,
	}));
	cacheSubtitleLanguages(new Map(Array.from({ length: 30 }, (_, i) => [hash(i), pack])), {
		storage,
	});
	expect(storage.data.get(STORAGE_KEY)!.length).toBeLessThanOrEqual(1_000_000);
	expect(cachedSubtitleLanguages([hash(29)], { storage }).known.get(hash(29))).toEqual(pack);
});

it('round trips regional evidence and discards malformed cached variants', () => {
	const storage = memoryStorage();
	const file = {
		name: 'movie.mkv',
		bytes: 5,
		seconds: 10,
		languages: ['spa'],
		untagged: false,
		variants: { spa: ['es-ES', null] },
	};
	cacheSubtitleLanguages(
		new Map([
			[hash(1), [file]],
			[hash(2), [{ ...file, variants: { spa: ['pt-BR'] } }]],
		]),
		{ storage }
	);
	const cached = cachedSubtitleLanguages([hash(1), hash(2)], { storage });
	expect(cached.known.get(hash(1))).toEqual([file]);
	expect(cached.missing).toEqual([hash(2)]);
});

it('separates RemuxDB by title and opt-in and retries a transient outage', async () => {
	const storage = memoryStorage();
	const movie = { storage, remuxMovie: 'tt0133093', now: () => 0 };
	const h = hash(1);
	const video = {
		source: 'remuxdb',
		bytes: 5,
		seconds: 20,
		name: '',
		languages: ['eng'],
		untagged: false,
		audio: { languages: ['rus'], untagged: false },
	};
	cacheSubtitleLanguages(new Map([[h, null]]), { storage, now: movie.now });
	expect(cachedSubtitleLanguages([h], movie).missing).toEqual([h]);
	const post = vi
		.fn()
		.mockResolvedValueOnce(ok({ subtitles: {}, remuxUnavailable: true }))
		.mockResolvedValueOnce(ok({ subtitles: { [h]: [video] } }));
	await fetchSubtitleLanguages([h], () => {}, { ...movie, post });
	expect(JSON.parse(post.mock.calls[0][1].body).remuxMovie).toEqual(movie.remuxMovie);
	expect(cachedSubtitleLanguages([h], movie).missing).toEqual([h]);
	await fetchSubtitleLanguages([h], () => {}, { ...movie, post });
	expect(cachedSubtitleLanguages([h], movie).known.get(h)).toEqual([video]);
	expect(cachedSubtitleLanguages([h], { ...movie, remuxMovie: 'tt1234567' }).known.size).toBe(0);
	expect(cachedSubtitleLanguages([h], { storage, now: movie.now }).unknown.has(h)).toBe(true);
	expect(cachedSubtitleLanguages([h], { ...movie, now: () => 4 * 3600_000 + 1 }).missing).toEqual(
		[h]
	);
});

it('does not keep the answer of a replica that sends no audio languages', async () => {
	const storage = memoryStorage();
	const old = { name: '', bytes: 1, seconds: 1, languages: ['eng'], untagged: false };
	const onBatch = vi.fn();
	const post = vi.fn(async () => ok({ subtitles: { [hash(1)]: [old] } }));
	await fetchSubtitleLanguages([hash(1)], onBatch, { post: post as any, storage });
	expect(onBatch.mock.calls[0][0].get(hash(1))).toEqual([old]);
	expect(cachedSubtitleLanguages([hash(1)], { storage }).missing).toEqual([hash(1)]);
});
