/**
 * The notice videos a DMM Cast play link redirects to when it cannot play the
 * file, and the text each one shows. `scripts/build-cast-play-videos.ts`
 * renders them from this list into `public/`, so changing a line here means
 * running it again. `account-refused.mp4`, `set-up-again.mp4` and
 * `sign-in-again.mp4` predate the per-service notices and are kept, unrendered,
 * for players still holding an old redirect.
 *
 * Why a video: a play URL is fetched by the video player itself. No player
 * shows the body of a failed answer, and dmm-01's log for 2026-09-27..10-03
 * shows players repeat a 403 at least as often as a 500. Every player in that
 * log does follow a redirect to a file it can play, because that is what a
 * successful play is.
 *
 * Why two minutes of a still frame: Stremio marks an episode watched once 70%
 * of what played has been watched, and moves Continue Watching on at 90%
 * (stremio-core `WATCHED_THRESHOLD_COEF`, `CREDITS_THRESHOLD_COEF`). A member
 * reads the notice and stops long before 84 seconds.
 *
 * They live under `noprecache/`, which the Serwist public-asset manifest excludes
 * so visitors download them only when playback needs a notice.
 */

export type CastPlayVideo =
	| 'sign-in-again'
	| 'set-up-again'
	| 'account-refused'
	| 'network-refused'
	| 'file-unavailable'
	| 'confirm-sign-in';

export const CAST_PLAY_VIDEO_DIR = 'noprecache/cast-play';

/** Seconds each video runs. */
export const CAST_PLAY_VIDEO_SECONDS = 120;

/** The services a DMM Cast addon plays from, as a notice names them. */
export type CastPlayService = 'rd' | 'ad' | 'tb' | 'pm' | 'oc' | 'dl' | 'en';

export const CAST_PLAY_SERVICES: Record<CastPlayService, { name: string; site: string }> = {
	rd: { name: 'Real-Debrid', site: 'real-debrid.com' },
	ad: { name: 'AllDebrid', site: 'alldebrid.com' },
	tb: { name: 'TorBox', site: 'torbox.app' },
	pm: { name: 'Premiumize', site: 'premiumize.me' },
	oc: { name: 'Offcloud', site: 'offcloud.com' },
	dl: { name: 'Debrid-Link', site: 'debrid-link.com' },
	en: { name: 'Easynews', site: 'easynews.com' },
};

type NoticeText = { title: string; lines: string[] };

/**
 * Notices that send the member to act on one service are rendered once per
 * service and name it. A member often has several DMM Cast addons installed,
 * one per service they ever used, and "your debrid service" left them
 * checking the one that works. On 2026-12-20 a member who had moved from
 * Real-Debrid to Premiumize reported Premiumize as "expired". In the access
 * log, the `account-refused` videos fetched from addresses that also used the
 * Premiumize addon followed Real-Debrid addon plays almost every time (matched
 * by address, so not proof for that member).
 */
const PER_SERVICE: Record<
	Extract<CastPlayVideo, 'sign-in-again' | 'set-up-again' | 'account-refused'>,
	(service: { name: string; site: string }) => NoticeText
> = {
	'sign-in-again': ({ name }) => ({
		title: `Sign in to ${name} again`,
		lines: [
			`${name} no longer accepts the sign-in`,
			`this DMM Cast for ${name} addon uses.`,
			'',
			`Sign in to ${name} on debridmediamanager.com`,
			'and open its DMM Cast page once. Nothing to reinstall.',
			`Moved to another service? Remove DMM Cast for ${name}.`,
		],
	}),
	'set-up-again': ({ name }) => ({
		title: `Set up DMM Cast for ${name} again`,
		lines: [
			`This DMM Cast for ${name} addon is no longer`,
			'connected to an account.',
			'',
			`Sign in to ${name} on debridmediamanager.com,`,
			'open its DMM Cast page and install the addon again.',
			`Moved to another service? Remove DMM Cast for ${name}.`,
		],
	}),
	'account-refused': ({ name, site }) => ({
		title: `${name} refused this stream`,
		lines: [
			`${name} will not make streaming links`,
			'for this account right now.',
			'',
			`Check on ${site} that your premium plan`,
			'is active and the account is not locked.',
			`Moved to another service? Remove DMM Cast for ${name}.`,
		],
	}),
};

const isPerService = (video: CastPlayVideo): video is keyof typeof PER_SERVICE =>
	video in PER_SERVICE;

/** Notices whose text holds for every service, rendered once. */
const SHARED: Record<Exclude<CastPlayVideo, keyof typeof PER_SERVICE>, NoticeText> = {
	'network-refused': {
		title: 'Your network was refused',
		lines: [
			'Your debrid service will not make a streaming link',
			'for the network this player is on, such as a VPN,',
			'a proxy or a hosted server.',
			'',
			'Turn the VPN off or play from your home connection,',
			'then try again.',
		],
	},
	'file-unavailable': {
		title: 'This file is not available',
		lines: [
			'Your debrid service can no longer serve this file.',
			'',
			'Go back and pick another stream.',
		],
	},
	'confirm-sign-in': {
		title: 'Confirm the new sign-in',
		lines: [
			'Your debrid service has emailed you about a new',
			'sign-in from DMM Cast. It holds every stream',
			'until you confirm it.',
			'',
			'Open that email and confirm the sign-in.',
			'Then play this again.',
		],
	},
};

/** The file a notice is rendered to, without the extension. */
export const castPlayVideoFile = (video: CastPlayVideo, service: CastPlayService) =>
	isPerService(video) ? `${video}-${service}` : video;

/** What the notice for `video` from `service`'s addon says. */
export const castPlayVideoText = (video: CastPlayVideo, service: CastPlayService): NoticeText =>
	isPerService(video) ? PER_SERVICE[video](CAST_PLAY_SERVICES[service]) : SHARED[video];

/** Every notice file to render, each once, with its text. */
export const castPlayVideoFiles = (): { file: string; text: NoticeText }[] => {
	const files = new Map<string, NoticeText>();
	for (const video of [...Object.keys(PER_SERVICE), ...Object.keys(SHARED)] as CastPlayVideo[]) {
		for (const service of Object.keys(CAST_PLAY_SERVICES) as CastPlayService[]) {
			files.set(castPlayVideoFile(video, service), castPlayVideoText(video, service));
		}
	}
	return [...files].map(([file, text]) => ({ file, text }));
};

export const castPlayVideoUrl = (video: CastPlayVideo, service: CastPlayService) =>
	`${process.env.DMM_ORIGIN || 'https://debridmediamanager.com'}/${CAST_PLAY_VIDEO_DIR}/${castPlayVideoFile(video, service)}.mp4`;
