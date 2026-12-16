// Turns a batch of spots from the reader on sorrel into UsenetSpot rows: drops what DMM does not
// serve, then says what each kept spot is. The spot's own IMDb link wins; otherwise
// content-identifier reads the title, as it does for library filenames.

import { type IdentifierResult, identifyFilenames, refused } from '@/services/contentIdentifier';
import type { UsenetSpotRow } from '@/services/database/usenetSpots';
import { adultTagged } from '@/services/scrapedVerdicts/rules';
import {
	droppedBecause,
	dutchNormalized,
	episodeOf,
	imdbFromWebsite,
	newznabCategory,
	type SpotIn,
	type SpotKind,
	spotKind,
} from './spots';

export interface PreparedSpots {
	rows: UsenetSpotRow[];
	/** Why each dropped spot was dropped, counted. */
	dropped: Record<string, number>;
	/** False when content-identifier could not be asked: those rows await a later pass. */
	identifierReached: boolean;
}

/** The identifier's kinds and the spot's agree, or the identifier did not say. */
function sameKind(kind: SpotKind, answer: IdentifierResult): boolean {
	return !answer.kind || (answer.kind === 'tv') === (kind === 'show');
}

export async function prepareSpots(spots: SpotIn[], now = new Date()): Promise<PreparedSpots> {
	const dropped: Record<string, number> = {};
	const drop = (reason: string) => {
		dropped[reason] = (dropped[reason] ?? 0) + 1;
	};

	const kept: { spot: SpotIn; kind: SpotKind; imdbId: string | null }[] = [];
	for (const spot of spots) {
		const reason = droppedBecause(spot);
		if (reason) drop(reason);
		else kept.push({ spot, kind: spotKind(spot), imdbId: imdbFromWebsite(spot.website) });
	}

	// Only titles without the spot's own IMDb link are asked about.
	const ask = kept.filter((k) => !k.imdbId);
	const answers = ask.length
		? await identifyFilenames(ask.map((k) => dutchNormalized(k.spot.title)))
		: [];
	const answerFor = new Map<SpotIn, IdentifierResult>();
	answers?.forEach((answer, i) => answerFor.set(ask[i].spot, answer));

	const rows: UsenetSpotRow[] = [];
	for (const { spot, kind, imdbId: linked } of kept) {
		let imdbId = linked;
		let identifiedBy: string | null = linked ? 'website' : null;
		const answer = answerFor.get(spot);
		const name = dutchNormalized(spot.title);
		if (!imdbId && answer?.confident && !refused(name, answer) && sameKind(kind, answer)) {
			imdbId = answer.matches[0]?.imdbId ?? null;
			if (imdbId) identifiedBy = 'identifier';
		}
		// XXX outside the erotic category; a title that is itself `xXx` is no tag
		const titles = answer?.matches[0]?.title ? [answer.matches[0].title] : [];
		if (adultTagged(spot.title, titles)) {
			drop('adult');
			continue;
		}
		const asked = Boolean(linked) || answers !== null;
		const { season, episode, episodeEnd } =
			kind === 'show'
				? episodeOf(spot.title)
				: { season: null, episode: null, episodeEnd: null };
		rows.push({
			messageId: spot.messageId,
			postedAt: new Date(spot.postedAt * 1000),
			title: spot.title.slice(0, 512),
			size: BigInt(Math.round(spot.size)),
			kind,
			category: newznabCategory(kind, spot.title),
			imdbId,
			season,
			episode,
			episodeEnd,
			nzbSegments: spot.nzbSegments,
			spotterKey: spot.spotterKey,
			identifiedBy,
			// null leaves the row for a later pass when the identifier was unreachable
			identifiedAt: asked ? now : null,
		});
	}
	return { rows, dropped, identifierReached: answers !== null };
}
