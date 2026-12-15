import { RATE_LIMIT_CONFIGS } from '@/services/rateLimit/withRateLimit';
import { getSiteSetting } from '@/services/siteSettings';

/**
 * A smaller per-minute budget for named sponsors, from the `torznabSponsorLimits`
 * site setting (`SHORTID=5,SHORTID2=2`, else `TORZNAB_SPONSOR_LIMITS`). An
 * operator's lever for one key that sweeps the library around the clock, kept out
 * of the public code because it names sponsors. Only ever lowers the budget.
 * Shared by every surface that runs the Torznab search: the feed and /mcp.
 */
export async function torznabSearchBudget(shortId: string) {
	const config = RATE_LIMIT_CONFIGS.torznabSearch;
	for (const entry of (await getSiteSetting('torznabSponsorLimits')).split(',')) {
		const [id, perMinute] = entry.split('=').map((part) => part.trim());
		const limit = Number(perMinute);
		if (id === shortId && Number.isInteger(limit) && limit > 0 && limit < config.rateLimit) {
			return { ...config, rateLimit: limit };
		}
	}
	return config;
}
