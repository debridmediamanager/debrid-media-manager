import { describe, expect, it } from 'vitest';

import {
	judgeServers,
	stepsToMbps,
	stepsToRttMs,
	withAnswering,
	type SpeedReading,
	type SpeedStep,
} from './serverSpeedVerdict';
import countries from './testdata/rd-country-servers-2027-01-02.json';
import recorded from './testdata/rd-slow-servers-2027-01-01.json';

const readings: SpeedReading[] = Object.entries(recorded.files).flatMap(([file, servers]) =>
	Object.entries(servers as Record<string, SpeedStep[]>).map(([server, steps]) => ({
		server,
		file,
		mbps: stepsToMbps(steps),
	}))
);
const verdictOf = (id: string, from = readings) =>
	judgeServers(from).find((s) => s.server === id)?.verdict;

describe('the slowdown recorded on 2027-01-01', () => {
	it('calls servers 20 and 21 slow and the others not', () => {
		const slow = judgeServers(readings).filter((s) => s.verdict === 'slow');
		expect(slow.map((s) => s.server)).toEqual(['20', '21']);
		for (const id of ['23', '32', '45', '100', '104', '121', '132', '133']) {
			expect(verdictOf(id)).toBe('fast');
		}
	});

	it('catches server 20 on a file it still sent at 113 Mbit/s, which a fixed limit passes', () => {
		const second = readings.filter((r) => r.file === 'file-2');
		expect(second.find((r) => r.server === '20')?.mbps).toBeGreaterThan(100);
		expect(verdictOf('20', second)).toBe('slow');
	});

	it('blames no server for a file that is slow on all of them', () => {
		const third = readings.filter((r) => r.file === 'file-3');
		expect(judgeServers(third).every((s) => s.verdict === 'fast')).toBe(true);
	});

	it('counts a server that did not answer for one file as troubled, not as down', () => {
		expect(verdictOf('131')).toBe('some');
		const first = readings.filter((r) => r.file === 'file-1');
		expect(verdictOf('131', first)).toBe('down');
	});
});

describe('the country servers recorded on 2027-01-02', () => {
	const far: SpeedReading[] = Object.entries(countries.files).flatMap(([file, servers]) =>
		Object.entries(servers as Record<string, SpeedStep[]>).map(([server, steps]) => ({
			...{ server, file, mbps: stepsToMbps(steps), rttMs: stepsToRttMs(steps) },
		}))
	);
	const verdicts = new Map(judgeServers(far).map((s) => [s.server, s.verdict]));

	it('has all 46', () => expect(verdicts.size).toBe(46));

	it('finds the ones that crawled or refused, next to healthy neighbours', () => {
		const slow = [...verdicts].filter(([, v]) => v === 'slow').map(([server]) => server);
		expect(slow).toEqual(['chi1', 'chi9', 'sgpo1', 'syd5']);
		expect(['chi4', 'chi7', 'chi8', 'sgp1'].map((s) => verdicts.get(s))).toEqual(
			Array(4).fill('fast')
		);
	});

	it('does not blame distance', () => {
		// 60 Mbit/s is under a third of what Tel Aviv gave, and all Sao Paulo can give.
		for (const id of ['sao1', 'akl1', 'hkg1', 'tyo1', 'scl1', 'tlv1', 'nyk1']) {
			expect(verdicts.get(id)).toBe('fast');
		}
	});

	it('never compares them with numbered servers', () => {
		const near = ['1', '2', '3'].flatMap((server) =>
			Object.keys(countries.files).map((file) => ({ server, file, mbps: 900 }))
		);
		const all = new Map(judgeServers([...far, ...near]).map((s) => [s.server, s.verdict]));
		expect([...verdicts].every(([server, v]) => all.get(server) === v)).toBe(true);
		expect(all.get('1')).toBe('fast');
	});
});

describe('judgeServers', () => {
	const of = (server: string, speeds: number[]): SpeedReading[] =>
		speeds.map((mbps, i) => ({ server, file: String(i), mbps }));
	const good = ['1', '2', '3'].flatMap((id) => of(id, Array(10).fill(600)));

	it('lets one slow file in ten pass and names two', () => {
		expect(verdictOf('9', [...good, ...of('9', [20, ...Array(9).fill(600)])])).toBe('fast');
		expect(verdictOf('9', [...good, ...of('9', [20, 20, ...Array(8).fill(600)])])).toBe('some');
	});

	it('does not call stalled servers fast when most of them stall', () => {
		const all = [...of('1', [0]), ...of('2', [0]), ...of('3', [0]), ...of('4', [500])];
		expect(verdictOf('1', all)).toBe('slow');
	});
});

describe('withAnswering', () => {
	const hourly = judgeServers([
		{ server: '20', file: '0', mbps: 600 },
		{ server: '21', file: '0', mbps: null },
		{ server: '22', file: '0', mbps: 600 },
	]);

	it('marks a server that stopped since the run, and clears one that came back', () => {
		const now = withAnswering(hourly, { up: new Set(['21', '22']), failed: new Set(['20']) });
		expect(now.map((s) => [s.server, s.verdict])).toEqual([
			['20', 'down'],
			['21', 'some'],
			['22', 'fast'],
		]);
	});
});

describe('stepsToMbps', () => {
	const step = (over: Partial<SpeedStep>): SpeedStep => ({
		...{ mb: 1, status: 206, bytes: 1_000_000, ttfb: 0.1, total: 0.2 },
		...over,
	});

	it('uses the last step', () => {
		expect(stepsToMbps([step({}), step({ mb: 2, bytes: 2_000_000 })])).toBeCloseTo(160);
	});
	it('counts the wait of a step that was cut off', () => {
		expect(stepsToMbps([step({ bytes: 300_000, ttfb: 5.9, total: 6 })])).toBeCloseTo(0.4);
	});
	it('is null without an answer and 0 when a later step fails', () => {
		expect(stepsToMbps([step({ status: 0, bytes: 0 })])).toBeNull();
		expect(stepsToMbps([])).toBeNull();
		expect(stepsToMbps([step({}), step({ status: 503, bytes: 0 })])).toBe(0);
	});
});
