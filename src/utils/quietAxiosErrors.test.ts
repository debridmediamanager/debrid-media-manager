import axios, { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { inspect } from 'util';
import { beforeAll, describe, expect, it } from 'vitest';
import { quietAxiosErrors } from './quietAxiosErrors';

const SECRET = 'SECRETTOKEN';

/** Everything the console can open on a value without calling a getter. */
function reachable(value: unknown, seen = new Set<unknown>()): string[] {
	if (typeof value === 'string') return [value];
	if (value === null || typeof value !== 'object' || seen.has(value)) return [];
	seen.add(value);
	return Reflect.ownKeys(value).flatMap((key) => {
		const property = Object.getOwnPropertyDescriptor(value, key);
		return property && 'value' in property ? reachable(property.value, seen) : [];
	});
}

const failWith = (adapter: (config: InternalAxiosRequestConfig) => never) =>
	axios
		.post(`https://api.example.com/token?apikey=${SECRET}`, `refresh_token=${SECRET}`, {
			headers: { Authorization: `Bearer ${SECRET}` },
			adapter: async (config) => adapter(config),
		})
		.then(
			() => {
				throw new Error('should have failed');
			},
			(error) => error as AxiosError
		);

const refused = () =>
	failWith((config) => {
		const request = { responseURL: config.url };
		throw new AxiosError(
			'Request failed with status code 401',
			'ERR_BAD_REQUEST',
			config,
			request,
			{
				status: 401,
				statusText: '',
				data: { error: 'bad_token' },
				headers: new AxiosHeaders(),
				config,
				request,
			}
		);
	});

describe('quietAxiosErrors', () => {
	beforeAll(quietAxiosErrors);

	it('leaves no credential in what the console prints or a log serializes', async () => {
		const error = await refused();
		expect(reachable(error).join('\n')).not.toContain(SECRET);
		expect(inspect(error, { depth: 10, showHidden: true })).not.toContain(SECRET);
		expect(JSON.stringify(error)).not.toContain(SECRET);
		expect(error.message).toBe('Request failed with status code 401');
		expect(error.status).toBe(401);
	});

	it('covers a request the network or an abort ended', async () => {
		const lost = await failWith((config) => {
			throw AxiosError.from(new Error('Network Error'), 'ERR_NETWORK', config, {});
		});
		expect(reachable(lost).join('\n')).not.toContain(SECRET);

		const aborted = await failWith((config) => {
			throw new axios.CanceledError('canceled', config, {});
		});
		expect(reachable(aborted).join('\n')).not.toContain(SECRET);
		expect(axios.isCancel(aborted)).toBe(true);
	});

	it('still hands callers the request and the answer', async () => {
		const error = await refused();
		expect(axios.isAxiosError(error)).toBe(true);
		expect(error.response?.status).toBe(401);
		expect(error.response?.data).toEqual({ error: 'bad_token' });
		expect(error.config?.headers.Authorization).toBe(`Bearer ${SECRET}`);
		error.config = undefined;
		expect(error.config).toBeUndefined();
	});
});
