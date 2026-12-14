import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { RexDirectService } from './rexDirect';

const prismaMock = vi.hoisted(() => ({
	rexDirectName: { findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
}));

vi.mock('./client', () => ({
	DatabaseClient: class {
		prisma = prismaMock;
	},
}));

describe('RexDirectService sweep queries', () => {
	let service: RexDirectService;

	beforeEach(() => {
		service = new RexDirectService();
		for (const fn of Object.values(prismaMock.rexDirectName)) (fn as Mock).mockReset();
	});

	it('picks names silent since the cutoff that still point a record somewhere, oldest first', async () => {
		(prismaMock.rexDirectName.findMany as Mock).mockResolvedValue([]);
		const before = new Date('2026-11-14T19:00:00Z');
		await service.idleWithRecords(before, 50);
		expect(prismaMock.rexDirectName.findMany).toHaveBeenCalledWith({
			where: {
				updatedAt: { lt: before },
				OR: [{ lastIp: { not: null } }, { lastLanIp: { not: null } }],
			},
			select: { machineIdentifier: true, hash: true, updatedAt: true },
			orderBy: { updatedAt: 'asc' },
			take: 50,
		});
	});

	it('forgets both IPs but keeps the hash and the time of the last call', async () => {
		const lastSeen = new Date('2026-10-20T08:56:40Z');
		await service.forgetRecords('a'.repeat(40), lastSeen);
		expect(prismaMock.rexDirectName.update).toHaveBeenCalledWith({
			where: { machineIdentifier: 'a'.repeat(40) },
			data: { lastIp: null, lastLanIp: null, updatedAt: lastSeen },
		});
	});

	it('renames a taken-over machine only from its old hash, dropping the old IPs, certificate and key', async () => {
		await service.renameForNewOwner('a'.repeat(40), 'h0');
		const { where, data } = (prismaMock.rexDirectName.updateMany as Mock).mock.calls[0][0];
		expect(where).toEqual({ machineIdentifier: 'a'.repeat(40), hash: 'h0' });
		expect(data.hash).toMatch(/^[0-9a-f]{32}$/);
		expect(data).toMatchObject({
			lastIp: null,
			lastLanIp: null,
			certificate: null,
			privateKey: null,
			certExpiresAt: null,
			issuingSince: null,
		});
	});
});
