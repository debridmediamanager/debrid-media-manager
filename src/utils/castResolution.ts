import { getLocalStorageItemOrDefault } from '@/utils/browserStorage';
// These markers describe suggested files only. A personal cast is an explicit choice.
// Cast and availability columns use a case-insensitive MySQL collation.
const labels = ['2160p', '4k', 'uhd'];

export function is4kRelease(name: string) {
	const lower = name.toLowerCase();
	return labels.some((label) => lower.includes(label));
}

export const exclude4k = {
	url: labels.map((contains) => ({ url: { contains } })),
	path: labels.map((contains) => ({ path: { contains } })),
	filename: labels.map((contains) => ({ filename: { contains } })),
};

// Do not reset a preference saved on another device when enrolling a profile.
export function readHide4k(service: string) {
	const stored = getLocalStorageItemOrDefault(`settings:hide4k:${service}`, '');
	return stored === 'true' ? true : stored === 'false' ? false : undefined;
}
