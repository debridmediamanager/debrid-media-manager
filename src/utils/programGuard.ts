import { getOffcloudCacheInfo } from '@/services/offcloud';
import { directDownloadPremiumize } from '@/services/premiumize';
import { settleWithin } from '@/utils/castAddonFailure';
import { findProgram, type ListedFile } from '@/utils/programFiles';
import { magnetToastOptions } from '@/utils/toastOptions';
import toast from 'react-hot-toast';

/**
 * The look inside a release before it is added to Premiumize or Offcloud. Their
 * cache checks name no files, so unlike a TorBox row the card cannot have warned.
 * Both listings add nothing to the account. One that is late, failed or empty (an
 * uncached release has none) lets the add through.
 */
export const LISTING_BUDGET_MS = 4_000;

/** Service and hash already warned about: a second press adds it. */
const warned = new Set<string>();

async function listFiles(service: 'pm' | 'oc', key: string, hash: string): Promise<ListedFile[]> {
	if (service === 'pm') {
		const files = await directDownloadPremiumize(key, hash);
		return files.map((f) => ({ path: f.path, bytes: f.size }));
	}
	const [info] = await getOffcloudCacheInfo(key, [hash]);
	return (info?.files ?? []).map((f) => ({ path: `${f.folder}/${f.filename}`, bytes: f.size }));
}

/**
 * Whether the add may go ahead. Says why in a toast when it may not. A page opened
 * by a magnet link has no button to press again: there `askAgain: false` only warns.
 */
export async function clearedToAdd(
	service: 'pm' | 'oc',
	key: string,
	hash: string,
	{ askAgain = true, silent = false }: { askAgain?: boolean; silent?: boolean } = {}
): Promise<boolean> {
	const id = `${service}:${hash.toLowerCase()}`;
	const say = (message: string) => {
		if (!silent) toast.error(message, magnetToastOptions);
	};
	if (warned.has(id)) return true;
	let files: ListedFile[] = [];
	try {
		const answer = await settleWithin(listFiles(service, key, hash), LISTING_BUDGET_MS);
		if (!answer.timedOut) files = answer.value;
	} catch {
		return true;
	}
	const found = findProgram(files);
	if (!found) return true;
	if (found.fake) {
		say(`Not added. This is a program, not a video: ${found.name}`);
		return false;
	}
	if (!askAgain) {
		say(`It has a program next to the video: ${found.name}`);
		return true;
	}
	warned.add(id);
	say(
		`Not added yet. It has a program next to the video: ${found.name}. Press again to add it anyway.`
	);
	return false;
}

export const _testing = { reset: () => warned.clear() };
