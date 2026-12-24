/**
 * Whether two values are the same once stored: plain data compared by content, with a
 * field that is `undefined` equal to one that is missing. Stops at the first difference
 * and builds nothing, which matters to a refresh that compares 10,000 rows.
 */
export function sameStoredValue(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
	if (a instanceof Date || b instanceof Date)
		return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime());
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (!sameStoredValue(a[i], b[i])) return false;
		return true;
	}
	// A Map, a Set or a class instance has no fields to compare; call it changed, which
	// costs one more write, rather than the same, which would lose an edit.
	if (!isPlain(a) || !isPlain(b)) return false;
	for (const key in a) if (!sameStoredValue(a[key], b[key])) return false;
	for (const key in b) if (b[key] !== undefined && a[key] === undefined) return false;
	return true;
}

const isPlain = (value: object): value is Record<string, unknown> => {
	const proto = Object.getPrototypeOf(value);
	return proto === null || Object.getPrototypeOf(proto) === null;
};
