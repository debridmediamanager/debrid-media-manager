/**
 * Where a sponsor gets the DMM API key that opens the sponsor features.
 *
 * Named once because every surface that gates on a sponsorship has to point at
 * it: the sponsorship panel, the cast stream limits, both indexer setup pages
 * and the home page footer. A feature that is visible but unreachable is worse
 * than a hidden one, so none of them may be the surface that forgets the link.
 */
export const GATEKEEPER_URL = 'https://gatekeeper.debridmediamanager.com';

/**
 * gatekeeper link for one surface of DMM, tagged `?ref=dmm/<surface>`.
 *
 * gatekeeper keeps `?ref=` for 30 days and copies it into the Stripe checkout as
 * `source_ref`, so a sponsorship says which moment in DMM sent the buyer (the
 * `/wanted` board, Settings, an indexer's lapsed-key error...). Every gatekeeper
 * link DMM renders goes through here; a test fails on one that does not.
 *
 * `surface` must fit gatekeeper's own filter (`[\w./:-]`, 120 characters with
 * the prefix) or gatekeeper drops it silently, so a bad one throws here instead.
 */
export function sponsorUrl(surface: string): string {
	const ref = `dmm/${surface}`;
	if (!/^[\w./:-]{1,120}$/.test(ref)) throw new Error(`Invalid sponsor ref: ${ref}`);
	return `${GATEKEEPER_URL}/?ref=${ref}`;
}
