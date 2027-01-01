import type { NextApiRequest, NextApiResponse } from 'next';

import { startServerSpeedCheck } from '@/lib/observability/serverSpeedCheck';
import { runHealthCheckNow } from '@/lib/observability/streamServersHealth';
import { runTorrentioHealthCheckNow } from '@/lib/observability/torrentioHealth';
import {
	reconcileContentRequests,
	type RequestReconcileResult,
} from '@/services/contentRequestReconcile';
import { USENET_COPIES_TTL_MS, USENET_DEAD_TTL_MS } from '@/services/database/nzb2rdMap';
import { WANTED_LOCAL_TTL_MS, WANTED_SHARED_TTL_MS } from '@/services/database/wantedEvents';
import { reconcileDebridTransfers, type ReconcileResult } from '@/services/debridTransferReconcile';
import { sweepFakeReleases, type FakeSweepResult } from '@/services/fakeReleases';
import { sweepFreshPosts } from '@/services/newznab/search';
import { reconcileNzb2rdMarkers, type MarkerReconcileResult } from '@/services/nzb2rdMarkers';
import { repository } from '@/services/repository';
import { deliverFreeRequests } from '@/services/requestDelivery';
import { sweepIdleRexDirectRecords, type RexDirectSweepResult } from '@/services/rexDirectDnsSweep';
import { sweepWrittenBackTrash, type SweepResult } from '@/services/scrapedVerdicts/sweep';
import { fileCompletedTransfers, type FilingSweepResult } from '@/services/transferFilingSweep';
import { syncDueWantedLists } from '@/services/wantedLists';
import { pruneWantedNzbs } from '@/services/wantedNzbs';
import { REQUEST_TTL_MS } from '@/utils/contentRequest';
import { secretEquals } from '@/utils/secretEquals';

interface CronResponse {
	success: boolean;
	timestamp: string;
	streamHealth?: {
		working: number;
		total: number;
		rate: number;
		avgLatencyMs: number | null;
	};
	torrentioHealth?: {
		checked: boolean;
	};
	dailyRollup?: {
		streamDailyRolled: boolean;
		rdDailyRolled: boolean;
		torrentioDailyRolled: boolean;
		torboxApiDailyRolled: boolean;
		torboxCdnDailyRolled: boolean;
	};
	debridTransfers?: ReconcileResult;
	transferFilings?: FilingSweepResult;
	usenetMarkers?: MarkerReconcileResult;
	writtenBackTrash?: SweepResult;
	fakeReleases?: FakeSweepResult;
	contentRequests?: RequestReconcileResult;
	contentRequestsExpired?: number;
	freeRequestDeliveries?: { delivered: number; skipped: number };
	wantedLists?: { synced: number; failed: number; lapsed: number };
	newznabFresh?: { swept: boolean; ids: number };
	usenetCopiesPruned?: number;
	usenetDeadPruned?: number;
	wantedEventsPruned?: number;
	wantedNzbsPruned?: number;
	rexDirectSwept?: RexDirectSweepResult;
	error?: string;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse<CronResponse>) {
	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST');
		return res.status(405).json({
			success: false,
			timestamp: new Date().toISOString(),
			error: 'Method not allowed',
		});
	}

	// Refused when unset, so a deploy that loses the env var cannot open it to anyone.
	const expectedSecret = process.env.CRON_SECRET;
	const providedSecret = req.query.secret ?? req.headers['x-cron-secret'];
	if (!expectedSecret || !secretEquals(providedSecret, expectedSecret)) {
		return res.status(401).json({
			success: false,
			timestamp: new Date().toISOString(),
			error: 'Unauthorized',
		});
	}

	// Takes minutes, once an hour, so nothing here waits for it.
	startServerSpeedCheck();

	try {
		// Run the Real-Debrid and Torrentio health checks in parallel. They touch
		// unrelated upstreams, so a slow one never delays the other. TorBox is
		// absent on purpose: it is measured from real user traffic instead of a
		// probe of our own (see getTorBoxObservabilityStats).
		const [streamMetrics] = await Promise.all([
			runHealthCheckNow(),
			runTorrentioHealthCheckNow(),
		]);

		// Roll up yesterday's hourly data into daily aggregates (idempotent)
		let dailyRollup: CronResponse['dailyRollup'];
		try {
			const rollup = await repository.runDailyRollup();
			// TorBox keeps its own tables, so it rolls up alongside rather than
			// inside the Real-Debrid aggregation service.
			const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
			const torboxApiDailyRolled = await repository.rollupTorBoxOperationalDaily(yesterday);
			// Reader-submitted CDN counters roll up the same way.
			const torboxCdnDailyRolled = await repository.rollupTorBoxCdnDaily(yesterday);
			dailyRollup = { ...rollup, torboxApiDailyRolled, torboxCdnDailyRolled };
		} catch (e) {
			console.error('[Cron] Daily rollup failed:', e);
		}

		// Not observability, but this is the only scheduler DMM has, and the
		// alternative — a second crontab line on dmm-01 — is an ops step that
		// ships separately from the code and is forgotten exactly once. A tick
		// that throws must not take the health checks with it.
		let debridTransfers: ReconcileResult | undefined;
		try {
			debridTransfers = await reconcileDebridTransfers();
		} catch (e) {
			console.error('[Cron] Debrid transfer reconciliation failed:', e);
		}

		// A finished transfer is useful to anyone but its submitter only once it
		// is filed into search, and this is the one path that does not wait for
		// somebody to open a page listing it.
		let transferFilings: FilingSweepResult | undefined;
		try {
			transferFilings = await fileCompletedTransfers();
		} catch (e) {
			console.error('[Cron] Filing completed transfers failed:', e);
		}

		// A Usenet release's marker, and the credentials of every account waiting
		// on its job, otherwise stay until somebody opens a page that asks nzb2rd
		// about it, which for most releases is never.
		let usenetMarkers: MarkerReconcileResult | undefined;
		try {
			usenetMarkers = await reconcileNzb2rdMarkers();
		} catch (e) {
			console.error('[Cron] Settling Usenet markers failed:', e);
		}

		// A scraper merges a release back into a movie page after the verdict
		// pass moved it to ScrapedTrash, and only a page view used to move it
		// again; every reader of the page served it until then.
		let writtenBackTrash: SweepResult | undefined;
		try {
			writtenBackTrash = await sweepWrittenBackTrash();
		} catch (e) {
			console.error('[Cron] Moving written-back trash failed:', e);
		}

		// Requests are only settled once their transfer has ended, and nothing
		// else is watching them: a fulfiller moves on the moment they click.
		let contentRequests: RequestReconcileResult | undefined;
		try {
			contentRequests = await reconcileContentRequests();
		} catch (e) {
			console.error('[Cron] Content request reconciliation failed:', e);
		}

		// An ask nobody has sent in 60 days leaves the board: 1,629 of 2,597 open
		// rows were older than that on 2026-11-04, half of them from askers not
		// seen in a month, and they sat in front of every fulfiller. The asker
		// can file it again with one click.
		let contentRequestsExpired: number | undefined;
		try {
			contentRequestsExpired = await repository.expireStaleContentRequests(
				new Date(Date.now() - REQUEST_TTL_MS)
			);
		} catch (e) {
			console.error('[Cron] Expiring stale content requests failed:', e);
		}

		// Open requests whose release has reached Real-Debrid since they were
		// filed need no fulfiller, only an add on the asker's account.
		let freeRequestDeliveries: CronResponse['freeRequestDeliveries'];
		try {
			freeRequestDeliveries = await deliverFreeRequests();
		} catch (e) {
			console.error('[Cron] Free request delivery failed:', e);
		}

		// The Trakt, MDBList, TMDB and Simkl lists sponsors follow are read again every six hours
		// so that what is new on them gets wanted; nothing else reads them.
		let wantedLists: CronResponse['wantedLists'];
		try {
			wantedLists = await syncDueWantedLists();
		} catch (e) {
			console.error('[Cron] Reading followed lists failed:', e);
		}

		// What is new on the Newznab upstreams, so a cached search by id stands
		// until a post naming that id appears (see sweepFreshPosts).
		let newznabFresh: CronResponse['newznabFresh'];
		try {
			newznabFresh = await sweepFreshPosts();
		} catch (e) {
			console.error('[Cron] Newznab fresh-post sweep failed:', e);
		}

		// A release's other postings are read for a week (see services/usenetCopies);
		// every fresh search writes them again, so older lists are only dead weight.
		let usenetCopiesPruned: number | undefined;
		try {
			usenetCopiesPruned = await repository.pruneUsenetCopies(
				new Date(Date.now() - USENET_COPIES_TTL_MS)
			);
		} catch (e) {
			console.error('[Cron] Pruning old Usenet copy lists failed:', e);
		}

		// A dead-posting report is read for 30 days (see /api/usenet/dead), then only
		// takes up room.
		let usenetDeadPruned: number | undefined;
		try {
			usenetDeadPruned = await repository.pruneUsenetDead(
				new Date(Date.now() - USENET_DEAD_TTL_MS)
			);
		} catch (e) {
			console.error('[Cron] Pruning old dead-posting reports failed:', e);
		}

		// zurg's wanted history: a zurg's own rules and empty searches are read for 30
		// days, grabs and content verdicts, which other sponsors' hints count, for 180.
		let wantedEventsPruned: number | undefined;
		try {
			wantedEventsPruned = await repository.pruneWantedEvents(
				new Date(Date.now() - WANTED_LOCAL_TTL_MS),
				new Date(Date.now() - WANTED_SHARED_TTL_MS)
			);
		} catch (e) {
			console.error('[Cron] Pruning old wanted history failed:', e);
		}

		// After the events, so an upload whose last event has just gone goes with it.
		let wantedNzbsPruned: number | undefined;
		try {
			wantedNzbsPruned = await pruneWantedNzbs();
		} catch (e) {
			console.error('[Cron] Pruning unreferenced wanted NZBs failed:', e);
		}

		// rex-direct names hold DNS records in a zone with a fixed quota; a server gone
		// for a week gives its records back so new servers can still get a name.
		let rexDirectSwept: RexDirectSweepResult | undefined;
		try {
			rexDirectSwept = await sweepIdleRexDirectRecords();
		} catch (e) {
			console.error('[Cron] Sweeping idle rex-direct records failed:', e);
		}

		// Malware named as a new release is on the page until its files are read.
		// Last: a tick can wait on TorBox for half a minute.
		let fakeReleases: FakeSweepResult | undefined;
		try {
			fakeReleases = await sweepFakeReleases();
		} catch (e) {
			console.error('[Cron] Fake release sweep failed:', e);
		}

		return res.status(200).json({
			success: true,
			timestamp: new Date().toISOString(),
			streamHealth: streamMetrics
				? {
						working: streamMetrics.working,
						total: streamMetrics.total,
						rate: streamMetrics.rate,
						avgLatencyMs: streamMetrics.avgLatencyMs,
					}
				: undefined,
			torrentioHealth: {
				checked: true,
			},
			dailyRollup,
			debridTransfers,
			transferFilings,
			usenetMarkers,
			writtenBackTrash,
			fakeReleases,
			contentRequests,
			contentRequestsExpired,
			freeRequestDeliveries,
			wantedLists,
			newznabFresh,
			usenetCopiesPruned,
			usenetDeadPruned,
			wantedEventsPruned,
			wantedNzbsPruned,
			rexDirectSwept,
		});
	} catch (error) {
		console.error('[Cron] Job failed:', error);
		return res.status(500).json({
			success: false,
			timestamp: new Date().toISOString(),
			error: error instanceof Error ? error.message : 'Unknown error',
		});
	}
}
