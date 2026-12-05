// What the Discord support bot learns about a reporter's Usenet grabs through
// DMM's SABnzbd endpoint, and the next step it gives them.
//
// The case it exists for (Discord thread 1576816234656436270, 2026-11-30): a
// sponsor's Radarr grabs "sit in Queued". nzb2rd held them at the normal 300 GB
// daily allowance because the *arr's API Key carried only the Real-Debrid token,
// so no grab ever arrived as a sponsor's. None of that shows in the *arr.
//
// nzb2rd keys jobs and allowances by Real-Debrid account, which nobody in a
// thread can name and the bot must never ask for. What DMM can name is the
// sponsorship gatekeeper linked to the reporter's Discord account, and every
// priority job records it (`jobs.priority_sponsor`). nzb2rd's
// `/support/sponsor/:id` follows those jobs to the accounts behind them. A
// non-sponsor cannot be found this way at all: the answer then says so and
// points at DMM's Transfers page, which shows each of their jobs' reason.

import { getNzb2rdUrl } from '@/services/nzb2rd';
import { SAB_DAILY } from '@/services/sabnzbdProxy';

export type SupportJob = {
	name: string | null;
	status: string;
	tier: 'sponsor' | 'normal';
	message: string | null;
	error: string | null;
	sizeBytes: number | null;
	createdAt: string;
	startedAt: string | null;
	completedAt: string | null;
};

export type SupportAccount = {
	label: string;
	normalUsedBytes: number;
	allUsedBytes: number;
	normalFreesAt: string | null;
	sponsorFreesAt: string | null;
	waiting: number;
	heldByAllowance: number;
	jobs: SupportJob[];
};

/** nzb2rd's `/support/sponsor/:id` answer. */
export type Nzb2rdSponsorUsage = {
	sponsor: string;
	days: number;
	limits: { normalBytes: number; sponsorBytes: number; windowHours: number };
	sponsorTierJobs: number;
	accounts: SupportAccount[];
};

export type SupportUsenetLookup =
	| { found: false; nextStep: string }
	| {
			found: true;
			sponsorshipLive: boolean;
			/** null when nzb2rd did not answer. */
			usenet: Omit<Nzb2rdSponsorUsage, 'sponsor'> | null;
			nextStep: string;
	  };

const TRANSFERS =
	'DMM’s Transfers page (https://debridmediamanager.com/transfers, signed in with the Real-Debrid account their *arr uses) shows each job and why it waits.';
const NORMAL_CAP = `Grabs without a sponsorship get ${SAB_DAILY.normal} per rolling 24 hours per Real-Debrid account. One over it waits in Queued and starts by itself as older jobs leave the window.`;
const KEY_FIX =
	'To get the sponsor tier their Sonarr/Radarr SABnzbd API Key must be `<Real-Debrid token>,<DMM API key>` with Password empty, as https://debridmediamanager.com/sabnzbd shows.';

const GB = (bytes: number) => `${Math.round(bytes / 1e9)} GB`;

/** Fetch nzb2rd's report for a Sponsorship ID, or null when it does not answer. */
export async function fetchSponsorUsage(shortId: string): Promise<Nzb2rdSponsorUsage | null> {
	try {
		const response = await fetch(
			`${getNzb2rdUrl()}/support/sponsor/${encodeURIComponent(shortId)}`,
			{ headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) }
		);
		if (!response.ok) return null;
		const data = await response.json();
		return data && Array.isArray(data.accounts) ? (data as Nzb2rdSponsorUsage) : null;
	} catch (error) {
		console.error('Reading nzb2rd’s support report failed:', error);
		return null;
	}
}

/** The next step the bot gives, from what DMM and nzb2rd know. */
export function usenetNextStep(sponsorshipLive: boolean, usage: Nzb2rdSponsorUsage | null): string {
	if (!sponsorshipLive) {
		return `The sponsorship linked to this Discord account is not active. ${NORMAL_CAP} ${TRANSFERS}`;
	}
	if (!usage) {
		return `nzb2rd did not answer, so their queue cannot be read right now. ${NORMAL_CAP} ${TRANSFERS}`;
	}
	if (usage.sponsorTierJobs === 0) {
		return `None of their grabs in the last ${usage.days} days arrived as a sponsor's, so they run in the normal tier: ${NORMAL_CAP} ${KEY_FIX} ${TRANSFERS}`;
	}
	const steps: string[] = [];
	for (const account of usage.accounts) {
		const normalJobs = account.jobs.filter((job) => job.tier === 'normal').length;
		if (account.heldByAllowance > 0) {
			const frees = account.normalFreesAt ?? account.sponsorFreesAt;
			steps.push(
				`${account.heldByAllowance} job(s) on ${account.label} wait for the daily allowance (${GB(account.normalUsedBytes)} of ${GB(usage.limits.normalBytes)} normal, ${GB(account.allUsedBytes)} of ${GB(usage.limits.sponsorBytes)} sponsor, in 24 hours)${frees ? `; the next starts around ${frees}` : ''}. They start by themselves.`
			);
		}
		if (normalJobs > 0) {
			steps.push(
				`${normalJobs} recent job(s) on ${account.label} ran in the normal tier, so some grabs (likely their *arr's) do not carry the DMM key. ${KEY_FIX}`
			);
		}
	}
	return steps.length
		? steps.join(' ')
		: 'Nothing is held by the allowance and every recent grab ran as a sponsor’s. A job that still sits in Queued is waiting for a free slot or failed for another reason: read its message in the jobs list, and escalate if none explains it.';
}

/** The whole lookup for a sponsorship row (or none). */
export async function supportUsenetLookup(
	sponsor: { isSponsor: boolean; shortId: string } | null,
	fetchUsage: (shortId: string) => Promise<Nzb2rdSponsorUsage | null> = fetchSponsorUsage
): Promise<SupportUsenetLookup> {
	if (!sponsor) {
		return {
			found: false,
			nextStep: `No sponsorship has this Discord account linked, so their Usenet jobs cannot be found from here. ${NORMAL_CAP} ${TRANSFERS}`,
		};
	}
	const usage = await fetchUsage(sponsor.shortId);
	const usenet = usage ? (({ sponsor: _omit, ...rest }) => rest)(usage) : null;
	return {
		found: true,
		sponsorshipLive: sponsor.isSponsor,
		usenet,
		nextStep: usenetNextStep(sponsor.isSponsor, usage),
	};
}
