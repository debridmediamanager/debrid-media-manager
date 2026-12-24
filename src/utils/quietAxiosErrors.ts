import { AxiosError } from 'axios';

const HELD = ['config', 'request', 'response'] as const;
const held = new WeakMap<object, Partial<Record<(typeof HELD)[number], unknown>>>();

/**
 * Keeps a failed request's credentials out of the browser console.
 *
 * An Axios error carries its whole request: the bearer token in `config.headers`,
 * Real-Debrid's refresh token and client secret in `config.data`. Hundreds of
 * places log such errors, the browser prints the uncaught ones itself, and people
 * paste their console into support threads. So those three fields move from the
 * error to accessors on its class: code reads `error.response` as before, and
 * printing or serializing the error shows its message, code, status and stack.
 */
export function quietAxiosErrors(): void {
	const proto = AxiosError.prototype;
	if (Object.getOwnPropertyDescriptor(proto, 'config')?.set) return;
	for (const field of HELD) {
		Object.defineProperty(proto, field, {
			configurable: true,
			enumerable: false,
			get(this: object) {
				return held.get(this)?.[field];
			},
			set(this: object, value: unknown) {
				held.set(this, { ...held.get(this), [field]: value });
			},
		});
	}
	proto.toJSON = function (this: AxiosError) {
		const { name, message, code, status, stack } = this;
		return { name, message, code, status, stack };
	};
}
