import listings from '@/test/fixtures/programFiles/torbox-listings-2026-12-25.json';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _testing, clearedToAdd, LISTING_BUDGET_MS } from './programGuard';

const mocks = vi.hoisted(() => ({ pm: vi.fn(), oc: vi.fn(), error: vi.fn() }));
vi.mock('@/services/premiumize', () => ({ directDownloadPremiumize: mocks.pm }));
vi.mock('@/services/offcloud', () => ({ getOffcloudCacheInfo: mocks.oc }));
vi.mock('react-hot-toast', () => ({ default: { error: mocks.error } }));

const [fakeHash, fake] = Object.entries(listings.fakes).find(([, f]) =>
	f.some((x) => x.path.endsWith('.mkv'))
)!;
const [mixedHash, mixed] = Object.entries(listings.real).find(([, f]) =>
	f.some((x) => x.path.endsWith('.vbs'))
)!;
const asPm = (files: typeof fake) => files.map((f) => ({ path: f.path, size: f.bytes, link: '' }));

describe('clearedToAdd', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		_testing.reset();
	});

	it('refuses a fake on Premiumize every time', async () => {
		mocks.pm.mockResolvedValue(asPm(fake));
		expect(await clearedToAdd('pm', 'k', fakeHash)).toBe(false);
		expect(await clearedToAdd('pm', 'k', fakeHash)).toBe(false);
		expect(mocks.error.mock.calls[0][0]).toMatch(/^Not added\. .*\.exe$/);
	});

	it('refuses a fake on Offcloud', async () => {
		const files = fake.map((f) => ({ folder: '', filename: f.path, size: f.bytes }));
		mocks.oc.mockResolvedValue([{ source: '', cached: true, files }]);
		expect(await clearedToAdd('oc', 'k', fakeHash)).toBe(false);
	});

	it('warns once about a program beside a video, then lets it be added', async () => {
		mocks.pm.mockResolvedValue(asPm(mixed));
		expect(await clearedToAdd('pm', 'k', mixedHash)).toBe(false);
		expect(mocks.error.mock.calls[0][0]).toContain('Importante Leeme!.vbs');
		expect(await clearedToAdd('pm', 'k', mixedHash.toUpperCase())).toBe(true);
		// another service still gets its own look
		const files = fake.map((f) => ({ folder: '', filename: f.path, size: f.bytes }));
		mocks.oc.mockResolvedValue([{ source: '', cached: true, files }]);
		expect(await clearedToAdd('oc', 'k', mixedHash)).toBe(false);
	});

	it('only warns where there is no button to press again', async () => {
		mocks.pm.mockResolvedValue(asPm(mixed));
		expect(await clearedToAdd('pm', 'k', mixedHash, { askAgain: false })).toBe(true);
		expect(mocks.error).toHaveBeenCalledOnce();
	});

	it('lets an add through when the listing fails, is empty or is late', async () => {
		mocks.pm.mockRejectedValueOnce(new Error('not cached'));
		expect(await clearedToAdd('pm', 'k', fakeHash)).toBe(true);
		mocks.oc.mockResolvedValueOnce([{ source: '', cached: false, files: [] }]);
		expect(await clearedToAdd('oc', 'k', fakeHash)).toBe(true);
		vi.useFakeTimers();
		mocks.pm.mockReturnValueOnce(new Promise(() => {}));
		const late = clearedToAdd('pm', 'k', fakeHash);
		await vi.advanceTimersByTimeAsync(LISTING_BUDGET_MS);
		expect(await late).toBe(true);
		vi.useRealTimers();
		expect(mocks.error).not.toHaveBeenCalled();
	});
});
