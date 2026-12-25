import { resolutionTier } from '@/utils/resolutionTokens';

// Indexers file some 1080p releases made from a UHD disc under UHD, and some 1080p ones under
// SD, so a client asking for UHD was sent 1080p (4 of the newest 100 on 2026-12-25). DMM's own
// spots and its Torznab feed are filed by the title; this does the same for an upstream's label.
// Applied at page time, so answers cached before this are served corrected too.

const VIDEO = /^([25])0(?:30|40|45)$/;
const TIER = { sd: '30', hd: '40', uhd: '45' };

/**
 * Results with their SD, HD and UHD category taken from the resolution their title states.
 * A title that states none keeps its label, as does any other category (anime, foreign, 3D).
 * One that was relabelled out of the categories in `cat` is left out, as a spot would be.
 */
export function refiled<T extends { title: string; category?: string[] }>(
	results: T[],
	cat: string | undefined
): T[] {
	const asked = cat?.split(',');
	return results.flatMap((result) => {
		const labels = result.category;
		if (!labels?.some((c) => VIDEO.test(c))) return [result];
		const tier = resolutionTier(result.title);
		if (!tier) return [result];
		const category = [...new Set(labels.map((c) => c.replace(VIDEO, `$10${TIER[tier]}`)))];
		if (category.join() === labels.join()) return [result];
		const wanted =
			!asked || category.some((c) => asked.includes(c) || asked.includes(`${c[0]}000`));
		return wanted ? [{ ...result, category }] : [];
	});
}
