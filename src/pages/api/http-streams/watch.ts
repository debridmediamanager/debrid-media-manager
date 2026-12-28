import { unlockLink } from '@/services/allDebrid';
import { CannotOpen, openable, openFile } from '@/services/httpStreams/resolver';
import { namesOf } from '@/services/httpStreams/rules';
import { directDownloadPremiumize } from '@/services/premiumize';
import { RATE_LIMIT_CONFIGS, withIpRateLimit } from '@/services/rateLimit/withRateLimit';
import {
	getBlocklist,
	isAddressBlockedIn,
	isReleaseBlockedIn,
} from '@/services/takedown/blocklist';
import { classifyAllDebridPlayError } from '@/utils/castAddonFailure';
import { isVideoUrl, unlockServicesOf, type UnlockService } from '@/utils/httpStreams';
import { AD_CONFIRM_SIGN_IN_ERROR, buildPlayerIntent } from '@/utils/intent';
import { validateOwnPageRequest } from '@/utils/ownPageRequest';
import type { NextApiRequest, NextApiResponse } from 'next';

const NEEDS_APP =
	'Your browser cannot play this one. Choose a video player app in DMM Settings, then press Watch again.';

/** A refusal the viewer can read; anything else is a fault of ours. */
class NotPlayable extends Error {}

// Not `isVideo`, which leaves out names with "trailer" or "sample" in them
const isVideoName = (name: string) =>
	/\.(?:mkv|mp4|avi|m4v|webm|ts|m2ts|mov|wmv|mpe?g|flv)$/i.test(name);

type Video = { link: string; name: string };

const nameOf = (path: string) => path.split('/').pop() || path;

const notAVideo = (name: string) =>
	new NotPlayable(`${nameOf(name)} is not a video file, so a player cannot open it.`);

/** The video behind a file host's link, unlocked with the viewer's own account. */
async function unlock(service: UnlockService, token: string, url: string): Promise<Video> {
	if (service === 'pm') {
		let files;
		try {
			files = await directDownloadPremiumize(token, url);
		} catch (error) {
			throw new NotPlayable(
				`Premiumize: ${error instanceof Error ? error.message : 'no answer'}`
			);
		}
		const [video] = files
			.filter((f) => isVideoName(f.path))
			.sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
		if (video) return { link: video.link, name: nameOf(video.path) };
		throw files[0] ? notAVideo(files[0].path) : new NotPlayable('Premiumize found no file.');
	}
	let file;
	try {
		file = await unlockLink(token, url);
	} catch (error) {
		throw new NotPlayable(
			classifyAllDebridPlayError(error) === 'confirm'
				? AD_CONFIRM_SIGN_IN_ERROR
				: `AllDebrid: ${error instanceof Error ? error.message : 'no answer'}`
		);
	}
	// A host may name its file only once it is unlocked, and archives are common
	if (file.filename && !isVideoName(file.filename)) throw notAVideo(file.filename);
	if (!file.link) {
		throw new NotPlayable('AllDebrid is still fetching this file. Try again in a few minutes.');
	}
	return { link: file.link, name: file.filename ?? '' };
}

// POST /api/http-streams/watch {url, player[, service, token]}: the HTTP Streams tab's Watch.
// The address goes to the player, the debrid service or the resolver, never fetched from here.
async function handler(req: NextApiRequest, res: NextApiResponse) {
	if (req.method !== 'POST') {
		return res.status(405).json({ error: 'Method not allowed' });
	}
	if (!validateOwnPageRequest(req, res)) return;
	res.setHeader('Cache-Control', 'private, no-store');

	const { url, player, service, token } = req.body ?? {};
	if (typeof player !== 'string' || !/^[a-z0-9]+\/[A-Za-z0-9._-]+$/.test(player)) {
		return res.status(400).json({ error: 'player must be "<os>/<package>"' });
	}
	if (typeof url !== 'string' || !URL.canParse(url)) {
		return res.status(400).json({ error: 'url must be a link of the HTTP Streams tab' });
	}
	const file = { id: 0, title: '', kind: 'file' as const, url };
	const unlockable = unlockServicesOf({ ...file, season: null, episode: null, episodeEnd: null });
	const via = unlockable.find((known) => known === service);
	const opens = service === 'open';
	const plays =
		service === undefined
			? isVideoUrl(url)
			: opens
				? // Without a resolver, `openFile` says so
					((await openable())?.(url) ?? true)
				: via !== undefined && typeof token === 'string' && token !== '';
	if (!plays) {
		return res.status(400).json({ error: 'This link cannot be played in a video player' });
	}

	const [os, app] = player.split('/');
	// The default player is Real-Debrid's web page. A browser plays an mp4 itself; the rest
	// would start a download.
	if (os === 'web' && (via || opens || !/\.(?:mp4|m4v|webm)$/i.test(new URL(url).pathname))) {
		return res.status(422).json({ error: NEEDS_APP });
	}

	try {
		// A page left open may still show a link a copyright notice took down since
		const blocklist = await getBlocklist();
		const isBlocked = (address: string, name = '') =>
			isAddressBlockedIn(blocklist, address) ||
			namesOf({ title: name, siteUrl: address }, { url: address, label: null }).some(
				(written) => isReleaseBlockedIn(blocklist, written)
			);
		const removed = { error: 'This link was removed after a copyright notice' };
		if (isBlocked(url)) return res.status(410).json(removed);
		const video = opens
			? await openFile(url)
			: via
				? await unlock(via, token, url)
				: { link: url, name: '' };
		// Some hosts name their file, and where it is, only now
		if (isBlocked(video.link, video.name)) return res.status(410).json(removed);
		return res.status(200).json({ intent: buildPlayerIntent(os, app, video.link, video.link) });
	} catch (error) {
		if (error instanceof NotPlayable || error instanceof CannotOpen) {
			return res.status(422).json({ error: error.message });
		}
		console.error('HTTP stream watch failed:', error);
		return res.status(500).json({ error: 'Could not open this link' });
	}
}

export default withIpRateLimit(handler, RATE_LIMIT_CONFIGS.default);
