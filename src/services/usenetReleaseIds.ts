import { decryptReleaseId, encryptReleaseId, hasTokenSecret } from '@/services/newznab/opaqueId';
import { DEFAULT_PREFIX, qualifyReleaseId, type UsenetResult } from '@/services/nzb2rd';

// Release ids as the browser sees them. Inside DMM a release is `prefix:nativeId`,
// which says whose account it came from to anyone holding that server's own id. The
// browser gets the same encrypted token a Newznab grab does and hands it back.

/** Tokens run longer than the ids they wrap. */
const RELEASE_ID = /^[A-Za-z0-9._:-]{1,512}$/;

/**
 * The id DMM stores for one a caller sent, or null when it is not an id. A qualified
 * or bare id is taken as it is: browsers hold those from before the tokens, and nzb2rd
 * asks for a job's other postings by them.
 */
export function openReleaseId(raw: unknown): string | null {
	if (typeof raw !== 'string' || !RELEASE_ID.test(raw)) return null;
	const token = raw.includes(':') ? null : decryptReleaseId(raw);
	return token ? qualifyReleaseId(token.prefix, token.nativeId) : raw;
}

/**
 * The id to show a caller. Without NEWZNAB_TOKEN_SECRET it is the stored one, so the
 * title pages of a self-hosted DMM work before that is set.
 */
export function sealReleaseId(id: string): string {
	if (!hasTokenSecret()) return id;
	const split = id.indexOf(':');
	return split === -1
		? encryptReleaseId(DEFAULT_PREFIX, id)
		: encryptReleaseId(id.slice(0, split), id.slice(split + 1));
}

/** Search rows for the browser: sealed ids, and nothing on which servers had them. */
export function sealResults(results: UsenetResult[]): UsenetResult[] {
	return results.map(({ indexer: _indexer, alternates: _alternates, ...row }) => ({
		...row,
		id: sealReleaseId(row.id),
	}));
}
