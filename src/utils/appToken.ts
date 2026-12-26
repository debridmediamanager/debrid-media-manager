import {
	isNativeAppRequest,
	isOwnPageRequest,
	validateOwnPageRequest,
} from '@/utils/ownPageRequest';
import { mintProblemToken, validateProblemToken } from '@/utils/problemToken';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * The search token the DMM Mobile app gets from POST /api/challenge for a provider login DMM
 * verified. It is an ordinary problem token, so the search and availability routes take it as
 * they take a page's, with a nonce that says it was minted for an app: the routes that serve
 * DMM pages only accept that one, and never a page's token replayed by a script.
 */
const PREFIX = 'app';
export const APP_TOKEN_HEADER = 'x-dmm-app-token';
export const APP_HASH_HEADER = 'x-dmm-app-hash';

export const mintAppToken = (secret: string, now?: number) => mintProblemToken(secret, now, PREFIX);

function isAppRequest(req: NextApiRequest): boolean {
	const token = req.headers[APP_TOKEN_HEADER];
	return (
		isNativeAppRequest(req) &&
		typeof token === 'string' &&
		token.startsWith(PREFIX) &&
		validateProblemToken(token, req.headers[APP_HASH_HEADER])
	);
}

/** `validateOwnPageRequest` for a route the app has too: one of DMM's pages, or an app holding its token. */
export function validatePageOrAppRequest(req: NextApiRequest, res: NextApiResponse): boolean {
	if (isOwnPageRequest(req) || isAppRequest(req)) return true;
	return validateOwnPageRequest(req, res);
}
